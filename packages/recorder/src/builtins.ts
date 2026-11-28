// Instruments a RegExp, Map, Set, Date or class instance in place (Requirements 7, 8, R-D12): the
// app keeps the original object, and the Recorder adds own, non-enumerable recording methods to
// it. It runs inside each Test_Process, and the Jest setup file bundles it as CommonJS, so it must
// not use `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`. The result
// function comes in as an argument, so this module does not import `wrap.ts`.
import { types } from "node:util";
import { wrapArgs } from "./callbacks.js";
import { runInBuiltinCall, runInRecordedCall } from "./context.js";
import { iteratorKind, type ResultFunction } from "./iterators.js";
import {
  assignInstanceId,
  describeFault,
  enterCall,
  instanceIdOf,
  registerInstrumentedKeys,
  writeNotProvable,
  type CallSpec,
} from "./recording.js";
import type { LocalCallId } from "./writer.js";

export type InstrumentKind = "regexp" | "map" | "set" | "date" | "class";

type AnyMethod = (this: unknown, ...args: unknown[]) => unknown;
type Key = string | symbol;

// The well-known symbols by the name a soul gives them, such as "Symbol.match". It is the
// symbol's description, which is how `@lich/core` finds a well-known symbol again, so a checker
// can turn the member name back into the key. Taken at load, so a replaced global cannot change it.
const wellKnownNames: ReadonlyMap<symbol, string> = new Map(
  Reflect.ownKeys(Symbol).flatMap((key) => {
    const value: unknown = Object.getOwnPropertyDescriptor(Symbol, key)?.value;
    return typeof key === "string" && typeof value === "symbol" ? [[value, `Symbol.${key}`] as const] : [];
  }),
);

// A key the soul can name. A unique or registered symbol has no name a replay could look up.
function memberName(key: Key): string | undefined {
  return typeof key === "string" ? key : wellKnownNames.get(key);
}

function prototypeOf(ctor: unknown): object | undefined {
  if (typeof ctor !== "function") return undefined;
  const proto: unknown = Object.getOwnPropertyDescriptor(ctor, "prototype")?.value;
  return typeof proto === "object" && proto !== null ? proto : undefined;
}

// Built-in prototypes whose instances are not class instances: their data sits in internal slots,
// or `@lich/core` gives them a Kind of their own. Mirrors the checks in core's `encode`, so an
// object is instrumented as a class instance only when its Tagged_Value is a `class`.
const BUILTIN_PROTOS: ReadonlySet<object> = new Set(
  [
    Number, String, Boolean, Symbol, BigInt, WeakMap, WeakSet, WeakRef, FinalizationRegistry, ArrayBuffer,
    SharedArrayBuffer, DataView, Promise, Function, Date, RegExp, Map, Set, Array, Error,
    ...Reflect.ownKeys(Intl).map((key): unknown => Object.getOwnPropertyDescriptor(Intl, key)?.value),
  ].flatMap((ctor) => {
    const proto = prototypeOf(ctor);
    return proto === undefined ? [] : [proto];
  }),
);
const promiseProto: object = Promise.prototype;
const errorProto: object = Error.prototype;

function hasBuiltinSlots(value: object): boolean {
  return (
    types.isRegExp(value) ||
    types.isDate(value) ||
    types.isMap(value) ||
    types.isSet(value) ||
    types.isWeakMap(value) ||
    types.isWeakSet(value) ||
    types.isBoxedPrimitive(value) ||
    types.isAnyArrayBuffer(value) ||
    ArrayBuffer.isView(value) ||
    types.isPromise(value) ||
    types.isNativeError(value)
  );
}

// The kind of instrumentation a value gets, or undefined for a value this module leaves to
// `wrap.ts`, `promises.ts` or `iterators.ts`. Only the prototype chain is walked, so no getter of
// the value runs. A subclass of RegExp, Map, Set or Date holds its data in internal slots that
// core marks unsupported, so it is not a class instance here either.
export function instrumentKindOf(value: unknown): InstrumentKind | undefined {
  if (typeof value !== "object" || value === null || types.isProxy(value)) return undefined;
  const proto = Object.getPrototypeOf(value) as object | null;
  if (proto === RegExp.prototype) return types.isRegExp(value) ? "regexp" : undefined;
  if (proto === Map.prototype) return types.isMap(value) ? "map" : undefined;
  if (proto === Set.prototype) return types.isSet(value) ? "set" : undefined;
  if (proto === Date.prototype) return types.isDate(value) ? "date" : undefined;
  if (proto === null || proto === Object.prototype || BUILTIN_PROTOS.has(proto)) return undefined;
  if (hasBuiltinSlots(value) || iteratorKind(value) !== undefined) return undefined;
  // A Proxy in the chain would run its traps while the chain is read, and core marks it
  // unsupported. A promise or error subclass gets core's promise or error Kind.
  for (let p: object | null = proto; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    if (types.isProxy(p) || p === promiseProto || p === errorProto) return undefined;
  }
  return "class";
}

