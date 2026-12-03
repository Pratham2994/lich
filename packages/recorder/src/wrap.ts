// Wraps the Target's exports and the values its calls return, so the app's calls on them are
// recorded (Requirements 5 and 6). It runs inside each Test_Process, and the Jest setup file bundles
// it as CommonJS, so it must not use `import.meta`, top-level await, `node:module` or
// `process.getBuiltinModule`. `builtins.ts`, `promises.ts` and `iterators.ts` take `wrapResult` as
// an argument, so none of them imports this module.
import { types } from "node:util";
import { instrumentKindOf, instrumentObject } from "./builtins.js";
import { wrapCallback } from "./callbacks.js";
import { currentContext } from "./context.js";
import { instrumentIterator, iteratorKind, type ResultFunction, type ValuePlace } from "./iterators.js";
import { applySettledRules, instrumentPromise, isNativePromise } from "./promises.js";
import {
  assignInstanceId,
  describeFault,
  encodeValue,
  enterCall,
  writeNotProvable,
  type CallSpec,
  type CallTarget,
  type NotProvableAt,
} from "./recording.js";
import type { LocalCallId } from "./writer.js";

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;
type AnyConstructor = new (...args: unknown[]) => object;
type Key = string | symbol;

// What a Proxy's calls become in the soul. An export is named by its Export_Path (5.1 to 5.3). A
// returned value has no Export_Path, so its calls are `method` calls on its Instance_Id (6.1, 6.2).
type Owner =
  | { readonly kind: "export"; readonly path: readonly string[]; readonly subpath?: string }
  | { readonly kind: "returned"; readonly call: LocalCallId; readonly instanceId: string };

interface ProxyState {
  readonly original: object;
  readonly owner: Owner;
  // Set once the Proxy exists; the traps compare `newTarget` and the receiver with it.
  proxy: object | undefined;
  // One wrapper per member function of a returned value, so `obj.m === obj.m` holds for the app.
  readonly members: Map<Key, { readonly fn: AnyFunction; readonly wrapper: AnyFunction }>;
  // A non-native thenable, whose resolve function gets the settled-value rules.
  readonly thenable: boolean;
}

// One Proxy per original object (6.6), so identity checks the app makes between two reads of the
// same value hold, and a builder that returns `this` hands back the same Proxy and Instance_Id.
const proxyOf = new WeakMap<object, object>();
// Every Proxy this module made, member wrappers included, back to its original. The Target gets
// originals, as it would without the Recorder, and core's `encode` would mark a Proxy unsupported.
const originalOf = new WeakMap<object, object>();
// Not_Provable_Entries already written, per object, so each object gets one entry per cause.
const noted = new WeakMap<object, Set<string>>();
const notedPaths = new Set<string>();

// Taken at load, so a replaced global cannot change the names a soul gives.
const wellKnownNames: ReadonlyMap<symbol, string> = new Map(
  Reflect.ownKeys(Symbol).flatMap((key) => {
    const value: unknown = Object.getOwnPropertyDescriptor(Symbol, key)?.value;
    return typeof key === "string" && typeof value === "symbol" ? [[value, `Symbol.${key}`] as const] : [];
  }),
);

// A unique or registered symbol has no name a replay could look up, as in `builtins.ts`.
function memberName(key: Key): string | undefined {
  return typeof key === "string" ? key : wellKnownNames.get(key);
}

function unwrap(value: unknown): unknown {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") return value;
  return originalOf.get(value) ?? value;
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || proto === Object.prototype;
}

// The test `promises.ts` uses: an own data property holds a function. Only descriptors are read,
// so no getter runs. An exports object also counts when it has an accessor, because compiled
// CommonJS re-exports each name through a getter.
function holdsFunction(value: object, accessorsCount: boolean): boolean {
  return Reflect.ownKeys(value).some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && (typeof descriptor.value === "function" || (accessorsCount && descriptor.get !== undefined));
  });
}

