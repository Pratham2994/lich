// The Worker. It runs inside each Side_Process, loads one package, runs the calls the parent
// sends and answers with Tagged_Values. It is CommonJS so the package loads with a plain
// `require`, the way most apps load it, and so the Network_Guard from --require is already in place (network blocked by a guard).
import fs = require("node:fs");
import nodeModule = require("node:module");
import nodePath = require("node:path");
import nodeUrl = require("node:url");
import nodeUtil = require("node:util");
import guard = require("./guard.cjs");
import type * as Core from "@lich/core";
import type {
  EncodeResult,
  PendingHandle,
  SoulCall,
  SoulDocument,
  TaggedValue,
  TFunction,
  TIterator,
  TObjectEntry,
  TPromise,
} from "@lich/core";
import type {
  CallOutcome,
  Invocation,
  LiveEnv,
  LoadMessage,
  OutcomeParts,
  ParentMessage,
  RebuildMessage,
  RegExpSource,
  Restriction,
  ResumeMessage,
  RunMessage,
  ValueUpdate,
  WorkerMessage,
} from "./protocol.js";

type CoreModule = typeof Core;
type AnyFunction = (...args: unknown[]) => unknown;
type Parts = { -readonly [K in keyof OutcomeParts]: OutcomeParts[K] };

// ---------------------------------------------------------------------------------------------
// Taken before the package loads, so a package that changes these globals cannot change how the
// Worker reads its values or reports its environment.

const isProxy = nodeUtil.types.isProxy;
const isMap = nodeUtil.types.isMap;
const isSet = nodeUtil.types.isSet;
const bufferPrototype = Buffer.prototype as object;
const evalErrorPrototype = EvalError.prototype as object;
function builtin(proto: object, key: string): AnyFunction {
  const fn: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value;
  if (typeof fn !== "function") throw new Error(`the built-in ${key} is missing`);
  return fn as AnyFunction;
}

const mapForEach = builtin(Map.prototype, "forEach");
const mapClear = builtin(Map.prototype, "clear");
const mapSet = builtin(Map.prototype, "set");
const setForEach = builtin(Set.prototype, "forEach");
const setClear = builtin(Set.prototype, "clear");
const setAdd = builtin(Set.prototype, "add");
const promiseThen = builtin(Promise.prototype, "then");
const now = performance.now.bind(performance);
// A package that fakes the timers must not stop the Worker's own waits.
const setTimer = setTimeout;
const clearTimer = clearTimeout;
const setTurn = setImmediate;

const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
const liveEnv: LiveEnv = { node: process.versions.node, locale, timeZone };

// `Symbol.match` and the like, keyed by the name a soul writes for them, such as "Symbol.match".
// The description of a well-known symbol is that same name, so this also reads entry keys.
const wellKnownSymbols: ReadonlyMap<string, symbol> = new Map(
  Reflect.ownKeys(Symbol).flatMap((key) => {
    const value: unknown = Object.getOwnPropertyDescriptor(Symbol, key)?.value;
    return typeof key === "string" && typeof value === "symbol" ? [[`Symbol.${key}`, value] as const] : [];
  }),
);

// The codes Node gives when a package has no CommonJS entry that `require` can load.
const ESM_ONLY_CODES: ReadonlySet<unknown> = new Set([
  "ERR_REQUIRE_ESM",
  "ERR_REQUIRE_ASYNC_MODULE",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
]);

// The conditions an app's `import` of the package matches in Node.
const IMPORT_CONDITIONS: ReadonlySet<string> = new Set(["node", "import", "default"]);

// What `encode` writes for a Proxy. Its members are never read, because every read would run a trap.
const proxyMarker = (): TaggedValue => ({ t: "unsupported", v: "Proxy" });

// A Callback_Id that callbackIdFor gives to a function the package made. It holds a NUL, so no
// recorded Callback_Id can be the same, and `numberFreshCallbacks` replaces it after each encode.
const FRESH_CALLBACK = "\u0000fresh";

// ---------------------------------------------------------------------------------------------
// State of this Side_Process

let core!: CoreModule;

interface Session {
  readonly soul: SoulDocument;
  readonly moduleValue: unknown;
  // Each package sub-path the soul's calls name (bug 19), as loaded on this side. A sub-path that
  // failed to load holds its error, which each call on it then throws, so the call reads as a
  // difference instead of stopping the whole side.
  readonly subpaths: ReadonlyMap<string, { readonly value: unknown } | { readonly error: unknown }>;
  readonly perCallMs: number; // bounds the wait for settlements before a call
  // The recorded `callback` calls of each Callback_Id in Call_Position order, for the replay.
  readonly callbacks: ReadonlyMap<string, readonly SoulCall[]>;
  // The same calls grouped by their `duringCall`, for a State_Rebuild.
  readonly callbacksDuring: ReadonlyMap<number, ReadonlyMap<string, readonly SoulCall[]>>;
}

let session: Session | undefined;
let loadStarted = false;
let dying = false;

// Each kept live object by Instance_Id, and the first Instance_Id of each kept object for encode.
const instances = new Map<string, object>();
const liveIds = new WeakMap<object, string>();

// Each Callback_Stand_In mapped to its recorded Callback_Id, for encode.
const standInIds = new WeakMap<object, string>();
// One Callback_Stand_In per Callback_Id for the life of the process, so a function the app passed
// twice keeps one identity, as it had in the app.
const callbackStandIns = new Map<string, AnyFunction>();

// Started: the number of Soul_Calls this process has started, the `at` of a settlement now.
let started = 0;
// The Call_Position of the call running now, and of the last one started, for an invocation's `during`.
let running: number | undefined;
let lastStarted: number | undefined;

// A State_Rebuild runs from the first `rebuild` message until `resume`. A `run` before or a
// `resume` ends the chance of one, since a rebuild only fits a fresh process.
let rebuilding = false;
let rebuildClosed = false;

// Live invocations per Callback_Id in the replay, and per Rebuild_Call position in a State_Rebuild.
const invocationCounts = new Map<string, number>();
const rebuildCounts = new Map<number, Map<string, number>>();
// Logged invocations since the last reply.
let invocations: Invocation[] = [];

// ---------------------------------------------------------------------------------------------
// Small readers. None of them runs package code: a Proxy is checked first, and only own data
// properties are read.

class BrokenMessage extends Error {
  override readonly name = "BrokenMessage";
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A module namespace throws for a binding that is not initialised yet, so the read is guarded.
function ownDescriptor(holder: object, key: string | symbol): PropertyDescriptor | undefined {
  try {
    return Object.getOwnPropertyDescriptor(holder, key);
  } catch {
    return undefined;
  }
}

function ownData(holder: object, key: string): unknown {
  const desc = ownDescriptor(holder, key);
  return desc !== undefined && "value" in desc ? desc.value : undefined;
}

function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ").trim();
}

