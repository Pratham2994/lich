// The Merger: joins the Process_Files of one Recording_Run into one SoulDocument and writes the
// Soul_File (Requirement 13). It runs in the Recorder's own process after the Test_Command ends,
// never inside a Test_Process, but it stays free of `import.meta` so any caller can bundle it.
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  SOUL_FORMAT_VERSION,
  internLargeValues,
  soulChecksum,
  validateSoul,
  type FormatError,
  type NotProvableEntry,
  type NotProvableReason,
  type SoulCall,
  type SoulDocument,
  type SoulEnvironment,
  type TaggedValue,
} from "@lich/core";
import { recorderInfo, soulSource, targetIntegrity } from "./env.js";
import { mockedStatus } from "./mocks.js";
import { redactCalls } from "./redact.js";
import { pathSegment } from "./segment.js";
import type { LocalCallId, RecorderEvent } from "./writer.js";

export interface MergeOptions {
  readonly projectDir: string;
  readonly soulDir: string;
  readonly eventDir: string;
  readonly target: string;
  readonly exitCode: number;
  // The Target_Copy's package folder, for its lockfile entry. Defaults as in `targetIntegrity`.
  readonly targetCopyDir?: string;
  // The Recorder's own package folder, for the Recorder_Info (14.10).
  readonly recorderPackageDir: string;
}

export interface NotWritten {
  readonly reason: "no-integrity" | "env-mismatch" | "version-mismatch" | "validation-failed" | "mocked" | "not-loaded";
  readonly detail: string; // one line
  readonly errors?: readonly FormatError[]; // only for "validation-failed" (13.7)
}

export interface MergeResult {
  readonly soulPath?: string; // set when a Soul_File was written
  readonly notWritten?: NotWritten; // set when no Soul_File was written
  readonly calls: number; // Soul_Calls in the joined soul
  readonly notProvable: number; // Not_Provable_Entries in the joined soul
  readonly mocked: boolean;
  readonly processes: number; // Process_Files that held at least one event
  readonly otherCopies: number; // distinct folders of other copies of the Target (3.6)
}

interface ProcessFile {
  readonly events: readonly RecorderEvent[];
}

const ENV_FIELDS = ["node", "platform", "locale", "timeZone"] as const satisfies readonly (keyof SoulEnvironment)[];

export const TEST_EXIT_PREFIX = "The test command exited with code ";

export function testExitWarning(exitCode: number): string {
  return `${TEST_EXIT_PREFIX}${exitCode}. The recording may be incomplete.`;
}

// A valid sha256 hex string, so the document has the full shape while the real checksum is
// computed; `soulChecksum` leaves the field out anyway.
const PLACEHOLDER_CHECKSUM = "0".repeat(64);