interface Member {
  readonly key: Key;
  readonly name: string;
  readonly length: number | undefined; // the prototype method's `length`, shown by the recording method
}

// What 7.2 lists for a RegExp. `compile` and `toString` are left out: the first is a legacy
// setter of the pattern, and the second only reads the source and flags.
const REGEXP_KEYS: readonly Key[] = [
  "exec",
  "test",
  Symbol.match,
  Symbol.matchAll,
  Symbol.replace,
  Symbol.search,
  Symbol.split,
];

function prototypeMethodKeys(proto: object): readonly Key[] {
  return Reflect.ownKeys(proto).filter(
    (key) => key !== "constructor" && typeof Object.getOwnPropertyDescriptor(proto, key)?.value === "function",
  );
}

// Every method of the built-in prototype (7.7), taken at load so the list does not depend on what
// the app later adds to the prototype. `size` is a getter and is not a method call.
const BUILTIN_KEYS: Readonly<Record<Exclude<InstrumentKind, "class">, readonly Key[]>> = {
  regexp: REGEXP_KEYS,
  map: prototypeMethodKeys(Map.prototype),
  set: prototypeMethodKeys(Set.prototype),
  date: prototypeMethodKeys(Date.prototype),
};

// Read through descriptors, so a Proxy function or an exotic `length` never runs code here.
function lengthOf(fn: unknown): number | undefined {
  if (typeof fn !== "function" || types.isProxy(fn)) return undefined;
  const length: unknown = Object.getOwnPropertyDescriptor(fn, "length")?.value;
  return typeof length === "number" ? length : undefined;
}

interface Plan {
  readonly members: readonly Member[];
  readonly getter: boolean; // the prototype chain holds a getter (11.4)
  readonly unnamed: readonly symbol[]; // methods keyed by a symbol a soul cannot name
}

function builtinPlan(obj: object, keys: readonly Key[]): Plan {
  const proto = Object.getPrototypeOf(obj) as object;
  const members: Member[] = [];
  for (const key of keys) {
    // An own property already shadows the prototype method for the app, so it stays in charge.
    if (Object.hasOwn(obj, key)) continue;
    const name = memberName(key);
    if (name === undefined) continue;
    members.push({ key, name, length: lengthOf(Reflect.get(proto, key, obj)) });
  }
  return { members, getter: false, unnamed: [] };
}

// The methods of the prototype chain below `Object.prototype` (8.1). The nearest prototype that
// holds a key decides what the key is, as a property read would. Only descriptors are read, so no
// getter runs.
function classPlan(obj: object): Plan {
  const members: Member[] = [];
  const unnamed: symbol[] = [];
  const seen = new Set<Key>(Reflect.ownKeys(obj));
  let getter = false;
  for (
    let p = Object.getPrototypeOf(obj) as object | null;
    p !== null && p !== Object.prototype;
    p = Object.getPrototypeOf(p) as object | null
  ) {
    for (const key of Reflect.ownKeys(p)) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (key === "constructor") continue;
      const descriptor = Object.getOwnPropertyDescriptor(p, key);
      if (descriptor === undefined) continue;
      if (descriptor.get !== undefined) {
        getter = true;
        continue;
      }
      if (typeof descriptor.value !== "function") continue;
      const name = memberName(key);
      if (name === undefined) {
        unnamed.push(key as symbol);
        continue;
      }
      members.push({ key, name, length: lengthOf(descriptor.value) });
    }
  }
  return { members, getter, unnamed };
}

// The class name from the prototype's own `constructor`, read through descriptors so a replaced
// or accessor `constructor` or `name` runs no code.
function classNameOf(obj: object): string {
  const proto = Object.getPrototypeOf(obj) as object | null;
  const ctor: unknown = proto === null ? undefined : Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
  if (typeof ctor !== "function" || types.isProxy(ctor)) return "an anonymous class";
  const name: unknown = Object.getOwnPropertyDescriptor(ctor, "name")?.value;
  return typeof name === "string" && name !== "" ? name : "an anonymous class";
}

