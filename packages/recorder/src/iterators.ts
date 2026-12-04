// Records what the app takes from an iterator or generator that a recorded call returned
// (9.6 to 9.8). It runs inside each Test_Process, and the Jest setup file bundles it as CommonJS,
// so it must not use `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`.
// The result function comes in as an argument, so this module does not import `wrap.ts`.
import { types } from "node:util";
import type { EncodeResult, PendingHandle } from "@lich/core";
import { currentContext, runInRecordedCall } from "./context.js";
import { observeUncounted } from "./promises.js";
import { completeEncoded, describeFault, encodeValue, writeNotProvable } from "./recording.js";
import { appendEvent, now, type LocalCallId, type SettledEvent } from "./writer.js";

// Where a value sits inside the result of its call, for a value that is itself pending, such as
// an iterator that another iterator yields. `handle` is read only when the value first settles,
// because the value is encoded after the result function has run on it.
export interface ValuePlace {
  readonly pointer: string; // JSON Pointer to the value inside the call's result
  readonly handle: () => PendingHandle | undefined;
}

// The result function from `wrap.ts`. A function that ignores `place` fits this type.
export type ResultFunction = (raw: unknown, call: LocalCallId, place?: ValuePlace) => unknown;

// The same prototype checks as `encode`, so this module handles exactly the values that `encode`
// stores as an iterator Tagged_Value. Taken at load, so a replaced global cannot change them.
const iteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as object;
// %AsyncGeneratorPrototype% sits between a generator's own prototype and %AsyncIteratorPrototype%.
const asyncIteratorProto = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {}).prototype)) as object;
// eslint-disable-next-line @typescript-eslint/unbound-method -- always called with `.call` on a native promise
const promiseThen = Promise.prototype.then;

function inheritsFrom(value: object, target: object): boolean {
  for (let p = Object.getPrototypeOf(value) as object | null; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    if (p === target) return true;
  }
  return false;
}

// Walks the prototype chain only, so no `next` or getter of the value runs.
export function iteratorKind(value: unknown): "sync" | "async" | undefined {
  if (typeof value !== "object" || value === null || types.isProxy(value)) return undefined;
  if (inheritsFrom(value, asyncIteratorProto)) return "async";
  if (inheritsFrom(value, iteratorProto)) return "sync";
  return undefined;
}

type Method = "next" | "return" | "throw";
const METHODS: readonly Method[] = ["next", "return", "throw"];

interface IteratorState {
  readonly iterator: object;
  readonly call: LocalCallId;
  readonly async: boolean;
  readonly pointer: string;
  readonly result: ResultFunction;
  readonly handle: () => PendingHandle | undefined;
  yields: number;
  // False once the iteration has ended or the Recorder has failed on it. Later steps still run the
  // Target in its context, but record nothing, so the soul never holds a guess.
  live: boolean;
  stopped: boolean; // the Not_Provable_Entry for a fault has been written
}

// One state per iterator. An iterator returned again by a later call keeps recording on the call
// that returned it first, so its values are never recorded twice.
const states = new WeakMap<object, IteratorState>();

// Defines own `next`, `return` and `throw` on the Target's own iterator and gives it back, so
// the app holds the same object (9.6). Only the methods the iterator has are defined, because a
// `return` the iterator lacks would change what `for...of` does on `break`. Nothing is taken from
// the iterator here: each value is taken when the app asks for it (9.7). An iterator the app
// never finishes keeps the not-finished end that `encode` gave it (9.8).
//
// Without `place`, the iterator is the whole result of `call`, so its settle pointer is the root.
export function instrumentIterator<T extends object>(
  iterator: T,
  call: LocalCallId,
  result: ResultFunction,
  place?: ValuePlace,
): T {
  const kind = iteratorKind(iterator);
  if (kind === undefined) return iterator;
  if (states.has(iterator)) {
    writeNotProvable(
      { call },
      "unsupported",
      "The call returned an iterator that an earlier recorded call returned, so the values the app takes from it are recorded on the earlier call only",
    );
    return iterator;
  }
  let handle: () => PendingHandle | undefined;
  if (place === undefined) {
    // The whole result is encoded the same way after the result function runs, so this
    // encoding's ids match the call-end event and a settle event fits it at the root.
    try {
      const own = encodeValue(iterator).pending.find((h) => h.kind === "iterator" && h.pointer === "");
      handle = () => own;
    } catch (error) {
      writeNotProvable({ call }, "unsupported", `The Recorder failed to encode an iterator, so the values the app takes from it are not recorded: ${describeFault(error)}`);
      return iterator;
    }
  } else {
    handle = place.handle;
  }
  const state: IteratorState = {
    iterator,
    call,
    async: kind === "async",
    pointer: place?.pointer ?? "",
    result,
    handle,
    yields: 0,
    live: true,
    stopped: false,
  };
  if (!defineMethods(state)) {
    writeNotProvable(
      { call },
      "unsupported",
      "The iterator is frozen, sealed or not extensible, so the values the app takes from it are not recorded",
    );
    return iterator;
  }
  states.set(iterator, state);
  return iterator;
}

