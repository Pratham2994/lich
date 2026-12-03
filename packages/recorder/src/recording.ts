// The recording core: per-thread ids and the routine every entry point uses to decide whether a
// call is recorded and to record it. It runs inside each Test_Process, and the Jest setup file
// bundles it as CommonJS, so it must not use `import.meta`, top-level await, `node:module` or
// `process.getBuiltinModule`. `callbacks.ts`, `builtins.ts`, `promises.ts`, `iterators.ts` and
// `wrap.ts` build on it, so it imports none of them.
import { Buffer } from "node:buffer";
import { types } from "node:util";
import {
  completePending,
  encode,
  type EncodeOptions,
  type EncodeResult,
  type InstanceState,
  type NotProvableReason,
  type PendingEvent,
  type PendingHandle,
  type TaggedValue,
  type TClass,
  type TObjectEntry,
} from "@lich/core";
import { callerIsInTarget, currentContext, runInRecordedCall } from "./context.js";
import { appendEvent, idPrefix, now, type CallSkeleton, type LocalCallId } from "./writer.js";

// Per-thread state. Jest loads a fresh copy of the bundle per test file, which gives each test
// file its own counters and maps to go with its own Id_Prefix.
let nextCall: LocalCallId = 0;
let nextInstance = 0;
let nextCallback = 0;
const instanceIds = new WeakMap<object, string>();
const callbackIds = new WeakMap<object, string>();
const nextSeq = new Map<string, number>();
// Objects that already have the Not_Provable_Entry for Target code calling them outside every
// recorded call, so each object gets one entry and not one per call.
const markedOutside = new WeakSet<object>();

let targetCopyDir: string | undefined;

// Called by `register.cts` and `jest-setup.ts` with the Target_Copy folder. It is passed in, not
// read from the environment here, so the Jest bundle reads no variable at module load.
export function configureRecording(options: { readonly targetCopyDir: string }): void {
  targetCopyDir = options.targetCopyDir;
}

export function instanceIdOf(obj: object): string | undefined {
  return instanceIds.get(obj);
}

// Gives the object an Instance_Id once; later calls return the same id (6.3).
export function assignInstanceId(obj: object): string {
  let id = instanceIds.get(obj);
  if (id === undefined) {
    id = `${idPrefix}i${nextInstance}`;
    nextInstance += 1;
    instanceIds.set(obj, id);
  }
  return id;
}

// Every function `encode` meets gets an id from here, so a function keeps one Callback_Id across
// all the calls of this thread (10.2). Ids carry the Id_Prefix, so they stay unique in the soul.
export function callbackIdOf(fn: (...args: never[]) => unknown): string {
  let id = callbackIds.get(fn);
  if (id === undefined) {
    id = `${idPrefix}cb${nextCallback}`;
    nextCallback += 1;
    callbackIds.set(fn, id);
  }
  return id;
}

// Lets the callback wrapper carry the id of the app function it stands for, so the soul names
// one function whichever of the two `encode` meets.
export function shareCallbackId(alias: object, fn: (...args: never[]) => unknown): string {
  const id = callbackIdOf(fn);
  callbackIds.set(alias, id);
  return id;
}

// The recording methods `builtins.ts` adds to a class instance, by the canonical JSON of the key's
// Tagged_Value. Core's `encode` lists every own key, non-enumerable ones too, so without this each
// class Tagged_Value would hold the Recorder's methods, which the checker's new side never has.
// A WeakMap, so an instance the app drops is not kept alive by the soul's bookkeeping.
type RecordingMethod = (...args: never[]) => unknown;
const recordingMethods = new WeakMap<object, ReadonlyMap<string, RecordingMethod>>();
// The instrumented objects one `encodeValue` call reaches, by Instance_Id. A class Tagged_Value
// names its object only by that id, so this links the node back to the registry.
let reachedInstrumented: Map<string, object> | undefined;

function keyJson(key: TaggedValue): string {
  return JSON.stringify(key);
}

// Called by `builtins.ts` once the recording methods are in place and the object has its
// Instance_Id. Only descriptors are read, so no getter of the object runs.
export function registerInstrumentedKeys(obj: object, keys: readonly (string | symbol)[]): void {
  const methods = new Map<string, RecordingMethod>();
  for (const key of keys) {
    const method: unknown = Object.getOwnPropertyDescriptor(obj, key)?.value;
    if (typeof method === "function") methods.set(keyJson(encode(key).value), method as RecordingMethod);
  }
  recordingMethods.set(obj, methods);
}