function describeKind(kind: InstrumentKind, obj: object): string {
  switch (kind) {
    case "regexp":
      return "RegExp";
    case "map":
      return "Map";
    case "set":
      return "Set";
    case "date":
      return "Date";
    case "class":
      return `instance of ${classNameOf(obj)}`;
  }
}

interface InstrumentState {
  readonly object: object;
  readonly kind: InstrumentKind;
  // The call that returned the object, or the promise it settled from. Not_Provable_Entries about
  // the object name it.
  readonly call: LocalCallId;
  readonly result: ResultFunction;
  instanceId: string | undefined; // set once every recording method is in place
}

// Gives the object an Instance_Id and its recording methods, and returns the same object
// (7.1, 8.1, 9.10, 9.11). `call` is the call that returned the object, or that returned the promise
// it settled from. An object that already has an Instance_Id is returned as it is, so it keeps its
// methods and its id and each method call is recorded once. Any other value is returned unchanged.
export function instrumentObject<T>(value: T, call: LocalCallId, result: ResultFunction): T {
  const kind = instrumentKindOf(value);
  if (kind === undefined) return value;
  const obj = value as object;
  if (instanceIdOf(obj) !== undefined) return value;
  try {
    if (!Object.isExtensible(obj)) {
      // 11.1: the app gets the original, never a clone, so the soul says what it cannot see.
      writeNotProvable(
        { call },
        "unsupported",
        `The call returned a frozen, sealed or non-extensible ${describeKind(kind, obj)}, so later calls on it are not recorded`,
      );
      return value;
    }
    const plan = kind === "class" ? classPlan(obj) : builtinPlan(obj, BUILTIN_KEYS[kind]);
    const state: InstrumentState = { object: obj, kind, call, result, instanceId: undefined };
    if (!defineAll(state, plan.members)) {
      writeNotProvable(
        { call },
        "unsupported",
        `The Recorder could not add its recording methods to the ${describeKind(kind, obj)}, so later calls on it are not recorded`,
      );
      return value;
    }
    state.instanceId = assignInstanceId(obj);
    // Only a class Tagged_Value lists own keys, so only a class instance's methods need hiding.
    if (kind === "class") registerInstrumentedKeys(obj, plan.members.map((member) => member.key));
    if (kind === "date") {
      // Core gives a Date's Tagged_Value no Instance_Id, so a replay cannot tell which returned
      // Date a later method call is on. The calls are still recorded.
      writeNotProvable(
        { call },
        "unsupported",
        "The call returned a Date, and a Date's Tagged_Value carries no Instance_Id, so later calls on the Date cannot be linked to this call yet",
      );
    }
    if (plan.getter) {
      writeNotProvable(
        { call },
        "unsupported",
        `The class ${classNameOf(obj)} has a getter on its prototype chain, and getter reads are not recorded yet`,
      );
    }
    for (const key of plan.unnamed) {
      writeNotProvable(
        { call },
        "unsupported",
        `The class ${classNameOf(obj)} has a method keyed by ${String(key)}, which a soul cannot name, so calls of it are not recorded`,
      );
    }
  } catch (error) {
    writeNotProvable(
      { call },
      "unsupported",
      `The Recorder failed to instrument the ${describeKind(kind, obj)}, so later calls on it are not recorded: ${describeFault(error)}`,
    );
  }
  return value;
}

// Defines all methods or none, so a failure leaves the object as the Target made it.
function defineAll(state: InstrumentState, members: readonly Member[]): boolean {
  const obj = state.object;
  const defined: Key[] = [];
  try {
    for (const member of members) {
      // A method from an object literal gets the native name, such as "exec" or "[Symbol.match]",
      // for stack traces and logs.
      const holder = {
        [member.key](this: unknown, ...args: unknown[]): unknown {
          return callMember(state, member, this, args);
        },
      };
      const method = Reflect.get(holder, member.key) as AnyMethod;
      // Libraries read a method's arity to pick a call style, so it shows the prototype's.
      if (member.length !== undefined) {
        Reflect.defineProperty(method, "length", { value: member.length, configurable: true });
      }
      const ok = Reflect.defineProperty(obj, member.key, {
        value: method,
        writable: true,
        enumerable: false,
        configurable: true,
      });
      if (!ok) return rollBack(obj, defined);
      defined.push(member.key);
    }
    return true;
  } catch {
    return rollBack(obj, defined);
  }
}

