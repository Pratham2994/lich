// The Tagged_Value format: the JSON form of any value a soul records.
// The union is hand-written because a recursive TypeBox `Static` type costs
// seconds of type-checking; `schema-defs.ts` points its schema at these types.

import type { SoulDocument } from "./soul.js";

export type TaggedValue =
  | TUndefined | TNull | TBool | TNumber | TBigInt | TString
  | TArray | TObject | TDate | TRegExp | TError | TMap | TSet | TBinary
  | TSymbol | TFunction | TPromise | TIterator | TClass
  | TRef | TTableRef | TUnsupported | TRedacted;

// Optional id fields that any kind that names an object can carry (Requirement 8.5).
export interface WithIds { id?: number; instanceId?: string }

export interface TUndefined { t: "undefined" }
export interface TNull { t: "null" }
export interface TBool { t: "boolean"; v: boolean }

// Non-finite and signed-zero numbers cannot survive JSON as numbers,
// so they are stored as tagged strings (Requirement 3.2).
export interface TNumber { t: "number"; v: number | "NaN" | "Infinity" | "-Infinity" | "-0" }
// Decimal text keeps a bigint exact at any size (Requirement 3.3).
export interface TBigInt { t: "bigint"; v: string }
export interface TString { t: "string"; v: string }

// A sparse hole must stay distinct from an explicit undefined (4.1).
export interface TArrayItem { hole: true }
export interface TArray extends WithIds {
  t: "array";
  v: (TaggedValue | TArrayItem)[];
  // Extra own properties, such as index, input and groups on a match result (4.2).
  props?: TObjectEntry[];
}

export interface TObjectEntry {
  key: TaggedValue;         // a string or symbol key, as a Tagged_Value
  value?: TaggedValue;      // absent for an accessor entry
  accessor?: true;          // own accessor, getter left uncalled (4.6)
  enumerable?: false;       // own non-enumerable data property (4.7, O11)
}
export interface TObject extends WithIds {
  t: "object";
  v: TObjectEntry[];
  proto: "object" | "null";  // Object.prototype or null prototype (4.4)
}

export interface TDate { t: "date"; v: number | "invalid" } // time value (5.1)
export interface TRegExp extends WithIds { t: "regexp"; source: string; flags: string; lastIndex: number } // (5.2)

export interface TError extends WithIds {
  t: "error";
  name: string;             // constructor name / error name (5.3)
  message: string;
  code?: TaggedValue;
  cause?: TaggedValue;
  errors?: TaggedValue[];   // AggregateError (5.3)
  own?: TObjectEntry[];     // other own data fields
  stack?: string;           // optional, never compared (5.4, O5)
}

export interface TMap extends WithIds { t: "map"; v: [TaggedValue, TaggedValue][] } // ordered (5.5)
export interface TSet extends WithIds { t: "set"; v: TaggedValue[] }                 // ordered (5.6)

export interface TBinary extends WithIds {
  t: "binary";
  // The exact type name, such as "Buffer", "ArrayBuffer", "DataView" or a typed array name (5.7).
  sub: string;
  v: string; // base64 of the exact bytes
}

export interface TSymbol {
  t: "symbol";
  kind: "registered" | "well-known" | "unique";
  description?: string;     // the key for registered/well-known (6.1)
}

export interface TFunction extends WithIds {
  t: "function";
  callbackId: string;       // (6.4)
  name: string;
  length: number;
}

export interface TPromise extends WithIds {
  t: "promise";
  state:
    | { status: "pending" }
    | { status: "fulfilled"; value: TaggedValue; at: number }  // at = Settlement_Position (7.7)
    | { status: "rejected"; reason: TaggedValue; at: number };
}

export interface TIteratorEnd {
  kind: "return" | "throw" | "early" | "unfinished";
  value?: TaggedValue;      // return value or thrown value
  at: number;               // Settlement_Position of the end (7.7)
}
export interface TIterator extends WithIds {
  t: "iterator";
  async: boolean;           // sync or async (7.5)
  yields: { value: TaggedValue; at: number }[]; // each with its Settlement_Position (7.7)
  end: TIteratorEnd;
}

export interface TClass extends WithIds {
  t: "class";
  className: string;        // constructor name (9.1)
  own: TObjectEntry[];      // own data fields; getters left uncalled (9.1, 9.2)
}

export interface TRef { t: "ref"; ref: number }          // shared/circular reference (8.1)
export interface TTableRef { t: "tableRef"; key: string } // Value_Table key (10.2)
export interface TUnsupported { t: "unsupported"; v: string } // type name (11.1)
export interface TRedacted { t: "redacted"; typeName: string; reason: string } // (11.7, O12)

// Keyed by the lower-case hex sha256 of the stored value's canonical JSON (10.2).
export type ValueTable = Record<string, TaggedValue>;

// A Tagged_Value whose canonical JSON is this many bytes or more is stored in the Value_Table (10.3).
// It keeps a 10 KB string stored once across 1,000 calls (10.4) and leaves small values inline.
export const VALUE_TABLE_THRESHOLD = 1024;

// 1,000 is the minimum Requirement 11 allows; deeper parts become Unsupported_Markers.
export const DEPTH_LIMIT = 1000;

// A pending handle lets the recorder complete a promise or an iterator later (O9).
export interface EncodeResult {
  readonly value: TaggedValue;
  readonly pending: readonly PendingHandle[];
}

export interface EncodeOptions {
  readonly depthLimit?: number; // defaults to DEPTH_LIMIT
  readonly idPrefix?: string;   // defaults to ""; used by the default Callback_Ids
  // `never[]` parameters accept every function type without the unsafe `Function` type.
  readonly callbackIdFor?: (fn: (...args: never[]) => unknown) => string;
  readonly instanceIdFor?: (obj: object) => string | undefined;
  // Node-only checks, passed in by the recorder so no module in src/ imports node:* (D7).
  // Plain code cannot tell a Proxy from its target without running a trap.
  readonly isProxy?: (value: object) => boolean; // types.isProxy from node:util (11.5, 11.11)
  readonly bufferPrototype?: object;             // Buffer.prototype (5.9, 5.10)
}

// The caller sees only these fields. The link to the node is internal.
export interface PendingHandle {
  readonly kind: "promise" | "iterator";
  readonly pointer: string; // JSON Pointer to the node inside EncodeResult.value
}

export type PendingEvent =
  | { readonly kind: "fulfilled"; readonly value: TaggedValue; readonly at: number }
  | { readonly kind: "rejected"; readonly reason: TaggedValue; readonly at: number }
  | { readonly kind: "yield"; readonly value: TaggedValue; readonly at: number }
  | {
      readonly kind: "end";
      readonly end: "return" | "throw" | "early";
      readonly value?: TaggedValue;
      readonly at: number;
    };

export interface EqualOptions {
  /**
   * Behaviour_Ids (14.12). A part of either side that carries one of these Instance_Ids equals the
   * part at the same place on the other side when both have the same Kind and both carry an
   * Instance_Id. The content of both parts, including their Instance_Id strings and any marker
   * inside them, is not compared (14.13). An empty or absent set compares every part in full (14.14).
   *
   * Behaviour_Match rule (14.16): a result compared with Behaviour_Ids counts as matching only when
   * every later Soul_Call that targets one of those Instance_Ids also matches. `true` from
   * `equalTagged` is therefore only half of a match. The checker replays those later calls and
   * decides when to pass Behaviour_Ids; this package does neither (14.17). `behaviourIdsOf` gives
   * the ids a later call targets.
   *
   * Sharing is still compared at a skipped part, so `[r, r]` differs from `[r, copy of r]`. An
   * object inside a skipped part that is also reached from outside it is compared in full at the
   * outside place, because the app can see it there without calling the skipped object.
   */
  readonly behaviourIds?: ReadonlySet<string>;
  readonly table?: ValueTable;
}

// Callers branch on the class and read `pointer` instead of parsing the message (12.3).
export class DecodeError extends Error {
  override readonly name = "DecodeError";
  readonly pointer: string;

  constructor(message: string, pointer: string) {
    super(`${message} at ${pointer === "" ? "the root" : pointer}`);
    this.pointer = pointer;
  }
}

// The codec walks values with an explicit stack instead of recursing, so a value
// nested to the Depth_Limit cannot overflow the engine's stack (Requirement 11.4).
// Each kind has one handler per direction; container kinds return their node with
// empty slots and one child frame per slot.

interface Frame<In, Out> {
  readonly input: In;
  // Carried on every frame so the Depth_Limit and error locations need no second pass.
  readonly depth: number;
  readonly pointer: string; // JSON Pointer to this node in the Tagged_Value tree
  // Writes this frame's result into the slot its parent made for it.
  readonly place: (out: Out) => void;
}

interface Step<In, Out> {
  readonly out: Out;
  // Frames that fill the empty slots of `out`, listed in first-reach order.
  readonly children?: readonly Frame<In, Out>[];
  // Runs once every child, and every child's child, has been placed. A decoded Map
  // or Set takes its entries here, when each key and value is complete.
  readonly finish?: () => void;
}

function walk<In, Out>(input: In, run: (frame: Frame<In, Out>) => Step<In, Out>): Out {
  const root: { out?: Out } = {};
  // A function on the stack is a `finish` step. It sits below its node's children, so it pops after them.
  const stack: (Frame<In, Out> | (() => void))[] = [
    { input, depth: 0, pointer: "", place: (out) => { root.out = out; } },
  ];
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    if (typeof task === "function") {
      task();
      continue;
    }
    const step = run(task);
    task.place(step.out);
    if (step.finish !== undefined) stack.push(step.finish);
    // Pushed in reverse so they pop in order, which keeps Reference_Ids in first-reach order (8.3).
    for (const child of (step.children ?? []).toReversed()) stack.push(child);
  }
  return root.out as Out;
}

function childFrame<In, Out>(
  parent: Frame<In, Out>,
  path: string,
  input: In,
  place: (out: Out) => void,
): Frame<In, Out> {
  return { input, depth: parent.depth + 1, pointer: parent.pointer + path, place };
}

// Holds a container slot until its child frame runs. The walk fills every slot before it returns.
const UNFILLED: TaggedValue = { t: "undefined" };

// The canonical text of an array index: 0 to 2^32 - 2, with no leading zeros.
function isArrayIndex(key: string): boolean {
  return /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < 2 ** 32 - 1;
}

type EncodeFrame = Frame<unknown, TaggedValue>;
type EncodeStep = Step<unknown, TaggedValue>;

// One object the walk has encoded. Each later appearance becomes a TRef that is pointed at it
// once the walk ends, when the shared objects are numbered (8.1).
interface RefEntry {
  readonly node: WithIds;
  readonly refs: TRef[];
}

// State shared by every handler during one `encode` call.
interface EncodeContext {
  readonly depthLimit: number;
  readonly pending: PendingHandle[];
  readonly idPrefix: string;
  readonly callbackIdFor: EncodeOptions["callbackIdFor"];
  readonly seen: Map<unknown, RefEntry>;
  // Every entry in `seen`, in first-reach order (8.3).
  readonly reached: RefEntry[];
  // Functions waiting for a default Callback_Id. They get one when the walk ends, so the
  // numbering can skip the ids that Stand_Ins in the same value already carry (8.6).
  readonly freshFunctions: TFunction[];
  readonly usedCallbackIds: Set<string>;
  readonly idSpace: IdSpace;
  readonly isProxy: (value: object) => boolean;
  readonly bufferPrototype: object | undefined;
}

// Each Stand_In that `decode` makes for a function, a promise, an iterator or a marker, mapped
// to a function that rebuilds the Tagged_Value it came from without running it (13.2). A promise
// or an iterator re-encodes its decoded contents through the walk, so their Reference_Ids follow
// the current `encode` call's numbering instead of the stored one.
type StandInEncoder = (frame: EncodeFrame, ctx: EncodeContext) => EncodeStep;
const standIns = new WeakMap<object, StandInEncoder>();

// The Instance_Id each decoded object carried, so `encode(decode(t))` writes it back (13.3).
const decodedInstanceIds = new WeakMap<object, string>();

// The link from each handle `encode` returns to its node. The caller sees only the handle.
const pendingNodes = new WeakMap<PendingHandle, TPromise | TIterator>();

// The Reference_Ids of one encoded value. Every pending node in the value shares one, so each
// value that `completePending` adds gets ids that no other node in the value has, and the whole
// value can be renumbered in first-reach order afterwards. `root` is set when the walk ends.
interface IdSpace { next: number; root?: TaggedValue }
const idSpaces = new WeakMap<TPromise | TIterator, IdSpace>();

// Captured at load, like the built-in getters below, so a replaced global cannot change the check.
const promiseProto: object = Promise.prototype;
const iteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as object;
// %AsyncGeneratorPrototype% sits between a generator's own prototype and %AsyncIteratorPrototype%.
const asyncIteratorProto = Object.getPrototypeOf(Object.getPrototypeOf(asyncStandIn.prototype)) as object;