function instanceIdFor(obj: object): string | undefined {
  const id = instanceIds.get(obj);
  if (id !== undefined && reachedInstrumented !== undefined && recordingMethods.has(obj)) reachedInstrumented.set(id, obj);
  return id;
}

const encodeOptions: EncodeOptions = Object.freeze({
  idPrefix,
  // 5.8: a Proxy is marked, so none of its traps run while it is encoded.
  isProxy: types.isProxy,
  bufferPrototype: Buffer.prototype as object,
  instanceIdFor,
  callbackIdFor: callbackIdOf,
});

// A stack holds local file paths and the comparator ignores it, so no recorded error keeps one
// (14.9, A5). The tree is edited in place, because the pending handles point at its nodes.
// The walk uses an explicit stack, so a value at the Depth_Limit cannot overflow.
function dropStacks(root: unknown): void {
  const seen = new Set<object>();
  const work: unknown[] = [root];
  while (work.length > 0) {
    const item = work.pop();
    if (typeof item !== "object" || item === null || seen.has(item)) continue;
    seen.add(item);
    if ((item as { t?: unknown }).t === "error") Reflect.deleteProperty(item, "stack");
    for (const child of Object.values(item)) work.push(child);
  }
}

interface Slot {
  readonly holder: Record<string, unknown>;
  readonly key: string;
}

// Visits every part of a Tagged_Value in document order, which is the order `encode` first
// reaches each object, so each Reference_Id is met before every ref to it. An explicit stack, so
// a value at the Depth_Limit cannot overflow.
function visitInOrder(root: TaggedValue, visit: (item: object, pointer: string, slot: Slot | undefined) => void): void {
  const seen = new Set<object>();
  const work: { readonly item: unknown; readonly pointer: string; readonly slot: Slot | undefined }[] = [
    { item: root, pointer: "", slot: undefined },
  ];
  for (let task = work.pop(); task !== undefined; task = work.pop()) {
    const { item, pointer, slot } = task;
    if (typeof item !== "object" || item === null || seen.has(item)) continue;
    seen.add(item);
    visit(item, pointer, slot);
    const holder = item as Record<string, unknown>;
    const keys = Object.keys(holder);
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i] as string;
      const segment = key.replace(/~/gu, "~0").replace(/\//gu, "~1");
      work.push({ item: holder[key], pointer: `${pointer}/${segment}`, slot: { holder, key } });
    }
  }
}

function segmentsOf(pointer: string): string[] {
  return pointer === "" ? [] : pointer.slice(1).split("/");
}

// A handle whose pointer moved maps to the handle core made, which is the one core can complete.
const handleOrigins = new WeakMap<PendingHandle, PendingHandle>();

// Core's handles are frozen and core finds a node by its handle, so a handle `encodeValue` gave
// with a new pointer is completed through the handle it stands for.
export function completeEncoded(handle: PendingHandle, event: PendingEvent): void {
  completePending(handleOrigins.get(handle) ?? handle, event);
}

