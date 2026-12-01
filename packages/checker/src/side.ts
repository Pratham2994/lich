// The Side_Controller. It starts one Side_Process for one side of one soul, sends it the calls of
// the plan in Batches, falls back to one call at a time when a Batch runs too long or a call in
// it does, kills the process when a call runs too long, and starts a fresh process for that side
// only after a kill or an exit. A fresh process first runs every earlier call again, the
// State_Rebuild, so module-level state and live objects are as they were. It never compares
// values: that is the Replay_Engine's job.
//
// Each Side_Process runs the built Worker under the permission model, with reads allowed only in
// the side's folder, the shared dependency folder, the checker's dist folder, core's folder and
// the folders of core's own dependencies. It gets no write, child process, thread, WASI or addon
// grant, and an environment that holds only the time zone and the locale of the recording.
import { execFile, fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { SoulDocument } from "@lich/core";
import { CheckError } from "./errors.js";
import type {
  CallOutcome,
  FinishedMessage,
  Invocation,
  Limits,
  LiveEnv,
  NotRunReason,
  ParentMessage,
  RanMessage,
  RegExpSource,
  RebuiltMessage,
  SideFolder,
  ValueUpdate,
} from "./protocol.js";

// The same files from src/ and from dist/, so the Side_Process always runs the built Worker.
const WORKER_URL = new URL("../dist/worker.cjs", import.meta.url);
const GUARD_URL = new URL("../dist/guard.cjs", import.meta.url);

const STDERR_TAIL_BYTES = 4096;
// The Limits have no field for start-up. Loading Node, core and a large package can take a few
// seconds on a slow runner, so this is generous. It only stops a package that hangs while loading.
const START_LIMIT_MS = 30_000;
const VERSION_LIMIT_MS = 10_000;
// The Worker's exit codes: 70 for an uncaught exception or unhandled rejection from the package,
// 71 for a broken parent message or a failure of the Worker itself.
const EXIT_PACKAGE_FAILED = 70;
const EXIT_WORKER_FAILED = 71;
const HEAP_OVERFLOW = "heap out of memory";

const execFileText = promisify(execFile);

// The most RegExps one side keeps, so a package that builds one per call cannot grow the reply.
const MAX_REGEXPS = 1000;

// ---------------------------------------------------------------------------------------------
// Public shapes

export interface SideOptions {
  readonly side: "old" | "new";
  readonly folder: SideFolder;
  readonly soul: SoulDocument;
  readonly limits: Limits;
  readonly nodePath?: string; // the Node_Executable, by default the parent's own
  readonly collectRegExps?: boolean; // the Worker records the RegExps the package builds
  // Shared by every runSide of one check, so the Check_Function can stop every Side_Process
  // it started, including one that a side still running starts after another side failed.
  readonly processes: SideProcessSet;
}

// What this side sends. The Replay_Engine leaves out callback, nested and orphan calls and the
// excluded calls with a marker, because those are never sent.
export interface CallPlan {
  readonly positions: readonly number[]; // Call_Positions in ascending order
}

export type SideRun = SideRan | SideLoadFailed;

export interface SideRan {
  readonly kind: "ran";
  readonly env: LiveEnv; // from the first `ready`; every restart must give the same
  // One Call_Outcome per position of the plan, each with the run time the Worker measured.
  readonly outcomes: ReadonlyMap<number, CallOutcome>;
  readonly invocations: readonly Invocation[]; // every live callback invocation, in arrival order
  readonly regexps?: readonly RegExpSource[]; // set when the side was asked to collect them
}

// The package did not load in the first Side_Process, so no call was sent.
export interface SideLoadFailed {
  readonly kind: "load-failed";
  readonly error: string; // one line
}

export interface LiveProcess {
  stop(): Promise<void>; // sends SIGKILL if the process still runs, then waits for its exit
}

export class SideProcessSet {
  readonly #live = new Set<LiveProcess>();
  #closed = false;

  // Once closed, no new Side_Process starts, so a side that is still running cannot fork again
  // after the Check_Function has stopped everything and is removing the Work_Folder.
  get closed(): boolean {
    return this.#closed;
  }

  add(process: LiveProcess): void {
    this.#live.add(process);
  }

  delete(process: LiveProcess): void {
    this.#live.delete(process);
  }

  async stopAll(): Promise<void> {
    this.#closed = true;
    await Promise.all([...this.#live].map((process) => process.stop()));
  }
}

// ---------------------------------------------------------------------------------------------
// The Node_Executable

const versions = new Map<string, Promise<string>>();

// Run once per path, because each check can start many Side_Processes with the same Node.
function nodeVersion(nodePath: string): Promise<string> {
  let found = versions.get(nodePath);
  if (found === undefined) {
    found = execFileText(nodePath, ["--version"], {
      encoding: "utf8",
      timeout: VERSION_LIMIT_MS,
      env: childEnv(),
      windowsHide: true,
    }).then(({ stdout }) => stdout.trim().replace(/^v/, ""));
    versions.set(nodePath, found);
  }
  return found;
}

// The permission model became stable, and its flag `--permission`, in 22.13.0 and 23.5.0. The
// releases before them know only `--experimental-permission`, and 22.12 is the oldest supported.
export function permissionFlag(version: string): string | undefined {
  const match = /^(\d+)\.(\d+)\.\d+/.exec(version);
  if (match === null) return undefined;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major < 22 || (major === 22 && minor < 12)) return undefined;
  if ((major === 22 && minor < 13) || (major === 23 && minor < 5)) return "--experimental-permission";
  return "--permission";
}

// ---------------------------------------------------------------------------------------------
// The read list

interface SharedReads {
  readonly workerFile: string;
  readonly guardFile: string;
  readonly corePath: string; // core's entry file, which the Worker loads by absolute path
  readonly folders: readonly string[]; // the checker's dist, core and core's dependencies
}

let sharedReads: Promise<SharedReads> | undefined;

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function packageRoot(start: string): Promise<string> {
  for (let dir = start; ; dir = dirname(dir)) {
    if (await isFile(join(dir, "package.json"))) return dir;
    if (dirname(dir) === dir) throw new Error(`no package.json above ${start}`);
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// Looks along Node's own lookup paths for the package folder rather than resolving an entry
// file, so a dependency whose exports map has no `require` entry, or a linked workspace whose
// real path has no node_modules segment, is still found.
//
// Node 22.12 stops core's `import` of the dependency with an access error at the first lookup
// candidate outside the read list, where later versions read it as not found. So the candidates
// before the found folder are granted too, and only those that do not exist, which exposes no file.
async function dependencyReads(lookup: NodeJS.Require, name: string): Promise<string[]> {
  const misses: string[] = [];
  for (const dir of lookup.resolve.paths(name) ?? []) {
    const folder = join(dir, ...name.split("/"));
    if (await isFile(join(folder, "package.json"))) return [...misses, await realpath(folder)];
    if (!(await exists(folder))) misses.push(folder);
  }
  throw new Error(`cannot find ${name}, a dependency of @lich/core`);
}

// The parent's resolve follows the parent's `--conditions`, and a test runner can add
// `@lich/source`, which gives core's TypeScript source. The Worker runs plain Node, so it always
// loads the entry that the `default` condition of core's root export names.
async function builtEntry(coreFolder: string, manifest: unknown): Promise<string> {
  const exportsMap = typeof manifest === "object" && manifest !== null && "exports" in manifest ? manifest.exports : undefined;
  const root = typeof exportsMap === "object" && exportsMap !== null && "." in exportsMap ? exportsMap["."] : undefined;
  const entry = typeof root === "object" && root !== null && "default" in root ? root.default : root;
  if (typeof entry !== "string") throw new Error("@lich/core's package.json has no default entry for its root export");
  return realpath(join(coreFolder, entry));
}

async function findSharedReads(): Promise<SharedReads> {
  // The permission model checks real paths, so every granted path is a real one, and the
  // Worker and the guard are named by their real paths too. A checker that was not built fails
  // here, with the missing file in the message.
  const workerFile = await realpath(fileURLToPath(WORKER_URL));
  const guardFile = await realpath(fileURLToPath(GUARD_URL));
  const dist = dirname(workerFile);
  // A bundled lich-cli ships the core code as one file next to the Worker, so nothing else is read.
  const bundle = join(dist, "core.cjs");
  if (await isFile(bundle)) {
    return { workerFile, guardFile, corePath: await realpath(bundle), folders: [dist] };
  }
  const resolved = await realpath(createRequire(import.meta.url).resolve("@lich/core"));
  const coreFolder = await realpath(await packageRoot(dirname(resolved)));
  const manifest: unknown = JSON.parse(await readFile(join(coreFolder, "package.json"), "utf8"));
  const corePath = await builtEntry(coreFolder, manifest);
  const dependencies =
    typeof manifest === "object" && manifest !== null && "dependencies" in manifest ? manifest.dependencies : undefined;
  const names = typeof dependencies === "object" && dependencies !== null ? Object.keys(dependencies) : [];
  const lookup = createRequire(join(coreFolder, "package.json"));
  const dependencyFolders = await Promise.all(names.map((name) => dependencyReads(lookup, name)));
  return { workerFile, guardFile, corePath, folders: [dist, coreFolder, ...dependencyFolders.flat()] };
}

// ---------------------------------------------------------------------------------------------
// The child environment

// `en-US` becomes `en_US.UTF-8`. A script subtag has no place in the POSIX form and is dropped.
// A tag that does not start with a language subtag is passed as it is, so the live locale then
// differs from the recording and the Replay_Engine reports it.
function posixLocale(tag: string): string {
  const [language, ...rest] = tag.split(/[-_]/);
  if (language === undefined || !/^[A-Za-z]{2,8}$/.test(language)) return tag;
  const region = rest.find((part) => /^(?:[A-Za-z]{2}|\d{3})$/.test(part));
  return `${language.toLowerCase()}${region === undefined ? "" : `_${region.toUpperCase()}`}.UTF-8`;
}

// No variable of the parent reaches package code except SystemRoot, which Node needs to start on
// Windows. So tokens and NODE_OPTIONS stay out. The one exception is the Reply_Token, which the
// Worker reads and deletes before any package code loads.
function childEnv(soul?: SoulDocument, replyToken?: string): Record<string, string> {
  const env: Record<string, string> = {};
  if (replyToken !== undefined) env.LICH_REPLY_TOKEN = replyToken;
  if (soul !== undefined) {
    env.TZ = soul.env.timeZone;
    env.LANG = posixLocale(soul.env.locale);
    env.LC_ALL = env.LANG;
  }
  const systemRoot = process.env.SystemRoot;
  if (process.platform === "win32" && systemRoot !== undefined) env.SystemRoot = systemRoot;
  return env;
}

// ---------------------------------------------------------------------------------------------
// One Side_Process

interface ExitInfo {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

type SideEvent =
  | { readonly kind: "message"; readonly message: unknown }
  | ({ readonly kind: "exit" } & ExitInfo)
  | { readonly kind: "timer" };

class SideProcess implements LiveProcess {
  readonly generation: number;
  readonly exited: Promise<ExitInfo>;
  readonly #child: ChildProcess;
  readonly #queue: unknown[] = [];
  #waiter: ((event: SideEvent) => void) | undefined;
  #exit: ExitInfo | undefined;
  #stderr: Buffer = Buffer.alloc(0);
  #forged = false;
  readonly #token: string;

  constructor(child: ChildProcess, set: SideProcessSet, generation: number, token: string) {
    this.#child = child;
    this.generation = generation;
    this.#token = token;
    set.add(this);
    child.stderr?.on("data", (chunk: Buffer) => {
      const joined = Buffer.concat([this.#stderr, chunk]);
      this.#stderr = joined.subarray(Math.max(0, joined.length - STDERR_TAIL_BYTES));
    });
    child.on("message", (message: unknown) => {
      // Checked before any reader runs. Package code that reached fd 3 cannot know the token, so
      // such a reply is dropped and the process is treated as broken through the crash path.
      if (!isRecord(message) || message.t !== this.#token) {
        this.#forged = true;
        if (this.#exit === undefined && child.pid !== undefined) child.kill("SIGKILL");
        return;
      }
      this.#deliver({ kind: "message", message });
    });
    // A process that lost its channel can never reply, so it is killed and the call ends through
    // the crash path. On Windows a raw line on fd 3 breaks the pipe's framing, and Node drops the
    // channel instead of passing the line to `message`. After an exit the kill does nothing.
    child.on("disconnect", () => {
      if (this.#exit === undefined && child.pid !== undefined) child.kill("SIGKILL");
    });
    this.exited = new Promise((resolve) => {
      const done = (info: ExitInfo): void => {
        if (this.#exit !== undefined) return;
        this.#exit = info;
        set.delete(this);
        resolve(info);
        this.#deliver({ kind: "exit", ...info });
      };
      // `close` comes after `exit` and after stderr has ended, so the tail is complete when a
      // heap overflow is looked for.
      child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
        done({ code, signal });
      });
      // A process that never started gives `error` and may give no `close`.
      child.on("error", () => {
        if (child.pid === undefined) done({ code: null, signal: null });
      });
    });
  }

  // True once a reply with a missing or wrong Reply_Token arrived.
  get forged(): boolean {
    return this.#forged;
  }

  get hasExited(): boolean {
    return this.#exit !== undefined;
  }

  get exitCode(): number | null {
    return this.#exit?.code ?? null;
  }

  get stderrTail(): string {
    return this.#stderr.toString("utf8");
  }

  get lastStderrLine(): string {
    const lines = this.stderrTail.split(/\r?\n/).map((line) => line.trim());
    return lines.findLast((line) => line !== "") ?? "";
  }

  send(message: ParentMessage): void {
    // A closed channel shows as an exit or as a timer, so a failed send needs no handling here.
    try {
      this.#child.send(message, () => undefined);
    } catch {
      // The channel was already closed.
    }
  }

  // The next message, or the exit once every message before it has been read, or `timer` when
  // `limitMs` passes first.
  next(limitMs: number): Promise<SideEvent> {
    const queued = this.#queue.shift();
    if (queued !== undefined) return Promise.resolve({ kind: "message", message: queued });
    if (this.#exit !== undefined) return Promise.resolve({ kind: "exit", ...this.#exit });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#waiter = undefined;
        resolve({ kind: "timer" });
      }, limitMs);
      this.#waiter = (event) => {
        clearTimeout(timer);
        this.#waiter = undefined;
        resolve(event);
      };
    });
  }

  async stop(): Promise<void> {
    if (this.#exit === undefined && this.#child.pid !== undefined) this.#child.kill("SIGKILL");
    await this.exited;
  }

  #deliver(event: SideEvent): void {
    if (this.#waiter !== undefined) {
      this.#waiter(event);
    } else if (event.kind === "message") {
      this.#queue.push(event.message);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Reading Worker messages. Only the shape the Side_Controller relies on is checked here. The
// Tagged_Values inside go to the Replay_Engine, which compares them with core's functions.

class ProtocolError extends Error {
  override readonly name = "ProtocolError";
}

const OUTCOME_KINDS: ReadonlySet<unknown> = new Set(["returned", "threw", "timeout", "crashed", "blocked", "not-run"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readMessage(raw: unknown, ...expected: readonly string[]): Record<string, unknown> & { op: string } {
  if (!isRecord(raw) || typeof raw.op !== "string") throw new ProtocolError("a message with no op");
  if (!expected.includes(raw.op)) {
    throw new ProtocolError(`a ${raw.op} message where ${expected.join(" or ")} was expected`);
  }
  return raw as Record<string, unknown> & { op: string };
}

type StartReply = { readonly kind: "ready"; readonly env: LiveEnv } | SideLoadFailed;

function readStartReply(raw: unknown): StartReply {
  const message = readMessage(raw, "ready", "load-failed");
  if (message.op === "load-failed") {
    if (typeof message.error !== "string") throw new ProtocolError("a load-failed message with no error");
    return { kind: "load-failed", error: message.error };
  }
  const env = message.env;
  if (!isRecord(env) || typeof env.node !== "string" || typeof env.locale !== "string" || typeof env.timeZone !== "string") {
    throw new ProtocolError("a ready message with no env");
  }
  return { kind: "ready", env: { node: env.node, locale: env.locale, timeZone: env.timeZone } };
}

function readRunning(raw: unknown, position: number): void {
  const message = readMessage(raw, "running");
  if (message.position !== position) throw new ProtocolError(`a running message for a call other than ${position}`);
}

function readInvocations(value: unknown): readonly Invocation[] {
  const valid =
    Array.isArray(value) &&
    value.every((item) => isRecord(item) && typeof item.callbackId === "string" && isPosition(item.index) && Array.isArray(item.args));
  if (!valid) throw new ProtocolError("a reply with broken invocations");
  return value as readonly Invocation[];
}

function readUpdates(value: unknown): readonly ValueUpdate[] {
  const valid = Array.isArray(value) && value.every((item) => isRecord(item) && isPosition(item.position) && isRecord(item.value));
  if (!valid) throw new ProtocolError("a reply with broken updates");
  return value as readonly ValueUpdate[];
}

// Absent when the Worker was not asked to collect, so only a wrong shape is an error.
function readRegExps(value: unknown): readonly RegExpSource[] {
  if (value === undefined) return [];
  const valid = Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.source === "string" && typeof item.flags === "string");
  if (!valid) throw new ProtocolError("a reply with broken regexps");
  return (value as readonly RegExpSource[]).map(({ source, flags }) => ({ source, flags }));
}

function readRan(raw: unknown, count: number): RanMessage {
  const message = readMessage(raw, "ran");
  const outcomes = message.outcomes;
  const valid = Array.isArray(outcomes) && outcomes.length === count && outcomes.every((item) => isRecord(item) && OUTCOME_KINDS.has(item.kind));
  if (!valid) throw new ProtocolError(`a ran message without ${count} outcomes`);
  return {
    op: "ran",
    outcomes: outcomes as readonly CallOutcome[],
    invocations: readInvocations(message.invocations),
    updates: readUpdates(message.updates),
    regexps: readRegExps(message.regexps),
  };
}

function readFinished(raw: unknown): FinishedMessage {
  const message = readMessage(raw, "finished");
  return {
    op: "finished",
    invocations: readInvocations(message.invocations),
    updates: readUpdates(message.updates),
    regexps: readRegExps(message.regexps),
  };
}

function readRebuilt(raw: unknown, count: number): RebuiltMessage {
  const message = readMessage(raw, "rebuilt");
  const ms = message.ms;
  const valid = Array.isArray(ms) && ms.length === count && ms.every((item) => typeof item === "number" && Number.isFinite(item));
  if (!valid) throw new ProtocolError(`a rebuilt message without ${count} run times`);
  return { op: "rebuilt", ms: ms as readonly number[] };
}

// ---------------------------------------------------------------------------------------------
// One side of one soul

interface Setup {
  readonly execPath: string;
  readonly execArgv: readonly string[];
  readonly workerFile: string;
  readonly corePath: string;
  readonly cwd: string; // the side's folder, as a real path
}

// One call this side sent and kept an outcome for. Calls go out in Call_Position order and a
// Batch reply is all or nothing, so adding entries as outcomes are kept needs no sort.
interface RunLogEntry {
  readonly position: number;
  readonly kind: CallOutcome["kind"];
}

// What came back for one call sent on its own: its reply, or the kill at the limit, or an exit.
type SingleEvent =
  | { readonly kind: "message"; readonly message: unknown }
  | { readonly kind: "timeout" }
  | ({ readonly kind: "exit"; readonly heapOverflow: boolean } & ExitInfo);

class SideRunner {
  readonly #options: SideOptions;
  readonly #setup: Setup;
  #process: SideProcess | undefined;
  #generation = 0;
  #env: LiveEnv | undefined;
  // Set when this side can run no more calls for this soul, such as a package that stopped
  // loading after a restart. Every later call then gets this reason without being sent.
  #lost: NotRunReason | undefined;
  readonly #outcomes = new Map<number, CallOutcome>();
  // The Side_Process that gave each outcome. A promise or iterator lives only in that process,
  // so an update from a later process never changes the outcome.
  readonly #madeBy = new Map<number, number>();
  readonly #invocations: Invocation[] = [];
  // Kept across restarts, so a RegExp seen in an earlier process is not listed twice.
  readonly #regexps = new Map<string, RegExpSource>();
  // The Run_Log. It starts empty because each soul gets a fresh runner and a fresh Side_Process.
  readonly #runLog: RunLogEntry[] = [];

  constructor(options: SideOptions, setup: Setup) {
    this.#options = options;
    this.#setup = setup;
  }

  get #perCallMs(): number {
    return this.#options.limits.perCallMs;
  }

  result(): SideRan {
    if (this.#env === undefined) throw new Error("the side has not started");
    return { kind: "ran", env: this.#env, outcomes: this.#outcomes, invocations: this.#invocations,
      ...(this.#options.collectRegExps === true ? { regexps: [...this.#regexps.values()] } : {}),
    };
  }

  async start(): Promise<StartReply> {
    const started = await this.#startProcess();
    if (started.kind === "ready") this.#env = started.env;
    return started;
  }

  // Sends the plan in Batches of at most Batch_Size, in Call_Position order.
  async run(positions: readonly number[]): Promise<void> {
    const { batchSize } = this.#options.limits;
    for (let index = 0; index < positions.length; index += batchSize) {
      await this.#runBatch(positions.slice(index, index + batchSize));
    }
  }

  // Lets the Worker settle the promises and iterators the recording settled after the last call.
  // A process that was killed or exited has lost them, so there is nothing to finish there.
  async finish(): Promise<void> {
    const process = this.#process;
    if (process === undefined || process.hasExited) return;
    process.send({ op: "finish" });
    // The Worker bounds each settlement wait by the Per_Call_Limit. This guard stops a package
    // whose iterator or timer blocks the Worker, and the outcomes then stay as they were.
    const event = await process.next(2 * this.#perCallMs);
    if (event.kind === "timer") {
      await this.#lose(process);
      return;
    }
    if (event.kind === "exit") {
      this.#process = undefined;
      if (event.code === EXIT_WORKER_FAILED) throw this.#failed(process, "the Worker failed while finishing");
      return;
    }
    const finished = this.#read(process, () => readFinished(event.message));
    this.#take(process, finished.invocations, finished.updates, finished.regexps);
  }

  async stop(): Promise<void> {
    const process = this.#process;
    this.#process = undefined;
    await process?.stop();
  }

  // ---- starting

  #fork(): SideProcess {
    const { side, processes, soul } = this.#options;
    if (processes.closed) {
      throw new CheckError("worker-failed", `The ${side} side could not start a Side_Process: the check has stopped`);
    }
    const { execPath, execArgv, workerFile, corePath, cwd } = this.#setup;
    // Fresh for each Side_Process, so a token seen in one process is of no use in the next.
    const token = randomBytes(32).toString("hex");
    let child: ChildProcess;
    try {
      child = fork(workerFile, [corePath], {
        execPath,
        // Set in full, so no flag of the parent, such as a test runner's loader, reaches the child.
        execArgv: [...execArgv],
        cwd,
        env: childEnv(soul, token),
        stdio: ["ignore", "ignore", "pipe", "ipc"],
        serialization: "json",
      });
    } catch (error) {
      throw new CheckError("worker-failed", `The ${side} side could not start a Side_Process: ${errorLine(error)}`);
    }
    this.#generation += 1;
    return new SideProcess(child, processes, this.#generation, token);
  }

  async #startProcess(): Promise<StartReply> {
    const process = this.#fork();
    this.#process = process;
    const { folder, soul, limits } = this.#options;
    process.send({ op: "load", packageName: folder.name, soul, perCallMs: limits.perCallMs,
      ...(this.#options.collectRegExps === true ? { collectRegExps: true } : {}),
    });
    const event = await process.next(START_LIMIT_MS);
    if (event.kind === "timer") {
      await this.#lose(process);
      return { kind: "load-failed", error: `the package did not load within ${START_LIMIT_MS} ms` };
    }
    if (event.kind === "exit") {
      this.#process = undefined;
      if (process.forged) return { kind: "load-failed", error: "a reply without the Reply_Token" };
      // A heap overflow or an exception the package threw from a timer while loading is the
      // package's own failure. Any other early exit means the process never worked, such as
      // Node refusing a flag.
      if (process.stderrTail.includes(HEAP_OVERFLOW)) {
        return { kind: "load-failed", error: `the package ran out of memory while loading (Memory_Limit ${limits.memoryMb} MB)` };
      }
      if (event.code === EXIT_PACKAGE_FAILED) return { kind: "load-failed", error: process.lastStderrLine };
      throw this.#failed(process, `the Side_Process exited with ${exitText(event)} before it was ready`);
    }
    const reply = this.#read(process, () => readStartReply(event.message));
    // The Worker stays alive after load-failed, waiting for messages that will not come.
    if (reply.kind === "load-failed") await this.#lose(process);
    return reply;
  }

  // The live process for the next call, after a restart and a State_Rebuild when the last one
  // was killed or exited. Undefined when this side can run no more calls for this soul.
  async #ready(next: number): Promise<SideProcess | undefined> {
    const before = this.#process;
    if (before?.hasExited === true) {
      // The process exited while no call ran, such as from a package timer after the last
      // reply. No call is to blame, so the next one goes to a fresh process.
      this.#process = undefined;
      if (before.exitCode === EXIT_WORKER_FAILED) throw this.#failed(before, "the Worker failed between calls");
    }
    if (this.#lost === undefined && this.#process === undefined) await this.#restart(next);
    return this.#lost === undefined ? this.#process : undefined;
  }

  // A fresh process for this side only, after a kill or an exit. It runs every logged call that
  // did not time out or crash, whatever Instance_Id it targets, because a package can keep
  // module-level state such as a cache or a counter. A call that timed out or crashed is left
  // out, as its kill or exit ended whatever it did.
  async #restart(next: number): Promise<void> {
    const list = this.#runLog.filter((entry) => entry.kind !== "timeout" && entry.kind !== "crashed").map((entry) => entry.position);
    if (!(await this.#freshProcess(list))) return;
    const process = this.#process;
    if (process === undefined) throw new Error("no Side_Process after a State_Rebuild");
    // The counts are the invocations kept so far, so invocation k of a Callback_Id after the
    // restart answers from the k-th recorded call, as it would have in the first process.
    const callbackCounts = new Map<string, number>();
    for (const { callbackId } of this.#invocations) callbackCounts.set(callbackId, (callbackCounts.get(callbackId) ?? 0) + 1);
    process.send({ op: "resume", next, callbackCounts: Object.fromEntries(callbackCounts) });
  }

  // Starts a process and runs `list` as Rebuild_Calls in it. False when this side is lost.
  async #freshProcess(list: readonly number[]): Promise<boolean> {
    const started = await this.#startProcess();
    if (started.kind === "load-failed") {
      this.#lost = "load-failed";
      return false;
    }
    // The Replay_Engine checks the first env against the soul. A restart with the same Node and
    // the same environment variables must give the same, or the outcomes would mix two setups.
    const first = this.#env;
    const env = started.env;
    if (first !== undefined && (env.node !== first.node || env.locale !== first.locale || env.timeZone !== first.timeZone)) {
      throw this.#failed(this.#process, `a restarted Side_Process reported ${envText(env)} after ${envText(first)}`);
    }
    return this.#rebuild(list);
  }

  // ---- Batches

  async #runBatch(batch: readonly number[]): Promise<void> {
    const [first] = batch;
    if (first === undefined) return;
    const process = await this.#ready(first);
    if (process === undefined) {
      for (const position of batch) this.#keepUnsent(position);
      return;
    }
    process.send({ op: "run", positions: batch, single: false });
    const event = await process.next(this.#options.limits.batchMs);
    // The first call of the Batch that goes out again one at a time.
    let from = 0;
    if (event.kind === "timer") {
      await this.#lose(process);
    } else if (event.kind === "exit") {
      this.#process = undefined;
      if (event.code === EXIT_WORKER_FAILED) throw this.#failed(process, `the Worker failed during the Batch from call ${first}`);
    } else {
      const message = event.message;
      const ran = this.#read(process, () => readRan(message, batch.length));
      const over = ran.outcomes.findIndex((outcome) => (outcome.ms ?? 0) > this.#perCallMs);
      from = over === -1 ? batch.length : over;
      for (let index = 0; index < from; index += 1) {
        const position = batch[index];
        const outcome = ran.outcomes[index];
        if (position !== undefined && outcome !== undefined) this.#keep(position, outcome, process);
      }
      // `during` never goes down within one process, so the invocations of the dropped calls
      // are the tail with `during` at the first dropped call or later.
      const cut = batch[from];
      const kept = cut === undefined ? ran.invocations : ran.invocations.filter((item) => item.during === undefined || item.during < cut);
      this.#take(process, kept, ran.updates, ran.regexps);
      // The dropped calls changed the state in this process, so the rest needs a fresh one.
      if (cut !== undefined) await this.#lose(process);
    }
    for (const position of batch.slice(from)) await this.#runAlone(position);
  }

  // Runs `list` as Rebuild_Calls in the current process, through the same Batches and fall-back
  // as the replay. False when a Rebuild_Call timed out or crashed on its own, and this side is
  // then lost for this soul.
  async #rebuild(list: readonly number[]): Promise<boolean> {
    const { batchSize, batchMs } = this.#options.limits;
    for (let index = 0; index < list.length; ) {
      const batch = list.slice(index, index + batchSize);
      const process = this.#process;
      if (process === undefined) throw new Error("no Side_Process to rebuild");
      process.send({ op: "rebuild", positions: batch, single: false });
      const event = await process.next(batchMs);
      let from = 0;
      if (event.kind === "timer") {
        await this.#lose(process);
      } else if (event.kind === "exit") {
        this.#process = undefined;
        if (event.code === EXIT_WORKER_FAILED) {
          throw this.#failed(process, `the Worker failed during the rebuild Batch from call ${String(batch[0])}`);
        }
      } else {
        const message = event.message;
        const rebuilt = this.#read(process, () => readRebuilt(message, batch.length));
        const over = rebuilt.ms.findIndex((ms) => ms > this.#perCallMs);
        if (over === -1) {
          index += batch.length;
          continue;
        }
        from = over;
        await this.#lose(process);
      }
      // The part before the failed call is shorter than `list`, so the nested rebuilds end.
      if (!(await this.#freshProcess(list.slice(0, index + from)))) return false;
      for (const position of batch.slice(from)) {
        const alone = this.#process;
        if (alone === undefined) throw new Error("no Side_Process to rebuild");
        const single = await this.#sendAlone(alone, "rebuild", position);
        if (single.kind !== "message") {
          this.#lost = "rebuild-failed";
          await this.stop();
          return false;
        }
        this.#read(alone, () => readRebuilt(single.message, 1));
      }
      index += batch.length;
    }
    return true;
  }

  // ---- one call at a time

  async #runAlone(position: number): Promise<void> {
    const process = await this.#ready(position);
    if (process === undefined) {
      this.#keepUnsent(position);
      return;
    }
    const single = await this.#sendAlone(process, "run", position);
    if (single.kind === "timeout") {
      this.#keep(position, { kind: "timeout", limitMs: this.#perCallMs }, process);
      return;
    }
    if (single.kind === "exit") {
      this.#keep(position, crashed(single, single.heapOverflow), process);
      return;
    }
    const message = single.message;
    const ran = this.#read(process, () => readRan(message, 1));
    const [outcome] = ran.outcomes;
    if (outcome === undefined) throw this.#failed(process, "a ran message with no outcome");
    this.#keep(position, outcome, process);
    this.#take(process, ran.invocations, ran.updates, ran.regexps);
  }

  async #sendAlone(process: SideProcess, op: "run" | "rebuild", position: number): Promise<SingleEvent> {
    process.send({ op, positions: [position], single: true });
    // The Worker waits for the settlements this call needs before it says `running`, and that
    // wait is bounded by the Per_Call_Limit inside the Worker. This guard stops a package whose
    // earlier timer blocks the Worker during that wait.
    let event = await process.next(2 * this.#perCallMs);
    if (event.kind === "message") {
      const message = event.message;
      this.#read(process, () => readRunning(message, position));
      // The Per_Call_Limit starts here, so the settlement wait does not count against the call.
      event = await process.next(this.#perCallMs);
    }
    if (event.kind === "timer") {
      await this.#lose(process);
      return { kind: "timeout" };
    }
    if (event.kind === "exit") {
      if (this.#process === process) this.#process = undefined;
      if (event.code === EXIT_WORKER_FAILED) {
        throw this.#failed(process, `the Worker failed during ${op === "run" ? "call" : "Rebuild_Call"} ${position}`);
      }
      return { kind: "exit", code: event.code, signal: event.signal, heapOverflow: process.stderrTail.includes(HEAP_OVERFLOW) };
    }
    return event;
  }

  // ---- bookkeeping

  // An outcome from a call that was sent, so it joins the Run_Log.
  #keep(position: number, outcome: CallOutcome, process: SideProcess): void {
    this.#outcomes.set(position, outcome);
    this.#madeBy.set(position, process.generation);
    this.#runLog.push({ position, kind: outcome.kind });
  }

  // A call this side can no longer send. It is never logged, so no State_Rebuild runs it.
  #keepUnsent(position: number): void {
    const reason = this.#lost;
    if (reason === undefined) throw new Error(`call ${position} was not sent, but the side is not lost`);
    this.#outcomes.set(position, { kind: "not-run", reason });
  }

  #take(
    process: SideProcess,
    invocations: readonly Invocation[],
    updates: readonly ValueUpdate[],
    regexps: readonly RegExpSource[] = [],
  ): void {
    for (const item of regexps) {
      const key = `${item.flags}/${item.source}`;
      if (this.#regexps.size >= MAX_REGEXPS) break;
      if (!this.#regexps.has(key)) this.#regexps.set(key, item);
    }
    this.#invocations.push(...invocations);
    for (const { position, value } of updates) {
      const outcome = this.#outcomes.get(position);
      if (outcome === undefined || this.#madeBy.get(position) !== process.generation) continue;
      if (outcome.kind === "returned" || outcome.kind === "threw") this.#outcomes.set(position, { ...outcome, value });
    }
  }

  // Kills the process and waits for its exit, because on Windows a running process keeps its
  // files locked, and the next process for this side must not overlap it.
  async #lose(process: SideProcess): Promise<void> {
    if (this.#process === process) this.#process = undefined;
    await process.stop();
  }

  #read<T>(process: SideProcess, read: () => T): T {
    try {
      return read();
    } catch (error) {
      if (error instanceof ProtocolError) throw this.#failed(process, error.message);
      throw error;
    }
  }

  #failed(process: SideProcess | undefined, reason: string): CheckError {
    const line = process?.lastStderrLine ?? "";
    const tail = line === "" ? "no stderr output" : `last stderr line: ${line}`;
    return new CheckError("worker-failed", `The ${this.#options.side} side's Side_Process failed: ${reason}; ${tail}`);
  }
}

function crashed(exit: ExitInfo, heapOverflow: boolean): CallOutcome {
  return {
    kind: "crashed",
    ...(exit.code === null ? {} : { exitCode: exit.code }),
    ...(exit.signal === null ? {} : { signal: exit.signal }),
    ...(heapOverflow ? { heapOverflow: true } : {}),
  };
}

function exitText(exit: ExitInfo): string {
  if (exit.signal !== null) return `the signal ${exit.signal}`;
  return exit.code === null ? "no exit code" : `the exit code ${exit.code}`;
}

function envText(env: LiveEnv): string {
  return `Node ${env.node}, ${env.locale}, ${env.timeZone}`;
}

function errorLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

// ---------------------------------------------------------------------------------------------
// The entry point

async function setUp(options: SideOptions): Promise<Setup> {
  const { side, folder, limits } = options;
  const execPath = options.nodePath ?? process.execPath;
  let version: string;
  try {
    version = execPath === process.execPath ? process.versions.node : await nodeVersion(execPath);
  } catch (error) {
    throw new CheckError("worker-failed", `The ${side} side could not run ${execPath} --version: ${errorLine(error)}`);
  }
  const flag = permissionFlag(version);
  if (flag === undefined) {
    throw new CheckError("worker-failed", `The ${side} side needs Node 22.12 or later, and ${execPath} is ${version}`);
  }
  let shared: SharedReads;
  let cwd: string;
  let dependencies: string;
  try {
    sharedReads ??= findSharedReads();
    shared = await sharedReads;
    // The Installer puts every side folder directly in the Work_Folder, next to the shared
    // dependency folder.
    [cwd, dependencies] = await Promise.all([realpath(folder.folder), realpath(join(dirname(folder.folder), "node_modules"))]);
  } catch (error) {
    // A later check may have built the checker or core by then, so a failure is not cached.
    sharedReads = undefined;
    throw new CheckError("worker-failed", `The ${side} side could not build its read list: ${errorLine(error)}`);
  }
  const reads = [...new Set([cwd, dependencies, ...shared.folders])];
  const execArgv = [
    `--max-old-space-size=${limits.memoryMb}`,
    "--disallow-code-generation-from-strings",
    flag,
    ...reads.map((path) => `--allow-fs-read=${path}`),
    `--require=${shared.guardFile}`,
  ];
  return { execPath, execArgv, workerFile: shared.workerFile, corePath: shared.corePath, cwd };
}

export async function runSide(options: SideOptions, plan: CallPlan): Promise<SideRun> {
  const runner = new SideRunner(options, await setUp(options));
  try {
    const started = await runner.start();
    if (started.kind === "load-failed") return started;
    await runner.run(plan.positions);
    await runner.finish();
    return runner.result();
  } finally {
    await runner.stop();
  }
}