export function merge(options: MergeOptions): MergeResult {
  const segment = pathSegment(options.target);
  const files = readProcessFiles(options.eventDir, segment);
  const events = files.flatMap((file) => file.events);
  const processes = files.filter((file) => file.events.length > 0).length;
  const otherCopies = new Set(
    events.flatMap((event) => (event.type === "other-copy" ? [event.path] : [])),
  ).size;

  const joined = joinCalls(files);
  const status = mockedStatus(events);
  // Secrets come out before anything is counted or saved, so no soul file ever holds one.
  const redacted = redactCalls(joined.calls);
  const notProvable = [...joined.notProvable, ...redacted.notProvable];
  // The mocked entry is about the Target as a whole, so it names the module's own Export_Path:
  // the validator needs exactly one of `exportPath` or `call` (15.1 to 15.3).
  if (status.entry !== undefined) notProvable.push({ exportPath: [], ...status.entry });
  if (options.exitCode !== 0 && joined.calls.length > 0) {
    notProvable.push({ exportPath: [], reason: "unsupported", detail: testExitWarning(options.exitCode) });
  }

  const counts = {
    calls: joined.calls.length,
    notProvable: notProvable.length,
    mocked: status.mocked,
    processes,
    otherCopies,
  };
  const stop = (reason: NotWritten["reason"], detail: string, errors?: readonly FormatError[]): MergeResult => ({
    ...counts,
    notWritten: { reason, detail: oneLine(detail), ...(errors === undefined ? {} : { errors }) },
  });

  const loads = events.flatMap((event) => (event.type === "load" ? [event] : []));

  const envDiff = environmentDifference(loads.map((load) => load.env));
  if (envDiff !== undefined) return stop("env-mismatch", envDiff);

  // No load means the Target never ran, so there is nothing to prove and no header to fill (15.1).
  const first = loads[0];
  // A mock that kept the real module from loading is "mocked"; no mock at all means the tests never
  // loaded the package, so the message says that instead of blaming a mock.
  if (first === undefined) {
    if (events.some((event) => event.type === "mock")) return stop("mocked", status.entry?.detail ?? "A mock replaced the Target.");
    return stop("not-loaded", "The tests never loaded the package in any Test_Process.");
  }

  const versions = [...new Set(loads.map((load) => load.version))];
  if (versions.length > 1) {
    return stop("version-mismatch", `The Test_Processes loaded different versions of ${options.target}: ${versions.join(", ")}.`);
  }

  const integrity = targetIntegrity(options.projectDir, options.target, first.version, options.targetCopyDir);
  if ("missing" in integrity) return stop("no-integrity", integrity.missing);
  if ("versionMismatch" in integrity) {
    return stop(
      "version-mismatch",
      `Lockfile version ${integrity.lockfileVersion}, installed version ${integrity.installedVersion}: ${integrity.versionMismatch}`,
    );
  }

  const draft: SoulDocument = {
    formatVersion: SOUL_FORMAT_VERSION,
    package: options.target,
    version: first.version,
    integrity: integrity.integrity,
    env: first.env,
    source: soulSource(),
    mocked: status.mocked,
    recorder: recorderInfo(options.recorderPackageDir),
    calls: redacted.calls,
    valueTable: {},
    notProvable,
    checksum: PLACEHOLDER_CHECKSUM,
  };
  const interned = internLargeValues(draft);
  const soul: SoulDocument = { ...interned, checksum: soulChecksum(interned) };

  const validation = validateSoul(soul);
  if (!validation.valid) {
    const count = validation.errors.length;
    const firstError = validation.errors[0];
    const summary = firstError === undefined ? "" : `; the first is at "${firstError.pointer}": ${firstError.message}`;
    return stop("validation-failed", `validateSoul found ${count} Format_Error${count === 1 ? "" : "s"}${summary}`, validation.errors);
  }

  // Written to a side file and renamed, so a reader never sees half a soul and an earlier
  // Soul_File stays until the new one is complete (13.6).
  const soulPath = join(options.soulDir, `${segment}.soul.json`);
  const partial = join(options.eventDir, `${segment}.soul.json.partial`);
  writeFileSync(partial, `${JSON.stringify(soul, null, 2)}\n`, "utf8");
  renameSync(partial, soulPath);
  rmSync(options.eventDir, { recursive: true, force: true });
  return { ...counts, soulPath };
}

// `<segment>.<pid>.<threadId>.<random>.jsonl`, matched in full, because one segment can be the
// start of another (the segment of `a` is a prefix of the segment of `a.b`).
function processFilePattern(segment: string): RegExp {
  const escaped = segment.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`^${escaped}\\.\\d+\\.\\d+\\.[0-9a-f]{8,}\\.jsonl$`, "u");
}