// Removes the Recorder's own methods from each class Tagged_Value, so the soul holds the instance
// as the app made it. An entry goes only when its key is a registered recording method and its
// value is that very function, found by its Callback_Id, so an app field that replaced a method
// stays. The removed parts are functions, which hold no other part, so only the Reference_Ids of
// those functions and the pointers of later entries need fixing.
function dropRecordingMethods(result: EncodeResult, reached: ReadonlyMap<string, object>): EncodeResult {
  if (reached.size === 0) return result;
  const root = result.value;
  const defs = new Map<number, TaggedValue>();
  const classes: { readonly node: TClass; readonly pointer: string }[] = [];
  visitInOrder(root, (item, pointer) => {
    const node = item as { t?: unknown; id?: unknown; instanceId?: unknown };
    if (typeof node.t !== "string") return;
    if (node.t !== "ref" && typeof node.id === "number") defs.set(node.id, item as TaggedValue);
    if (node.t === "class" && typeof node.instanceId === "string" && reached.has(node.instanceId)) {
      classes.push({ node: item as TClass, pointer });
    }
  });

  const shifts: { readonly prefix: readonly string[]; readonly removed: readonly number[] }[] = [];
  const movedDefs: TaggedValue[] = [];
  for (const { node, pointer } of classes) {
    const obj = node.instanceId === undefined ? undefined : reached.get(node.instanceId);
    const methods = obj === undefined ? undefined : recordingMethods.get(obj);
    if (methods === undefined) continue;
    const removed: number[] = [];
    node.own.forEach((entry: TObjectEntry, index) => {
      const value = entry.value;
      if (value === undefined) return;
      const method = methods.get(keyJson(entry.key));
      // `get`, not `callbackIdOf`, so no id is minted for a method no Tagged_Value holds.
      const expected = method === undefined ? undefined : callbackIds.get(method);
      if (expected === undefined) return;
      const fn = value.t === "ref" ? defs.get(value.ref) : value;
      if (fn?.t !== "function" || fn.callbackId !== expected) return;
      removed.push(index);
      if (fn === value && fn.id !== undefined) movedDefs.push(fn);
    });
    if (removed.length === 0) continue;
    for (let i = removed.length - 1; i >= 0; i--) node.own.splice(removed[i] as number, 1);
    shifts.push({ prefix: [...segmentsOf(pointer), "own"], removed });
  }
  if (shifts.length === 0) return result;

  renumberAfterRemoval(root, movedDefs);

  const pending = result.pending.map((handle) => {
    const old = segmentsOf(handle.pointer);
    const moved = [...old];
    for (const { prefix, removed } of shifts) {
      if (old.length <= prefix.length || !prefix.every((segment, i) => old[i] === segment)) continue;
      const index = Number(old[prefix.length]);
      moved[prefix.length] = String(index - removed.filter((r) => r < index).length);
    }
    const pointer = moved.length === 0 ? "" : `/${moved.join("/")}`;
    if (pointer === handle.pointer) return handle;
    const replaced: PendingHandle = Object.freeze({ kind: handle.kind, pointer });
    handleOrigins.set(replaced, handleOrigins.get(handle) ?? handle);
    return replaced;
  });
  return { value: root, pending };
}

// A removed function that other parts still refer to moves to the first ref to it, so the ref
// does not dangle. An id no ref names any more is dropped, and the rest are numbered again in
// first-reach order (8.3), which gives the ids `encode` gives the same value without the methods.
function renumberAfterRemoval(root: TaggedValue, movedDefs: readonly TaggedValue[]): void {
  const refCount = new Map<number, number>();
  const firstRef = new Map<number, Slot>();
  visitInOrder(root, (item, _pointer, slot) => {
    const node = item as { t?: unknown; ref?: unknown };
    if (node.t !== "ref" || typeof node.ref !== "number") return;
    refCount.set(node.ref, (refCount.get(node.ref) ?? 0) + 1);
    if (slot !== undefined && !firstRef.has(node.ref)) firstRef.set(node.ref, slot);
  });
  for (const def of movedDefs) {
    const id = (def as { id?: number }).id;
    if (id === undefined) continue;
    const slot = firstRef.get(id);
    if (slot === undefined) continue;
    slot.holder[slot.key] = def;
    refCount.set(id, (refCount.get(id) ?? 1) - 1);
  }
  const renamed = new Map<number, number>();
  let next = 0;
  visitInOrder(root, (item) => {
    const node = item as { t?: unknown; ref?: unknown; id?: unknown };
    if (node.t === "ref" && typeof node.ref === "number") {
      const to = renamed.get(node.ref);
      if (to !== undefined) node.ref = to;
    } else if (typeof node.t === "string" && typeof node.id === "number") {
      if ((refCount.get(node.id) ?? 0) === 0) {
        Reflect.deleteProperty(node, "id");
        return;
      }
      renamed.set(node.id, next);
      node.id = next;
      next += 1;
    }
  });
}

// Every value the Recorder writes goes through here, including settled values and yields.
export function encodeValue(value: unknown): EncodeResult {
  const outer = reachedInstrumented;
  const reached = new Map<string, object>();
  reachedInstrumented = reached;
  let result: EncodeResult;
  try {
    result = encode(value, encodeOptions);
  } finally {
    reachedInstrumented = outer;
  }
  dropStacks(result.value);
  return dropRecordingMethods(result, reached);
}

function encodeState(state: Readonly<Record<string, unknown>>): InstanceState {
  // `fromEntries` defines data properties, so a member named `__proto__` stays a member.
  return Object.fromEntries(Object.entries(state).map(([member, value]) => [member, encodeValue(value).value]));
}

// What a Not_Provable_Entry names: a local call id, or an Export_Path when no call fits.
export type NotProvableAt =
  | { readonly call: LocalCallId }
  | { readonly exportPath: readonly string[]; readonly subpath?: string };