// An ESM namespace such as `{ default: { parse } }` holds its functions one level down, so a plain
// export object is wrapped when a function sits in it or in a plain object below it. A data-only
// export stays the original, so `structuredClone` and the like still work on it.
function exportHoldsFunction(value: object, seen: Set<object>): boolean {
  if (!isPlainObject(value) || types.isProxy(value) || seen.has(value)) return false;
  seen.add(value);
  if (holdsFunction(value, true)) return true;
  return Reflect.ownKeys(value).some((key) => {
    const inner: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
    return typeof inner === "object" && inner !== null && exportHoldsFunction(inner, seen);
  });
}

function subpathOf(owner: Extract<Owner, { kind: "export" }>): { subpath?: string } {
  return owner.subpath === undefined ? {} : { subpath: owner.subpath };
}

function isThenable(value: object): boolean {
  return typeof Object.getOwnPropertyDescriptor(value, "then")?.value === "function";
}

function atOf(owner: Owner): NotProvableAt {
  return owner.kind === "export" ? exportAt(owner.path, owner.subpath) : { call: owner.call };
}

function exportAt(path: readonly string[], subpath: string | undefined): NotProvableAt {
  return subpath === undefined ? { exportPath: path } : { exportPath: path, subpath };
}

function pathLabel(path: readonly string[], subpath?: string): string {
  const name = path.length === 0 ? "the module" : path.join(".");
  return subpath === undefined ? name : `${name} of ${subpath}`;
}

function noteOnce(object: object, cause: string, at: NotProvableAt, detail: string): void {
  let causes = noted.get(object);
  if (causes === undefined) {
    causes = new Set();
    noted.set(object, causes);
  }
  if (causes.has(cause)) return;
  causes.add(cause);
  writeNotProvable(at, "unsupported", detail);
}

// Inner calls of a recorded call leave no trace (10.6), so a note about an unrecorded call is
// written only for the app's own calls.
function inRecordedCall(): boolean {
  return currentContext().kind === "recorded";
}

// Wraps a module's exports. `hooks.ts` passes `module.exports` of a CommonJS Target, which can be
// any value, with no path, and the namespace of an ESM Target with no path, so a named export `x`
// gets the Export_Path `["x"]` and the default export `["default"]`. Values that cannot be wrapped
// are returned unchanged.
// `subpath` names a module inside the package that the app loaded by path, such as "v4" for
// `require("uuid/v4")`; its calls carry it so a replay loads the same module.
export function wrapNamespace(value: unknown, exportPath: readonly string[] = [], subpath?: string): unknown {
  try {
    return wrapExport(value, [...exportPath], subpath);
  } catch (error) {
    writeNotProvable(
      exportAt([...exportPath], subpath),
      "unsupported",
      `The Recorder failed to wrap ${pathLabel(exportPath, subpath)}, so calls on it are not recorded: ${describeFault(error)}`,
    );
    return value;
  }
}

function wrapExport(value: unknown, path: readonly string[], subpath: string | undefined): unknown {
  if (typeof value !== "function" && (typeof value !== "object" || value === null)) return value;
  const known = proxyOf.get(value);
  if (known !== undefined) return known;
  if (types.isProxy(value)) return value;
  if (typeof value === "function" || exportHoldsFunction(value, new Set())) {
    return createProxy(value, subpath === undefined ? { kind: "export", path } : { kind: "export", path, subpath });
  }
  // An exported RegExp, Map, Set, class instance, promise or iterator has no call that returned
  // it, so no Soul_Call could carry its Instance_Id. A Date only gets read in practice, so it is
  // left out to keep the soul free of entries that say nothing.
  const kind = instrumentKindOf(value);
  const stateful = (kind !== undefined && kind !== "date") || isNativePromise(value) || iteratorKind(value) !== undefined;
  const key = JSON.stringify([subpath ?? "", path]);
  if (stateful && !notedPaths.has(key)) {
    notedPaths.add(key);
    writeNotProvable(
      exportAt([...path], subpath),
      "unsupported",
      `The export ${pathLabel(path, subpath)} is an object the Recorder cannot wrap, so calls on it are not recorded`,
    );
  }
  return value;
}