// Used when the caller passes no `isProxy`: plain code has no way to find a Proxy (11.11).
const noProxyCheck = (): boolean => false;

const unsupported = (typeName: string): TUnsupported => ({ t: "unsupported", v: typeName });

// Reading the prototype of a Proxy runs its `getPrototypeOf` trap, so the chain is checked one
// link at a time before anything walks it. An object that inherits from a Proxy has a type only
// the Proxy's traps could tell, so it is marked as a Proxy too.
function inheritsFromProxy(value: object, isProxy: (value: object) => boolean): boolean {
  for (let p = Object.getPrototypeOf(value) as object | null; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    if (isProxy(p)) return true;
  }
  return false;
}

// Walks the prototype chain only, so no `then` or `next` runs and no user code is called.
function inheritsFrom(value: object, target: object): boolean {
  for (let p = Object.getPrototypeOf(value) as object | null; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    if (p === target) return true;
  }
  return false;
}

interface TypeofMap {
  undefined: undefined;
  object: object | null;
  boolean: boolean;
  number: number;
  bigint: bigint;
  string: string;
  symbol: symbol;
  function: (...args: never[]) => unknown;
}

type EncodeHandler<V> = (value: V, frame: EncodeFrame, ctx: EncodeContext) => EncodeStep;

const encoders: { readonly [K in keyof TypeofMap]: EncodeHandler<TypeofMap[K]> } = {
  undefined: () => ({ out: { t: "undefined" } }),
  object: (value, frame, ctx) => {
    if (value === null) return { out: { t: "null" } };
    const standIn = standIns.get(value);
    if (standIn !== undefined) return standIn(frame, ctx);
    if (inheritsFromProxy(value, ctx.isProxy)) return { out: unsupported("Proxy") };
    const proto: unknown = Object.getPrototypeOf(value);
    // An Array subclass is a class instance, so only a plain array matches here.
    if (Array.isArray(value) && (proto === Array.prototype || proto === null)) return encodeArray(value, frame);
    if (proto === Object.prototype || proto === null) {
      // A built-in whose prototype was changed after construction still holds its data in
      // internal slots, which own fields cannot show, so it is marked under the built-in's name.
      const slots = slotBuiltin(value);
      if (slots !== undefined) return { out: unsupported(slots) };
      return encodePlainObject(value, proto === null, frame);
    }
    // A subclass of Date or RegExp would lose its class here, so only the plain built-ins match.
    if (proto === Date.prototype && isDate(value)) return { out: encodeDate(value) };
    if (proto === RegExp.prototype && isRegExp(value)) return { out: encodeRegExp(value) };
    // A Map or Set subclass is a class instance, so it does not match here either.
    if (proto === Map.prototype && hasBrand(mapSize, value)) return encodeMap(value, frame);
    if (proto === Set.prototype && hasBrand(setSize, value)) return encodeSet(value, frame);
    // The app's own use settles these later, through `completePending` (7.3, O9).
    if (inheritsFrom(value, promiseProto)) {
      return { out: track({ t: "promise", state: { status: "pending" } }, frame, ctx) };
    }
    const isAsync = inheritsFrom(value, asyncIteratorProto);
    if (isAsync || inheritsFrom(value, iteratorProto)) {
      // An unfinished end has no Settlement_Position yet, so it holds 0 until `completePending` ends it.
      const node: TIterator = { t: "iterator", async: isAsync, yields: [], end: { kind: "unfinished", at: 0 } };
      return { out: track(node, frame, ctx) };
    }
    const binary = encodeBinary(value, proto, ctx.bufferPrototype);
    if (binary !== undefined) return { out: binary };
    const typeName = unsupportedTypeName(value, proto as object);
    if (typeName !== undefined) return { out: unsupported(typeName) };
    if (value instanceof Error) return encodeError(value, frame, ctx.isProxy);
    return encodeClass(value, proto as object, frame);
  },
  boolean: (value) => ({ out: { t: "boolean", v: value } }),
  number: (value) => ({ out: { t: "number", v: encodeNumber(value) } }),
  // Radix 10 is locale-free; `toLocaleString` would add grouping marks (2.5).
  bigint: (value) => ({ out: { t: "bigint", v: value.toString(10) } }),
  // JSON.stringify escapes lone surrogates, so every string survives JSON as it is (3.4).
  string: (value) => ({ out: { t: "string", v: value } }),
  symbol: (value) => ({ out: encodeSymbol(value) }),
  function: (value, frame, ctx) => encodeFunction(value, frame, ctx),
};

function track<N extends TPromise | TIterator>(node: N, frame: EncodeFrame, ctx: EncodeContext): N {
  const handle: PendingHandle = Object.freeze({ kind: node.t, pointer: frame.pointer });
  pendingNodes.set(handle, node);
  idSpaces.set(node, ctx.idSpace);
  ctx.pending.push(handle);
  return node;
}

// Read once, so a replaced `Symbol.keyFor` or `description` getter cannot answer for the engine.
const symbolKeyFor = Object.getOwnPropertyDescriptor(Symbol, "keyFor")?.value as (sym: symbol) => string | undefined;
const symbolDescriptionGetter: unknown = Reflect.get(
  Object.getOwnPropertyDescriptor(Symbol.prototype, "description") ?? {},
  "get",
);
const symbolDescription = (sym: symbol): string | undefined =>
  typeof symbolDescriptionGetter === "function"
    ? (Reflect.apply(symbolDescriptionGetter, sym, []) as string | undefined)
    : undefined;

// The `Symbol.*` statics, keyed by description. Each well-known symbol's description is
// its full name, such as "Symbol.iterator", so the description alone finds it again (6.2).
const wellKnownSymbols: ReadonlyMap<string, symbol> = new Map(
  Reflect.ownKeys(Symbol).flatMap((key) => {
    const value: unknown = Object.getOwnPropertyDescriptor(Symbol, key)?.value;
    const description = typeof value === "symbol" ? symbolDescription(value) : undefined;
    return typeof value === "symbol" && description !== undefined ? [[description, value] as const] : [];
  }),
);

function encodeSymbol(sym: symbol): TSymbol {
  const key = symbolKeyFor(sym);
  if (key !== undefined) return { t: "symbol", kind: "registered", description: key };
  const description = symbolDescription(sym);
  if (description !== undefined && wellKnownSymbols.get(description) === sym) {
    return { t: "symbol", kind: "well-known", description };
  }
  // `Symbol()` has no description and `Symbol("")` has an empty one, so the two stay distinct.
  const out: TSymbol = { t: "symbol", kind: "unique" };
  if (description !== undefined) out.description = description;
  return out;
}

// Only the Callback_Id, `name` and `length` are kept; the source never is (6.4). Both are read
// through own data descriptors, so a static getter on a class does not run.
function encodeFunction(fn: (...args: never[]) => unknown, frame: EncodeFrame, ctx: EncodeContext): EncodeStep {
  const standIn = standIns.get(fn);
  if (standIn !== undefined) return standIn(frame, ctx);
  // Left empty for a default id, which `encode` fills in when the walk ends.
  let callbackId = "";
  if (ctx.callbackIdFor !== undefined) {
    callbackId = ctx.callbackIdFor(fn);
    if (typeof callbackId !== "string" || callbackId === "") {
      throw new TypeError("callbackIdFor did not return a non-empty string");
    }
  }
  const name = dataString(Object.getOwnPropertyDescriptor(fn, "name")) ?? "";
  const length: unknown = Object.getOwnPropertyDescriptor(fn, "length")?.value;
  const out: TFunction = {
    t: "function",
    callbackId,
    name,
    length: typeof length === "number" && Number.isSafeInteger(length) && length >= 0 ? length : 0,
  };
  if (ctx.callbackIdFor === undefined) ctx.freshFunctions.push(out);
  return { out };
}

// The kinds that can carry an Instance_Id (8.5).
const KINDS_WITH_IDS: ReadonlySet<string> = new Set([
  "array", "object", "regexp", "error", "map", "set", "binary", "function", "promise", "iterator", "class",
]);

// JSON has no NaN or Infinity, and JSON.stringify writes -0 as 0 (3.2). A finite
// number stays a JSON number: JSON.stringify writes the shortest decimal that
// parses back to the same double, and that text does not depend on the locale.
function encodeNumber(n: number): TNumber["v"] {
  if (Number.isNaN(n)) return "NaN";
  if (n === Infinity) return "Infinity";
  if (n === -Infinity) return "-Infinity";
  if (Object.is(n, -0)) return "-0";
  return n;
}

// Items are read through descriptors, so no index getter runs, and a missing own
// index is a hole, which stays distinct from an undefined item (4.1).
function encodeArray(arr: readonly unknown[], frame: EncodeFrame): EncodeStep {
  const children: EncodeFrame[] = [];
  const v: (TaggedValue | TArrayItem)[] = [];
  for (let i = 0; i < arr.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(arr, i);
    if (desc === undefined) {
      v.push({ hole: true });
    } else if (!("value" in desc)) {
      // An array item has no accessor form, so the item is marked and its getter is left uncalled.
      v.push(unsupported("accessor"));
    } else {
      v.push(UNFILLED);
      children.push(childFrame(frame, `/v/${i}`, desc.value, (out) => { v[i] = out; }));
    }
  }
  const out: TArray = { t: "array", v };
  // Every other own key, such as the index, input and groups of an exec result (4.2).
  const props = encodeEntries(arr, (key) => key !== "length" && !isArrayIndex(key), frame, "/props", children);
  if (props.length > 0) out.props = props;
  return { out, children };
}

function encodePlainObject(obj: object, nullProto: boolean, frame: EncodeFrame): EncodeStep {
  const children: EncodeFrame[] = [];
  const v = encodeEntries(obj, () => true, frame, "/v", children);
  return { out: { t: "object", v, proto: nullProto ? "null" : "object" }, children };
}

// Built-in getters are taken once, before any user code can replace them on the prototypes.
// Calling them on a value runs engine code only, and each one throws for the wrong type.
function builtin(
  proto: object,
  key: string | symbol,
  part: "get" | "value",
): ((target: object, ...args: unknown[]) => unknown) | undefined {
  const desc = Object.getOwnPropertyDescriptor(proto, key);
  const fn: unknown = desc === undefined ? undefined : Reflect.get(desc, part);
  return typeof fn === "function" ? (target, ...args) => Reflect.apply(fn, target, args) as unknown : undefined;
}
const builtinGetter = (proto: object, key: string | symbol) => builtin(proto, key, "get");

const dateTimeValue = builtin(Date.prototype, "getTime", "value");
const regExpSource = builtinGetter(RegExp.prototype, "source");
// `flags` itself reads each flag through ordinary property gets, which a user getter could
// answer, so the flags are read one by one and joined in the order the engine uses.
const regExpFlags = (
  [
    ["d", "hasIndices"], ["g", "global"], ["i", "ignoreCase"], ["m", "multiline"],
    ["s", "dotAll"], ["u", "unicode"], ["v", "unicodeSets"], ["y", "sticky"],
  ] as const
).flatMap(([flag, key]) => {
  const get = builtinGetter(RegExp.prototype, key);
  return get === undefined ? [] : [{ flag, get }];
});

// True when the built-in accepts `value`, which means `value` has that built-in's internal slots.
function hasBrand(read: ((target: object) => unknown) | undefined, value: object): boolean {
  if (read === undefined) return false;
  try {
    read(value);
    return true;
  } catch {
    return false;
  }
}

const isDate = (value: object): value is Date => hasBrand(dateTimeValue, value);
const isRegExp = (value: object): value is RegExp => hasBrand(regExpSource, value);

function encodeDate(date: Date): TDate {
  const time = dateTimeValue?.(date) as number;
  return { t: "date", v: Number.isNaN(time) ? "invalid" : time };
}

// Reads the internal slots and the own `lastIndex` data property, so `lastIndex` stays as it was (13.4).
function encodeRegExp(re: RegExp): TRegExp | TUnsupported {
  const source = regExpSource?.(re) as string;
  const flags = regExpFlags.filter(({ get }) => get(re) === true).map(({ flag }) => flag).join("");
  const lastIndex: unknown = Object.getOwnPropertyDescriptor(re, "lastIndex")?.value;
  // The format stores `lastIndex` as a finite number, so any other value has no faithful encoding.
  if (typeof lastIndex !== "number" || !Number.isFinite(lastIndex)) return unsupported("RegExp");
  // JSON writes -0 as 0, so the Tagged_Value holds 0 from the start.
  return { t: "regexp", source, flags, lastIndex: lastIndex === 0 ? 0 : lastIndex };
}

// The prototype `forEach` is saved here, so an own `forEach` or `entries` on the instance, or a
// replaced iterator `next`, never runs. The callback only collects the entries.
const mapSize = builtinGetter(Map.prototype, "size");
const setSize = builtinGetter(Set.prototype, "size");
const mapForEach = builtin(Map.prototype, "forEach", "value");
const setForEach = builtin(Set.prototype, "forEach", "value");