// Returns false when the event could not be written. Callers are on fault paths already, and the
// Recorder writes nothing to standard output or standard error (12.6), so there is no other
// place to report it.
export function writeNotProvable(at: NotProvableAt, reason: NotProvableReason, detail: string): boolean {
  const place =
    "call" in at
      ? { call: at.call }
      : at.subpath === undefined
        ? { exportPath: [...at.exportPath] }
        : { exportPath: [...at.exportPath], subpath: at.subpath };
  try {
    appendEvent({ type: "not-provable", entry: { ...place, reason, detail: oneLine(detail) } });
    return true;
  } catch {
    return false;
  }
}

function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ");
}

// Reading `name` or `message` can run a getter of a thrown value, which may throw again.
export function describeFault(error: unknown): string {
  try {
    if (error instanceof Error) return `${error.name}: ${error.message}`;
    return String(error);
  } catch {
    return "an error that could not be described";
  }
}

// The Soul_Call a recorded call becomes, without its arguments.
export type CallTarget =
  | { readonly kind: "call" | "construct"; readonly exportPath: readonly string[]; readonly subpath?: string }
  | { readonly kind: "method"; readonly instanceId: string; readonly member: string }
  | { readonly kind: "callback"; readonly callbackId: string };

// How the Target code of a recorded call runs: `runInRecordedCall` by default, `runInBuiltinCall`
// for the built-in methods, and the callback wrapper's own runner for an app function.
export type CallRunner = <T>(call: LocalCallId, fn: () => T) => T;

export interface CallSpec {
  readonly target: CallTarget;
  readonly args: readonly unknown[];
  // Makes the real call with the caller's `this` (or `new.target`) and the given arguments.
  readonly invoke: (args: readonly unknown[]) => unknown;
  // The object or function the call is on, and what a Not_Provable_Entry about it names: the
  // call that returned it, or its Export_Path. Used when the call cannot be tied to a call-start.
  readonly owner: { readonly object: object; readonly at: NotProvableAt };
  // Swaps app functions for their callback wrappers (5.7). It runs after the arguments are
  // encoded, so the soul holds what the caller passed.
  readonly targetArgs?: (args: readonly unknown[]) => readonly unknown[];
  // The Instance_State before and after the call, such as a RegExp's `lastIndex` (7.3).
  readonly readState?: () => Readonly<Record<string, unknown>>;
  // Turns the Target's raw result into what the caller receives. It runs before the result is
  // encoded, so an Instance_Id it gives appears in the result's Tagged_Value (6.3).
  readonly result?: (raw: unknown, call: LocalCallId) => unknown;
  readonly run?: CallRunner;
}

function label(target: CallTarget): string {
  switch (target.kind) {
    case "call":
      return target.exportPath.length === 0 ? "the module" : target.exportPath.join(".");
    case "construct":
      return `new ${target.exportPath.length === 0 ? "the module" : target.exportPath.join(".")}`;
    case "method":
      return target.member;
    case "callback":
      return `callback ${target.callbackId}`;
  }
}

// The fault path of 11.6: the call runs as it would without the Recorder, and the soul says so.
function runUnrecorded(spec: CallSpec, error: unknown): unknown {
  writeNotProvable(
    spec.owner.at,
    "unsupported",
    `The Recorder failed before recording a call of ${label(spec.target)}, so the call ran unrecorded: ${describeFault(error)}`,
  );
  return spec.invoke(spec.args);
}

// The routine every entry point runs (R-D14). An inner call of a recorded call runs unchanged and
// leaves no trace (10.6). A call from an app callback is recorded with `duringCall` (10.4, 10.7).
// An app call is recorded unless the caller check finds Target code running outside every
// recorded call, which is marked once per object and otherwise left alone.
export function enterCall(spec: CallSpec): unknown {
  let decision: "inner" | "outside" | "record";
  let during: LocalCallId | undefined;
  // Only the decision sits in the `try`, so a value the Target throws never reaches the fault
  // path, which would run the Target a second time.
  try {
    const context = currentContext();
    if (context.kind === "recorded") {
      decision = "inner";
    } else if (context.kind === "app-callback") {
      decision = "record";
      during = context.passedBy;
    } else {
      if (targetCopyDir === undefined) throw new Error("The Recorder's caller check ran before configureRecording.");
      decision = callerIsInTarget(targetCopyDir) ? "outside" : "record";
    }
  } catch (error) {
    return runUnrecorded(spec, error);
  }
  if (decision === "inner") return spec.invoke(spec.args);
  if (decision === "outside") {
    markOutsideCall(spec);
    return spec.invoke(spec.args);
  }
  return recordCall(spec, during);
}