function firstLine(text: string): string {
  return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

// For an error message in a reply or on stderr. A thrown value need not be an Error.
function describe(value: unknown): string {
  if (isObjectLike(value)) {
    if (isProxy(value)) return "a Proxy was thrown";
    const message = ownData(value, "message");
    if (typeof message === "string") return firstLine(message);
    return "a value that is not an Error was thrown";
  }
  return firstLine(String(value));
}

function inheritsFrom(value: object, target: object): boolean {
  for (let p = Object.getPrototypeOf(value) as object | null; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    if (p === target) return true;
    // The next read would run the Proxy's getPrototypeOf trap.
    if (isProxy(p)) return false;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Exits. The reason goes to stderr first, because the parent names its last line in `worker-failed`.

function die(code: 70 | 71, reason: string): void {
  if (dying) return;
  dying = true;
  process.stderr.write(`${oneLine(reason)}\n`, () => process.exit(code));
}

process.on("uncaughtException", (error: unknown) => {
  die(70, `uncaught exception from the package: ${describe(error)}`);
});
process.on("unhandledRejection", (reason: unknown) => {
  die(70, `unhandled rejection from the package: ${describe(reason)}`);
});

// ---------------------------------------------------------------------------------------------
// The IPC channel. Package code must not reach it, or a revival could send the parent a forged
// reply that claims every call matched.

type ChannelWrite = (message: WorkerMessage & { readonly t: string }, handle: undefined, options: object, callback: (error: Error | null) => void) => unknown;

let channelWrite: ChannelWrite | undefined;

// `process.send` only checks `process.connected` and then calls `process._send`, which writes
// through Node's own closure over the pipe. So the Worker keeps `_send` and removes both, since
// either one alone is enough to forge a reply. The raw pipe handle under a symbol goes too.
//
// Node drops every incoming message while `process.channel` is falsy, and its disconnect path
// asserts it is set. So the Control object, whose `fd`, `ref` and `unref` would give the package a
// way in, is swapped for an inert stand-in that holds only the empty pending-message list Node reads.
function closeChannelToPackage(): void {
  const write: unknown = Reflect.get(process, "_send");
  const control: unknown = process.channel;
  if (typeof write !== "function" || typeof process.send !== "function" || !isObjectLike(control)) {
    throw new Error("the Worker has no IPC channel");
  }
  const pendingKey = Object.getOwnPropertySymbols(control).find((key) => key.description === "kPendingMessages");
  const handleKey = Object.getOwnPropertySymbols(process).find((key) => key.description === "kChannelHandle");
  if (pendingKey === undefined) throw new Error("this Node version keeps the IPC channel in a form the Worker does not know");
  channelWrite = write.bind(process) as ChannelWrite;
  const standIn: object = Object.freeze(Object.assign(Object.create(null) as object, { [pendingKey]: Object.freeze([]) }));
  Reflect.deleteProperty(process, "send");
  Reflect.deleteProperty(process, "_send");
  Reflect.deleteProperty(process, "_channel");
  if (handleKey !== undefined) Reflect.deleteProperty(process, handleKey);
  // Writable, because Node sets it to null when the channel closes.
  Object.defineProperty(process, "channel", { value: standIn, writable: true, enumerable: true, configurable: true });
}

// The Reply_Token of this Side_Process. Set once in `start`, before any package code loads, and
// held only here, so the package cannot read it.
let replyToken: string | undefined;

function send(message: WorkerMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    const write = channelWrite;
    // The same check `process.send` makes before it writes.
    if (write === undefined || replyToken === undefined || !process.connected) {
      reject(new Error("the Worker's IPC channel is closed"));
      return;
    }
    // The callback fires once the message is written, so a `running` message is out before a
    // call that blocks the event loop starts.
    write({ ...message, t: replyToken }, undefined, { swallowErrors: false }, (error: Error | null) => {
      if (error === null) resolve();
      else reject(error);
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Parent messages

function readMessage(raw: unknown): ParentMessage {
  if (!isRecord(raw) || typeof raw.op !== "string") throw new BrokenMessage("the message has no op");
  switch (raw.op) {
    case "load": {
      if (loadStarted) throw new BrokenMessage("a second load message");
      const { packageName, soul, perCallMs } = raw;
      if (typeof packageName !== "string" || packageName === "") throw new BrokenMessage("load has no packageName");
      if (!isRecord(soul) || !Array.isArray(soul.calls) || !isRecord(soul.valueTable)) {
        throw new BrokenMessage("load has no soul with calls and a valueTable");
      }
      if (typeof perCallMs !== "number" || !Number.isSafeInteger(perCallMs) || perCallMs < 1) {
        throw new BrokenMessage("load has no perCallMs of 1 or more");
      }
      return raw as unknown as LoadMessage;
    }
    case "run":
    case "rebuild": {
      const op = raw.op;
      if (session === undefined) throw new BrokenMessage(`${op} before the package loaded`);
      if (op === "run" && rebuilding) throw new BrokenMessage("run during a State_Rebuild, before resume");
      if (op === "rebuild" && rebuildClosed) throw new BrokenMessage("rebuild after a run or a resume");
      const count = session.soul.calls.length;
      const { positions, single } = raw;
      if (typeof single !== "boolean") throw new BrokenMessage(`${op} has no single flag`);
      const valid =
        Array.isArray(positions) &&
        positions.every((p) => typeof p === "number" && Number.isSafeInteger(p) && p >= 0 && p < count);
      if (!valid) throw new BrokenMessage(`${op} has a position that is not a Call_Position of the soul`);
      if (single && positions.length !== 1) throw new BrokenMessage(`${op} with single set holds more than one position`);
      return raw as unknown as RunMessage | RebuildMessage;
    }
    case "resume": {
      if (session === undefined) throw new BrokenMessage("resume before the package loaded");
      const { next, callbackCounts } = raw;
      const count = session.soul.calls.length;
      if (typeof next !== "number" || !Number.isSafeInteger(next) || next < 0 || next > count) {
        throw new BrokenMessage("resume has no next of 0 to the call count");
      }
      const counts = isRecord(callbackCounts) ? Object.values(callbackCounts) : undefined;
      if (counts === undefined || !counts.every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) {
        throw new BrokenMessage("resume has no callbackCounts of whole numbers");
      }
      return raw as unknown as ResumeMessage;
    }
    case "finish":
      if (session === undefined) throw new BrokenMessage("finish before the package loaded");
      return { op: "finish" };
    default:
      throw new BrokenMessage(`unknown op ${JSON.stringify(raw.op)}`);
  }
}

async function handle(raw: unknown): Promise<void> {
  const message = readMessage(raw);
  switch (message.op) {
    case "load":
      await load(message);
      return;
    case "run":
    case "rebuild":
      await run(message);
      return;
    case "resume":
      resume(message);
      return;
    case "finish":
      await finish();
      return;
  }
}

// ---------------------------------------------------------------------------------------------
// Loading the package

// The RegExps the package built, kept in first-seen order. `newRegExps` hands out the ones not
// yet sent. The cap stops a package that builds a new RegExp on every call.
const MAX_REGEXPS = 1000;
const seenRegExps = new Map<string, RegExpSource>();
let sentRegExps = 0;
let collecting = false;

function noteRegExp(args: readonly unknown[]): void {
  if (seenRegExps.size >= MAX_REGEXPS) return;
  try {
    // Built by the original constructor, so a RegExp or a pattern string reads the same way.
    const made = new OriginalRegExp(args[0] as string, args[1] as string | undefined);
    const key = `${made.flags}/${made.source}`;
    if (!seenRegExps.has(key)) seenRegExps.set(key, { source: made.source, flags: made.flags });
  } catch {
    // The call itself throws the same error, which the package sees.
  }
}

const OriginalRegExp = RegExp;

function installRegExpCollector(): void {
  Object.defineProperty(globalThis, "RegExp", {
    value: new Proxy(OriginalRegExp, {
      construct(target, args: [string | RegExp, string?], newTarget: new (...args: never) => object) {
        noteRegExp(args);
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg: unknown, args: [string | RegExp, string?]) {
        noteRegExp(args);
        return Reflect.apply(target, thisArg, args) as unknown;
      },
    }),
    writable: true,
    configurable: true,
    enumerable: false,
  });
  collecting = true;
}

function newRegExps(): { regexps?: RegExpSource[] } {
  if (!collecting) return {};
  const fresh = [...seenRegExps.values()].slice(sentRegExps);
  sentRegExps = seenRegExps.size;
  return { regexps: fresh };
}

async function load(message: LoadMessage): Promise<void> {
  loadStarted = true;
  if (message.collectRegExps === true) installRegExpCollector();
  let moduleValue: unknown;
  // A soul whose calls all name a sub-path never needs the package's root module.
  const needsRoot = message.soul.calls.length === 0 || message.soul.calls.some((call) => call.subpath === undefined);
  try {
    if (needsRoot) moduleValue = await loadPackage(message.packageName);
  } catch (error) {
    await send({ op: "load-failed", error: describe(error) });
    return;
  }
  const subpaths = new Map<string, { readonly value: unknown } | { readonly error: unknown }>();
  for (const call of message.soul.calls) {
    if (call.subpath === undefined || subpaths.has(call.subpath)) continue;
    try {
      subpaths.set(call.subpath, { value: await loadSubpath(message.packageName, call.subpath) });
    } catch (error) {
      subpaths.set(call.subpath, { error });
    }
  }
  const { callbacks, callbacksDuring } = recordedCallbacks(message.soul);
  session = { soul: message.soul, moduleValue, subpaths, perCallMs: message.perCallMs, callbacks, callbacksDuring };
  await send({ op: "ready", env: liveEnv });
}

function recordedCallbacks(soul: SoulDocument): Pick<Session, "callbacks" | "callbacksDuring"> {
  const callbacks = new Map<string, SoulCall[]>();
  const callbacksDuring = new Map<number, Map<string, SoulCall[]>>();
  const add = <K extends string | number>(map: Map<K, SoulCall[]>, key: K, call: SoulCall): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [call]);
    else list.push(call);
  };
  for (const call of soul.calls) {
    if (call.kind !== "callback" || call.callbackId === undefined) continue;
    add(callbacks, call.callbackId, call);
    if (call.duringCall === undefined) continue;
    let byId = callbacksDuring.get(call.duringCall);
    if (byId === undefined) {
      byId = new Map();
      callbacksDuring.set(call.duringCall, byId);
    }
    add(byId, call.callbackId, call);
  }
  return { callbacks, callbacksDuring };
}

async function loadPackage(name: string): Promise<unknown> {
  // The cwd is the side's folder, so the lookup starts in its node_modules, as an app's would.
  // The file need not exist: createRequire only takes its folder.
  const load = nodeModule.createRequire(nodePath.join(process.cwd(), "index.cjs"));
  try {
    return load(name) as unknown;
  } catch (error) {
    const code = isObjectLike(error) && !isProxy(error) ? ownData(error, "code") : undefined;
    if (!ESM_ONLY_CODES.has(code)) throw error;
  }
  const file = importEntry(load, name);
  return (await import(nodeUrl.pathToFileURL(file).href)) as unknown;
}

// Loads `<name>/<subpath>` the way the app did: `require` first, then the `exports` map for an
// ESM-only module.
async function loadSubpath(name: string, subpath: string): Promise<unknown> {
  const load = nodeModule.createRequire(nodePath.join(process.cwd(), "index.cjs"));
  const request = `${name}/${subpath}`;
  try {
    return load(request) as unknown;
  } catch (error) {
    const code = isObjectLike(error) && !isProxy(error) ? ownData(error, "code") : undefined;
    if (!ESM_ONLY_CODES.has(code)) throw error;
  }
  const folder = packageFolder(load, name);
  const text = fs.readFileSync(nodePath.join(folder, "package.json"), "utf8").replace(/^\uFEFF/, "");
  const manifest: unknown = JSON.parse(text);
  const exportsField = isRecord(manifest) ? manifest.exports : undefined;
  const mapped = isRecord(exportsField) && Object.hasOwn(exportsField, `./${subpath}`) ? conditionTarget(exportsField[`./${subpath}`]) : undefined;
  if (isRecord(exportsField) && mapped === undefined) throw new Error(`The package ${name} does not export ${request}`);
  const base = nodePath.resolve(folder, mapped ?? subpath);
  const candidates = [base, `${base}.js`, `${base}.mjs`, nodePath.join(base, "index.js"), nodePath.join(base, "index.mjs")];
  const file = candidates.find(isFile) ?? base;
  return (await import(nodeUrl.pathToFileURL(file).href)) as unknown;
}

// The module a call's Export_Path starts from: the package's root, or the sub-path it names.
function moduleOf(call: SoulCall, current: Session): unknown {
  if (call.subpath === undefined) return current.moduleValue;
  const loaded = current.subpaths.get(call.subpath);
  if (loaded === undefined) throw new Error(`The sub-path ${call.subpath} was not loaded`);
  if ("error" in loaded) throw loaded.error;
  return loaded.value;
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    // Missing, or outside the read list, which the permission model reports as an error too.
    return false;
  }
}

function packageFolder(load: NodeJS.Require, name: string): string {
  for (const dir of load.resolve.paths(name) ?? []) {
    const folder = nodePath.join(dir, name);
    if (isFile(nodePath.join(folder, "package.json"))) return folder;
  }
  throw new Error(`Cannot find the package ${name}`);
}

// The first target that the import conditions reach, in the key order of the exports map.
function conditionTarget(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  if (Array.isArray(target)) {
    for (const item of target) {
      const found = conditionTarget(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (isRecord(target)) {
    for (const [key, value] of Object.entries(target)) {
      if (!IMPORT_CONDITIONS.has(key)) continue;
      const found = conditionTarget(value);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function rootExport(exportsField: unknown): string | undefined {
  if (isRecord(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."))) {
    return Object.hasOwn(exportsField, ".") ? conditionTarget(exportsField["."]) : undefined;
  }
  return conditionTarget(exportsField);
}

// Resolves the root export the way Node's `import` would, for a package that `require` cannot load.
function importEntry(load: NodeJS.Require, name: string): string {
  const folder = packageFolder(load, name);
  // Node's own loader accepts a package.json that starts with a byte order mark, so this does too.
  const text = fs.readFileSync(nodePath.join(folder, "package.json"), "utf8").replace(/^\uFEFF/, "");
  const manifest: unknown = JSON.parse(text);
  const fields = isRecord(manifest) ? manifest : {};
  if (fields.exports !== undefined && fields.exports !== null) {
    const target = rootExport(fields.exports);
    if (target === undefined) throw new Error(`The package ${name} has no root export for import`);
    return nodePath.resolve(folder, target);
  }
  const main = [fields.module, fields.main].find((field): field is string => typeof field === "string" && field !== "");
  const base = nodePath.resolve(folder, main ?? "index.js");
  // `main` may leave out the extension or name a folder, as the CommonJS lookup allows.
  const candidates = [base, `${base}.js`, `${base}.mjs`, nodePath.join(base, "index.js"), nodePath.join(base, "index.mjs")];
  return candidates.find(isFile) ?? base;
}

// ---------------------------------------------------------------------------------------------
// Walking a Tagged_Value and a value side by side

interface Child {
  readonly node: TaggedValue;
  readonly value: unknown;
  // Writes a substitute into the slot. The result walk never calls it.
  readonly place: (value: unknown) => void;
}

interface Children {
  readonly children: readonly Child[];
  // Runs after every child is placed, so a Map or Set is rebuilt once with its new entries.
  readonly finish?: () => void;
}

type KeysFor = (entries: readonly TObjectEntry[], holder: object) => readonly (string | symbol | undefined)[];

// A tableRef stands for its Value_Table entry. The step count stops a table that leads back to itself.
function follow(node: TaggedValue): TaggedValue | undefined {
  const table = session?.soul.valueTable ?? {};
  let out = node;
  for (let steps = 0; out.t === "tableRef"; steps++) {
    if (steps > Object.keys(table).length || !Object.hasOwn(table, out.key)) return undefined;
    const next = table[out.key];
    if (next === undefined) return undefined;
    out = next;
  }
  return out;
}

function instanceIdOf(node: TaggedValue): string | undefined {
  return "instanceId" in node && typeof node.instanceId === "string" ? node.instanceId : undefined;
}

// The property key of an entry in a live value. A unique symbol is made fresh in each process, so
// it cannot be named and its entry is skipped.
function entryKey(keyNode: TaggedValue): string | symbol | undefined {
  const key = follow(keyNode);
  if (key?.t === "string") return key.v;
  if (key?.t === "symbol" && key.description !== undefined) {
    if (key.kind === "registered") return Symbol.for(key.description);
    if (key.kind === "well-known") return wellKnownSymbols.get(key.description);
  }
  return undefined;
}

const liveKeys: KeysFor = (entries) => entries.map((entry) => entryKey(entry.key));

// `decode` defines the entries in order and adds no symbol key of its own, so the k-th symbol
// entry is the k-th own symbol of the decoded object. That also finds a unique symbol.
const decodedKeys: KeysFor = (entries, holder) => {
  const symbols = Object.getOwnPropertySymbols(holder);
  let next = 0;
  return entries.map((entry) => {
    const key = follow(entry.key);
    if (key?.t === "string") return key.v;
    if (key?.t === "symbol") return symbols[next++];
    return undefined;
  });
};

function propertyChild(holder: object, key: string | symbol, node: TaggedValue, out: Child[]): void {
  const desc = ownDescriptor(holder, key);
  if (desc === undefined || !("value" in desc)) return;
  out.push({
    node,
    value: desc.value,
    place: (value) => {
      Object.defineProperty(holder, key, { value });
    },
  });
}

function entryChildren(entries: readonly TObjectEntry[] | undefined, holder: object, keysFor: KeysFor, out: Child[]): void {
  if (entries === undefined) return;
  const keys = keysFor(entries, holder);
  entries.forEach((entry, i) => {
    const key = keys[i];
    if (entry.value !== undefined && key !== undefined) propertyChild(holder, key, entry.value, out);
  });
}

// The parts of `holder` that sit where the node's child Tagged_Values sit. A promise or an
// iterator has no parts yet: its contents are walked when it settles or yields.
function childrenOf(node: TaggedValue, holder: object, keysFor: KeysFor): Children {
  const children: Child[] = [];
  switch (node.t) {
    case "array":
      if (!Array.isArray(holder)) break;
      node.v.forEach((item, i) => {
        if (!("hole" in item)) propertyChild(holder, String(i), item, children);
      });
      entryChildren(node.props, holder, keysFor, children);
      break;
    case "object":
      entryChildren(node.v, holder, keysFor, children);
      break;
    case "class":
      entryChildren(node.own, holder, keysFor, children);
      break;
    case "error": {
      if (node.code !== undefined) propertyChild(holder, "code", node.code, children);
      if (node.cause !== undefined) propertyChild(holder, "cause", node.cause, children);
      const list = ownData(holder, "errors");
      if (node.errors !== undefined && Array.isArray(list) && !isProxy(list)) {
        node.errors.forEach((item, i) => propertyChild(list, String(i), item, children));
      }
      entryChildren(node.own, holder, keysFor, children);
      break;
    }
    case "map": {
      if (!isMap(holder)) break;
      const pairs: [unknown, unknown][] = [];
      Reflect.apply(mapForEach, holder, [(value: unknown, key: unknown) => { pairs.push([key, value]); }]);
      let changed = false;
      node.v.forEach(([keyNode, valueNode], i) => {
        const pair = pairs[i];
        if (pair === undefined) return;
        children.push(
          { node: keyNode, value: pair[0], place: (value) => { pair[0] = value; changed = true; } },
          { node: valueNode, value: pair[1], place: (value) => { pair[1] = value; changed = true; } },
        );
      });
      const finish = (): void => {
        if (!changed) return;
        Reflect.apply(mapClear, holder, []);
        for (const [key, value] of pairs) Reflect.apply(mapSet, holder, [key, value]);
      };
      return { children, finish };
    }
    case "set": {
      if (!isSet(holder)) break;
      const items: unknown[] = [];
      Reflect.apply(setForEach, holder, [(item: unknown) => { items.push(item); }]);
      let changed = false;
      node.v.forEach((itemNode, i) => {
        if (i >= items.length) return;
        children.push({ node: itemNode, value: items[i], place: (value) => { items[i] = value; changed = true; } });
      });
      const finish = (): void => {
        if (!changed) return;
        Reflect.apply(setClear, holder, []);
        for (const item of items) Reflect.apply(setAdd, holder, [item]);
      };
      return { children, finish };
    }
    default:
      break;
  }
  return { children };
}

// The live value that stands in place of a decoded part, or undefined to keep the decoded part.
// A kept object wins over a Callback_Stand_In, because a function the package made and the app
// passed back must reach the package as that same function.
function liveFor(node: TaggedValue): { readonly value: unknown } | undefined {
  const id = instanceIdOf(node);
  if (id !== undefined && instances.has(id)) return { value: instances.get(id) };
  if (node.t === "function") return { value: standInFor(node) };
  return undefined;
}

type WalkTask = { readonly node: TaggedValue; readonly value: unknown; readonly place: (value: unknown) => void } | (() => void);

// Puts each kept live object in place of the decoded part that carries its Instance_Id. Keyed by
// the decoded object, so every place that shares it through a `ref` gets the same substitute.
function substitute(tagged: TaggedValue, decoded: unknown): unknown {
  let out = decoded;
  const substitutes = new Map<object, unknown>();
  const walked = new Set<object>();
  const stack: WalkTask[] = [{ node: tagged, value: decoded, place: (value) => { out = value; } }];
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    if (typeof task === "function") {
      task();
      continue;
    }
    const { value, place } = task;
    const node = follow(task.node);
    if (node === undefined || !isObjectLike(value)) continue;
    if (substitutes.has(value)) {
      place(substitutes.get(value));
      continue;
    }
    const live = liveFor(node);
    if (live !== undefined) {
      substitutes.set(value, live.value);
      place(live.value);
      continue;
    }
    if (walked.has(value)) continue;
    walked.add(value);
    const { children, finish } = childrenOf(node, value, decodedKeys);
    if (finish !== undefined) stack.push(finish);
    // Pushed in reverse so they pop in document order, which places a shared part before its refs.
    for (const child of children.toReversed()) stack.push(child);
  }
  return out;
}

// The recorded promise or iterator at the place of each live one, so its settlement can be
// awaited and its yields pulled the recorded way.
type Counterparts = Map<object, TPromise | TIterator>;

// Keeps each live object found where the recorded value carries an Instance_Id. An Instance_Id
// already held keeps its first object, so a revival that gives back a different object at that
// place encodes without the id and shows as a difference.
function keep(recorded: TaggedValue | undefined, live: unknown, counterparts?: Counterparts): void {
  if (recorded === undefined) return;
  const stack: { node: TaggedValue; value: unknown }[] = [{ node: recorded, value: live }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const node = follow(item.node);
    const value = item.value;
    if (node === undefined || !isObjectLike(value)) continue;
    const id = instanceIdOf(node);
    if (id !== undefined && !instances.has(id)) {
      instances.set(id, value);
      if (!liveIds.has(value)) liveIds.set(value, id);
    }
    if ((node.t === "promise" || node.t === "iterator") && counterparts !== undefined && !counterparts.has(value)) {
      counterparts.set(value, node);
    }
    if (node.t === "ref" || isProxy(value)) continue;
    for (const child of childrenOf(node, value, liveKeys).children) stack.push(child);
  }
}

// ---------------------------------------------------------------------------------------------
// Encoding live values

// Gives each function the package made `cb0`, `cb1` and so on in document order, skipping every
// Callback_Id the value already holds. That is what `encode` does by default with an empty
// `idPrefix`, so such a function gets the same id on both sides and in a soul recorded with the defaults.
function numberFreshCallbacks(root: TaggedValue): void {
  const fresh: { callbackId: string }[] = [];
  const held = new Set<string>();
  const stack: unknown[] = [root];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (typeof item !== "object" || item === null) continue;
    const fields = item as Record<string, unknown>;
    if (fields.t === "function" && typeof fields.callbackId === "string") {
      if (fields.callbackId === FRESH_CALLBACK) fresh.push(fields as { callbackId: string });
      else held.add(fields.callbackId);
    }
    const values = Object.values(fields);
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
  }
  let next = 0;
  for (const fn of fresh) {
    let id: string;
    do {
      id = `cb${next}`;
      next += 1;
    } while (held.has(id));
    fn.callbackId = id;
  }
}

function encodeLive(value: unknown): EncodeResult {
  const encoded = core.encode(value, {
    instanceIdFor: (obj) => liveIds.get(obj),
    callbackIdFor: (fn) => standInIds.get(fn) ?? FRESH_CALLBACK,
    isProxy,
    bufferPrototype,
  });
  numberFreshCallbacks(encoded.value);
  return encoded;
}

// ---------------------------------------------------------------------------------------------
// Instance_State

// The member values as read, before they are encoded. A missing member or an accessor reads as
// undefined. The members of a Proxy are not read at all.
interface RawState {
  readonly proxy: boolean;
  readonly values: readonly (readonly [string, unknown])[];
}

function readState(members: Readonly<Record<string, TaggedValue>>, target: object): RawState {
  const proxy = isProxy(target);
  const values = Object.keys(members).map((member) => [member, proxy ? undefined : ownData(target, member)] as const);
  return { proxy, values };
}

function encodeState(raw: RawState): Record<string, TaggedValue> {
  const out: Record<string, TaggedValue> = {};
  for (const [member, value] of raw.values) {
    const tagged = raw.proxy ? proxyMarker() : encodeLive(value).value;
    // A data property, so a member named `__proto__` cannot reach the prototype setter.
    Object.defineProperty(out, member, { value: tagged, writable: true, enumerable: true, configurable: true });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Sandbox_Block

// Node writes Windows paths in permission errors in the long form, which a reader does not expect.
function plainPath(resource: string): string {
  if (resource.startsWith("\\\\?\\UNC\\")) return `\\\\${resource.slice(8)}`;
  if (resource.startsWith("\\\\?\\")) return resource.slice(4);
  return resource;
}

function classifyBlock(thrown: unknown): { readonly restriction: Restriction; readonly detail: string } | undefined {
  if (!isObjectLike(thrown) || isProxy(thrown)) return undefined;
  const code = ownData(thrown, "code");
  const message = ownData(thrown, "message");
  const text = typeof message === "string" ? message : "";
  if (code === "ERR_ACCESS_DENIED") {
    const permission = ownData(thrown, "permission");
    const resource = ownData(thrown, "resource");
    const restriction: Restriction =
      permission === "FileSystemRead" || permission === "FileSystemWrite" ? "file-access" : "process";
    const name = typeof permission === "string" && permission !== "" ? permission : code;
    const where = typeof resource === "string" && resource !== "" ? ` ${plainPath(resource)}` : "";
    return { restriction, detail: oneLine(`${name}${where}`) };
  }
  if (code === "ERR_DLOPEN_DISABLED") return { restriction: "process", detail: oneLine(text || code) };
  // The guard's message already says "network blocked by a guard". The fallback keeps that wording
  // for an error that lost its message.
  if (code === "ERR_LICH_NETWORK_BLOCKED") {
    return { restriction: "network", detail: oneLine(text || "network blocked by a guard") };
  }
  if (inheritsFrom(thrown, evalErrorPrototype) && /code generation from strings disallowed/i.test(text)) {
    return { restriction: "code-generation", detail: oneLine(text) };
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Running calls

// What a call needs before it starts. Decoding happens here, outside the measured time.
type Prepared =
  | { readonly kind: "missing-instance"; readonly call: SoulCall }
  | {
      readonly kind: "ready";
      readonly call: SoulCall;
      readonly target: object | undefined; // the live object of a method, get or set on an instance
      readonly key: string | symbol | undefined; // its member
      readonly args: readonly unknown[];
    };

// One call's outcome, with the live value and the encode's pending handles for its promises and iterators.
interface RanCall {
  readonly outcome: CallOutcome;
  readonly live?: unknown;
  readonly pending: readonly PendingHandle[];
  readonly counterparts?: Counterparts;
}

// A `member` of the form `Symbol.<name>` names that well-known symbol, such as `Symbol.match`.
function memberKey(member: string): string | symbol {
  return wellKnownSymbols.get(member) ?? member;
}

function prepare(position: number, current: Session): Prepared {
  const call = current.soul.calls[position];
  if (call === undefined) throw new BrokenMessage(`no call at Call_Position ${position}`);
  if (call.kind === "callback") throw new BrokenMessage(`call ${position} is a callback call, which is never sent`);
  const onInstance = call.kind === "method" || call.kind === "set" || (call.kind === "get" && call.instanceId !== undefined);
  let target: object | undefined;
  let key: string | symbol | undefined;
  if (onInstance) {
    if (call.instanceId === undefined || call.member === undefined) {
      throw new Error(`call ${position} names no instanceId and member`);
    }
    target = instances.get(call.instanceId);
    if (target === undefined) return { kind: "missing-instance", call };
    key = memberKey(call.member);
  } else if (call.exportPath === undefined) {
    throw new Error(`call ${position} names no exportPath`);
  }
  const checks = { isProxy, bufferPrototype };
  const args = call.args.map((arg) => substitute(arg, core.decode(arg, current.soul.valueTable, checks)));
  return { kind: "ready", call, target, key, args };
}

// A module value with no own `default` is its own default, as Node's `import x from` gives
// for a CommonJS module.
function exportTarget(moduleValue: unknown, exportPath: readonly string[]): { holder: unknown; value: unknown } {
  const skipDefault = exportPath[0] === "default" && !(isObjectLike(moduleValue) && Object.hasOwn(moduleValue, "default"));
  let holder: unknown = undefined;
  let value = moduleValue;
  for (const segment of skipDefault ? exportPath.slice(1) : exportPath) {
    holder = value;
    // A plain property read, so getters run and a missing holder throws, as in the app.
    value = (value as Record<string, unknown>)[segment];
  }
  return { holder, value };
}

function invoke(prepared: Extract<Prepared, { kind: "ready" }>, moduleValue: unknown): unknown {
  const { call, target, key, args } = prepared;
  const instance = target as Record<string | symbol, unknown>;
  switch (call.kind) {
    case "call": {
      const { holder, value } = exportTarget(moduleValue, call.exportPath ?? []);
      return Reflect.apply(value as AnyFunction, holder, args);
    }
    case "construct": {
      const { value } = exportTarget(moduleValue, call.exportPath ?? []);
      return Reflect.construct(value as AnyFunction, args) as unknown;
    }
    case "get":
      if (key === undefined) return exportTarget(moduleValue, call.exportPath ?? []).value;
      return instance[key];
    case "method":
      return Reflect.apply(instance[key as string | symbol] as AnyFunction, target, args);
    case "set":
      // Strict mode, so a failed assignment throws as it would in an ES module.
      instance[key as string | symbol] = args[0];
      return undefined;
    case "callback":
      throw new BrokenMessage("a callback call is never sent");
  }
}

// Every outcome carries the guard's attempts since the last call, so an attempt the package
// caught still shows.
function withAttempts(parts: Parts): Parts {
  const attempts = guard.takeAttempts();
  if (attempts.length > 0) parts.networkAttempts = attempts;
  return parts;
}

function execute(prepared: Prepared, current: Session): RanCall {
  if (prepared.kind === "missing-instance") {
    return { outcome: { kind: "not-run", reason: "missing-instance", ...withAttempts({}) }, pending: [] };
  }
  const { call, target } = prepared;
  const parts: Parts = {};
  // Instance_State is read only for a call on a kept live object, the only target a soul's
  // stateBefore and stateAfter describe.
  if (call.stateBefore !== undefined && target !== undefined) {
    parts.stateBefore = encodeState(readState(call.stateBefore, target));
  }
  let threw = false;
  let value: unknown;
  const start = now();
  try {
    value = invoke(prepared, moduleOf(call, current));
  } catch (error) {
    threw = true;
    value = error;
  }
  parts.ms = now() - start;
  const after = call.stateAfter !== undefined && target !== undefined ? readState(call.stateAfter, target) : undefined;
  withAttempts(parts);
  const block = threw ? classifyBlock(value) : undefined;
  const counterparts: Counterparts = new Map();
  if (block === undefined) keep(threw ? call.thrown : call.result, value, counterparts);
  // Encoded after the result walk, so a member that holds a kept object carries its Instance_Id.
  if (after !== undefined) parts.stateAfter = encodeState(after);
  if (block !== undefined) {
    return { outcome: { kind: "blocked", restriction: block.restriction, detail: block.detail, ...parts }, pending: [] };
  }
  const encoded = encodeLive(value);
  const outcome: CallOutcome = threw
    ? { kind: "threw", value: encoded.value, ...parts }
    : { kind: "returned", value: encoded.value, ...parts };
  return { outcome, live: value, pending: encoded.pending, counterparts };
}

// ---------------------------------------------------------------------------------------------
// Callback_Stand_Ins

function standInFor(node: TFunction): AnyFunction {
  const known = callbackStandIns.get(node.callbackId);
  if (known !== undefined) return known;
  const callbackId = node.callbackId;
  // A plain function and not an arrow, so the package can still call it with `new`.
  const standIn = function (...args: unknown[]): unknown {
    return answer(callbackId, args);
  };
  // Some packages read a callback's `length` to choose how to call it, so it keeps the recorded one.
  Object.defineProperty(standIn, "name", { value: node.name, configurable: true });
  Object.defineProperty(standIn, "length", { value: node.length, configurable: true });
  callbackStandIns.set(callbackId, standIn);
  standInIds.set(standIn, callbackId);
  return standIn;
}

function noMoreCalls(callbackId: string): Error {
  return new Error(`the soul records no more calls of Callback_Id ${callbackId}`);
}

// Invocation k of a Callback_Id answers as the k-th recorded call of it did.
function answer(callbackId: string, args: readonly unknown[]): unknown {
  const current = session;
  if (current === undefined) throw new Error(`Callback_Id ${callbackId} was called before the package loaded`);
  const during = running ?? lastStarted;
  if (rebuilding) return answerInRebuild(current, callbackId, args, during);
  const index = invocationCounts.get(callbackId) ?? 0;
  invocationCounts.set(callbackId, index + 1);
  const recorded = current.callbacks.get(callbackId)?.[index];
  if (recorded !== undefined) args.forEach((arg, i) => keep(recorded.args[i], arg));
  // Each argument gets its own encode, as the recorder writes them, so no two share Reference_Ids.
  const encodedArgs = args.map((arg) => encodeLive(arg).value);
  const invocation: { -readonly [K in keyof Invocation]: Invocation[K] } = { callbackId, index, args: encodedArgs };
  if (during !== undefined) invocation.during = during;
  if (recorded === undefined) invocation.extra = true;
  invocations.push(invocation);
  if (recorded === undefined) throw noMoreCalls(callbackId);
  return reply(recorded, current);
}

// A Rebuild_Call only has to bring the state back, so it answers from the calls recorded during
// that same Call_Position and logs nothing. Its invocations were logged before the restart.
function answerInRebuild(current: Session, callbackId: string, args: readonly unknown[], during: number | undefined): unknown {
  if (during === undefined) throw noMoreCalls(callbackId);
  let counts = rebuildCounts.get(during);
  if (counts === undefined) {
    counts = new Map();
    rebuildCounts.set(during, counts);
  }
  const index = counts.get(callbackId) ?? 0;
  counts.set(callbackId, index + 1);
  const recorded = current.callbacksDuring.get(during)?.get(callbackId)?.[index];
  if (recorded === undefined) throw noMoreCalls(callbackId);
  args.forEach((arg, i) => keep(recorded.args[i], arg));
  return reply(recorded, current);
}

// Gives back the recorded result, or throws the recorded thrown value, as the app's function did.
function reply(recorded: SoulCall, current: Session): unknown {
  const checks = { isProxy, bufferPrototype };
  if (recorded.thrown !== undefined) {
    throw substitute(recorded.thrown, core.decode(recorded.thrown, current.soul.valueTable, checks));
  }
  if (recorded.result === undefined) return undefined;
  return substitute(recorded.result, core.decode(recorded.result, current.soul.valueTable, checks));
}

// ---------------------------------------------------------------------------------------------
// Promises and iterators

// The call whose value a settlement or a yield changes. A Rebuild_Call's outcome was reported
// before the restart, so its later changes are not sent again.
interface Owner {
  readonly position: number;
  readonly reported: boolean;
}

interface WatchedPromise {
  readonly handle: PendingHandle;
  readonly owner: Owner;
  readonly recorded: TPromise["state"] | undefined;
  readonly done: Promise<void>;
  settled: boolean;
  // Its wait ran out once, so later calls do not wait for it again.
  givenUp: boolean;
}

interface WatchedIterator {
  readonly handle: PendingHandle;
  readonly owner: Owner;
  readonly live: object;
  readonly async: boolean;
  readonly recorded: TIterator | undefined;
  pulled: number;
  // No more pulls: it ended, it was ended the recorded way, or a pull ran out of time.
  stopped: boolean;
}

let watchedPromises: WatchedPromise[] = [];
let watchedIterators: WatchedIterator[] = [];
// The outcome value of each reported call that holds a promise or an iterator, and the calls
// whose value moved on since the last reply.
const outcomeValues = new Map<number, TaggedValue>();
const moved = new Set<number>();

const TIMED_OUT: unique symbol = Symbol("timed out");

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTurn(() => resolve());
  });
}

async function withDeadline<T>(value: T, deadline: number): Promise<{ readonly value: Awaited<T> } | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimer(() => resolve(TIMED_OUT), Math.max(0, deadline - now()));
  });
  try {
    // The race handles a rejection that comes after the deadline too, so it is never unhandled.
    return await Promise.race([Promise.resolve(value).then((settled) => ({ value: settled })), late]);
  } finally {
    clearTimer(timer);
  }
}

// The node a pending handle's JSON Pointer names.
function nodeAt(root: TaggedValue, pointer: string): unknown {
  let at: unknown = root;
  if (pointer === "") return at;
  for (const raw of pointer.slice(1).split("/")) {
    if (typeof at !== "object" || at === null) return undefined;
    at = (at as Record<string, unknown>)[raw.replaceAll("~1", "/").replaceAll("~0", "~")];
  }
  return at;
}

// The live promise or iterator at each pending node of a value just encoded from `live`. Encode
// read the same object a moment ago, so the k-th symbol entry is its k-th own symbol.
function livePending(root: TaggedValue, live: unknown): Map<unknown, object> {
  const out = new Map<unknown, object>();
  const stack: { node: TaggedValue; value: unknown }[] = [{ node: root, value: live }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { node, value } = item;
    if (!isObjectLike(value)) continue;
    if (node.t === "promise" || node.t === "iterator") {
      out.set(node, value);
      continue;
    }
    if (node.t === "ref" || isProxy(value)) continue;
    for (const child of childrenOf(node, value, decodedKeys).children) stack.push(child);
  }
  return out;
}

// Watches every promise and iterator in an encoded value, paired with its recorded counterpart.
function watch(root: TaggedValue, live: unknown, pending: readonly PendingHandle[], counterparts: Counterparts | undefined, owner: Owner): void {
  if (pending.length === 0) return;
  const lives = livePending(root, live);
  for (const handle of pending) {
    const node = nodeAt(root, handle.pointer);
    const object = lives.get(node);
    if (object === undefined) continue;
    const recorded = counterparts?.get(object);
    if (handle.kind === "promise") {
      watchPromise(handle, object, recorded?.t === "promise" ? recorded : undefined, owner);
    } else {
      const recordedIterator = recorded?.t === "iterator" ? recorded : undefined;
      const async = (node as TIterator).async;
      // With no recorded iterator at its place, the recording gives no way to read it.
      watchedIterators.push({ handle, owner, live: object, async, recorded: recordedIterator, pulled: 0, stopped: recordedIterator === undefined });
    }
  }
}

function markMoved(owner: Owner): void {
  if (owner.reported) moved.add(owner.position);
}

function watchPromise(handle: PendingHandle, promise: object, recorded: TPromise | undefined, owner: Owner): void {
  const { promise: done, resolve } = Promise.withResolvers<void>();
  const entry: WatchedPromise = { handle, owner, recorded: recorded?.state, done, settled: false, givenUp: false };
  const settle = (kind: "fulfilled" | "rejected", value: unknown): void => {
    entry.settled = true;
    try {
      completeSettlement(entry, kind, value);
    } catch (error) {
      die(71, `the Worker failed: ${describe(error)}`);
    }
    resolve();
  };
  try {
    // The built-in `then`, attached at once, so a rejection is never unhandled and a package that
    // replaces `then` cannot hide the settlement.
    Reflect.apply(promiseThen, promise, [
      (value: unknown) => settle("fulfilled", value),
      (reason: unknown) => settle("rejected", reason),
    ]);
  } catch {
    // An object that inherits from Promise.prototype without being a promise never settles.
    return;
  }
  watchedPromises.push(entry);
}

function completeSettlement(entry: WatchedPromise, kind: "fulfilled" | "rejected", value: unknown): void {
  const state = entry.recorded;
  const recordedValue = state?.status === "fulfilled" ? state.value : state?.status === "rejected" ? state.reason : undefined;
  const counterparts: Counterparts = new Map();
  keep(recordedValue, value, counterparts);
  const encoded = encodeLive(value);
  watch(encoded.value, value, encoded.pending, counterparts, entry.owner);
  const at = started;
  core.completePending(entry.handle, kind === "fulfilled" ? { kind, value: encoded.value, at } : { kind, reason: encoded.value, at });
  markMoved(entry.owner);
}

function iteratorYielded(entry: WatchedIterator, value: unknown): void {
  const recorded = entry.recorded?.yields[entry.pulled]?.value;
  entry.pulled += 1;
  const counterparts: Counterparts = new Map();
  keep(recorded, value, counterparts);
  const encoded = encodeLive(value);
  watch(encoded.value, value, encoded.pending, counterparts, entry.owner);
  core.completePending(entry.handle, { kind: "yield", value: encoded.value, at: started });
  markMoved(entry.owner);
}

function iteratorEnded(entry: WatchedIterator, end: "return" | "throw" | "early", value?: unknown): void {
  entry.stopped = true;
  if (end === "early") {
    core.completePending(entry.handle, { kind: "end", end, at: started });
  } else {
    const counterparts: Counterparts = new Map();
    keep(entry.recorded?.end.value, value, counterparts);
    const encoded = encodeLive(value);
    watch(encoded.value, value, encoded.pending, counterparts, entry.owner);
    // A return or a throw always has a value, even undefined, as the recorder writes it.
    core.completePending(entry.handle, { kind: "end", end, value: encoded.value, at: started });
  }
  markMoved(entry.owner);
}

// One `next` call, read as a `for...of` loop reads it. With `last` set, this is the pull that
// should find the recorded end, so the iterator is not pulled again whatever it gives.
async function pull(entry: WatchedIterator, deadline: number, last: boolean): Promise<void> {
  let step: { readonly done: boolean; readonly value: unknown } | { readonly threw: unknown };
  try {
    let result: unknown = Reflect.apply((entry.live as { next?: unknown }).next as AnyFunction, entry.live, []);
    if (entry.async) {
      const settled = await withDeadline(result, deadline);
      if (settled === TIMED_OUT) {
        entry.stopped = true;
        return;
      }
      result = settled.value;
    }
    if (!isObjectLike(result)) throw new TypeError("the iterator result is not an object");
    const fields = result as { done?: unknown; value?: unknown };
    step = { done: Boolean(fields.done), value: fields.value };
  } catch (error) {
    step = { threw: error };
  }
  if ("threw" in step) iteratorEnded(entry, "throw", step.threw);
  else if (step.done) iteratorEnded(entry, "return", step.value);
  else {
    iteratorYielded(entry, step.value);
    if (last) entry.stopped = true;
  }
}

// What a `break` out of a `for...of` loop does: call `return` when the iterator has one.
async function stopEarly(entry: WatchedIterator, deadline: number): Promise<void> {
  try {
    const stop = (entry.live as { return?: unknown }).return;
    if (typeof stop === "function") {
      const result: unknown = Reflect.apply(stop as AnyFunction, entry.live, []);
      if (entry.async && (await withDeadline(result, deadline)) === TIMED_OUT) {
        entry.stopped = true;
        return;
      }
    }
  } catch (error) {
    iteratorEnded(entry, "throw", error);
    return;
  }
  iteratorEnded(entry, "early");
}

// Pulls every recorded yield with an `at` of `limit` or less, then ends the iterator the recorded
// way once its recorded end is due. Returns whether it pulled or ended anything.
async function advance(entry: WatchedIterator, limit: number, deadline: number): Promise<boolean> {
  const recorded = entry.recorded;
  let acted = false;
  while (!entry.stopped && recorded !== undefined) {
    const next = recorded.yields[entry.pulled];
    if (next !== undefined) {
      if (next.at > limit) break;
      await pull(entry, deadline, false);
      acted = true;
      continue;
    }
    const end = recorded.end;
    if (end.kind === "unfinished") {
      entry.stopped = true;
      break;
    }
    if (end.at > limit) break;
    if (end.kind === "early") await stopEarly(entry, deadline);
    else await pull(entry, deadline, true);
    acted = true;
  }
  return acted;
}

// Brings the live promises and iterators to where the recording had them by Settlement_Position
// `limit`. A settlement or a yield can hold another promise or iterator, so this repeats until a
// round finds nothing more to do. Each wait shares one deadline.
async function settleUpTo(limit: number, deadline: number): Promise<void> {
  for (;;) {
    const waiting = watchedPromises.filter(
      (entry) => !entry.settled && !entry.givenUp && entry.recorded !== undefined && entry.recorded.status !== "pending" && entry.recorded.at <= limit,
    );
    if (waiting.length > 0 && (await withDeadline(Promise.all(waiting.map((entry) => entry.done)), deadline)) === TIMED_OUT) {
      for (const entry of waiting) if (!entry.settled) entry.givenUp = true;
    }
    let acted = false;
    for (const entry of [...watchedIterators]) {
      if (await advance(entry, limit, deadline)) acted = true;
    }
    watchedPromises = watchedPromises.filter((entry) => !entry.settled && !entry.givenUp);
    watchedIterators = watchedIterators.filter((entry) => !entry.stopped);
    if (waiting.length === 0 && !acted) return;
  }
}

// Before call p. The turn of the event loop comes while Started still counts the calls before,
// as the pause between two messages does when calls go one at a time, so work the package put on
// a microtask or setImmediate lands at the same Settlement_Position in a Batch. Then Started is
// p and the settlements the recording had by then are awaited.
async function beforeCall(position: number, current: Session): Promise<void> {
  await nextTurn();
  started = position;
  await settleUpTo(position, now() + current.perCallMs);
}

function takeInvocations(): Invocation[] {
  const out = invocations;
  invocations = [];
  return out;
}

// The latest value of each call whose promise or iterator moved on, except the calls whose
// outcome goes in the same reply and so already holds it.
function takeUpdates(sent: ReadonlySet<number>): ValueUpdate[] {
  const updates: ValueUpdate[] = [];
  for (const position of [...moved].sort((a, b) => a - b)) {
    const value = outcomeValues.get(position);
    if (value !== undefined && !sent.has(position)) updates.push({ position, value });
  }
  moved.clear();
  return updates;
}

// ---------------------------------------------------------------------------------------------
// Messages that run calls

// One path for a Batch, one call at a time and a State_Rebuild, so the outcomes never depend on
// Batch_Size and a Rebuild_Call does what the call did the first time.
async function runPositions(positions: readonly number[], single: boolean, current: Session): Promise<RanCall[]> {
  const ran: RanCall[] = [];
  for (const position of positions) {
    // Before prepare, because a settlement can keep the live object this call targets.
    await beforeCall(position, current);
    const prepared = prepare(position, current);
    // The parent starts the Per_Call_Limit timer when this arrives, so it goes out just before the call.
    if (single) await send({ op: "running", position });
    started = position + 1;
    lastStarted = position;
    running = position;
    let item: RanCall;
    try {
      item = execute(prepared, current);
    } finally {
      running = undefined;
    }
    const outcome = item.outcome;
    if (outcome.kind === "returned" || outcome.kind === "threw") {
      const owner: Owner = { position, reported: !rebuilding };
      if (owner.reported && item.pending.length > 0) outcomeValues.set(position, outcome.value);
      // At once, before any microtask runs, so no settlement is missed and no rejection is unhandled.
      watch(outcome.value, item.live, item.pending, item.counterparts, owner);
    }
    ran.push(item);
  }
  return ran;
}

async function run(message: RunMessage | RebuildMessage): Promise<void> {
  if (session === undefined) throw new BrokenMessage(`${message.op} before the package loaded`);
  if (message.op === "rebuild") rebuilding = true;
  else rebuildClosed = true;
  const ran = await runPositions(message.positions, message.single, session);
  if (message.op === "rebuild") {
    await send({ op: "rebuilt", ms: ran.map((item) => item.outcome.ms ?? 0) });
    return;
  }
  const outcomes = ran.map((item) => item.outcome);
  await send({ op: "ran", outcomes, invocations: takeInvocations(), updates: takeUpdates(new Set(message.positions)), ...newRegExps() });
}

function resume(message: ResumeMessage): void {
  rebuilding = false;
  rebuildClosed = true;
  rebuildCounts.clear();
  started = message.next;
  invocationCounts.clear();
  for (const [callbackId, count] of Object.entries(message.callbackCounts)) invocationCounts.set(callbackId, count);
}

// The settlements still to come, then the final value of every call that moved on. A promise
// that has not settled by then stays pending.
async function finish(): Promise<void> {
  if (session === undefined) throw new BrokenMessage("finish before the package loaded");
  await nextTurn();
  started = session.soul.calls.length;
  await settleUpTo(Infinity, now() + session.perCallMs);
  await send({ op: "finished", invocations: takeInvocations(), updates: takeUpdates(new Set()), ...newRegExps() });
}

// ---------------------------------------------------------------------------------------------
// Start-up

function start(): void {
  // First, so the token is out of the environment before core or any package code loads.
  const token = process.env.LICH_REPLY_TOKEN;
  delete process.env.LICH_REPLY_TOKEN;
  if (token === undefined || token === "") {
    die(71, "the Worker was started without a Reply_Token");
    return;
  }
  replyToken = token;
  // The parent passes core's entry file by absolute path, because the repo's node_modules link
  // to it is outside the read list.
  const corePath = process.argv[2];
  if (corePath === undefined || !nodePath.isAbsolute(corePath)) {
    die(71, "the Worker was started without the absolute path of @lich/core");
    return;
  }
  try {
    core = nodeModule.createRequire(__filename)(corePath) as CoreModule;
  } catch (error) {
    die(71, `the Worker could not load @lich/core: ${describe(error)}`);
    return;
  }
  // Messages run one after another, because a load or a run can wait on the event loop.
  let queue: Promise<void> = Promise.resolve();
  process.on("message", (raw: unknown) => {
    queue = queue
      .then(() => (dying ? undefined : handle(raw)))
      .catch((error: unknown) => {
        const reason = error instanceof BrokenMessage ? `a broken message from the parent: ${error.message}` : `the Worker failed: ${describe(error)}`;
        die(71, reason);
      });
  });
  // After the listener, which Node keeps calling through its own closure, and before any
  // message is read, so the package never loads while the channel is in reach.
  try {
    closeChannelToPackage();
  } catch (error) {
    die(71, describe(error));
  }
}

start();