function encodeMap(map: object, frame: EncodeFrame): EncodeStep {
  const children: EncodeFrame[] = [];
  const v: [TaggedValue, TaggedValue][] = [];
  mapForEach?.(map, (value: unknown, key: unknown) => {
    const i = v.length;
    const pair: [TaggedValue, TaggedValue] = [UNFILLED, UNFILLED];
    v.push(pair);
    children.push(
      childFrame(frame, `/v/${i}/0`, key, (out) => { pair[0] = out; }),
      childFrame(frame, `/v/${i}/1`, value, (out) => { pair[1] = out; }),
    );
  });
  return { out: { t: "map", v }, children };
}

function encodeSet(set: object, frame: EncodeFrame): EncodeStep {
  const children: EncodeFrame[] = [];
  const v: TaggedValue[] = [];
  setForEach?.(set, (item: unknown) => {
    const i = v.length;
    v.push(UNFILLED);
    children.push(childFrame(frame, `/v/${i}`, item, (out) => { v[i] = out; }));
  });
  return { out: { t: "set", v }, children };
}

// The typed array constructors Node 22 has. Their names are the Binary type names (5.7).
const TYPED_ARRAYS = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array,
} as const;
type TypedArrayName = keyof typeof TYPED_ARRAYS;

// The engine getters below read internal slots, so a view cannot lie about its type or its bytes.
// The %TypedArray% `Symbol.toStringTag` getter gives the type name, and undefined for anything else.
const typedArrayProto = Object.getPrototypeOf(Uint8Array.prototype) as object;
const typedArrayTag = builtinGetter(typedArrayProto, Symbol.toStringTag);
const viewSlots = {
  typed: {
    buffer: builtinGetter(typedArrayProto, "buffer"),
    byteOffset: builtinGetter(typedArrayProto, "byteOffset"),
    byteLength: builtinGetter(typedArrayProto, "byteLength"),
  },
  dataView: {
    buffer: builtinGetter(DataView.prototype, "buffer"),
    byteOffset: builtinGetter(DataView.prototype, "byteOffset"),
    byteLength: builtinGetter(DataView.prototype, "byteLength"),
  },
};
// This getter throws for a SharedArrayBuffer, so it also tells the two apart.
const arrayBufferByteLength = builtinGetter(ArrayBuffer.prototype, "byteLength");
const arrayBufferResizable = builtinGetter(ArrayBuffer.prototype, "resizable");
const arrayBufferDetached = builtinGetter(ArrayBuffer.prototype, "detached");

function looksLikeBuffer(proto: unknown): boolean {
  return (
    typeof proto === "object" && proto !== null &&
    Object.getPrototypeOf(proto) === Uint8Array.prototype && classNameOf(proto) === "Buffer"
  );
}

// Returns undefined when `value` is not a Binary with exactly a built-in prototype.
function encodeBinary(value: object, proto: unknown, bufferPrototype: object | undefined): TBinary | TUnsupported | undefined {
  if (proto === ArrayBuffer.prototype && hasBrand(arrayBufferByteLength, value)) {
    if (!isPlainBuffer(value)) return unsupported("ArrayBuffer");
    return { t: "binary", sub: "ArrayBuffer", v: toBase64(new Uint8Array(value as ArrayBuffer)) };
  }
  if (!ArrayBuffer.isView(value)) return undefined;
  const tag = typedArrayTag?.(value);
  let sub: string;
  let slots: (typeof viewSlots)[keyof typeof viewSlots];
  if (typeof tag === "string" && Object.hasOwn(TYPED_ARRAYS, tag)) {
    // Buffer is a Uint8Array subclass that Node ships, so it keeps its own name (5.9).
    if (bufferPrototype !== undefined && proto === bufferPrototype && tag === "Uint8Array") sub = "Buffer";
    else if (proto === TYPED_ARRAYS[tag as TypedArrayName].prototype) sub = tag;
    // With no Buffer.prototype from the caller, a Buffer is known only by its shape: a class
    // named Buffer right below Uint8Array. It keeps the name of the array it extends (5.10).
    else if (bufferPrototype === undefined && tag === "Uint8Array" && looksLikeBuffer(proto)) sub = tag;
    else return undefined;
    slots = viewSlots.typed;
  } else if (proto === DataView.prototype) {
    sub = "DataView";
    slots = viewSlots.dataView;
  } else {
    return undefined;
  }
  const buffer = slots.buffer?.(value) as ArrayBuffer;
  if (!isPlainBuffer(buffer)) return unsupported(sub);
  // Only the bytes the view covers, so a Buffer from Node's shared pool does not leak the rest of the pool.
  const bytes = new Uint8Array(buffer, slots.byteOffset?.(value) as number, slots.byteLength?.(value) as number);
  return { t: "binary", sub, v: toBase64(bytes) };
}

// A detached, resizable or shared buffer would decode to a buffer that behaves differently.
function isPlainBuffer(buffer: object): boolean {
  return (
    hasBrand(arrayBufferByteLength, buffer) &&
    arrayBufferDetached?.(buffer) !== true &&
    arrayBufferResizable?.(buffer) !== true
  );
}

// Plain code instead of Buffer, so a replaced `Buffer.prototype.toString` cannot change the bytes.
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const n = (a << 16) | (b << 8) | c;
    text += BASE64.charAt(n >> 18) + BASE64.charAt((n >> 12) & 63);
    text += i + 1 < bytes.length ? BASE64.charAt((n >> 6) & 63) : "=";
    text += i + 2 < bytes.length ? BASE64.charAt(n & 63) : "=";
  }
  return text;
}

// The fields are found through own data descriptors, so no getter runs. V8 installs `stack`
// as an own accessor, so only a `stack` that is a plain data string is recorded.
function encodeError(err: Error, frame: EncodeFrame, isProxy: (value: object) => boolean): EncodeStep {
  const ownData = (key: string): PropertyDescriptor | undefined => {
    const desc = Object.getOwnPropertyDescriptor(err, key);
    return desc !== undefined && "value" in desc ? desc : undefined;
  };
  const ownName = dataString(ownData("name"));
  const message = dataString(ownData("message"));
  const out: TError = { t: "error", name: ownName ?? constructorName(err), message: message ?? "" };
  const children: EncodeFrame[] = [];
  // Keys stored in their own fields. A non-string `name` or `message` stays an ordinary own field.
  const handled = new Set<string>(["stack"]);
  if (ownName !== undefined) handled.add("name");
  if (message !== undefined) handled.add("message");

  const code = ownData("code");
  if (code !== undefined) {
    handled.add("code");
    out.code = UNFILLED;
    children.push(childFrame(frame, "/code", code.value, (v) => { out.code = v; }));
  }
  const cause = ownData("cause");
  if (cause !== undefined) {
    handled.add("cause");
    out.cause = UNFILLED;
    children.push(childFrame(frame, "/cause", cause.value, (v) => { out.cause = v; }));
  }
  // Only a dense list with no extra keys fits the `errors` field; any other value stays an own field.
  const errors: unknown = ownData("errors")?.value;
  if (isDenseList(errors, isProxy)) {
    handled.add("errors");
    const items: TaggedValue[] = errors.map(() => UNFILLED);
    out.errors = items;
    items.forEach((_, i) => {
      const item: unknown = Object.getOwnPropertyDescriptor(errors, i)?.value;
      children.push(childFrame(frame, `/errors/${i}`, item, (v) => { items[i] = v; }));
    });
  }
  const own = encodeEntries(err, (key) => !handled.has(key), frame, "/own", children);
  if (own.length > 0) out.own = own;
  const stack = dataString(ownData("stack"));
  if (stack !== undefined) out.stack = stack;
  return { out, children };
}

function dataString(desc: PropertyDescriptor | undefined): string | undefined {
  const value: unknown = desc !== undefined && "value" in desc ? desc.value : undefined;
  return typeof value === "string" ? value : undefined;
}

// The name of the first `constructor` on the prototype chain, read through data descriptors.
function constructorName(obj: object): string {
  for (let p = Object.getPrototypeOf(obj) as object | null; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    const desc = Object.getOwnPropertyDescriptor(p, "constructor");
    if (desc === undefined) continue;
    const ctor: unknown = "value" in desc ? desc.value : undefined;
    const name = typeof ctor === "function" ? dataString(Object.getOwnPropertyDescriptor(ctor, "name")) : undefined;
    return name !== undefined && name !== "" ? name : "Error";
  }
  return "Error";
}

// The prototypes of built-ins whose data sits in internal slots that own fields cannot show:
// boxed primitives, weak collections and the like, and the Kind built-ins themselves, which
// reach here only when the value failed their brand check. These are not class instances.
// Each maps to its type name, taken at load, so a replaced `constructor` cannot rename it.
const BUILTIN_TYPES: ReadonlyMap<object, string> = new Map(
  [
    ...Object.entries({
      Number, String, Boolean, Symbol, BigInt, WeakMap, WeakSet, WeakRef, FinalizationRegistry, SharedArrayBuffer,
      Date, RegExp, Map, Set, Array, ArrayBuffer, DataView, Promise, Function, ...TYPED_ARRAYS,
    }),
    // Newer than Node 22 and not a Binary type name, so it has no Kind (5.7).
    ["Float16Array", Object.getOwnPropertyDescriptor(globalThis, "Float16Array")?.value] as const,
    // The Intl constructors are read through data descriptors, so no getter on `Intl` runs.
    ...Reflect.ownKeys(Intl).map((key) => [`Intl.${String(key)}`, Object.getOwnPropertyDescriptor(Intl, key)?.value] as const),
  ].flatMap(([name, ctor]: readonly [string, unknown]) => {
    const proto: unknown = typeof ctor === "function" ? Object.getOwnPropertyDescriptor(ctor, "prototype")?.value : undefined;
    return typeof proto === "object" && proto !== null ? [[proto, name] as const] : [];
  }),
);

const sharedArrayBufferByteLength = builtinGetter(SharedArrayBuffer.prototype, "byteLength");
const dataViewBuffer = viewSlots.dataView.buffer;

// A saved built-in method bound to fixed arguments, for a brand check through `hasBrand`.
function brandCheck(proto: object, key: string, ...args: unknown[]): ((target: object) => unknown) | undefined {
  const fn = builtin(proto, key, "value");
  return fn === undefined ? undefined : (target) => fn(target, ...args);
}

// `resolvedOptions` on these two follows the legacy fallback, which reads a property of the value,
// so the strict `formatToParts` checks them instead.
const INTL_BRAND_METHODS: Readonly<Record<string, string>> = {
  DateTimeFormat: "formatToParts", NumberFormat: "formatToParts", Locale: "toString",
};

// The built-ins with no Kind, each with a saved method that throws for a value without its
// internal slots and changes nothing on a value with them. The fresh `{}` is never registered,
// so `has` and `unregister` find nothing. `deref` only keeps the target alive until the current job ends.
const NO_KIND_BRANDS: readonly (readonly [string, ((target: object) => unknown) | undefined])[] = [
  ["Number", brandCheck(Number.prototype, "valueOf")],
  ["String", brandCheck(String.prototype, "valueOf")],
  ["Boolean", brandCheck(Boolean.prototype, "valueOf")],
  ["Symbol", brandCheck(Symbol.prototype, "valueOf")],
  ["BigInt", brandCheck(BigInt.prototype, "valueOf")],
  ["WeakMap", brandCheck(WeakMap.prototype, "has", {})],
  ["WeakSet", brandCheck(WeakSet.prototype, "has", {})],
  ["WeakRef", brandCheck(WeakRef.prototype, "deref")],
  ["FinalizationRegistry", brandCheck(FinalizationRegistry.prototype, "unregister", {})],
  ...Reflect.ownKeys(Intl).flatMap((key) => {
    const ctor: unknown = Object.getOwnPropertyDescriptor(Intl, key)?.value;
    const proto: unknown = typeof ctor === "function" ? Object.getOwnPropertyDescriptor(ctor, "prototype")?.value : undefined;
    if (typeof key !== "string" || typeof proto !== "object" || proto === null) return [];
    return [[`Intl.${key}`, brandCheck(proto, INTL_BRAND_METHODS[key] ?? "resolvedOptions")] as const];
  }),
];

// The built-in whose internal slots `value` has, found by brand checks that run engine code only.
function slotBuiltin(value: object): string | undefined {
  if (isDate(value)) return "Date";
  if (isRegExp(value)) return "RegExp";
  if (hasBrand(mapSize, value)) return "Map";
  if (hasBrand(setSize, value)) return "Set";
  if (hasBrand(arrayBufferByteLength, value)) return "ArrayBuffer";
  if (hasBrand(sharedArrayBufferByteLength, value)) return "SharedArrayBuffer";
  if (hasBrand(dataViewBuffer, value)) return "DataView";
  const tag = typedArrayTag?.(value);
  if (typeof tag === "string") return tag;
  return NO_KIND_BRANDS.find(([, check]) => hasBrand(check, value))?.[0];
}