// The call takes no Sequence_Number and leaves no Soul_Call: the Recorder cannot tie it to the
// recorded call that scheduled it, so it marks the object instead of guessing.
function markOutsideCall(spec: CallSpec): void {
  const object = spec.owner.object;
  if (markedOutside.has(object)) return;
  markedOutside.add(object);
  writeNotProvable(
    spec.owner.at,
    "unsupported",
    `Target code called ${label(spec.target)} outside a recorded call, so this object's state may hold changes that no Soul_Call shows`,
  );
}

function skeletonOf(target: CallTarget, args: CallSkeleton["args"], seq: number | undefined): CallSkeleton {
  switch (target.kind) {
    case "call":
    case "construct":
      return target.subpath === undefined
        ? { kind: target.kind, exportPath: [...target.exportPath], args }
        : { kind: target.kind, exportPath: [...target.exportPath], subpath: target.subpath, args };
    case "method":
      return { kind: "method", instanceId: target.instanceId, member: target.member, seq: seq ?? 0, args };
    case "callback":
      return { kind: "callback", callbackId: target.callbackId, args };
  }
}

type Outcome = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown };

// Records one Soul_Call and runs the Target once. The callback wrapper calls this directly, as
// it decides its own context and `duringCall` (10.3).
export function recordCall(spec: CallSpec, during?: LocalCallId): unknown {
  let id: LocalCallId;
  let targetArgs: readonly unknown[];
  try {
    // 5.9: encoded before the Target runs, so a Target that changes an argument cannot change it.
    const args = spec.args.map((arg) => encodeValue(arg).value);
    const target = spec.target;
    const seq = target.kind === "method" ? (nextSeq.get(target.instanceId) ?? 0) : undefined;
    const call = skeletonOf(target, args, seq);
    if (spec.readState !== undefined) call.stateBefore = encodeState(spec.readState());
    targetArgs = spec.targetArgs?.(spec.args) ?? spec.args;
    id = nextCall;
    nextCall += 1;
    appendEvent({ type: "call-start", id, start: now(), call, ...(during === undefined ? {} : { during }) });
    // Taken only once the start is on disk, so the Sequence_Numbers of an instance have no gap.
    if (target.kind === "method" && seq !== undefined) nextSeq.set(target.instanceId, seq + 1);
  } catch (error) {
    return runUnrecorded(spec, error);
  }

  const callId = id;
  let ran = false;
  let outcome: Outcome;
  try {
    const run = spec.run ?? runInRecordedCall;
    const value = run(callId, () => {
      ran = true;
      return spec.invoke(targetArgs);
    });
    outcome = { ok: true, value };
  } catch (error) {
    if (!ran) {
      // The context failed before the Target ran, so the Target has not run yet and runs once here.
      writeNotProvable(
        { call: callId },
        "unsupported",
        `The Recorder failed to enter the call of ${label(spec.target)}, so it ran outside its context: ${describeFault(error)}`,
      );
      return spec.invoke(spec.args);
    }
    outcome = { ok: false, error };
  }

  // The Target has run. From here a fault keeps the Target's own result or thrown value.
  let handed: unknown = outcome.ok ? outcome.value : undefined;
  try {
    const stateAfter = spec.readState === undefined ? undefined : encodeState(spec.readState());
    if (outcome.ok) {
      handed = spec.result === undefined ? outcome.value : spec.result(outcome.value, callId);
      const result = encodeValue(outcome.value).value;
      appendEvent({ type: "call-end", id: callId, result, ...(stateAfter === undefined ? {} : { stateAfter }) });
    } else {
      const thrown = encodeValue(outcome.error).value;
      appendEvent({ type: "call-end", id: callId, thrown, ...(stateAfter === undefined ? {} : { stateAfter }) });
    }
  } catch (error) {
    writeNotProvable(
      { call: callId },
      "unsupported",
      `The Recorder failed after the call of ${label(spec.target)} ran, so its end is not recorded: ${describeFault(error)}`,
    );
  }
  // 5.5: the thrown value reaches the caller by identity.
  if (!outcome.ok) throw outcome.error;
  return handed;
}
