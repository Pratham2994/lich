// Records how a promise that a recorded call returned settles, while the app keeps the Target's
// own promise and Node still reports a rejection the app leaves unhandled (Requirement 9, R-D12).
// It runs inside each Test_Process, and the Jest setup file bundles it as CommonJS, so it must not
// use `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`. The result
// function comes in as an argument, so this module does not import `wrap.ts`.
import { promiseHooks } from "node:v8";
import { types } from "node:util";
import type { EncodeResult, PendingHandle } from "@lich/core";
import { instrumentKindOf, instrumentObject } from "./builtins.js";
import { instrumentIterator, iteratorKind, type ResultFunction, type ValuePlace } from "./iterators.js";
import { completeEncoded, describeFault, encodeValue, writeNotProvable } from "./recording.js";
import { appendEvent, now, type LocalCallId, type SettledEvent } from "./writer.js";

type AnyMethod = (this: unknown, ...args: unknown[]) => unknown;

// Taken at load, so a replaced global or prototype method cannot change what the Recorder runs.
const NativePromise = Promise;
const promiseProto: object = Promise.prototype;
// eslint-disable-next-line @typescript-eslint/unbound-method -- always called with `Reflect.apply` on a promise
const promiseThen = Promise.prototype.then as AnyMethod;

// Says whether anyone, the Target or the app, attached a handler to a promise. Every route that
// attaches one makes a derived promise whose `parent` is that promise: `then`, `catch`, `finally`,
// `await` (a throwaway promise inside V8), `Promise.all` and an async function that returns it.
// `Promise.resolve(p)` makes none, and Node does not count it as a handler either. A probe on
// Node 22.23.5 and 24.21.0 matched Node's reports with and without the Recorder in all these cases.
interface HandlerTracker {
  // A handler was attached before the Recorder started watching, for example by the Target before
  // it returned the promise, or at load.
  hadHandler(promise: object): boolean;
  // Runs `onHandler` each time a handler is attached from now on.
  watch(promise: object, onHandler: () => void): void;
  // Runs `fn` with the Recorder's own handlers left uncounted.
  unseen(fn: () => void): void;
}

// The global symbol registry and the `node:v8` module object are the same in every Jest test file
// of a worker, while each test file loads its own copy of this module. Sharing one tracker keeps
// one hook per thread instead of one more for each test file. The tracker keeps the realm of the
// first copy alive for the life of the worker.
const TRACKER_KEY = Symbol.for("lich.recorder.promise-handlers");