// The type name of a value with no Kind (11.1), or undefined for a class instance. A value that
// reaches here with a built-in's slots is a subclass, or wears another prototype. Its time value,
// entries, bytes or boxed value sit in those slots, which own fields cannot show, so it is marked
// instead of being encoded as a class instance that drops them. An Array subclass is not
// checked, because its items are own fields.
function unsupportedTypeName(value: object, proto: object): string | undefined {
  const builtinName = BUILTIN_TYPES.get(proto);
  if (builtinName !== undefined) return builtinName;
  const slots = slotBuiltin(value);
  if (slots === undefined) return undefined;
  const name = classNameOf(proto);
  return name === "" ? slots : name;
}

// Own fields only, read through descriptors, so no getter on the instance or its prototype chain runs (9.2).
// Data in internal slots, such as the entries of a Map subclass, is not an own field and is not kept.
function encodeClass(obj: object, proto: object, frame: EncodeFrame): EncodeStep {
  const children: EncodeFrame[] = [];
  const own = encodeEntries(obj, () => true, frame, "/own", children);
  return { out: { t: "class", className: classNameOf(proto), own }, children };
}

// The prototype's own `constructor`, then that function's own `name`, both read as data
// descriptors. A missing or accessor `constructor` or `name` gives "", as an anonymous class has.
function classNameOf(proto: object): string {
  const ctor: unknown = Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
  return typeof ctor === "function" ? (dataString(Object.getOwnPropertyDescriptor(ctor, "name")) ?? "") : "";
}

// A Proxy fails first, so none of its traps runs; it then becomes an own field and is marked there.
function isDenseList(value: unknown, isProxy: (value: object) => boolean): value is unknown[] {
  if (typeof value !== "object" || value === null || isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  // `length` plus one key per index means there are no holes and no extra keys.
  if (Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (desc === undefined || !("value" in desc)) return false;
  }
  return true;
}

// One entry per own key in own-key order, non-enumerable ones flagged (4.7).
// Keys go through the walk too, so symbol keys need no code here.
// An own accessor gets an entry with no value, so its getter never runs (4.6).
function encodeEntries(
  obj: object,
  keep: (key: string) => boolean,
  frame: EncodeFrame,
  base: string,
  children: EncodeFrame[],
): TObjectEntry[] {
  const entries: TObjectEntry[] = [];
  for (const key of Reflect.ownKeys(obj)) {
    if (typeof key === "string" && !keep(key)) continue;
    const desc = readDescriptor(obj, key);
    if (desc === undefined) continue; // the key went away while it was read
    const at = `${base}/${entries.length}`;
    if (desc === UNREADABLE) {
      const entry: TObjectEntry = { key: UNFILLED, value: unsupported(UNREADABLE) };
      entries.push(entry);
      children.push(childFrame(frame, `${at}/key`, key, (out) => { entry.key = out; }));
      continue;
    }
    const isData = "value" in desc;
    const entry: TObjectEntry = isData ? { key: UNFILLED, value: UNFILLED } : { key: UNFILLED, accessor: true };
    if (desc.enumerable === false) entry.enumerable = false;
    entries.push(entry);
    children.push(childFrame(frame, `${at}/key`, key, (out) => { entry.key = out; }));
    if (isData) children.push(childFrame(frame, `${at}/value`, desc.value, (out) => { entry.value = out; }));
  }
  return entries;
}

// The payload for a part whose read threw. Its type is unknown, because the read is what failed.
const UNREADABLE = "unreadable";

// On an ordinary object this never throws, but a module namespace throws for a binding that
// is not initialised yet. Only that part is marked, and the rest is still encoded (11.2).
function readDescriptor(obj: object, key: string | symbol): PropertyDescriptor | undefined | typeof UNREADABLE {
  try {
    return Object.getOwnPropertyDescriptor(obj, key);
  } catch {
    return UNREADABLE;
  }
}

// The payload for an object nested deeper than the Depth_Limit. It names the Not_Provable_Entry
// reason, as no type name is read for a part the walk does not enter (11.3).
const TOO_DEEP = "depth-limit";

export function encode(value: unknown, options?: EncodeOptions): EncodeResult {
  const depthLimit = options?.depthLimit ?? DEPTH_LIMIT;
  if (!Number.isSafeInteger(depthLimit) || depthLimit < 0) {
    throw new TypeError("depthLimit is not a whole number of 0 or more");
  }
  const ctx: EncodeContext = {
    depthLimit,
    pending: [],
    idPrefix: options?.idPrefix ?? "",
    callbackIdFor: options?.callbackIdFor,
    seen: new Map(),
    reached: [],
    freshFunctions: [],
    usedCallbackIds: new Set(),
    idSpace: { next: 0 },
    isProxy: options?.isProxy ?? noProxyCheck,
    bufferPrototype: options?.bufferPrototype,
  };
  const instanceIdFor = options?.instanceIdFor;
  const tagged = walk<unknown, TaggedValue>(value, (frame) => {
    const input = frame.input;
    const isObject = (typeof input === "object" && input !== null) || typeof input === "function";
    // Before any other read, because every read of a Proxy can run a trap (11.5).
    if (isObject && ctx.isProxy(input)) return { out: unsupported("Proxy") };
    const entry = isObject ? ctx.seen.get(input) : undefined;
    if (entry !== undefined) {
      // The id is not known until the walk ends, so the ref is filled in then.
      const ref: TRef = { t: "ref", ref: -1 };
      entry.refs.push(ref);
      return { out: ref };
    }
    // Only an object can hold further parts, so a primitive, a function or a ref below the limit
    // adds no depth and is kept. This also keeps every entry key, which is a string or a symbol.
    if (frame.depth > ctx.depthLimit && typeof input === "object" && input !== null) return { out: unsupported(TOO_DEEP) };
    // `typeof` picks the handler, so the input always has the type that handler takes.
    const handler = encoders[typeof input] as EncodeHandler<unknown>;
    const step = handler(input, frame, ctx);
    if (isObject && KINDS_WITH_IDS.has(step.out.t)) {
      const node = step.out as WithIds;
      const instanceId = instanceIdOf(input, instanceIdFor);
      if (instanceId !== undefined) node.instanceId = instanceId;
      // Registered before the walk runs the node's children, so a circular child finds it (8.2).
      const added: RefEntry = { node, refs: [] };
      ctx.seen.set(input, added);
      ctx.reached.push(added);
    }
    return step;
  });
  ctx.idSpace.next = numberSharedObjects(ctx.reached);
  ctx.idSpace.root = tagged;
  assignDefaultCallbackIds(ctx);
  return { value: tagged, pending: ctx.pending };
}

// The recorder's id wins. A decoded object with no id from the recorder keeps the one it was decoded with.
function instanceIdOf(obj: object, instanceIdFor: EncodeOptions["instanceIdFor"]): string | undefined {
  const given = instanceIdFor?.(obj);
  if (given === undefined) return decodedInstanceIds.get(obj);
  if (typeof given !== "string" || given === "") {
    throw new TypeError("instanceIdFor did not return a non-empty string or undefined");
  }
  return given;
}

// Only an object that appears more than once gets a Reference_Id, numbered in first-reach order (8.1, 8.3).
// Returns the first id left unused.
function numberSharedObjects(reached: readonly RefEntry[]): number {
  let next = 0;
  for (const { node, refs } of reached) {
    if (refs.length === 0) continue;
    node.id = next;
    for (const ref of refs) ref.ref = next;
    next += 1;
  }
  return next;
}

// `<idPrefix>cb0`, `<idPrefix>cb1` and so on in first-reach order, skipping any id a function
// Stand_In in the same value carries, so no two functions in one value share an id (8.6).
function assignDefaultCallbackIds(ctx: EncodeContext): void {
  let next = 0;
  for (const fn of ctx.freshFunctions) {
    let id: string;
    do {
      id = `${ctx.idPrefix}cb${next}`;
      next += 1;
    } while (ctx.usedCallbackIds.has(id));
    fn.callbackId = id;
  }
}

// Callers branch on the class instead of parsing the message.
export class PendingError extends Error {
  override readonly name = "PendingError";
}

const END_KINDS: ReadonlySet<unknown> = new Set(["return", "throw", "early"]);

// The event's value comes from its own `encode` call, so its Reference_Ids start at 0 and would
// clash with the ids already in the handle's value. They are moved past every id in use there.
// The value is changed in place, so a pending node inside it stays the node its own handle
// completes, and that node joins this id space, so its later events are moved the same way.
// Returns whether the value brought any Reference_Id with it.
function adoptIds(space: IdSpace, value: TaggedValue): boolean {
  const offset = space.next;
  let next = offset;
  const visited = new Set<object>();
  // A stack instead of recursion, so a value nested to the Depth_Limit cannot overflow (11.4).
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== "object" || item === null || visited.has(item)) continue;
    visited.add(item);
    const fields = item as Record<string, unknown>;
    const kind = fields.t;
    if (kind === "ref" && typeof fields.ref === "number") {
      fields.ref += offset;
      next = Math.max(next, fields.ref + 1);
    } else if (typeof kind === "string" && KINDS_WITH_IDS.has(kind) && typeof fields.id === "number") {
      fields.id += offset;
      next = Math.max(next, fields.id + 1);
    }
    if (idSpaces.has(item as TPromise | TIterator)) idSpaces.set(item as TPromise | TIterator, space);
    for (const child of Object.values(fields)) stack.push(child);
  }
  space.next = next;
  return next > offset;
}

// The added value sits where its promise or iterator sits, so its ids, moved past every other id,
// can come before smaller ids in document order. Document order is the order in which `encode`
// first reaches each object, so renumbering in that order keeps 8.3 true for the completed value
// and `encode(decode(t))` gives the same ids back (13.3). Each id is defined before any ref to it
// in document order, so every ref is renamed after its target.
function renumberInReachOrder(space: IdSpace): void {
  if (space.root === undefined) return;
  const renamed = new Map<number, number>();
  let next = 0;
  const visited = new Set<object>();
  const stack: unknown[] = [space.root];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== "object" || item === null || visited.has(item)) continue;
    visited.add(item);
    const fields = item as Record<string, unknown>;
    const kind = fields.t;
    if (kind === "ref" && typeof fields.ref === "number") {
      const to = renamed.get(fields.ref);
      if (to !== undefined) fields.ref = to;
    } else if (typeof kind === "string" && KINDS_WITH_IDS.has(kind) && typeof fields.id === "number") {
      renamed.set(fields.id, next);
      fields.id = next;
      next += 1;
    }
    // Pushed last child first, so the first child is the next one read.
    const children = Object.values(fields);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  space.next = next;
}

export function completePending(handle: PendingHandle, event: PendingEvent): void {
  const node = pendingNodes.get(handle);
  const space = node === undefined ? undefined : idSpaces.get(node);
  if (node === undefined || space === undefined) throw new PendingError("the handle did not come from encode");
  if (!Number.isSafeInteger(event.at) || event.at < 0) {
    throw new PendingError("the event's at is not a Settlement_Position");
  }
  let added = false;
  if (node.t === "promise") {
    if (event.kind !== "fulfilled" && event.kind !== "rejected") {
      throw new PendingError(`a ${String(event.kind)} event does not fit a promise handle`);
    }
    if (node.state.status !== "pending") throw new PendingError("the promise has already settled");
    added = adoptIds(space, event.kind === "fulfilled" ? event.value : event.reason);
    node.state = event.kind === "fulfilled"
      ? { status: "fulfilled", value: event.value, at: event.at }
      : { status: "rejected", reason: event.reason, at: event.at };
  } else {
    if (event.kind !== "yield" && event.kind !== "end") {
      throw new PendingError(`a ${String(event.kind)} event does not fit an iterator handle`);
    }
    if (node.end.kind !== "unfinished") throw new PendingError("the iterator has already ended");
    if (event.kind === "yield") {
      added = adoptIds(space, event.value);
      node.yields.push({ value: event.value, at: event.at });
    } else {
      if (!END_KINDS.has(event.end)) throw new PendingError('the end is not "return", "throw" or "early"');
      const end: TIteratorEnd = { kind: event.end, at: event.at };
      if (event.value !== undefined) {
        added = adoptIds(space, event.value);
        end.value = event.value;
      }
      node.end = end;
    }
  }
  // A value with no ids leaves the numbering in document order, so the walk is skipped.
  if (added) renumberInReachOrder(space);
}

type DecodeFrame = Frame<TaggedValue, unknown>;
type DecodeStep = Step<TaggedValue, unknown>;

// State shared by every handler during one `decode` call.
interface DecodeContext {
  readonly table: ValueTable | undefined;
  // Each Reference_Id met so far, mapped to the object decoded for it. An object is added as
  // soon as it is made, before its children, so a circular ref finds it (8.4).
  readonly ids: Map<number, unknown>;
  // The Value_Table keys being decoded on the path from the root to the current frame.
  readonly openKeys: Set<string>;
}