function createProxy(original: object, owner: Owner, thenable = false): object {
  const state: ProxyState = { original, owner, proxy: undefined, members: new Map(), thenable };
  // Only `apply`, `construct` and `get` are trapped. Every other operation reaches the original,
  // so `typeof`, `instanceof`, `Array.isArray`, `Object.keys` and descriptors stay its own (6.6).
  // `apply` and `construct` only ever run for a function target.
  const proxy = new Proxy(original, {
    apply: (_target, thisArg: unknown, args: unknown[]): unknown => callValue(state, thisArg, args),
    construct: (_target, args: unknown[], newTarget: object): object => constructValue(state, args, newTarget),
    get: (_target, key, receiver: unknown): unknown => getMember(state, key, receiver),
  });
  state.proxy = proxy;
  proxyOf.set(original, proxy);
  originalOf.set(proxy, original);
  return proxy;
}

// The arguments the Target receives (5.7): the caller's own values, except that a Wrapped_Value
// goes back to its original and an app function becomes its callback wrapper (10.1). A Proxy the
// Recorder did not make is left alone, as `wrapArgs` does.
function targetArgsOf(callerArgs: readonly unknown[]): (plain: readonly unknown[]) => readonly unknown[] {
  return (plain) =>
    plain.map((value, i) => {
      if (value !== callerArgs[i]) return value;
      return typeof value === "function" && !types.isProxy(value) ? wrapCallback(value as AnyFunction) : value;
    });
}

function specFor(state: ProxyState, target: CallTarget, args: readonly unknown[], invoke: CallSpec["invoke"]): CallSpec {
  const plain = args.map(unwrap);
  const toTarget = targetArgsOf(args);
  let given: readonly unknown[] = plain;
  return {
    target,
    // The originals are encoded, so a Wrapped_Value the app passes back carries its Instance_Id
    // and not an Unsupported_Marker for a Proxy.
    args: plain,
    invoke,
    owner: { object: state.original, at: atOf(state.owner) },
    targetArgs: (values) => (given = toTarget(values)),
    // A Target that returns one of its arguments, as `extend(target, source)` does, hands the app
    // its own value back by identity, never a Proxy or a callback wrapper of it.
    result: (raw, call) => {
      for (let i = 0; i < args.length; i++) {
        if (raw === given[i] || raw === plain[i]) return args[i];
      }
      return wrapResult(raw, call);
    },
  };
}

function callValue(state: ProxyState, thisArg: unknown, args: unknown[]): unknown {
  const fn = state.original as AnyFunction;
  const self = unwrap(thisArg);
  // The soul format has no `call` on an Instance_Id, so a call of a returned function is a
  // `method` call on it with the empty member name, which stands for calling the value itself.
  const target: CallTarget =
    state.owner.kind === "export"
      ? { kind: "call", exportPath: state.owner.path, ...subpathOf(state.owner) }
      : { kind: "method", instanceId: state.owner.instanceId, member: "" };
  return enterCall(specFor(state, target, args, (callArgs) => Reflect.apply(fn, self, callArgs)));
}

function constructValue(state: ProxyState, args: unknown[], newTarget: object): object {
  const ctor = state.original as AnyConstructor;
  const owner = state.owner;
  // `new` on the Proxy itself builds from the original, so the prototype and private fields are
  // the Target's. A subclass the app wrote keeps its own `newTarget`.
  const ownNew = newTarget === state.proxy;
  const realTarget = ownNew ? ctor : (unwrap(newTarget) as AnyConstructor);
  if (owner.kind === "export" && ownNew) {
    return enterCall(
      specFor(state, { kind: "construct", exportPath: owner.path, ...subpathOf(owner) }, args, (callArgs) =>
        Reflect.construct(ctor, callArgs, ctor),
      ),
    ) as object;
  }
  if (!inRecordedCall()) {
    const detail =
      owner.kind === "returned"
        ? "The app used new on a function the Target returned, and the soul format has no construct call on an Instance_Id, so these calls are not recorded"
        : `The app built a subclass of ${pathLabel(owner.path)}, and a replay of new ${pathLabel(owner.path)} would build a different object, so these calls are not recorded`;
    noteOnce(state.original, "construct", atOf(owner), detail);
  }
  return Reflect.construct(ctor, args.map(unwrap), realTarget);
}

