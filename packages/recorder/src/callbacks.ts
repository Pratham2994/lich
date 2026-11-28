// The callback wrappers of Requirement 10: every app function the app passes to a recorded call
// reaches the Target as a wrapper whose calls are recorded as `callback` Soul_Calls. It runs inside
// each Test_Process, and the Jest setup file bundles it as CommonJS, so it must not use
// `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`.
import { types } from "node:util";
import { currentContext, runInAppCallback } from "./context.js";
import { recordCall, shareCallbackId, writeNotProvable, type CallRunner, type CallSpec } from "./recording.js";

type AnyFunction = (...args: never[]) => unknown;

// One wrapper per app function, so passing the same function twice gives the Target the same
// wrapper and the soul the same Callback_Id (10.2). Weak, so a wrapper lives only as long as its
// app function.
const wrappers = new WeakMap<AnyFunction, AnyFunction>();
// The wrappers themselves. The Target can hand a wrapper back to the app, and the app can pass it
// in again; wrapping it a second time would record each call twice.
const ownWrappers = new WeakSet<AnyFunction>();

// The Target, and libraries such as `async`, read a callback's arity and its async tag to decide
// how to call it, so the wrapper must show the same ones as the app function or the Target would
// take a different path than it does without the Recorder.
function copyShape(wrapper: AnyFunction, fn: AnyFunction): void {
  for (const key of ["length", "name"] as const) {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(fn, key);
      if (descriptor !== undefined) Object.defineProperty(wrapper, key, descriptor);
    } catch {
      // A frozen or exotic app function keeps the wrapper's own value; the call still records.
    }
  }
  try {
    const tag: unknown = (fn as unknown as Record<symbol, unknown>)[Symbol.toStringTag];
    if (typeof tag === "string") {
      Object.defineProperty(wrapper, Symbol.toStringTag, { value: tag, configurable: true });
    }
  } catch {
    // The tag is only read for its value; a getter that throws leaves the wrapper untagged.
  }
}

// Outside every recorded call no `duringCall` is known, so the app function runs in whatever
// context the caller has, and the soul says the Callback_Id cannot be tied to a call. The entry is
// written before the app function runs, so it is on disk even if the function throws.
const runOutside: CallRunner = (call, fn) => {
  writeNotProvable(
    { call },
    "unsupported",
    "The Target called the callback outside a recorded call, so no duringCall is known for it",
  );
  return fn();
};

// Returns the stable wrapper of an app function (10.1, 10.2). A wrapper given back returns itself.
export function wrapCallback<F extends AnyFunction>(fn: F): F {
  if (ownWrappers.has(fn)) return fn;
  const existing = wrappers.get(fn);
  if (existing !== undefined) return existing as F;

  // A `function`, not an arrow, so the Target's `this` and a `new` call reach the app function.
  const wrapper = function (this: unknown, ...args: unknown[]): unknown {
    const newTarget: unknown = new.target;
    const context = currentContext();
    const during = context.kind === "recorded" ? context.call : undefined;
    // 10.3: the app function runs in *app callback of Y*, so an app call into the Target from it
    // is recorded with `duringCall` Y (10.4) and not left out as an inner call of Y.
    const run: CallRunner = during === undefined ? runOutside : (_call, body) => runInAppCallback(during, body);
    const spec: CallSpec = {
      target: { kind: "callback", callbackId },
      args,
      // An arrow, so `this` is the Target's `this` for the wrapper.
      invoke: (callArgs): unknown =>
        newTarget === undefined
          ? (Reflect.apply(fn, this, callArgs) as unknown)
          : // `new wrapper()` builds the object from the app function's prototype, as it would
            // without the Recorder.
            Reflect.construct(fn, callArgs, newTarget === wrapper ? fn : (newTarget as AnyFunction)),
      // Only the fault path before the call-start names this. Outside a recorded call there is no
      // call to name, so it falls back to the module.
      owner: { object: fn, at: during === undefined ? { exportPath: [] } : { call: during } },
      run,
    };
    // `recordCall` throws the app function's thrown value itself, so it reaches the Target by
    // identity (10.5).
    return recordCall(spec, during);
  } as unknown as F;

  const callbackId = shareCallbackId(wrapper, fn);
  copyShape(wrapper, fn);
  wrappers.set(fn, wrapper);
  ownWrappers.add(wrapper);
  return wrapper;
}

// For `CallSpec.targetArgs`: the arguments the Target receives, with each app function swapped for
// its wrapper (5.7, 10.1). Only direct arguments are swapped, because swapping a function inside
// an object would mean handing the Target a copy of the app's object. A Proxy is left alone: the
// Wrapped_Values the app got from the Target are Proxies, and they are Target functions, which
// the call context already handles.
export function wrapArgs(args: readonly unknown[]): readonly unknown[] {
  return args.map((arg) => (typeof arg === "function" && !types.isProxy(arg) ? wrapCallback(arg as AnyFunction) : arg));
}