// The caller's Node-only checks for the `decode` call that is running. They are set for one call
// and put back when it ends, instead of being passed down through every decode helper. Decode
// runs no code from its input, so no second `decode` can start while one runs.
let decodeChecks: { readonly isProxy: (value: object) => boolean; readonly bufferPrototype: object | undefined } = {
  isProxy: noProxyCheck,
  bufferPrototype: undefined,
};
const isProxy = (value: object): boolean => decodeChecks.isProxy(value);

// A Tagged_Value may come from an untrusted file or from a caller, so every part is read as
// JSON data. A Proxy, an accessor or an unusual prototype could run code when read (12.1), so
// each is rejected before any field is read. A Proxy is found only when the caller passes
// `isProxy`. The fields go into a null-prototype record, so an absent field reads as undefined
// instead of falling through to a changed Object.prototype.
function readRecord(value: unknown, pointer: string, what: string): Readonly<Record<string, unknown>> {
  const plain =
    typeof value === "object" && value !== null && !isProxy(value) && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);
  if (!plain) throw new DecodeError(`${what} is not a JSON object`, pointer);
  const out = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key) as PropertyDescriptor;
    if (!("value" in desc)) throw new DecodeError(`field ${key} of ${what} is an accessor, not data`, pointer);
    defineData(out, key, desc.value, true);
  }
  return out;
}

function readList(value: unknown, pointer: string, what: string): readonly unknown[] {
  const plain =
    typeof value === "object" && value !== null && !isProxy(value) && Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype;
  if (!plain) throw new DecodeError(`${what} is not a list`, pointer);
  // A hole or an extra field changes the key count. Counting first means a sparse array
  // with a huge length is rejected without walking its slots.
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    throw new DecodeError(`${what} is not a list with no holes or extra fields`, pointer);
  }
  const out = new Array<unknown>(value.length);
  for (let i = 0; i < out.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (desc === undefined || !("value" in desc)) {
      throw new DecodeError(`item ${i} of ${what} is an accessor, not data`, pointer);
    }
    out[i] = desc.value;
  }
  return out;
}

const readNode = (value: unknown, pointer: string): TaggedValue =>
  readRecord(value, pointer, "a Tagged_Value") as unknown as TaggedValue;

type Kind = TaggedValue["t"];
type DecodeHandler<K extends Kind> = (
  node: Extract<TaggedValue, { t: K }>,
  frame: DecodeFrame,
  ctx: DecodeContext,
) => DecodeStep;

// Payloads are read as `unknown` because a Tagged_Value may come from an untrusted file.
const decoders: { readonly [K in Kind]?: DecodeHandler<K> } = {
  undefined: () => ({ out: undefined }),
  null: () => ({ out: null }),
  boolean: (node, frame) => ({ out: expectPayload(node.v, "boolean", frame) }),
  number: (node, frame) => ({ out: decodeNumber(node.v, frame) }),
  bigint: (node, frame) => ({ out: decodeBigInt(node.v, frame) }),
  string: (node, frame) => ({ out: expectPayload(node.v, "string", frame) }),
  array: (node, frame) => decodeArray(node, frame),
  object: (node, frame) => decodePlainObject(node, frame),
  date: (node, frame) => ({ out: decodeDate(node.v, frame) }),
  regexp: (node, frame) => ({ out: decodeRegExp(node, frame) }),
  error: (node, frame) => decodeError(node, frame),
  map: (node, frame) => decodeMap(node, frame),
  set: (node, frame) => decodeSet(node, frame),
  binary: (node, frame) => ({ out: decodeBinary(node, frame) }),
  symbol: (node, frame) => ({ out: decodeSymbol(node, frame) }),
  function: (node, frame) => ({ out: decodeFunction(node, frame) }),
  promise: (node, frame) => decodePromise(node, frame),
  iterator: (node, frame) => decodeIterator(node, frame),
  class: (node, frame) => decodeClass(node, frame),
  ref: (node, frame, ctx) => ({ out: decodeRef(node, frame, ctx) }),
  unsupported: (node, frame) => ({ out: decodeUnsupported(node, frame) }),
  redacted: (node, frame) => ({ out: decodeRedacted(node, frame) }),
};

// The original value was never recorded, so the Stand_In holds only the marker's payload.
// It is mapped to its node, so `encode` writes the same marker back, key order included (13.5).
function decodeUnsupported(node: TUnsupported, frame: DecodeFrame): object {
  const typeName: unknown = node.v;
  if (typeof typeName !== "string") throw new DecodeError("unsupported payload is not a string", frame.pointer);
  return keepStandIn(Object.freeze({ unsupported: typeName }), node, frame.pointer);
}

// The recorder chose what to redact; this only carries the marker through a round trip (11.8).
function decodeRedacted(node: TRedacted, frame: DecodeFrame): object {
  const { typeName, reason } = node as { typeName: unknown; reason: unknown };
  if (typeof typeName !== "string" || typeof reason !== "string") {
    throw new DecodeError("redacted typeName or reason is not a string", frame.pointer);
  }
  return keepStandIn(Object.freeze({ redacted: typeName, reason }), node, frame.pointer);
}

function decodeSymbol(node: TSymbol, frame: DecodeFrame): symbol {
  const { kind, description } = node as { kind: unknown; description: unknown };
  // Checked first, so the messages below never turn an input value into text.
  if (kind !== "registered" && kind !== "well-known" && kind !== "unique") {
    throw new DecodeError('symbol kind is not "registered", "well-known" or "unique"', frame.pointer);
  }
  if (description !== undefined && typeof description !== "string") {
    throw new DecodeError("symbol description is not a string", frame.pointer);
  }
  if (kind === "unique") return Symbol(description);
  if (description === undefined) throw new DecodeError(`a ${kind} symbol has no description`, frame.pointer);
  if (kind === "registered") return Symbol.for(description);
  const sym = wellKnownSymbols.get(description);
  if (sym === undefined) throw new DecodeError("symbol is not a well-known symbol", frame.pointer);
  return sym;
}

// A ref can only point back at an object already decoded, because `encode` defines each
// Reference_Id where the object is first reached, before any ref to it.
function decodeRef(node: TRef, frame: DecodeFrame, ctx: DecodeContext): unknown {
  const ref: unknown = node.ref;
  if (typeof ref !== "number" || !Number.isSafeInteger(ref) || ref < 0) {
    throw new DecodeError("ref is not a whole number of 0 or more", frame.pointer);
  }
  if (!ctx.ids.has(ref)) throw new DecodeError(`Reference_Id ${ref} is not defined`, frame.pointer);
  return ctx.ids.get(ref);
}

// Reads the optional `id` and `instanceId` of a node after its object is made, before its children run.
function registerIds(node: TaggedValue, out: unknown, frame: DecodeFrame, ctx: DecodeContext): void {
  const { id, instanceId } = node as { id?: unknown; instanceId?: unknown };
  if (id === undefined && instanceId === undefined) return;
  if (!KINDS_WITH_IDS.has(node.t)) throw new DecodeError(`a ${node.t} cannot carry an id or instanceId`, frame.pointer);
  if (id !== undefined) {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) {
      throw new DecodeError("id is not a whole number of 0 or more", frame.pointer);
    }
    if (ctx.ids.has(id)) throw new DecodeError(`Reference_Id ${id} is defined twice`, frame.pointer);
    ctx.ids.set(id, out);
  }
  if (instanceId !== undefined) {
    if (typeof instanceId !== "string" || instanceId === "") {
      throw new DecodeError("instanceId is not a non-empty string", frame.pointer);
    }
    // Every kind that can carry an id decodes to an object.
    decodedInstanceIds.set(out as object, instanceId);
  }
}

// A marker Stand_In is mapped to a copy of its node, so a later change to the caller's tree does not reach it.
function keepStandIn<T extends object>(standIn: T, node: TaggedValue, pointer: string): T {
  const copy = copyTree(node, pointer);
  standIns.set(standIn, () => ({ out: copyTree(copy, pointer) }));
  return standIn;
}

// A copy of a JSON-shaped tree with an explicit stack. `structuredClone` recurses, so a crafted
// marker with a deeply nested extra field would overflow it (11.4). Own keys keep their order,
// so the marker still re-encodes byte-for-byte (13.5), and a shared or circular part stays shared.
// Each part is read with `readRecord` or `readList`, so an extra field runs no code either.
function copyTree<T>(root: T, pointer: string): T {
  const copies = new Map<object, object>();
  const todo: { from: object; to: object; at: string }[] = [];
  const copyOf = (value: unknown, at: string): unknown => {
    if (typeof value !== "object" || value === null) {
      if (["string", "number", "boolean"].includes(typeof value) || value === null) return value;
      throw new DecodeError(`expected JSON data, found ${typeof value}`, at);
    }
    let copy = copies.get(value);
    if (copy === undefined) {
      copy = !isProxy(value) && Array.isArray(value) ? [] : {};
      copies.set(value, copy);
      todo.push({ from: value, to: copy, at });
    }
    return copy;
  };
  const top = copyOf(root, pointer) as T;
  for (let item = todo.pop(); item !== undefined; item = todo.pop()) {
    const { from, to, at } = item;
    const fields = Array.isArray(to) ? readList(from, at, "a marker field") : readRecord(from, at, "a marker field");
    for (const [key, field] of Object.entries(fields)) {
      const value = copyOf(field, `${at}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`);
      // `defineProperty` keeps a key such as `__proto__` an own property.
      defineData(to, key, value, true);
    }
  }
  return top;
}

// A Settlement_Position: a whole number of 0 or more (7.7).
function expectPosition(at: unknown, pointer: string): number {
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) {
    throw new DecodeError("at is not a whole number of 0 or more", pointer);
  }
  return at;
}

function decodeFunction(node: TFunction, frame: DecodeFrame): unknown {
  const { callbackId, name, length } = node as { callbackId: unknown; name: unknown; length: unknown };
  if (typeof callbackId !== "string" || callbackId === "") {
    throw new DecodeError("function callbackId is not a non-empty string", frame.pointer);
  }
  if (typeof name !== "string") throw new DecodeError("function name is not a string", frame.pointer);
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) {
    throw new DecodeError("function length is not a whole number of 0 or more", frame.pointer);
  }
  const standIn = (): never => {
    throw new Error(`the function for Callback_Id ${callbackId} is a Stand_In and cannot be called`);
  };
  // The same attributes the engine gives `name` and `length` on a real function.
  Object.defineProperty(standIn, "name", { value: name, configurable: true });
  Object.defineProperty(standIn, "length", { value: length, configurable: true });
  // The walk adds the `id` and `instanceId`, so only the function's own fields are rebuilt here.
  standIns.set(standIn, (_frame, ctx) => {
    ctx.usedCallbackIds.add(callbackId);
    return { out: { t: "function", callbackId, name, length } };
  });
  return standIn;
}

function decodePromise(node: TPromise, frame: DecodeFrame): DecodeStep {
  const state = readRecord(node.state, `${frame.pointer}/state`, "the promise state");
  const status = state.status;
  if (status === "pending") {
    const pending = new Promise<never>(() => undefined);
    standIns.set(pending, () => ({ out: { t: "promise", state: { status: "pending" } } }));
    return { out: pending };
  }
  if (status !== "fulfilled" && status !== "rejected") {
    throw new DecodeError('promise state is not "pending", "fulfilled" or "rejected"', frame.pointer);
  }
  const field = status === "fulfilled" ? "value" : "reason";
  const inner = state[field];
  if (inner === undefined) throw new DecodeError(`promise state has no ${field}`, frame.pointer);
  const at = expectPosition(state.at, `${frame.pointer}/state/at`);
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  // Handled at once, so a rejected Stand_In raises no `unhandledRejection` (7.4).
  if (status === "rejected") void promise.catch(() => undefined);
  let settled: unknown;
  const child = childFrame(frame, `/state/${field}`, inner as TaggedValue, (v) => {
    settled = v;
    if (status === "rejected") reject(v);
    // `resolve` would reject a promise fulfilled with itself, and no recorded value can be one.
    else if (v === promise) throw new DecodeError("a promise cannot be fulfilled with itself", `${frame.pointer}/state/value`);
    else fulfilWithoutAdopting(resolve, v);
  });
  standIns.set(promise, (f) => {
    const out: TPromise = {
      t: "promise",
      state: status === "fulfilled" ? { status, value: UNFILLED, at } : { status, reason: UNFILLED, at },
    };
    const place = (v: TaggedValue): void => {
      if (out.state.status === "fulfilled") out.state.value = v;
      else if (out.state.status === "rejected") out.state.reason = v;
    };
    return { out, children: [childFrame(f, `/state/${field}`, settled, place)] };
  });
  return { out: promise, children: [child] };
}