// Defines all methods or none, so a failure leaves the iterator as the Target made it.
function defineMethods(state: IteratorState): boolean {
  const target = state.iterator;
  const defined: Method[] = [];
  try {
    if (!Object.isExtensible(target)) return false;
    const originals: [Method, (...args: unknown[]) => unknown][] = [];
    for (const method of METHODS) {
      const original: unknown = Reflect.get(target, method);
      if (typeof original !== "function") continue;
      const own = Reflect.getOwnPropertyDescriptor(target, method);
      if (own !== undefined && own.configurable !== true) return false;
      originals.push([method, original as (...args: unknown[]) => unknown]);
    }
    for (const [method, original] of originals) {
      // A method from an object literal carries the right `name` for stack traces and logs.
      const holder = {
        [method](this: unknown, ...args: unknown[]): unknown {
          return step(state, method, original, this, args);
        },
      };
      const ok = Reflect.defineProperty(target, method, {
        value: holder[method],
        writable: true,
        enumerable: false,
        configurable: true,
      });
      if (!ok) throw new Error(`could not define ${method}`);
      defined.push(method);
    }
    return true;
  } catch {
    for (const method of defined) Reflect.deleteProperty(target, method);
    return false;
  }
}

// The generator body is Target code, so it runs in the context of the call that returned the
// iterator, and app functions it calls get that call as their `duringCall` (10.3).
function runTarget(state: IteratorState, original: (...args: unknown[]) => unknown, self: unknown, args: unknown[]): unknown {
  let ran = false;
  try {
    return runInRecordedCall(state.call, () => {
      ran = true;
      return Reflect.apply(original, self, args);
    });
  } catch (error) {
    if (ran) throw error;
    // The context failed before the Target ran, so the Target runs once here, unrecorded.
    stop(state, `The Recorder failed to enter the iterator's context: ${describeFault(error)}`);
    return Reflect.apply(original, self, args);
  }
}

function step(state: IteratorState, method: Method, original: (...args: unknown[]) => unknown, self: unknown, args: unknown[]): unknown {
  // Target code that steps its own iterator is an inner call: it runs unchanged and leaves no
  // trace, as every inner call does (10.6).
  if (currentContext().kind === "recorded") return Reflect.apply(original, self, args);
  if (self !== state.iterator || !state.live) return runTarget(state, original, self, args);
  let raw: unknown;
  try {
    raw = runTarget(state, original, self, args);
  } catch (error) {
    if (state.live) recordEnd(state, "throw", error);
    throw error;
  }
  if (!state.live) return raw;
  if (state.async) {
    observe(state, method, raw);
    return raw;
  }
  return takeSync(state, method, raw);
}

// A sync step: the app gets the iterator's own result object, or a copy with the value the
// result function gave when that value differs, such as a Proxy for a yielded function.
function takeSync(state: IteratorState, method: Method, raw: unknown): unknown {
  const read = readResult(state, raw);
  if (read === undefined) return raw;
  const handed = read.done ? recordEnd(state, method === "return" ? "early" : "return", read.value) : recordYield(state, read.value);
  return handed === read.value ? raw : { value: handed, done: read.done };
}

// An async step: the app gets the iterator's own promise. The observer is attached before the
// app gets it, so it runs before the app's own handlers and an object it instruments in place is
// ready when the app receives it.
function observe(state: IteratorState, method: Method, promise: unknown): void {
  if (!types.isPromise(promise)) {
    stop(state, `The async iterator's ${method} gave a value that is not a promise`);
    return;
  }
  const onFulfilled = (settled: unknown): void => {
    // The derived promise must never reject, or Node would report a rejection the app never had.
    try {
      if (!state.live) return;
      const read = readResult(state, settled);
      if (read === undefined) return;
      const handed = read.done ? recordEnd(state, method === "return" ? "early" : "return", read.value) : recordYield(state, read.value);
      if (handed !== read.value) {
        writeNotProvable(
          { call: state.call },
          "unsupported",
          "An async iterator gave a value that would need a replacement, so later calls on that value are not recorded",
        );
      }
    } catch {
      // Every fault path above writes its own entry; nothing may escape into the app.
    }
  };
  const onRejected = (reason: unknown): void => {
    try {
      if (state.live) recordEnd(state, "throw", reason);
    } catch {
      // As above.
    }
  };
  // The observer must not count as the app's handler, or a step the app ignores would no longer
  // reach the project's unhandled-rejection listener (bug 14).
  if (observeUncounted(promise, onFulfilled, onRejected)) return;
  void promiseThen.call(promise, onFulfilled, onRejected);
}