// Sorted by name, so the order, and with it each process's ordinal for ties, is the same on every
// run of the merge over the same files (13.2).
function readProcessFiles(eventDir: string, segment: string): ProcessFile[] {
  let names: string[];
  try {
    names = readdirSync(eventDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const pattern = processFilePattern(segment);
  return names
    .filter((name) => pattern.test(name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => {
      const path = join(eventDir, name);
      return { events: parseEvents(path, readFileSync(path, "utf8")) };
    });
}

// Every event ends with a newline, so only the text after the last newline can be cut short. A
// worker killed mid-write leaves such a tail, and the merge skips it. A broken line before the
// last newline is not explained by a kill, so it stops the merge.
function parseEvents(path: string, text: string): RecorderEvent[] {
  const lines = text.split("\n");
  const tail = lines.pop() ?? "";
  const events: RecorderEvent[] = [];
  lines.forEach((line, i) => {
    if (line.trim() === "") return;
    try {
      events.push(JSON.parse(line) as RecorderEvent);
    } catch {
      throw new Error(`Line ${i + 1} of the Process_File ${path} is not valid JSON.`);
    }
  });
  if (tail.trim() !== "") {
    try {
      events.push(JSON.parse(tail) as RecorderEvent);
    } catch {
      // The cut-short last event of a killed worker.
    }
  }
  return events;
}

// One line naming each field that differs, with every value found (14.3, R-D3).
function environmentDifference(envs: readonly SoulEnvironment[]): string | undefined {
  const parts: string[] = [];
  for (const field of ENV_FIELDS) {
    const values = [...new Set(envs.map((env) => env[field]))];
    if (values.length > 1) parts.push(`${field} differs: ${values.join(", ")}`);
  }
  return parts.length === 0 ? undefined : `The Test_Processes recorded different environments. ${parts.join("; ")}.`;
}

interface StartedCall {
  readonly ordinal: number; // the Process_File's place in name order
  readonly order: number; // the call-start's place among that file's call-starts
  readonly start: number;
  readonly localId: LocalCallId;
  readonly event: Extract<RecorderEvent, { type: "call-start" }>;
}

interface Joined {
  readonly calls: SoulCall[];
  readonly notProvable: NotProvableEntry[];
}

// Steps 4 and 5 of the design: order the calls across processes, then rewrite every local call
// id into a global Call_Position (13.2, 13.3). Instance_Ids and Callback_Ids carry the per-process
// Id_Prefix, so they are already unique and are kept as they are (13.4).
function joinCalls(files: readonly ProcessFile[]): Joined {
  const started: StartedCall[] = [];
  files.forEach((file, ordinal) => {
    let order = 0;
    for (const event of file.events) {
      if (event.type !== "call-start") continue;
      started.push({ ordinal, order, start: event.start, localId: event.id, event });
      order += 1;
    }
  });
  // The per-process order breaks the last tie, so each process keeps its own order (13.2).
  started.sort((a, b) => a.start - b.start || a.ordinal - b.ordinal || a.order - b.order);

  // Local call ids are unique only inside one Process_File, so the key holds the file's ordinal.
  const positions = new Map<string, number>();
  started.forEach((call, position) => positions.set(key(call.ordinal, call.localId), position));
  const startTimes = started.map((call) => call.start);

  const calls: SoulCall[] = started.map((call) => ({ ...call.event.call }));
  const notProvable: NotProvableEntry[] = [];

  files.forEach((file, ordinal) => {
    for (const event of file.events) {
      if (event.type === "call-start" && event.during !== undefined) {
        const position = positions.get(key(ordinal, event.id));
        const during = positions.get(key(ordinal, event.during));
        const call = position === undefined ? undefined : calls[position];
        if (position === undefined || call === undefined) continue;
        if (during === undefined) {
          notProvable.push({
            call: position,
            reason: "unsupported",
            detail: "The call ran inside another call whose start was not recorded, so its duringCall is unknown.",
          });
        } else {
          call.duringCall = during;
        }
      } else if (event.type === "call-end") {
        const position = positions.get(key(ordinal, event.id));
        const call = position === undefined ? undefined : calls[position];
        if (call === undefined) continue;
        if (event.result !== undefined) call.result = event.result;
        if (event.thrown !== undefined) call.thrown = event.thrown;
        if (event.stateAfter !== undefined) call.stateAfter = event.stateAfter;
      } else if (event.type === "not-provable") {
        notProvable.push(globalEntry(event.entry, positions.get(key(ordinal, event.entry.call ?? -1))));
      }
    }
  });

  // Settlements go in after every call-end is in place, and in each file's own order, so the
  // yields of one iterator keep the order the app took them in.
  files.forEach((file, ordinal) => {
    for (const event of file.events) {
      if (event.type !== "settle") continue;
      const position = positions.get(key(ordinal, event.id));
      const call = position === undefined ? undefined : calls[position];
      if (position === undefined || call === undefined) continue;
      const at = settlementPosition(startTimes, event.time);
      const problem = placeSettlement(call, event.pointer, event.settled, at);
      if (problem !== undefined) {
        notProvable.push({ call: position, reason: "unsupported", detail: `A settlement of this call could not be placed: ${problem}.` });
      }
    }
  });

  calls.forEach((call, position) => {
    // A call with a start and no end never finished, or its end could not be written. It stays
    // in the soul and is marked (11.3, 16.6). A pending promise or an unfinished iterator in a
    // result is left in that state (9.8).
    if (call.result === undefined && call.thrown === undefined) {
      notProvable.push({
        call: position,
        reason: "unfinished-call",
        detail: "The call has a start but no recorded end, so its Test_Process ended or failed before the call returned.",
      });
    }
    for (const entry of markerEntries(call, position)) {
      const already = notProvable.some((e) => e.call === position && e.reason === entry.reason);
      if (!already) notProvable.push(entry);
    }
  });

  return { calls, notProvable };
}

function key(ordinal: number, id: LocalCallId): string {
  return `${ordinal}:${id}`;
}

// A local entry that names a call becomes one with that call's Call_Position (13.3). If that
// call left no start, the entry still counts: it names the module, so the gap is not dropped.
function globalEntry(entry: Extract<RecorderEvent, { type: "not-provable" }>["entry"], position: number | undefined): NotProvableEntry {
  const { call, ...rest } = entry;
  if (call === undefined) return rest.exportPath === undefined ? { exportPath: [], ...rest } : rest;
  if (position !== undefined) return { ...rest, call: position };
  return { ...rest, exportPath: [], detail: `${rest.detail} (The call it names left no recorded start.)` };
}

// The number of calls that started at or before the settle time (13.3). The start times are
// sorted, so a binary search finds it.
function settlementPosition(startTimes: readonly number[], time: number): number {
  let low = 0;
  let high = startTimes.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((startTimes[mid] ?? Infinity) <= time) low = mid + 1;
    else high = mid;
  }
  return low;
}

type Settled = Extract<RecorderEvent, { type: "settle" }>["settled"];

// Does in the merge what `completePending` does in a Test_Process, which the merge cannot call,
// because a PendingHandle exists only in the process whose `encode` made it. The pointer is read
// against the call's result as it stands after the earlier settlements of the same file.
// Returns why the settlement could not be placed, or undefined when it was.
function placeSettlement(call: SoulCall, pointer: string, settled: Settled, at: number): string | undefined {
  const root = call.result;
  if (root === undefined) return "the call has no recorded result";
  const node = resolvePointer(root, pointer);
  if (node === undefined) return `no value at pointer "${pointer}"`;

  if (node.t === "promise") {
    if (settled.kind !== "fulfilled" && settled.kind !== "rejected") return `a ${settled.kind} event does not fit a promise`;
    if (node.state.status !== "pending") return `the promise at "${pointer}" has already settled`;
    const value = settled.kind === "fulfilled" ? settled.value : settled.reason;
    const added = adoptIds(root, value);
    node.state = settled.kind === "fulfilled"
      ? { status: "fulfilled", value, at }
      : { status: "rejected", reason: value, at };
    if (added) renumberInReachOrder(root);
    return undefined;
  }
  if (node.t === "iterator") {
    if (settled.kind !== "yield" && settled.kind !== "end") return `a ${settled.kind} event does not fit an iterator`;
    if (node.end.kind !== "unfinished") return `the iterator at "${pointer}" has already ended`;
    let added = false;
    if (settled.kind === "yield") {
      added = adoptIds(root, settled.value);
      node.yields.push({ value: settled.value, at });
    } else if (settled.value === undefined) {
      node.end = { kind: settled.end, at };
    } else {
      added = adoptIds(root, settled.value);
      node.end = { kind: settled.end, value: settled.value, at };
    }
    if (added) renumberInReachOrder(root);
    return undefined;
  }
  return `the value at "${pointer}" is a ${node.t}, not a promise or an iterator`;
}

function resolvePointer(root: TaggedValue, pointer: string): TaggedValue | undefined {
  if (pointer === "") return root;
  if (!pointer.startsWith("/")) return undefined;
  let node: unknown = root;
  for (const raw of pointer.slice(1).split("/")) {
    const part = raw.replace(/~1/gu, "/").replace(/~0/gu, "~");
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  const t = typeof node === "object" && node !== null ? (node as { t?: unknown }).t : undefined;
  return typeof t === "string" ? (node as TaggedValue) : undefined;
}

// The kinds that can carry a Reference_Id, as in core's `encode`.
const KINDS_WITH_IDS: ReadonlySet<string> = new Set([
  "array", "object", "regexp", "error", "map", "set", "binary", "function", "promise", "iterator", "class",
]);

// The settled value came from its own `encode` call, so its Reference_Ids start at 0 and would
// clash with the ids already in the result. They are moved past every id in use there, as core's
// `completePending` does. Returns whether the value brought any Reference_Id with it.
function adoptIds(root: TaggedValue, value: TaggedValue): boolean {
  let offset = 0;
  forEachNode(root, (fields) => {
    if (fields.t === "ref" && typeof fields.ref === "number") offset = Math.max(offset, fields.ref + 1);
    else if (hasReferenceId(fields)) offset = Math.max(offset, fields.id + 1);
  });
  let added = false;
  forEachNode(value, (fields) => {
    if (fields.t === "ref" && typeof fields.ref === "number") {
      fields.ref += offset;
      added = true;
    } else if (hasReferenceId(fields)) {
      fields.id += offset;
      added = true;
    }
  });
  return added;
}

// Renumbers the ids in document order, the order `encode` first reaches each object, as core's
// `completePending` does, so the merged value has the ids `encode` would have given it. Each id
// comes before every ref to it in document order, so every ref is renamed after its target.
function renumberInReachOrder(root: TaggedValue): void {
  const renamed = new Map<number, number>();
  let next = 0;
  const visited = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== "object" || item === null || visited.has(item)) continue;
    visited.add(item);
    const fields = item as Record<string, unknown>;
    if (fields.t === "ref" && typeof fields.ref === "number") {
      const to = renamed.get(fields.ref);
      if (to !== undefined) fields.ref = to;
    } else if (hasReferenceId(fields)) {
      renamed.set(fields.id, next);
      fields.id = next;
      next += 1;
    }
    // Pushed last child first, so the first child is the next one read.
    const children = Object.values(fields);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
}

function hasReferenceId(fields: Record<string, unknown>): fields is Record<string, unknown> & { id: number } {
  return typeof fields.t === "string" && KINDS_WITH_IDS.has(fields.t) && typeof fields.id === "number";
}

// Visits every object in the tree once. An explicit stack, so a value at the Depth_Limit cannot
// overflow.
function forEachNode(root: unknown, visit: (fields: Record<string, unknown>) => void): void {
  const visited = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== "object" || item === null || visited.has(item)) continue;
    visited.add(item);
    const fields = item as Record<string, unknown>;
    visit(fields);
    for (const child of Object.values(fields)) stack.push(child);
  }
}