// `resolve` adopts any value whose `then` is callable, and reads `then` once, at once. A recorded
// value can be thenable, such as an object with an accessor `then` (whose Stand_In getter throws)
// or a ref to an object already decoded, and adopting it would change the promise's state and
// could raise `unhandledRejection`. Every object here was made by `decode`, so its `then`, if it
// has one, is configurable: an own `then: undefined` hides it while `resolve` reads it, and the
// object is put back as it was. So the Stand_In is fulfilled with the recorded value itself.
function fulfilWithoutAdopting(resolve: (value: unknown) => void, value: unknown): void {
  if (((typeof value !== "object" || value === null) && typeof value !== "function") || !("then" in value)) {
    resolve(value);
    return;
  }
  const own = Object.getOwnPropertyDescriptor(value, "then");
  defineData(value, "then", undefined, false);
  try {
    resolve(value);
  } finally {
    if (own === undefined) Reflect.deleteProperty(value, "then");
    else Object.defineProperty(value, "then", own);
  }
}

type StandInEnd = { readonly kind: TIteratorEnd["kind"]; value?: unknown };

function decodeIterator(node: TIterator, frame: DecodeFrame): DecodeStep {
  const { async: isAsync } = node as { async: unknown };
  if (typeof isAsync !== "boolean") throw new DecodeError("iterator async is not a boolean", frame.pointer);
  const yields = readList(node.yields, `${frame.pointer}/yields`, "the iterator yields");
  const end = readRecord(node.end, `${frame.pointer}/end`, "the iterator end");
  const kind = end.kind;
  if (kind !== "unfinished" && !END_KINDS.has(kind)) {
    throw new DecodeError('iterator end is not "return", "throw", "early" or "unfinished"', frame.pointer);
  }
  const values: unknown[] = new Array<unknown>(yields.length);
  const ats: number[] = [];
  const children = yields.map((raw, i) => {
    const item = readRecord(raw, `${frame.pointer}/yields/${i}`, "an iterator yield");
    if (item.value === undefined) throw new DecodeError("iterator yield has no value", `${frame.pointer}/yields/${i}`);
    ats.push(expectPosition(item.at, `${frame.pointer}/yields/${i}/at`));
    return childFrame(frame, `/yields/${i}/value`, item.value as TaggedValue, (v) => { values[i] = v; });
  });
  const endKind = kind as TIteratorEnd["kind"];
  const endAt = expectPosition(end.at, `${frame.pointer}/end/at`);
  const ending: StandInEnd = { kind: endKind };
  const endValue = end.value;
  if (endValue !== undefined) {
    children.push(childFrame(frame, "/end/value", endValue as TaggedValue, (v) => { ending.value = v; }));
  }
  const out = isAsync ? asyncStandIn(values, ending) : syncStandIn(values, ending);
  standIns.set(out, (f) => {
    const yielded = ats.map((at) => ({ value: UNFILLED, at }));
    const node: TIterator = { t: "iterator", async: isAsync, yields: yielded, end: { kind: endKind, at: endAt } };
    const again = values.map((v, i) =>
      childFrame(f, `/yields/${i}/value`, v, (o) => { (yielded[i] as { value: TaggedValue }).value = o; }),
    );
    if (endValue !== undefined) {
      const tail: TIteratorEnd = node.end;
      tail.value = UNFILLED;
      again.push(childFrame(f, "/end/value", ending.value, (o) => { tail.value = o; }));
    }
    return { out: node, children: again };
  });
  return { out, children };
}

// The generators read `values` and `ending` only when the app first calls `next`,
// which is after `decode` has filled them.
function* syncStandIn(values: readonly unknown[], ending: StandInEnd): Generator<unknown, unknown, unknown> {
  for (let i = 0; i < values.length; i++) yield values[i];
  return endStandIn(ending);
}

// An async generator, so the Stand_In has the same prototypes as the async iterators `encode` detects.
// eslint-disable-next-line @typescript-eslint/require-await -- the recorded values are already settled
async function* asyncStandIn(values: readonly unknown[], ending: StandInEnd): AsyncGenerator<unknown, unknown, unknown> {
  for (let i = 0; i < values.length; i++) yield values[i];
  return endStandIn(ending);
}

function endStandIn(ending: StandInEnd): unknown {
  switch (ending.kind) {
    case "return": return ending.value;
    // The recorded iterator threw this value, which need not be an Error.
    case "throw": throw ending.value;
    // The app stopped early, so nothing past the last yield was seen.
    case "early": return undefined;
    // The recording has no values past this point to give.
    case "unfinished": throw new Error("the iterator Stand_In has no recorded values past this point");
  }
}

// The entries go in at the `finish` step, when every key and value is complete. A repeated
// key would merge two entries into one, and `encode` never writes one, so it is an error.
function decodeMap(node: TMap, frame: DecodeFrame): DecodeStep {
  const entries = readList(node.v, `${frame.pointer}/v`, "the map payload");
  const out = new Map<unknown, unknown>();
  const pairs: [unknown, unknown][] = entries.map(() => [undefined, undefined]);
  const children: DecodeFrame[] = [];
  entries.forEach((raw, i) => {
    const entry = readList(raw, `${frame.pointer}/v/${i}`, "a map entry");
    if (entry.length !== 2) throw new DecodeError("map entry is not a key and value pair", `${frame.pointer}/v/${i}`);
    const [key, value] = entry as [TaggedValue, TaggedValue];
    const pair = pairs[i] as [unknown, unknown];
    children.push(
      childFrame(frame, `/v/${i}/0`, key, (k) => { pair[0] = k; }),
      childFrame(frame, `/v/${i}/1`, value, (v) => { pair[1] = v; }),
    );
  });
  const finish = (): void => {
    pairs.forEach(([key, value], i) => {
      if (out.has(key)) throw new DecodeError("map key is repeated", `${frame.pointer}/v/${i}/0`);
      out.set(key, value);
    });
  };
  return { out, children, finish };
}

function decodeSet(node: TSet, frame: DecodeFrame): DecodeStep {
  const items = readList(node.v, `${frame.pointer}/v`, "the set payload");
  const out = new Set<unknown>();
  const values: unknown[] = new Array<unknown>(items.length);
  const children = items.map((item, i) =>
    childFrame(frame, `/v/${i}`, item as TaggedValue, (v) => { values[i] = v; }),
  );
  const finish = (): void => {
    values.forEach((value, i) => {
      if (out.has(value)) throw new DecodeError("set item is repeated", `${frame.pointer}/v/${i}`);
      out.add(value);
    });
  };
  return { out, children, finish };
}

// Every Binary gets a buffer of its own, so a decoded Buffer never shares Node's pool.
function decodeBinary(node: TBinary, frame: DecodeFrame): object {
  const { sub, v } = node as { sub: unknown; v: unknown };
  const bytes = typeof v === "string" ? fromBase64(v) : undefined;
  if (bytes === undefined) throw new DecodeError("binary payload is not canonical base64", frame.pointer);
  if (sub === "ArrayBuffer") return bytes.buffer;
  if (sub === "DataView") return new DataView(bytes.buffer);
  if (sub === "Buffer") {
    const bufferPrototype = decodeChecks.bufferPrototype;
    if (bufferPrototype === undefined) {
      throw new DecodeError("a Buffer cannot be made without the bufferPrototype option", frame.pointer);
    }
    // A Node Buffer is a Uint8Array with Buffer.prototype, so this is one, on a buffer of its own.
    return Object.setPrototypeOf(bytes, bufferPrototype) as Uint8Array;
  }
  if (typeof sub !== "string" || !Object.hasOwn(TYPED_ARRAYS, sub)) {
    throw new DecodeError("binary type name is not a known Binary", frame.pointer);
  }
  const Ctor = TYPED_ARRAYS[sub as TypedArrayName];
  if (bytes.length % Ctor.BYTES_PER_ELEMENT !== 0) {
    throw new DecodeError(`binary byte count does not fit a ${sub}`, frame.pointer);
  }
  return new Ctor(bytes.buffer);
}

// Accepts only the padded text `toBase64` writes, so each byte string has exactly one encoding.
function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) {
    return undefined;
  }
  const pad = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - pad);
  let j = 0;
  for (let i = 0; i < text.length; i += 4) {
    const n = [0, 1, 2, 3].reduce((acc, k) => (acc << 6) | Math.max(BASE64.indexOf(text.charAt(i + k)), 0), 0);
    for (const shift of [16, 8, 0]) if (j < bytes.length) bytes[j++] = (n >> shift) & 255;
  }
  return toBase64(bytes) === text ? bytes : undefined;
}

// The largest time value a Date can hold (ECMAScript TimeClip).
const MAX_TIME = 8.64e15;

function decodeDate(v: unknown, frame: DecodeFrame): Date {
  if (v === "invalid") return new Date(NaN);
  // `encode` only writes whole time values in range; anything else would decode to a different value.
  if (typeof v !== "number" || !Number.isInteger(v) || Math.abs(v) > MAX_TIME) {
    throw new DecodeError('date payload is not a time value or "invalid"', frame.pointer);
  }
  return new Date(v);
}

function decodeRegExp(node: TRegExp, frame: DecodeFrame): RegExp {
  const { source, flags, lastIndex } = node as { source: unknown; flags: unknown; lastIndex: unknown };
  if (typeof source !== "string" || typeof flags !== "string") {
    throw new DecodeError("regexp source or flags is not a string", frame.pointer);
  }
  if (typeof lastIndex !== "number" || !Number.isFinite(lastIndex)) {
    throw new DecodeError("regexp lastIndex is not a finite number", frame.pointer);
  }
  let re: RegExp;
  try {
    re = new RegExp(source, flags);
  } catch {
    throw new DecodeError("regexp source or flags is not valid", frame.pointer);
  }
  re.lastIndex = lastIndex;
  return re;
}

// The error classes a Stand_In can take. Any other recorded name gets a plain `Error`.
const ERROR_CLASSES: Readonly<Record<string, ErrorConstructor>> = {
  Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError,
};

// An own field with one of these keys would clash with the field of its own. `encode` writes
// an own `code` or `cause` only for an accessor, and then the field of its own is absent.
function errorFieldClash(node: TError, key: string): boolean {
  return key === "stack" || (key === "code" && node.code !== undefined) || (key === "cause" && node.cause !== undefined);
}

function decodeError(node: TError, frame: DecodeFrame): DecodeStep {
  const { name, message, stack } = node as { name: unknown; message: unknown; stack: unknown };
  if (typeof name !== "string" || typeof message !== "string") {
    throw new DecodeError("error name or message is not a string", frame.pointer);
  }
  if (stack !== undefined && typeof stack !== "string") {
    throw new DecodeError("error stack is not a string", frame.pointer);
  }
  const errors = node.errors === undefined ? undefined : readList(node.errors, `${frame.pointer}/errors`, "error errors");

  const known = name === "AggregateError" || Object.hasOwn(ERROR_CLASSES, name);
  let out: Error;
  if (name === "AggregateError") out = new AggregateError([], message);
  else out = new (known ? (ERROR_CLASSES[name] ?? Error) : Error)(message);
  // The engine gave the Stand_In a live stack that points at this decoder. Only the recorded one is kept.
  Reflect.deleteProperty(out, "stack");
  // AggregateError adds its own empty `errors`, which the recording may not have had.
  Reflect.deleteProperty(out, "errors");
  if (stack !== undefined) defineData(out, "stack", stack, false);
  // A plain Error stands in for an unknown class, so it carries the recorded name itself.
  if (!known) defineData(out, "name", name, false);

  const children: DecodeFrame[] = [];
  if (node.code !== undefined) {
    children.push(childFrame(frame, "/code", node.code, (v) => { defineData(out, "code", v, true); }));
  }
  if (node.cause !== undefined) {
    children.push(childFrame(frame, "/cause", node.cause, (v) => { defineData(out, "cause", v, false); }));
  }
  if (errors !== undefined) {
    const list: unknown[] = new Array<unknown>(errors.length);
    defineData(out, "errors", list, false);
    errors.forEach((item, i) => {
      children.push(childFrame(frame, `/errors/${i}`, item as TaggedValue, (v) => { list[i] = v; }));
    });
  }
  if (node.own !== undefined) decodeEntries(out, node.own, (key) => errorFieldClash(node, key), frame, "/own", children);
  return { out, children };
}

function defineData(target: object, key: string, value: unknown, enumerable: boolean): void {
  Object.defineProperty(target, key, { value, writable: true, enumerable, configurable: true });
}

function decodeArray(node: TArray, frame: DecodeFrame): DecodeStep {
  const items = readList(node.v, `${frame.pointer}/v`, "the array payload");
  // Starts with every slot a hole, so a hole item needs no work. Each hole is an item in the
  // input, so the array is never longer than the input.
  const out: unknown[] = new Array<unknown>(items.length);
  const children: DecodeFrame[] = [];
  items.forEach((item, i) => {
    if (readRecord(item, `${frame.pointer}/v/${i}`, "an array item").hole === true) return;
    children.push(childFrame(frame, `/v/${i}`, item as TaggedValue, (value) => { out[i] = value; }));
  });
  if (node.props !== undefined) {
    // An index or `length` here would overwrite the items, and `encode` never writes one.
    decodeEntries(out, node.props, (key) => key === "length" || isArrayIndex(key), frame, "/props", children);
  }
  return { out, children };
}