// Reads `done` and `value` once. If either read throws, the app meets the same throw when it
// reads them, so the Recorder leaves the result alone and stops recording this iterator.
function readResult(state: IteratorState, raw: unknown): { readonly done: boolean; readonly value: unknown } | undefined {
  if (typeof raw !== "object" || raw === null) {
    stop(state, "The iterator gave a step result that is not an object");
    return undefined;
  }
  try {
    const done = Boolean((raw as { done?: unknown }).done);
    const value = (raw as { value?: unknown }).value;
    return { done, value };
  } catch (error) {
    stop(state, `Reading the iterator's step result threw: ${describeFault(error)}`);
    return undefined;
  }
}

// Runs the result function on a value the app takes, then encodes the raw value, so an
// Instance_Id the result function gives appears in the stored value, as for a call's result.
function hand(state: IteratorState, raw: unknown, pointer: string): { readonly handed: unknown; readonly encoded?: EncodeResult } {
  let encoded: EncodeResult | undefined;
  const place: ValuePlace = { pointer, handle: () => encoded?.pending.find((h) => h.pointer === "") };
  let handed = raw;
  try {
    handed = state.result(raw, state.call, place);
  } catch (error) {
    writeNotProvable(
      { call: state.call },
      "unsupported",
      `The Recorder failed on a value the iterator gave, so later calls on it are not recorded: ${describeFault(error)}`,
    );
  }
  try {
    encoded = encodeValue(raw);
  } catch (error) {
    stop(state, `The Recorder failed to encode a value the iterator gave: ${describeFault(error)}`);
  }
  return encoded === undefined ? { handed } : { handed, encoded };
}

function recordYield(state: IteratorState, raw: unknown): unknown {
  const time = now();
  const { handed, encoded } = hand(state, raw, `${state.pointer}/yields/${state.yields}/value`);
  if (encoded !== undefined && settle(state, { kind: "yield", value: encoded.value }, time)) state.yields += 1;
  return handed;
}

// Ends the record. An early end keeps no value, because the app stopped and the value it passed
// to `return` is its own. A thrown value reaches the app by identity, so it skips the result function.
function recordEnd(state: IteratorState, end: "return" | "throw" | "early", raw?: unknown): unknown {
  const time = now();
  state.live = false;
  if (end === "early") {
    settle(state, { kind: "end", end }, time);
    return raw;
  }
  let handed = raw;
  let value: EncodeResult | undefined;
  if (end === "return") {
    if (raw === undefined) {
      settle(state, { kind: "end", end }, time);
      return raw;
    }
    const taken = hand(state, raw, `${state.pointer}/end/value`);
    handed = taken.handed;
    value = taken.encoded;
  } else {
    try {
      value = encodeValue(raw);
    } catch (error) {
      stop(state, `The Recorder failed to encode the value the iterator threw: ${describeFault(error)}`);
    }
  }
  if (value !== undefined) settle(state, { kind: "end", end, value: value.value }, time);
  return handed;
}

// `completeEncoded` runs first: every handle here came from `encodeValue`, whose pointer may have
// moved. It moves the new value's Reference_Ids past those already in the result, in place, so the `settle` event carries the same ids the merge will find there. The
// Settlement_Position is global, so the in-memory copy holds 0 and the merge sets the real one
// from `time`.
function settle(state: IteratorState, event: SettledEvent, time: number): boolean {
  try {
    const handle = state.handle();
    if (handle === undefined) throw new Error("the iterator has no pending handle");
    completeEncoded(handle, { ...event, at: 0 });
    appendEvent({ type: "settle", id: state.call, pointer: state.pointer, settled: event, time });
    return true;
  } catch (error) {
    stop(state, `The Recorder failed to record a step of the iterator: ${describeFault(error)}`);
    return false;
  }
}

// Stops recording this iterator and says so once. The values the app takes still reach it unchanged.
function stop(state: IteratorState, detail: string): void {
  if (state.stopped) return;
  state.live = false;
  state.stopped = true;
  writeNotProvable({ call: state.call }, "unsupported", `${detail}, so later values the app takes from it are not recorded`);
}