function rollBack(obj: object, defined: readonly Key[]): false {
  for (const key of defined) Reflect.deleteProperty(obj, key);
  return false;
}

// Runs one call of a recording method. The prototype method is looked up at call time, so a
// method the app or a test double puts on the prototype later runs as it would without the
// Recorder. It runs with the original object as `this`, so private fields and internal slots
// work as before (8.2).
function callMember(state: InstrumentState, member: Member, self: unknown, args: unknown[]): unknown {
  const obj = state.object;
  const proto = Object.getPrototypeOf(obj) as object | null;
  const original: unknown = proto === null ? undefined : Reflect.get(proto, member.key, obj);
  // A method borrowed onto another `this`, or one that is no longer a function, is not a call on
  // this instance, so it runs, or throws, as it would without the Recorder.
  if (typeof original !== "function" || self !== obj || state.instanceId === undefined) {
    return Reflect.apply(original as AnyMethod, self, args);
  }
  const fn = original as AnyMethod;
  const matchAll = state.kind === "regexp" && member.key === Symbol.matchAll;
  // Set only on the recording path, so an inner call or a fault path runs the plain method.
  let recording: LocalCallId | undefined;
  let appIterator: unknown;
  // A built-in method starts no async work, so it skips `als.run`; a class method is Target code
  // and may start async work, so it gets the full context.
  const runner = state.kind === "class" ? runInRecordedCall : runInBuiltinCall;
  const spec: CallSpec = {
    target: { kind: "method", instanceId: state.instanceId, member: member.name },
    args,
    invoke: (callArgs) => {
      if (!matchAll || recording === undefined) return Reflect.apply(fn, obj, callArgs);
      const taken = takeAllMatches(obj as RegExp, fn, callArgs, recording);
      appIterator = taken.iterator;
      return taken.recorded;
    },
    owner: { object: obj, at: { call: state.call } },
    // A replacer function, a `forEach` callback or a listener reaches the Target as a recorded
    // callback (7.6, 10.1).
    targetArgs: wrapArgs,
    ...(state.kind === "regexp" ? { readState: () => ({ lastIndex: Reflect.get(obj, "lastIndex") as unknown }) } : {}),
    // 7.5: the soul holds the full list of matches, and the app gets the RegExp's own iterator.
    result: matchAll ? () => appIterator : state.result,
    run: <R>(call: LocalCallId, body: () => R): R =>
      runner(call, () => {
        recording = call;
        return body();
      }),
  };
  return enterCall(spec);
}

// The recorded part of `Symbol.matchAll` (7.5). The app gets the iterator the RegExp returns, and
// a second, independent iterator on a clone is drained for the soul, so neither the app's
// iterator nor the RegExp's `lastIndex` moves. The input is turned into a string once, before
// both calls, so an object's `toString` runs once, as it does without the Recorder.
function takeAllMatches(
  re: RegExp,
  original: AnyMethod,
  args: readonly unknown[],
  call: LocalCallId,
): { readonly iterator: unknown; readonly recorded: unknown } {
  const input = args[0];
  // `ToString` throws for a symbol, so the method throws as it would without the Recorder.
  if (typeof input === "symbol") {
    const thrownOrIterator: unknown = Reflect.apply(original, re, args);
    return { iterator: thrownOrIterator, recorded: thrownOrIterator };
  }
  const text = typeof input === "string" ? input : String(input);
  const callArgs = [text, ...args.slice(1)];
  // `matchAll` copies `lastIndex` into its own matcher and leaves the RegExp's alone, so the
  // value read here is the one the app's iterator starts from.
  const lastIndex: unknown = Reflect.get(re, "lastIndex");
  const iterator: unknown = Reflect.apply(original, re, callArgs);
  try {
    // `new RegExp(re)` copies the source and flags from the internal slots, not through getters.
    const clone = new RegExp(re);
    Reflect.set(clone, "lastIndex", lastIndex);
    const cloneIterator = Reflect.apply(original, clone, callArgs) as Iterator<unknown>;
    const matches: unknown[] = [];
    for (let step = cloneIterator.next(); step.done !== true; step = cloneIterator.next()) matches.push(step.value);
    return { iterator, recorded: matches };
  } catch (error) {
    // The app's iterator already exists, so it is handed over and the soul keeps it unfinished.
    writeNotProvable(
      { call },
      "unsupported",
      `The Recorder failed to list the matches of Symbol.matchAll, so the result holds no matches: ${describeFault(error)}`,
    );
    return { iterator, recorded: iterator };
  }
}