// The Stand_In is an object of a fresh class named `className` that cannot be constructed.
// Its prototype's own `constructor` is a data property, so `encode` reads the same name back,
// and the own fields stay live, so a change the app makes to them shows when it is re-encoded.
function decodeClass(node: TClass, frame: DecodeFrame): DecodeStep {
  const className: unknown = node.className;
  if (typeof className !== "string") throw new DecodeError("class className is not a string", frame.pointer);
  const standInClass = function (): never {
    throw new Error(`the class ${className} is a Stand_In and cannot be constructed`);
  };
  Object.defineProperty(standInClass, "name", { value: className, configurable: true });
  const out = Object.create(standInClass.prototype as object) as object;
  const children: DecodeFrame[] = [];
  decodeEntries(out, node.own, () => false, frame, "/own", children);
  return { out, children };
}

function decodePlainObject(node: TObject, frame: DecodeFrame): DecodeStep {
  const proto: unknown = node.proto;
  if (proto !== "object" && proto !== "null") {
    throw new DecodeError('object proto is not "object" or "null"', frame.pointer);
  }
  const out: object = proto === "null" ? (Object.create(null) as object) : {};
  const children: DecodeFrame[] = [];
  decodeEntries(out, node.v, () => false, frame, "/v", children);
  return { out, children };
}

function decodeEntries(
  target: object,
  entries: unknown,
  reserved: (key: string) => boolean,
  frame: DecodeFrame,
  base: string,
  children: DecodeFrame[],
): void {
  const list = readList(entries, frame.pointer + base, "the entry list");
  // A repeated key would merge two entries into one, and `encode` never writes one.
  const seen = new Set<string | symbol>();
  list.forEach((raw, j) => {
    const at = `${base}/${j}`;
    const entry = readRecord(raw, frame.pointer + at, "an entry") as Partial<Record<keyof TObjectEntry, unknown>>;
    if (entry.accessor !== undefined && entry.accessor !== true) {
      throw new DecodeError("entry accessor is not true", frame.pointer + at);
    }
    if (entry.enumerable !== undefined && entry.enumerable !== false) {
      throw new DecodeError("entry enumerable is not false", frame.pointer + at);
    }
    const accessor = entry.accessor === true;
    if (accessor && entry.value !== undefined) {
      throw new DecodeError("accessor entry has a value", frame.pointer + at);
    }
    if (!accessor && entry.value === undefined) throw new DecodeError("entry has no value", frame.pointer + at);
    const enumerable = entry.enumerable !== false;
    let key: string | symbol = "";
    children.push(
      childFrame(frame, `${at}/key`, entry.key as TaggedValue, (out) => {
        const allowed = typeof out === "symbol" || (typeof out === "string" && !reserved(out));
        if (!allowed) {
          throw new DecodeError("entry key is not an allowed string or a symbol", frame.pointer + at + "/key");
        }
        if (seen.has(out)) throw new DecodeError("entry key is repeated", frame.pointer + at + "/key");
        seen.add(out);
        key = out;
        // `defineProperty` makes keys such as `__proto__` own properties.
        if (accessor) Object.defineProperty(target, out, { get: standInGetter(out), enumerable, configurable: true });
      }),
    );
    const value = entry.value;
    if (value === undefined) return;
    // The walk places the key frame before it runs the value frame, so `key` is set here.
    children.push(
      childFrame(frame, `${at}/value`, value as TaggedValue, (out) => {
        Object.defineProperty(target, key, { value: out, writable: true, enumerable, configurable: true });
      }),
    );
  });
}

// The recording has no value for an accessor, so the Stand_In's getter throws instead of
// inventing one. `encode` sees an accessor again, so the Tagged_Value round-trips (Open point 4).
function standInGetter(key: string | symbol): () => never {
  return () => {
    throw new Error(`the getter for ${String(key)} is a Stand_In and was not recorded`);
  };
}

function expectPayload<K extends "boolean" | "string">(
  v: unknown,
  type: K,
  frame: DecodeFrame,
): TypeofMap[K] {
  if (typeof v !== type) throw new DecodeError(`${type} payload is not a ${type}`, frame.pointer);
  return v as TypeofMap[K];
}

function decodeNumber(v: unknown, frame: DecodeFrame): number {
  switch (v) {
    case "NaN": return NaN;
    case "Infinity": return Infinity;
    case "-Infinity": return -Infinity;
    case "-0": return -0;
  }
  if (typeof v === "number" && Number.isFinite(v)) return v;
  throw new DecodeError("number payload is not a finite number or a tagged number string", frame.pointer);
}

// BigInt() also accepts hex, octal, binary, surrounding spaces and "" as 0n,
// so only the canonical decimal text that `encode` writes is let through.
const BIGINT_TEXT = /^(?:0|-?[1-9][0-9]*)$/;

function decodeBigInt(v: unknown, frame: DecodeFrame): bigint {
  if (typeof v !== "string" || !BIGINT_TEXT.test(v)) {
    throw new DecodeError("bigint payload is not decimal text", frame.pointer);
  }
  return BigInt(v);
}

// A tableRef decodes as if its Value_Table entry were written in its place (10.5). So the
// entry's ids and refs share the Reference_Id space of the value around it, each place decodes
// to its own copy, and error pointers continue from the tableRef's place. An entry may itself
// be a tableRef, so the chain is followed in a loop. Each key it reaches is opened in `ctx`;
// meeting an open key again means the table leads back to itself.
function resolveTableRefs(frame: DecodeFrame, ctx: DecodeContext): { node: TaggedValue; keys: string[] } {
  let node = readNode(frame.input, frame.pointer);
  const keys: string[] = [];
  while (node.t === "tableRef") {
    registerIds(node, undefined, frame, ctx); // throws if the tableRef carries an id
    const key: unknown = node.key;
    if (typeof key !== "string") throw new DecodeError("tableRef key is not a string", frame.pointer);
    if (ctx.table === undefined) {
      throw new DecodeError(`Value_Table key ${key} cannot be resolved because no Value_Table was given`, frame.pointer);
    }
    // An own-property check, so a key such as "__proto__" cannot reach Object.prototype.
    if (!Object.hasOwn(ctx.table, key)) throw new DecodeError(`Value_Table has no key ${key}`, frame.pointer);
    if (ctx.openKeys.has(key)) throw new DecodeError(`Value_Table key ${key} leads back to itself`, frame.pointer);
    ctx.openKeys.add(key);
    keys.push(key);
    const desc = Object.getOwnPropertyDescriptor(ctx.table, key) as PropertyDescriptor;
    if (!("value" in desc)) throw new DecodeError(`Value_Table entry ${key} is an accessor, not data`, frame.pointer);
    node = readNode(desc.value, frame.pointer);
  }
  return { node, keys };
}

export function decode(
  tagged: TaggedValue,
  table?: ValueTable,
  options?: Pick<EncodeOptions, "isProxy" | "bufferPrototype">,
): unknown {
  const outer = decodeChecks;
  decodeChecks = { isProxy: options?.isProxy ?? noProxyCheck, bufferPrototype: options?.bufferPrototype };
  try {
    return decodeTree(tagged, table);
  } finally {
    decodeChecks = outer;
  }
}

function decodeTree(tagged: TaggedValue, table: ValueTable | undefined): unknown {
  // Checked once here, so each lookup can read the entry's descriptor without running a trap.
  const plainTable =
    table === undefined ||
    (typeof table === "object" && table !== null && !isProxy(table) && !Array.isArray(table) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(table) as object | null));
  if (!plainTable) throw new TypeError("the Value_Table is not a JSON object");
  const ctx: DecodeContext = { table, ids: new Map(), openKeys: new Set() };
  return walk<TaggedValue, unknown>(tagged, (frame) => {
    const { node, keys } = resolveTableRefs(frame, ctx);
    const kind: unknown = node.t;
    if (typeof kind !== "string") {
      throw new DecodeError(`the Kind field t is not a string but ${kind === null ? "null" : typeof kind}`, frame.pointer);
    }
    // An own-property check, so a crafted kind such as "constructor" cannot reach Object.prototype.
    const handler = Object.hasOwn(decoders, kind) ? decoders[kind as Kind] : undefined;
    if (handler === undefined) throw new DecodeError(`unknown Kind ${JSON.stringify(kind)}`, frame.pointer);
    // The kind picks the handler, so the node always has the type that handler takes.
    const step = (handler as DecodeHandler<Kind>)(node, frame, ctx);
    registerIds(node, step.out, frame, ctx);
    if (keys.length === 0) return step;
    // The walk runs `finish` after every frame below this one, so the keys stay open
    // exactly while the entry's own parts decode, and a sibling may use the same key again.
    const finish = step.finish;
    return {
      ...step,
      finish: () => {
        finish?.();
        for (const key of keys) ctx.openKeys.delete(key);
      },
    };
  });
}

// The comparator, like the codec, walks with explicit stacks so a value at the Depth_Limit cannot
// overflow the engine's stack (11.4). Each side is scanned first for its Reference_Ids and its
// Value_Table keys, so a missing key or an undefined id is reported however the two sides differ.

// The Value_Table keys open on the path from the root to one part, so a table that leads back
// to itself is found instead of being expanded forever.
interface OpenKeys { readonly key: string; readonly up: OpenKeys | undefined }

// One part met by the scan. The parent link builds a JSON Pointer only when an error needs one.
interface ScanItem {
  readonly value: unknown;
  readonly parent: ScanItem | undefined;
  readonly step: string; // this part's pointer segment below its parent
  readonly open: OpenKeys | undefined;
}

function pointerOf(item: ScanItem): string {
  const steps: string[] = [];
  for (let at: ScanItem | undefined = item; at !== undefined; at = at.parent) steps.push(at.step);
  return steps.reverse().join("");
}

function tableEntry(table: ValueTable | undefined, key: unknown, pointer: () => string): TaggedValue {
  if (typeof key !== "string") throw new DecodeError("tableRef key is not a string", pointer());
  if (table === undefined) {
    throw new DecodeError(`Value_Table key ${key} cannot be resolved because no Value_Table was given`, pointer());
  }
  // An own-property check, so a key such as "__proto__" cannot reach Object.prototype.
  if (!Object.hasOwn(table, key)) throw new DecodeError(`Value_Table has no key ${key}`, pointer());
  return table[key] as TaggedValue;
}

interface IdScan {
  // Each Reference_Id, mapped to the node that defines it.
  readonly targets: ReadonlyMap<number, TaggedValue>;
  // An id that no ref names marks no sharing, so only these ids count as shared structure.
  readonly referenced: ReadonlySet<number>;
}

// A tableRef stands for its entry written in its place (10.5), so the entry's ids and refs join
// the id space of the value around it, as `decode` treats them. Each entry is scanned once.
function scanIds(root: TaggedValue, table: ValueTable | undefined): IdScan {
  const targets = new Map<number, TaggedValue>();
  const firstRefs = new Map<number, ScanItem>();
  const visited = new Set<object>();
  const stack: ScanItem[] = [{ value: root, parent: undefined, step: "", open: undefined }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const value = item.value;
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    const fields = value as Readonly<Record<string, unknown>>;
    const kind = Array.isArray(value) ? undefined : fields.t;
    if (kind === "tableRef") {
      const at = item;
      const entry = tableEntry(table, fields.key, () => pointerOf(at));
      const key = fields.key as string;
      for (let open = item.open; open !== undefined; open = open.up) {
        if (open.key === key) throw new DecodeError(`Value_Table key ${key} leads back to itself`, pointerOf(item));
      }
      // The entry takes the tableRef's place, so it keeps the tableRef's pointer.
      stack.push({ value: entry, parent: item.parent, step: item.step, open: { key, up: item.open } });
      continue;
    }
    if (kind === "ref" && typeof fields.ref === "number") {
      if (!firstRefs.has(fields.ref)) firstRefs.set(fields.ref, item);
    } else if (typeof kind === "string" && KINDS_WITH_IDS.has(kind) && typeof fields.id === "number") {
      if (!targets.has(fields.id)) targets.set(fields.id, value as TaggedValue);
    }
    for (const [key, child] of Object.entries(fields)) {
      stack.push({ value: child, parent: item, step: `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`, open: item.open });
    }
  }
  for (const [id, item] of firstRefs) {
    if (!targets.has(id)) throw new DecodeError(`Reference_Id ${id} is not defined`, pointerOf(item));
  }
  return { targets, referenced: new Set(firstRefs.keys()) };
}