function createTracker(): HandlerTracker {
  // A base constructor that returns its argument lets a class add its private field to any object.
  // The mark is invisible to the app's reflection and Proxy traps, and costs about 40 to 90 ns per
  // derived promise, where a WeakSet entry for every promise of the process cost 400 to 1,400 ns.
  const passThrough = function (target: object): object {
    return target;
  } as unknown as new (target: object) => object;
  class Mark extends passThrough {
    #continued = true;
    static add(target: object): void {
      if (!(#continued in target)) new Mark(target);
    }
    static has(target: object): boolean {
      return #continued in target;
    }
  }
  // For an object V8 will not give a private field to; rare, so the WeakSet cost does not matter.
  const unmarkable = new WeakSet<object>();
  const watchers = new WeakMap<object, () => void>();
  let quiet = false;
  // Never stopped: the Target can attach a handler at any time before it first returns the
  // promise, even at load, so the hook must run from the moment this module loads, which is before
  // the Target loads. A throw here would reach V8's promise code, so nothing may escape.
  promiseHooks.onInit((_promise: Promise<unknown>, parent: Promise<unknown> | undefined) => {
    if (parent === undefined || quiet) return;
    try {
      const watcher = watchers.get(parent);
      if (watcher !== undefined) {
        watcher();
        return;
      }
      try {
        Mark.add(parent);
      } catch {
        unmarkable.add(parent);
      }
    } catch {
      // Nothing may reach the code that created the promise.
    }
  });
  return {
    hadHandler: (promise) => Mark.has(promise) || unmarkable.has(promise),
    watch: (promise, onHandler) => {
      watchers.set(promise, onHandler);
    },
    unseen: (fn) => {
      const saved = quiet;
      quiet = true;
      try {
        fn();
      } finally {
        quiet = saved;
      }
    },
  };
}

// Undefined when the hook cannot be set, so the promise is left as it is.
const tracker: HandlerTracker | undefined = (() => {
  try {
    const shared = Reflect.get(promiseHooks, TRACKER_KEY) as HandlerTracker | undefined;
    if (shared !== undefined) return shared;
    const created = createTracker();
    Reflect.defineProperty(promiseHooks, TRACKER_KEY, { value: created });
    return created;
  } catch {
    return undefined;
  }
})();

interface PromiseState {
  readonly promise: object;
  readonly call: LocalCallId;
  readonly pointer: string;
  readonly result: ResultFunction;
  readonly handle: () => PendingHandle | undefined;
  // The Target or the app attached a handler to the promise, so Node would not report its rejection.
  handled: boolean;
  // The rejected promise that carries an unhandled rejection to Node in place of the Target's.
  mirror: Promise<never> | undefined;
  mirrorHandled: boolean;
  stopped: boolean; // the Not_Provable_Entry for a fault has been written
}

// One state per promise. A promise returned again by a later call keeps recording on the call
// that returned it first, so its settlement is never recorded twice.
const states = new WeakMap<object, PromiseState>();

// A native promise only: a Proxy would run its traps, and a non-native thenable is wrapped by
// `wrap.ts` as a plain object that holds a function.
export function isNativePromise(value: unknown): value is Promise<unknown> {
  return typeof value === "object" && value !== null && !types.isProxy(value) && types.isPromise(value);
}

// Watches the Target's own promise and gives it back, so the app holds the same object (9.1). The
// Tagged_Value of the call's result stays pending until the observer completes it (9.2, 9.3).
//
// Without `place`, the promise is the whole result of `call`, so its settle pointer is the root.
export function instrumentPromise<T>(promise: T, call: LocalCallId, result: ResultFunction, place?: ValuePlace): T {
  if (!isNativePromise(promise)) return promise;
  if (states.has(promise)) {
    writeNotProvable(
      { call },
      "unsupported",
      "The call returned a promise that an earlier recorded call returned, so its settlement is recorded on the earlier call only",
    );
    return promise;
  }
  const refusal = cannotInstrument(promise);
  if (refusal !== undefined || tracker === undefined) {
    // No observer is attached, so Node treats the promise exactly as it would without the Recorder.
    const why = refusal ?? "The Recorder could not watch for handlers on promises";
    writeNotProvable({ call }, "unsupported", `${why}, so its settlement and later calls on its value are not recorded`);
    return promise;
  }
  let handle: () => PendingHandle | undefined;
  if (place === undefined) {
    // The whole result is encoded the same way after the result function runs, so a settle event
    // fits it at the root.
    try {
      const own = encodeValue(promise).pending.find((h) => h.kind === "promise" && h.pointer === "");
      handle = () => own;
    } catch (error) {
      writeNotProvable({ call }, "unsupported", `The Recorder failed to encode a promise, so its settlement is not recorded: ${describeFault(error)}`);
      return promise;
    }
  } else {
    handle = place.handle;
  }
  const state: PromiseState = {
    promise,
    call,
    pointer: place?.pointer ?? "",
    result,
    handle,
    // A handler the Target attached before it returned the promise keeps Node from reporting it.
    handled: tracker.hadHandler(promise),
    mirror: undefined,
    mirrorHandled: false,
    stopped: false,
  };
  states.set(promise, state);
  // Attached before the caller receives the promise, so the observer runs before every `then`
  // handler and `await` continuation of the app, even for a promise that has already settled
  // (9.9). The tracker leaves it uncounted, so it never stands for a handler of the Target or app.
  try {
    tracker.unseen(() => {
      void Reflect.apply(promiseThen, promise, [
        (value: unknown) => {
          onFulfilled(state, value);
        },
        (reason: unknown) => {
          onRejected(state, reason);
        },
      ]);
    });
  } catch (error) {
    states.delete(promise);
    writeNotProvable({ call }, "unsupported", `The Recorder failed to observe a promise, so its settlement is not recorded: ${describeFault(error)}`);
    return promise;
  }
  tracker.watch(promise, () => {
    markHandled(state);
  });
  return promise;
}

// Why the promise must be left as it is, or undefined when the Recorder can watch it.
function cannotInstrument(promise: object): string | undefined {
  // The species lookup of the observer's `then` would call a subclass constructor, or a
  // `constructor` getter the Target defined, which is Target code that would not run without the
  // Recorder.
  if (Object.getPrototypeOf(promise) !== promiseProto) return "The call returned an instance of a Promise subclass";
  if (Object.hasOwn(promise, "constructor")) return "The call returned a promise with its own constructor";
  return undefined;
}

// Marks that a handler was attached. Without the Recorder, Node would now treat the rejection as
// handled, and as handled late if it was already reported, so the mirror follows suit (9.5).
function markHandled(state: PromiseState): void {
  state.handled = true;
  if (state.mirror !== undefined && !state.mirrorHandled) {
    state.mirrorHandled = true;
    void Reflect.apply(promiseThen, state.mirror, [undefined, ignore]);
  }
}

function ignore(): void {
  // The reason reaches the app through its own handler on the Target's promise.
}

// Attaches the Recorder's own handlers to a promise the app also gets, such as an async iterator
// step, without counting them as a handler. A rejection that neither the Target nor the app
// handles is carried to Node by a mirror, as for a call's promise (9.4, 9.5). False when the
// promise cannot be watched this way; the caller then attaches its handlers as before.
export function observeUncounted(promise: object, onFulfilled: (value: unknown) => void, onRejected: (reason: unknown) => void): boolean {
  if (tracker === undefined || cannotInstrument(promise) !== undefined) return false;
  const watch = { handled: tracker.hadHandler(promise), mirror: undefined as Promise<never> | undefined, mirrorHandled: false };
  try {
    tracker.unseen(() => {
      void Reflect.apply(promiseThen, promise, [
        onFulfilled,
        (reason: unknown) => {
          onRejected(reason);
          if (watch.handled) return;
          try {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            watch.mirror = new NativePromise<never>((_resolve, reject) => reject(reason));
          } catch {
            // A promise built from the native constructor cannot fail here; nothing may reach the app.
          }
        },
      ]);
    });
  } catch {
    return false;
  }
  tracker.watch(promise, () => {
    watch.handled = true;
    if (watch.mirror !== undefined && !watch.mirrorHandled) {
      watch.mirrorHandled = true;
      void Reflect.apply(promiseThen, watch.mirror, [undefined, ignore]);
    }
  });
  return true;
}

// Neither handler may throw, or the observer's own derived promise would reject and Node would
// report a rejection the app never had.
function onFulfilled(state: PromiseState, value: unknown): void {
  try {
    const time = now();
    let encoded: EncodeResult | undefined;
    const valuePlace: ValuePlace = {
      pointer: `${state.pointer}/state/value`,
      handle: () => encoded?.pending.find((h) => h.pointer === ""),
    };
    // Before encoding, so an Instance_Id the rules give appears in the settled Tagged_Value, and
    // before the app's handlers, which run after this observer (9.10, 9.11).
    applySettledRules(value, state.call, state.result, valuePlace);
    try {
      encoded = encodeValue(value);
    } catch (error) {
      stop(state, `The Recorder failed to encode the value the promise settled with: ${describeFault(error)}`);
      return;
    }
    settle(state, { kind: "fulfilled", value: encoded.value }, time);
  } catch (error) {
    stop(state, `The Recorder failed on the value the promise settled with: ${describeFault(error)}`);
  }
}

function onRejected(state: PromiseState, reason: unknown): void {
  try {
    const time = now();
    let encoded: EncodeResult | undefined;
    try {
      encoded = encodeValue(reason);
    } catch (error) {
      stop(state, `The Recorder failed to encode the reason the promise rejected with: ${describeFault(error)}`);
    }
    if (encoded !== undefined) settle(state, { kind: "rejected", reason: encoded.value }, time);
  } catch (error) {
    stop(state, `The Recorder failed on the reason the promise rejected with: ${describeFault(error)}`);
  }
  // The observer counts as a handler, so without this an unhandled rejection would go unreported.
  // The mirror carries the same reason by identity and is left unhandled, so Node's
  // `unhandledRejection` path sees it as it would see the Target's promise (9.4).
  if (!state.handled) {
    try {
      state.mirror = new NativePromise<never>((_resolve, reject) => {
        // The reason must be the Target's own value by identity, whatever its type.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        reject(reason);
      });
    } catch {
      // A promise built from the native constructor cannot fail here; nothing may reach the app.
    }
  }
}

// `completeEncoded` runs first: it moves the settled value's Reference_Ids past those already in
// the result, in place, so the `settle` event carries the ids the merge will find there. The
// Settlement_Position is global, so the in-memory copy holds 0 and the merge sets the real one
// from `time`.
function settle(state: PromiseState, event: SettledEvent, time: number): void {
  try {
    const handle = state.handle();
    if (handle === undefined) throw new Error("the promise has no pending handle");
    completeEncoded(handle, { ...event, at: 0 });
    appendEvent({ type: "settle", id: state.call, pointer: state.pointer, settled: event, time });
  } catch (error) {
    stop(state, `The Recorder failed to record the settlement of the promise: ${describeFault(error)}`);
  }
}

// Says once that this promise's record is incomplete. The app still receives the settlement
// unchanged, and the handler checks keep working.
function stop(state: PromiseState, detail: string): void {
  if (state.stopped) return;
  state.stopped = true;
  writeNotProvable({ call: state.call }, "unsupported", `${detail}, so the record of this promise is incomplete`);
}

// A value that `wrap.ts` would hand over as a Proxy: a function, or a plain object with a function
// as an own data property. Only descriptors are read, so no getter runs.
function needsReplacement(value: unknown): boolean {
  if (typeof value === "function") return true;
  if (typeof value !== "object" || value === null || types.isProxy(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  if (proto !== null && proto !== Object.prototype) return false;
  return Reflect.ownKeys(value).some((key) => typeof Object.getOwnPropertyDescriptor(value, key)?.value === "function");
}

// The settled-value rules (9.10, 9.11, 11.1, 11.4, 11.7). The app receives the settled value from
// the Target's own promise, so the Recorder can only act on the value in place and never hands
// over a replacement. `call` is the call that returned the promise or the thenable. `place` says
// where the value sits in that call's result; the resolve wrapper of a non-native thenable has
// none, because there the value is an argument of a `callback` Soul_Call. Returns the same value.
export function applySettledRules<T>(value: T, call: LocalCallId, result: ResultFunction, place?: ValuePlace): T {
  try {
    if (instrumentKindOf(value) !== undefined) {
      // Also writes the entries for a frozen object (11.1) and a getter on the chain (11.4), and
      // leaves an object that already has an Instance_Id as it is.
      return instrumentObject(value, call, result);
    }
    if (iteratorKind(value) !== undefined) {
      if (place !== undefined) return instrumentIterator(value as object, call, result, place) as T;
      writeNotProvable(
        { call },
        "unsupported",
        "A thenable settled with an iterator, so the values the app takes from it are not recorded",
      );
      return value;
    }
    if (needsReplacement(value)) {
      writeNotProvable(
        { call },
        "unsupported",
        `The promise settled with a ${typeof value === "function" ? "function" : "plain object that holds functions"}, which would need a replacement, so later calls on the settled value are not recorded`,
      );
    }
  } catch (error) {
    writeNotProvable(
      { call },
      "unsupported",
      `The Recorder failed on a settled value, so later calls on it are not recorded: ${describeFault(error)}`,
    );
  }
  return value;
}