function getMember(state: ProxyState, key: Key, receiver: unknown): unknown {
  const original = state.original;
  // A getter sees the original as `this`, as it would without the Recorder.
  const value: unknown = Reflect.get(original, key, receiver === state.proxy ? original : receiver);
  const descriptor = Reflect.getOwnPropertyDescriptor(original, key);
  // Inherited members, such as `call` and `bind` from Function.prototype, stay as they are; a call
  // through them still reaches the `apply` trap. `prototype` stays the original's, or
  // `instanceof` against the Proxy would fail (6.6).
  if (descriptor === undefined || (typeof original === "function" && key === "prototype")) return value;
  const owner = state.owner;
  // The Proxy invariants make a read of a frozen data property give the stored value itself.
  if (descriptor.configurable === false && descriptor.writable === false) {
    if (typeof value === "function" && !inRecordedCall()) {
      noteOnce(
        original,
        `frozen:${String(key)}`,
        atOf(owner),
        `The member ${String(key)} is a frozen property, so the Recorder cannot hand over a wrapper and calls of it are not recorded`,
      );
    }
    return value;
  }
  if (owner.kind === "export") {
    // An Export_Path is a list of strings, so a symbol-keyed export stays as it is.
    return typeof key === "string" ? wrapExport(value, [...owner.path, key], owner.subpath) : value;
  }
  return typeof value === "function" ? memberWrapper(state, owner, key, value as AnyFunction) : value;
}

function memberWrapper(
  state: ProxyState,
  owner: Extract<Owner, { kind: "returned" }>,
  key: Key,
  fn: AnyFunction,
): unknown {
  const cached = state.members.get(key);
  if (cached?.fn === fn) return cached.wrapper;
  const name = memberName(key);
  if (name === undefined) {
    if (!inRecordedCall()) {
      noteOnce(
        state.original,
        `unnamed:${String(key)}`,
        atOf(owner),
        `The member ${String(key)} is keyed by a symbol a soul cannot name, so calls of it are not recorded`,
      );
    }
    return fn;
  }
  // A Proxy, not a new function, so the method keeps its own name, length and properties.
  const wrapper = new Proxy(fn, {
    apply: (_target, thisArg: unknown, args: unknown[]): unknown => callMember(state, owner, key, name, fn, thisArg, args),
  });
  originalOf.set(wrapper, fn);
  state.members.set(key, { fn, wrapper });
  return wrapper;
}

function callMember(
  state: ProxyState,
  owner: Extract<Owner, { kind: "returned" }>,
  key: Key,
  name: string,
  fn: AnyFunction,
  thisArg: unknown,
  args: unknown[],
): unknown {
  const self = unwrap(thisArg);
  if (self !== state.original) {
    // A replay calls the member on the returned value, so recording a call made with another
    // `this`, as after `const { m } = obj`, would claim a call the app did not make.
    if (!inRecordedCall()) {
      noteOnce(
        state.original,
        `this:${name}`,
        { call: owner.call },
        `The app called ${name === "" ? "the returned function" : name} with a this other than the value the Target returned, so such calls are not recorded`,
      );
    }
    return Reflect.apply(fn, self, args.map(unwrap));
  }
  const spec = specFor(state, { kind: "method", instanceId: owner.instanceId, member: name }, args, (callArgs) =>
    Reflect.apply(fn, self, callArgs),
  );
  if (state.thenable && key === "then" && spec.targetArgs !== undefined) {
    return enterCall({ ...spec, targetArgs: thenArgs(owner.call, spec.targetArgs) });
  }
  return enterCall(spec);
}

// The resolve function the engine passes to a thenable's `then` applies the settled-value rules
// before the recorded callback runs, so the callback's argument carries any Instance_Id they give,
// and the app receives the instrumented object or the value with its Not_Provable_Entry.
function thenArgs(
  call: LocalCallId,
  base: (plain: readonly unknown[]) => readonly unknown[],
): (plain: readonly unknown[]) => readonly unknown[] {
  return (plain) => {
    const args = base(plain);
    const recorded = args[0];
    if (typeof recorded !== "function" || recorded === plain[0]) return args;
    const resolve = function (this: unknown, ...values: unknown[]): unknown {
      applySettledRules(values[0], call, wrapResult);
      return Reflect.apply(recorded as AnyFunction, this, values);
    };
    return [resolve, ...args.slice(1)];
  };
}