// The scan has checked every key, so this only follows the chain. The set guards an in-memory
// table whose entry is the very tableRef object that points at it, which the scan skips as visited.
function followTable(node: TaggedValue, table: ValueTable | undefined): TaggedValue {
  const keys = new Set<string>();
  let out = node;
  while (out.t === "tableRef") {
    const key = out.key;
    if (keys.has(key)) throw new DecodeError(`Value_Table key ${key} leads back to itself`, "");
    keys.add(key);
    out = tableEntry(table, key, () => "");
  }
  return out;
}

// The node a part stands for, after tableRefs and refs, and the Reference_Id that names it when
// the object is shared. Undefined means a malformed ref, which describes no value.
function identify(
  part: TaggedValue,
  scan: IdScan,
  table: ValueTable | undefined,
): { readonly node: TaggedValue; readonly id: number | undefined } | undefined {
  const node = followTable(part, table);
  if (node.t === "ref") {
    const target = scan.targets.get(node.ref);
    return target === undefined ? undefined : { node: target, id: node.ref };
  }
  const id: unknown = (node as WithIds).id;
  const shared = typeof id === "number" && KINDS_WITH_IDS.has(node.t) && scan.referenced.has(id);
  return { node, id: shared ? id : undefined };
}

type PartPair = readonly [TaggedValue, TaggedValue];

interface CompareContext {
  readonly table: ValueTable | undefined;
  readonly stack: PartPair[];
}

const isMarker = (node: TaggedValue): boolean => node.t === "unsupported" || node.t === "redacted";

// JSON cannot hold NaN, the infinities or -0 as numbers, so they arrive as tagged strings.
// Turning both forms into numbers lets `Object.is` give NaN equal to NaN and -0 unequal to 0.
function numberValue(v: TNumber["v"]): number {
  switch (v) {
    case "NaN": return NaN;
    case "Infinity": return Infinity;
    case "-Infinity": return -Infinity;
    case "-0": return -0;
    default: return v;
  }
}

const isHole = (item: TaggedValue | TArrayItem): item is TArrayItem => (item as Partial<TArrayItem>).hole === true;

// Both present and queued, or both absent.
function pushOptional(x: TaggedValue | undefined, y: TaggedValue | undefined, stack: PartPair[]): boolean {
  if (x === undefined || y === undefined) return x === y;
  stack.push([x, y]);
  return true;
}

// Order counts, as it does for Map and Set entries (O6).
function pushInOrder(xs: readonly TaggedValue[], ys: readonly TaggedValue[], stack: PartPair[]): boolean {
  if (xs.length !== ys.length) return false;
  for (const [i, x] of xs.entries()) stack.push([x, ys[i] as TaggedValue]);
  return true;
}

// A key as text that two equal keys share. Symbols compare by registration kind and
// description (14.6). JSON text keeps a missing description apart from the text "null".
function keySignature(key: TaggedValue, table: ValueTable | undefined): string | undefined {
  const node = followTable(key, table);
  if (node.t === "string") return JSON.stringify(["string", node.v]);
  if (node.t === "symbol") return JSON.stringify(["symbol", node.kind, node.description ?? null]);
  return undefined;
}

function groupByKey(
  entries: readonly TObjectEntry[],
  table: ValueTable | undefined,
): Map<string, TObjectEntry[]> | undefined {
  const groups = new Map<string, TObjectEntry[]>();
  for (const entry of entries) {
    const signature = keySignature(entry.key, table);
    if (signature === undefined) return undefined;
    const group = groups.get(signature);
    if (group === undefined) groups.set(signature, [entry]);
    else group.push(entry);
  }
  return groups;
}

// Entries pair by key, so the order of plain object keys does not count (O6). Unique symbols
// with one description cannot be told apart by key, so within such a group they pair in order.
// The accessor and non-enumerable flags are part of an entry (O11).
function matchEntries(xs: readonly TObjectEntry[], ys: readonly TObjectEntry[], ctx: CompareContext): boolean {
  if (xs.length !== ys.length) return false;
  const xGroups = groupByKey(xs, ctx.table);
  const yGroups = groupByKey(ys, ctx.table);
  if (xGroups === undefined || yGroups === undefined || xGroups.size !== yGroups.size) return false;
  for (const [signature, xGroup] of xGroups) {
    const yGroup = yGroups.get(signature);
    if (yGroup?.length !== xGroup.length) return false;
    for (const [i, x] of xGroup.entries()) {
      const y = yGroup[i] as TObjectEntry;
      if ((x.accessor === true) !== (y.accessor === true)) return false;
      if ((x.enumerable === false) !== (y.enumerable === false)) return false;
      if (!pushOptional(x.value, y.value, ctx.stack)) return false;
    }
  }
  return true;
}

// Compares the fields of one pair of nodes and queues their children.
function compareNode(x: TaggedValue, y: TaggedValue, ctx: CompareContext): boolean {
  // A value Lich could not describe or did not store never counts as a match (14.8).
  if (isMarker(x) || isMarker(y) || x.t !== y.t) return false;
  // The Instance_Id ties a value to the later calls on it, so it is compared like a Callback_Id.
  if ((x as WithIds).instanceId !== (y as WithIds).instanceId) return false;
  const { stack } = ctx;
  switch (x.t) {
    case "undefined":
    case "null":
      return true;
    case "boolean":
    case "string":
    case "bigint":
      return x.v === (y as typeof x).v;
    case "number":
      return Object.is(numberValue(x.v), numberValue((y as TNumber).v));
    case "date":
      return x.v === (y as TDate).v;
    case "regexp": {
      const o = y as TRegExp;
      return x.source === o.source && x.flags === o.flags && x.lastIndex === o.lastIndex;
    }
    case "binary": {
      const o = y as TBinary;
      return x.sub === o.sub && x.v === o.v;
    }
    case "symbol": {
      const o = y as TSymbol;
      return x.kind === o.kind && x.description === o.description;
    }
    case "function":
      return x.callbackId === (y as TFunction).callbackId;
    case "array": {
      const o = y as TArray;
      if (x.v.length !== o.v.length) return false;
      for (const [i, item] of x.v.entries()) {
        const other = o.v[i] as TaggedValue | TArrayItem;
        // A hole stays distinct from an undefined item (14.4).
        if (isHole(item) || isHole(other)) {
          if (isHole(item) !== isHole(other)) return false;
          continue;
        }
        stack.push([item, other]);
      }
      return matchEntries(x.props ?? [], o.props ?? [], ctx);
    }
    case "object": {
      const o = y as TObject;
      return x.proto === o.proto && matchEntries(x.v, o.v, ctx);
    }
    case "error": {
      // The stack is never compared (O5).
      const o = y as TError;
      if (x.name !== o.name || x.message !== o.message) return false;
      if (!pushOptional(x.code, o.code, stack) || !pushOptional(x.cause, o.cause, stack)) return false;
      if (x.errors === undefined || o.errors === undefined) {
        if (x.errors !== o.errors) return false;
      } else if (!pushInOrder(x.errors, o.errors, stack)) {
        return false;
      }
      return matchEntries(x.own ?? [], o.own ?? [], ctx);
    }
    case "map": {
      const o = y as TMap;
      if (x.v.length !== o.v.length) return false;
      for (const [i, [key, value]] of x.v.entries()) {
        const [otherKey, otherValue] = o.v[i] as [TaggedValue, TaggedValue];
        stack.push([key, otherKey], [value, otherValue]);
      }
      return true;
    }
    case "set":
      return pushInOrder(x.v, (y as TSet).v, stack);
    case "promise": {
      const s = x.state;
      const t = (y as TPromise).state;
      if (s.status === "fulfilled" && t.status === "fulfilled") {
        stack.push([s.value, t.value]);
        return s.at === t.at;
      }
      if (s.status === "rejected" && t.status === "rejected") {
        stack.push([s.reason, t.reason]);
        return s.at === t.at;
      }
      return s.status === t.status;
    }
    case "iterator": {
      const o = y as TIterator;
      if (x.async !== o.async || x.yields.length !== o.yields.length) return false;
      for (const [i, item] of x.yields.entries()) {
        const other = o.yields[i] as { value: TaggedValue; at: number };
        if (item.at !== other.at) return false;
        stack.push([item.value, other.value]);
      }
      if (x.end.kind !== o.end.kind || x.end.at !== o.end.at) return false;
      return pushOptional(x.end.value, o.end.value, stack);
    }
    case "class": {
      const o = y as TClass;
      return x.className === o.className && matchEntries(x.own, o.own, ctx);
    }
    // `identify` has already followed these, so they cannot reach here from valid input.
    case "ref":
    case "tableRef":
    case "unsupported":
    case "redacted":
      return false;
    default:
      // An unknown Kind describes no value Lich knows, so it never matches.
      return false;
  }
}

// Only an object Kind can carry an Instance_Id (8.5), so a crafted primitive with one is not skipped.
function carriedInstanceId(node: TaggedValue): string | undefined {
  const id: unknown = (node as WithIds).instanceId;
  return typeof id === "string" && id !== "" && KINDS_WITH_IDS.has(node.t) ? id : undefined;
}

// Undefined when neither part carries a Behaviour_Id, so the pair compares in full. Testing either
// side keeps the result the same with the arguments swapped (14.9).
function behaviourMatch(x: TaggedValue, y: TaggedValue, ids: ReadonlySet<string>): boolean | undefined {
  const xId = carriedInstanceId(x);
  const yId = carriedInstanceId(y);
  const named = (xId !== undefined && ids.has(xId)) || (yId !== undefined && ids.has(yId));
  if (!named) return undefined;
  return x.t === y.t && xId !== undefined && yId !== undefined;
}

export function equalTagged(a: TaggedValue, b: TaggedValue, options?: EqualOptions): boolean {
  const table = options?.table;
  const behaviourIds = options?.behaviourIds;
  const scanA = scanIds(a, table);
  const scanB = scanIds(b, table);
  // Reference_Ids pair as the walk meets them, so a different first-reach order on the two sides,
  // such as from a different key order, does not change the result. The pairing must stay one to
  // one, which makes `[a, a]` differ from `[a, copy of a]` (O7).
  const pairedAB = new Map<number, number>();
  const pairedBA = new Map<number, number>();
  const ctx: CompareContext = { table, stack: [[a, b]] };
  for (let pair = ctx.stack.pop(); pair !== undefined; pair = ctx.stack.pop()) {
    const x = identify(pair[0], scanA, table);
    const y = identify(pair[1], scanB, table);
    if (x === undefined || y === undefined) return false;
    if (x.id !== undefined || y.id !== undefined) {
      if (x.id === undefined || y.id === undefined) return false;
      const known = pairedAB.get(x.id);
      // Already compared, or being compared further down the stack.
      if (known !== undefined) {
        if (known !== y.id) return false;
        continue;
      }
      if (pairedBA.has(y.id)) return false;
      pairedAB.set(x.id, y.id);
      pairedBA.set(y.id, x.id);
    }
    // After the Reference_Id pairing, so a skipped part still counts as shared structure (O7).
    // Its children are never queued, which is how markers inside it stay uncompared (14.8).
    if (behaviourIds !== undefined && behaviourIds.size > 0) {
      const skipped = behaviourMatch(x.node, y.node, behaviourIds);
      if (skipped === false) return false;
      if (skipped === true) continue;
    }
    if (!compareNode(x.node, y.node, ctx)) return false;
  }
  return true;
}

// Returns the Instance_Ids carried by the result of the call at `position`
// that a later call targets (Requirement 14.15).
export function behaviourIdsOf(soul: SoulDocument, position: number): ReadonlySet<string> {
  const calls = soul.calls;
  if (!Number.isSafeInteger(position) || position < 0 || position >= calls.length) {
    throw new RangeError(`Call_Position ${position} is not in the soul's ${calls.length} calls`);
  }
  const ids = new Set<string>();
  const result = calls[position]?.result;
  if (result === undefined) return ids;
  const targeted = new Set<string>();
  for (let i = position + 1; i < calls.length; i++) {
    const target = calls[i]?.instanceId;
    if (target !== undefined) targeted.add(target);
  }
  if (targeted.size === 0) return ids;
  // Every field is walked, so ids inside entries, settlements and yields are found. A ref adds
  // nothing: it names a node elsewhere in the same value, which the walk reaches there.
  const visited = new Set<object>();
  const stack: unknown[] = [result];
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    const fields = value as Readonly<Record<string, unknown>>;
    const kind = Array.isArray(value) ? undefined : fields.t;
    if (kind === "tableRef") {
      // The entry stands in the tableRef's place (10.5); `visited` stops a table cycle.
      stack.push(tableEntry(soul.valueTable, fields.key, () => ""));
      continue;
    }
    if (typeof kind === "string") {
      const id = carriedInstanceId(value as TaggedValue);
      if (id !== undefined && targeted.has(id)) ids.add(id);
    }
    for (const child of Object.values(fields)) stack.push(child);
  }
  return ids;
}