// The Not_Provable_Entry reason that each Unsupported_Marker payload stands for (11.2). The
// payloads are the ones core's `encode` writes; any other payload is a type name.
function markerReason(payload: string): NotProvableReason {
  if (payload === "depth-limit") return "depth-limit";
  if (payload === "unreadable") return "read-threw";
  if (payload === "Proxy") return "proxy";
  return "unsupported";
}

// One entry per reason found in the call, naming every marker payload of that reason (11.2). The
// core validator requires the pairing, so this runs before `validateSoul`.
function markerEntries(call: SoulCall, position: number): NotProvableEntry[] {
  const found = new Map<NotProvableReason, Set<string>>();
  const roots: unknown[] = [...call.args, call.result, call.thrown, call.stateBefore, call.stateAfter];
  for (const root of roots) {
    forEachNode(root, (fields) => {
      if (fields.t !== "unsupported" || typeof fields.v !== "string") return;
      const reason = markerReason(fields.v);
      let payloads = found.get(reason);
      if (payloads === undefined) found.set(reason, (payloads = new Set()));
      payloads.add(fields.v);
    });
  }
  return [...found].map(([reason, payloads]) => ({
    call: position,
    reason,
    detail: `The call holds a value the Recorder cannot describe: ${[...payloads].join(", ")}.`,
  }));
}

function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/gu, " ");
}
