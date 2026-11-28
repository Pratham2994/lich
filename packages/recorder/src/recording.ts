// The recording core: per-thread ids and the routine every entry point uses to decide whether a
// call is recorded and to record it. It runs inside each Test_Process, and the Jest setup file
// bundles it as CommonJS, so it must not use `import.meta`, top-level await, `node:module` or
// `process.getBuiltinModule`. `callbacks.ts`, `builtins.ts`, `promises.ts`, `iterators.ts` and
// `wrap.ts` build on it, so it imports none of them.
import { Buffer } from "node:buffer";
import { types } from "node:util";
import { encode, type EncodeOptions, type EncodeResult, type InstanceState, type NotProvableReason } from "@lich/core";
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

const encodeOptions: EncodeOptions = Object.freeze({
  idPrefix,
  // 5.8: a Proxy is marked, so none of its traps run while it is encoded.
  isProxy: types.isProxy,
  bufferPrototype: Buffer.prototype as object,
  instanceIdFor: instanceIdOf,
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

// Every value the Recorder writes goes through here, including settled values and yields.
export function encodeValue(value: unknown): EncodeResult {
  const result = encode(value, encodeOptions);
  dropStacks(result.value);
  return result;
}

function encodeState(state: Readonly<Record<string, unknown>>): InstanceState {
  // `fromEntries` defines data properties, so a member named `__proto__` stays a member.
  return Object.fromEntries(Object.entries(state).map(([member, value]) => [member, encodeValue(value).value]));
}

// What a Not_Provable_Entry names: a local call id, or an Export_Path when no call fits.
export type NotProvableAt = { readonly call: LocalCallId } | { readonly exportPath: readonly string[] };

// Returns false when the event could not be written. Callers are on fault paths already, and the
// Recorder writes nothing to standard output or standard error (12.6), so there is no other
// place to report it.
export function writeNotProvable(at: NotProvableAt, reason: NotProvableReason, detail: string): boolean {
  const place = "call" in at ? { call: at.call } : { exportPath: [...at.exportPath] };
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
  | { readonly kind: "call" | "construct"; readonly exportPath: readonly string[] }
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
      return { kind: target.kind, exportPath: [...target.exportPath], args };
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
