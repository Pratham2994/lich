// The call context: which recorded call, if any, the running code belongs to (R-D14). It runs
// inside each Test_Process, and the Jest setup file bundles it as CommonJS, so it must not use
// `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`.
import { AsyncLocalStorage } from "node:async_hooks";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { LocalCallId } from "./writer.js";

export type CallContext =
  // Target code of the recorded call `call`, in its synchronous part or in async work it started.
  | { readonly kind: "recorded"; readonly call: LocalCallId }
  // An app function that the Target invoked through the callback wrapper, passed by `passedBy`.
  | { readonly kind: "app-callback"; readonly passedBy: LocalCallId }
  // The app's own code.
  | { readonly kind: "app" };

const APP: CallContext = Object.freeze({ kind: "app" });

// The synchronous frame variable. It covers the built-in methods, which skip `als.run`, and is
// read first because it is cheaper than the store. Between jobs of the event loop it is always
// undefined, because every setter restores it in a `finally` block.
let current: CallContext | undefined;

// Carries the context into timers, microtasks and promise continuations that the code starts, so
// the context outlives the synchronous part of a call.
const als = new AsyncLocalStorage<CallContext>();

export function currentContext(): CallContext {
  return current ?? als.getStore() ?? APP;
}

// For every entry point that runs Target code: calls and `new` calls, Proxy method calls, class
// instance methods and iterator `next`, `return` and `throw`.
export function runInRecordedCall<T>(call: LocalCallId, fn: () => T): T {
  const context: CallContext = { kind: "recorded", call };
  const saved = current;
  current = context;
  try {
    return als.run(context, fn);
  } finally {
    current = saved;
  }
}

// For the built-in methods of a RegExp, Map, Set or Date. They start no async work, so `als.run`
// would only add cost; a callback they invoke sets its own context through the callback wrapper.
export function runInBuiltinCall<T>(call: LocalCallId, fn: () => T): T {
  const saved = current;
  current = { kind: "recorded", call };
  try {
    return fn();
  } finally {
    current = saved;
  }
}

// For the callback wrapper, so that app calls into the Target from inside the callback, now or
// after its own `await`, are recorded with `duringCall` set to `passedBy` (10.4, 10.7).
export function runInAppCallback<T>(passedBy: LocalCallId, fn: () => T): T {
  const context: CallContext = { kind: "app-callback", passedBy };
  const saved = current;
  current = context;
  try {
    return als.run(context, fn);
  } finally {
    current = saved;
  }
}

const windows = process.platform === "win32";

// Vitest reports forward slashes for files it transforms and ESM frames carry `file:` URLs, so
// both sides of a comparison go through this.
export function normaliseFile(name: string): string {
  let path = name;
  if (path.startsWith("file:")) {
    try {
      path = fileURLToPath(path);
    } catch {
      // A malformed URL cannot name a file in either folder, so the raw name is compared as is.
    }
  }
  path = resolve(path);
  return windows ? path.toLowerCase() : path;
}

function isInside(file: string, folder: string): boolean {
  if (file === folder) return true;
  // `resolve` keeps the trailing separator only for a root, which must not get a second one.
  const prefix = folder.endsWith(sep) ? folder : folder + sep;
  return file.startsWith(prefix);
}

// Room for the Recorder's own frames (entry point, Proxy trap, recording function) and for
// built-in frames without a file name, such as `Array.prototype.forEach`, before the caller.
const CALLER_STACK_LIMIT = 16;

// Captures CallSites without the app's own stack formatting, which may be a source-map mapper
// or may throw, and leaves both settings as they were for the app.
function captureCallSites(limit: number, above?: (...args: never[]) => unknown): readonly NodeJS.CallSite[] {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- saved only to be put back, never called here
  const savedPrepare = Error.prepareStackTrace;
  const savedLimit = Error.stackTraceLimit;
  try {
    Error.prepareStackTrace = (_error, sites) => sites;
    Error.stackTraceLimit = limit;
    const holder: { stack?: unknown } = {};
    Error.captureStackTrace(holder, above);
    // V8 formats the stack when `stack` is first read, so it must be read before the restore.
    const sites = holder.stack;
    return Array.isArray(sites) ? (sites as NodeJS.CallSite[]) : [];
  } catch {
    // A frozen `Error` or an odd realm gives no frames; the caller check then treats the call as
    // the app's, which records it, instead of breaking the app's call.
    return [];
  } finally {
    Error.prepareStackTrace = savedPrepare;
    Error.stackTraceLimit = savedLimit;
  }
}

// The folder of the file that holds this module: `dist` for `dist/*.js`, and also for the Jest
// bundle `dist/jest-setup.cjs`, which holds every runtime module in one file. The first frame of
// a capture made here is this module's own code, which works where `import.meta` is unavailable.
const ownFolder: string | undefined = (() => {
  const name = captureCallSites(1)[0]?.getFileName();
  return name ? dirname(normaliseFile(name)) : undefined;
})();

let targetFolderInput: string | undefined;
let targetFolder = "";

// Whether the direct caller of the entry point that calls this is code inside the Target_Copy
// folder. Used only in the *app* context, where Target code can still run through a listener the
// Target added to an app emitter, a function it passed to an app callback, or fake timers.
// It looks at the direct caller only, so a dependency of the Target outside the Target_Copy looks
// like the app; that is part of the R2 item on calls other packages make into the Target.
export function callerIsInTarget(targetCopyDir: string): boolean {
  if (targetCopyDir !== targetFolderInput) {
    targetFolderInput = targetCopyDir;
    targetFolder = normaliseFile(targetCopyDir);
  }
  for (const site of captureCallSites(CALLER_STACK_LIMIT, callerIsInTarget)) {
    const name = site.getFileName();
    // Built-in frames, such as `Array.prototype.forEach`, have no file name.
    if (!name || name.startsWith("node:")) continue;
    const file = normaliseFile(name);
    if (ownFolder !== undefined && isInside(file, ownFolder)) continue;
    return isInside(file, targetFolder);
  }
  // No caller frame within the limit: nothing shows Target code made the call, so it is the app's.
  return false;
}