// The result function every module passes on (5.6, 6.1, 6.2). It runs before the raw value is
// encoded, so an Instance_Id it gives the original appears in the result's Tagged_Value (6.3, 6.5).
// `place` says where the value sits when it is not the whole result of `call`, such as a value an
// iterator yields, and is passed on so a nested promise or iterator settles at the right pointer.
export const wrapResult: ResultFunction = (raw, call, place) => {
  try {
    return classify(raw, call, place);
  } catch (error) {
    writeNotProvable(
      { call },
      "unsupported",
      `The Recorder failed on a value the Target gave, so later calls on it are not recorded: ${describeFault(error)}`,
    );
    return raw;
  }
};

function classify(raw: unknown, call: LocalCallId, place: ValuePlace | undefined): unknown {
  if (typeof raw !== "function" && (typeof raw !== "object" || raw === null)) return raw;
  const known = proxyOf.get(raw);
  if (known !== undefined) return known;
  if (types.isProxy(raw)) return raw;
  if (isNativePromise(raw)) return instrumentPromise(raw, call, wrapResult, place);
  if (iteratorKind(raw) !== undefined) return instrumentIterator(raw, call, wrapResult, place);
  if (typeof raw === "function") {
    // `wrapCallback` gives a callback wrapper back unchanged. The Target handing one back to the app
    // must not get a Proxy too, or each call would be recorded twice.
    if (wrapCallback(raw as AnyFunction) === raw) return raw;
    return createProxy(raw, { kind: "returned", call, instanceId: assignInstanceId(raw) });
  }
  if (instrumentKindOf(raw) !== undefined) {
    const handed = instrumentObject(raw, call, wrapResult);
    noteNested(raw, call, false);
    return handed;
  }
  if (isPlainObject(raw) && holdsFunction(raw, false)) {
    const proxy = createProxy(raw, { kind: "returned", call, instanceId: assignInstanceId(raw) }, isThenable(raw));
    noteNested(raw, call, true);
    return proxy;
  }
  noteNested(raw, call, false);
  return raw;
}

const NESTED_KINDS: ReadonlyMap<string, string> = new Map([
  ["function", "function"],
  ["promise", "promise"],
  ["iterator", "iterator"],
  ["regexp", "RegExp"],
  ["map", "Map"],
  ["set", "Set"],
  ["class", "class instance"],
]);

// Only the top level of a value is wrapped or instrumented, plus the member functions of a
// returned plain object. Anything below that the app could call or await is left as it is, and the
// soul says so once for the call, instead of showing a nested promise as never settled. The check
// reads the Tagged_Value, which already walks the value safely and to the Depth_Limit.
function noteNested(raw: object, call: LocalCallId, membersRecorded: boolean): void {
  let root: unknown;
  try {
    root = encodeValue(raw).value;
  } catch {
    // The call's own encoding of the result reports the fault.
    return;
  }
  const work: unknown[] = [];
  const top = root as { t?: unknown; v?: unknown };
  if (membersRecorded && top.t === "object" && Array.isArray(top.v)) {
    for (const entry of top.v as { key?: { t?: unknown; kind?: unknown }; value?: { t?: unknown } }[]) {
      const key = entry.key;
      const named = key?.t === "string" || (key?.t === "symbol" && key.kind === "well-known");
      if (!(named && entry.value?.t === "function")) work.push(entry.value);
    }
  } else {
    work.push(...Object.values(top));
  }
  const seen = new Set<object>([top]);
  const kinds = new Set<string>();
  let count = 0;
  while (work.length > 0) {
    const item = work.pop();
    if (typeof item !== "object" || item === null || seen.has(item)) continue;
    seen.add(item);
    const t = (item as { t?: unknown }).t;
    const kind = typeof t === "string" ? NESTED_KINDS.get(t) : undefined;
    if (kind !== undefined) {
      count += 1;
      kinds.add(kind);
    }
    for (const child of Object.values(item)) work.push(child);
  }
  if (count === 0) return;
  writeNotProvable(
    { call },
    "unsupported",
    `The value from the Target holds ${count} nested value${count === 1 ? "" : "s"} the app could call or await (${[...kinds].join(", ")}), and the Recorder does not record calls on nested values or their settlement yet`,
  );
}
