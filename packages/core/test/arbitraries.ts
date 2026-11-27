// Shared fast-check generators for the tagged codec and comparator properties.
//
// The generators draw immutable plans (`Build` functions) and turn each plan into a
// fresh value only at the top level. fast-check reuses generated parts while it
// shrinks, and the links that add shared references and cycles mutate the objects
// they join, so building fresh values keeps every run independent.
import { createHash } from "node:crypto";
import * as fc from "fast-check";
import type { InstanceState, NotProvableEntry, SoulCall, SoulCallKind, SoulDocument, SoulSource } from "../src/soul.js";
import { encode, type TaggedValue } from "../src/tagged.js";

type Build = (ctx: BuildContext) => unknown;
type Key = () => PropertyKey;

interface BuildContext {
  // Every object built so far. A link can point at any of them.
  readonly objects: object[];
  // Containers a link can add a child to. `slot` keeps added keys distinct.
  readonly targets: ((child: object, slot: number, asKey: boolean) => void)[];
}

// Three levels of containers keep each value small, so 1,000 runs stay quick.
const MAX_DEPTH = 3;
const MAX_ITEMS = 4;

function share<T extends object>(ctx: BuildContext, value: T): T {
  ctx.objects.push(value);
  return value;
}

// `defineProperty` makes `__proto__` an own data key instead of setting the prototype.
function defineData(target: object, key: PropertyKey, value: unknown, enumerable = true): void {
  Object.defineProperty(target, key, { value, enumerable, writable: true, configurable: true });
}

function primitive<T>(arb: fc.Arbitrary<T>): fc.Arbitrary<Build> {
  return arb.map((value): Build => () => value);
}

const mostlyTrue = fc.integer({ min: 0, max: 3 }).map((n) => n !== 0);
const rarelyTrue = fc.integer({ min: 0, max: 5 }).map((n) => n === 0);

// Numbers

const MAX_SUBNORMAL = 2.225073858507201e-308;
const MIN_NORMAL = 2.2250738585072014e-308;

// The named edge cases get half the number draws, so a run of 1,000 values meets each one.
const numberArb: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.double(), weight: 1 },
  { arbitrary: fc.double({ min: -MAX_SUBNORMAL, max: MAX_SUBNORMAL }), weight: 1 },
  { arbitrary: fc.integer(), weight: 1 },
  {
    arbitrary: fc.constantFrom(
      NaN, Infinity, -Infinity, -0, 0,
      Number.MIN_VALUE, -Number.MIN_VALUE, MAX_SUBNORMAL, MIN_NORMAL,
      Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, Number.EPSILON, 0.1, 1e21,
    ),
    weight: 3,
  },
);

const bigintArb: fc.Arbitrary<bigint> = fc.oneof(
  fc.bigInt({ min: -(2n ** 64n), max: 2n ** 64n }),
  fc.bigInt({ min: -(2n ** 512n), max: 2n ** 512n }),
  fc.constantFrom(0n, -1n, 2n ** 64n, 2n ** 64n + 1n, -(2n ** 64n) - 1n, 2n ** 128n),
);

// Strings, with lone surrogate halves and null characters mixed into ordinary text

const awkwardUnit = fc.constantFrom("\0", "\ud800", "\udbff", "\udc00", "\udfff", "\u2028", "\ufeff", "😀");

const stringArb: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 8 }),
  fc.string({ unit: "binary", maxLength: 8 }),
  fc.string({ unit: fc.oneof(awkwardUnit, fc.string({ minLength: 1, maxLength: 1 })), maxLength: 8 }),
  fc.constantFrom("", "\0", "\ud800", "\udc00\ud800", "a\0b"),
);

// Symbols and property keys

const WELL_KNOWN_SYMBOLS = [
  Symbol.asyncIterator, Symbol.hasInstance, Symbol.isConcatSpreadable, Symbol.iterator,
  Symbol.match, Symbol.matchAll, Symbol.replace, Symbol.search, Symbol.species,
  Symbol.split, Symbol.toPrimitive, Symbol.toStringTag, Symbol.unscopables,
];

const registeredSymbolArb = stringArb.map((description) => Symbol.for(description));
const wellKnownSymbolArb = fc.constantFrom(...WELL_KNOWN_SYMBOLS);
const uniqueDescriptionArb = fc.option(stringArb, { nil: undefined });

const stringKeyArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "__proto__", "constructor", "prototype", "", "0", "length", "toString", "valueOf", "\0", "\ud800",
  ),
  stringArb,
);

function keyArb(exact: boolean): fc.Arbitrary<Key> {
  const constantKey = (key: PropertyKey): Key => () => key;
  const keys: fc.WeightedArbitrary<Key>[] = [
    { arbitrary: stringKeyArb.map(constantKey), weight: 6 },
    { arbitrary: registeredSymbolArb.map(constantKey), weight: 1 },
    { arbitrary: wellKnownSymbolArb.map(constantKey), weight: 1 },
  ];
  if (!exact) {
    keys.push({ arbitrary: uniqueDescriptionArb.map((d): Key => () => Symbol(d)), weight: 1 });
  }
  return fc.oneof(...keys);
}

// Extra array properties skip index keys and `length`, which would change the items.
// They also skip `constructor`: an own `constructor` on an array breaks `Array#map`,
// and `fc.stringify` would then throw instead of printing a counterexample.
function isUnsafeArrayKey(key: string): boolean {
  return (
    key === "length" || key === "constructor" || (/^(?:0|[1-9]\d*)$/.test(key) && Number(key) < 2 ** 32 - 1)
  );
}
const arrayPropKeyArb = fc.oneof(
  fc.constantFrom("index", "input", "groups", "__proto__", "prototype"),
  stringKeyArb.filter((key) => !isUnsafeArrayKey(key)),
);

// Dates and regular expressions

const MAX_TIME = 8.64e15;
const timeArb = fc.oneof(
  fc.integer({ min: -MAX_TIME, max: MAX_TIME }),
  fc.constantFrom(-MAX_TIME, MAX_TIME, 0, -1),
);
const dateArb = timeArb.map((time): Build => (ctx) => share(ctx, new Date(time)));

function isValidRegExp(source: string, flags: string): boolean {
  try {
    new RegExp(source, flags);
    return true;
  } catch {
    return false;
  }
}

const regexpArb: fc.Arbitrary<Build> = fc
  .record({
    source: fc.oneof(
      fc.constantFrom(
        "", "a.c", "^\\d+$", "(?<year>\\d{4})-(?<month>\\d{2})", "(a)(b)?", "a|b", "[a-z]+", "\\/", "\\0",
      ),
      stringArb.map((text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")),
    ),
    flags: fc.subarray(["d", "g", "i", "m", "s", "u", "v", "y"]).map((flags) => flags.join("")),
    lastIndex: fc.oneof(fc.constant(0), fc.nat({ max: 20 })),
  })
  .filter(({ source, flags }) => isValidRegExp(source, flags))
  .map(({ source, flags, lastIndex }): Build => (ctx) => {
    const re = new RegExp(source, flags);
    re.lastIndex = lastIndex;
    return share(ctx, re);
  });

// Binary data. Views sit inside a larger buffer filled with 0xee, so a codec that
// stores more than the bytes the view covers gives a different result.

interface IntegerView {
  readonly size: number;
  readonly make: (buffer: ArrayBuffer, byteOffset: number, length: number) => ArrayBufferView;
}
interface FloatView {
  readonly size: number;
  readonly make: (buffer: ArrayBuffer, byteOffset: number, values: readonly number[]) => ArrayBufferView;
}

const INTEGER_VIEWS: readonly IntegerView[] = [
  { size: 1, make: (b, o, n) => new DataView(b, o, n) },
  { size: 1, make: (b, o, n) => new Int8Array(b, o, n) },
  { size: 1, make: (b, o, n) => new Uint8Array(b, o, n) },
  { size: 1, make: (b, o, n) => new Uint8ClampedArray(b, o, n) },
  { size: 2, make: (b, o, n) => new Int16Array(b, o, n) },
  { size: 2, make: (b, o, n) => new Uint16Array(b, o, n) },
  { size: 4, make: (b, o, n) => new Int32Array(b, o, n) },
  { size: 4, make: (b, o, n) => new Uint32Array(b, o, n) },
  { size: 8, make: (b, o, n) => new BigInt64Array(b, o, n) },
  { size: 8, make: (b, o, n) => new BigUint64Array(b, o, n) },
];

// Float views are filled from numbers, not raw bytes, so every NaN has the one bit
// pattern JavaScript writes and Deep_Equal agrees with a byte comparison.
const FLOAT_VIEWS: readonly FloatView[] = [
  {
    size: 4,
    make: (b, o, values) => {
      const view = new Float32Array(b, o, values.length);
      view.set(values);
      return view;
    },
  },
  {
    size: 8,
    make: (b, o, values) => {
      const view = new Float64Array(b, o, values.length);
      view.set(values);
      return view;
    },
  },
];

function paddedBuffer(byteOffset: number, byteLength: number, tail: number): ArrayBuffer {
  const buffer = new ArrayBuffer(byteOffset + byteLength + tail);
  new Uint8Array(buffer).fill(0xee);
  return buffer;
}

const bytesArb = fc.uint8Array({ maxLength: 16 });
const paddingArb = fc.nat({ max: 3 });

const binaryArb: fc.Arbitrary<Build> = fc.oneof(
  // `Buffer.from` takes small buffers from a shared pool, so they have a byte offset.
  bytesArb.map((bytes): Build => (ctx) => share(ctx, Buffer.from(bytes))),
  bytesArb.map((bytes): Build => (ctx) => share(ctx, new Uint8Array(bytes).buffer)),
  fc
    .record({ view: fc.constantFrom(...INTEGER_VIEWS), bytes: bytesArb, offset: paddingArb, tail: paddingArb })
    .map(({ view, bytes, offset, tail }): Build => (ctx) => {
      const length = Math.floor(bytes.length / view.size);
      const byteOffset = offset * view.size;
      const buffer = paddedBuffer(byteOffset, length * view.size, tail * view.size);
      new Uint8Array(buffer, byteOffset, length * view.size).set(bytes.subarray(0, length * view.size));
      return share(ctx, view.make(buffer, byteOffset, length));
    }),
  fc
    .record({
      view: fc.constantFrom(...FLOAT_VIEWS),
      values: fc.array(numberArb, { maxLength: MAX_ITEMS }),
      offset: paddingArb,
      tail: paddingArb,
    })
    .map(({ view, values, offset, tail }): Build => (ctx) => {
      const byteOffset = offset * view.size;
      const buffer = paddedBuffer(byteOffset, values.length * view.size, tail * view.size);
      return share(ctx, view.make(buffer, byteOffset, values));
    }),
);

// Kinds that only `arbitraryValue` draws: Stand_In_Kinds and unsupported values

const uniqueSymbolArb = uniqueDescriptionArb.map((d): Build => () => Symbol(d));

const invalidDateArb = fc.constant<Build>((ctx) => share(ctx, new Date(NaN)));

const functionArb: fc.Arbitrary<Build> = fc
  .record({ form: fc.constantFrom("function", "arrow", "bound"), name: stringArb, length: fc.nat({ max: 4 }) })
  .map(({ form, name, length }): Build => (ctx) => {
    const fn =
      form === "function"
        ? function () { return undefined; }
        : form === "arrow"
          ? () => undefined
          : function target() { return undefined; }.bind(null);
    Object.defineProperty(fn, "name", { value: name, configurable: true });
    Object.defineProperty(fn, "length", { value: length, configurable: true });
    return share(ctx, fn);
  });

const UNSUPPORTED: readonly (() => object)[] = [
  () => new WeakMap(),
  () => new WeakSet(),
  () => new WeakRef({}),
  () => new Number(1),
  () => new String("boxed"),
  () => new Boolean(false),
  // A boxed Symbol is left out: `fc.stringify` throws on one, which would hide the
  // counterexample of any failing property.
  () => Object(1n) as object,
  () => new Proxy({}, {}),
  () => new Proxy([1], {}),
];
const unsupportedArb = fc.constantFrom(...UNSUPPORTED).map((make): Build => (ctx) => share(ctx, make()));

// A getter on the prototype, which encoding must leave uncalled.
class Sample {
  get computed(): string {
    return "computed";
  }
}
class SampleChild extends Sample {}

class SampleError extends Error {}

const ERROR_MAKERS: readonly ((message: string, options?: ErrorOptions) => Error)[] = [
  (m, o) => new Error(m, o),
  (m, o) => new TypeError(m, o),
  (m, o) => new RangeError(m, o),
  (m, o) => new SyntaxError(m, o),
  (m, o) => new ReferenceError(m, o),
  (m, o) => new EvalError(m, o),
  (m, o) => new URIError(m, o),
  (m, o) => new SampleError(m, o),
];

function* yieldAll(values: readonly unknown[]): Generator<unknown> {
  yield* values;
}

async function* yieldAllAsync(values: readonly unknown[]): AsyncGenerator<unknown> {
  for (const value of values) yield await Promise.resolve(value);
}

// Containers

interface EntryPlan {
  readonly key: Key;
  readonly value: Build;
  readonly enumerable: boolean;
  readonly accessor: boolean;
}

function defineEntry(target: object, entry: EntryPlan, ctx: BuildContext): void {
  const key = entry.key();
  if (entry.accessor) {
    Object.defineProperty(target, key, { get: () => "accessor", enumerable: entry.enumerable, configurable: true });
  } else {
    defineData(target, key, entry.value(ctx), entry.enumerable);
  }
}

function containerArbs(
  child: fc.Arbitrary<Build>,
  exact: boolean,
  depthIdentifier: fc.DepthIdentifier,
): fc.Arbitrary<Build>[] {
  const list = { maxLength: MAX_ITEMS, depthIdentifier };
  const entryArb: fc.Arbitrary<EntryPlan> = fc.record({
    key: keyArb(exact),
    value: child,
    enumerable: mostlyTrue,
    // An accessor is a Stand_In (design, Open point 4), so exact values have none.
    accessor: exact ? fc.constant(false) : rarelyTrue,
  });

  const arrayArb = fc
    .record({
      // `null` marks a hole, which stays distinct from an `undefined` item.
      items: fc.array(fc.option(child, { nil: null, freq: 4, depthIdentifier }), list),
      props: fc.array(fc.record({ key: arrayPropKeyArb, value: child }), { maxLength: 2, depthIdentifier }),
    })
    .map(({ items, props }): Build => (ctx) => {
      const array = share(ctx, new Array<unknown>(items.length));
      ctx.targets.push((linked) => array.push(linked));
      items.forEach((item, index) => {
        if (item !== null) array[index] = item(ctx);
      });
      for (const prop of props) defineData(array, prop.key, prop.value(ctx));
      return array;
    });

  const objectArb = fc
    .record({ nullProto: rarelyTrue, entries: fc.array(entryArb, list) })
    .map(({ nullProto, entries }): Build => (ctx) => {
      const object = share(ctx, nullProto ? (Object.create(null) as object) : {});
      ctx.targets.push((linked, slot) => defineData(object, `link${slot}`, linked));
      for (const entry of entries) defineEntry(object, entry, ctx);
      return object;
    });

  const mapArb = fc
    .array(fc.tuple(child, child), { ...list, maxLength: 3 })
    .map((entries): Build => (ctx) => {
      const map = share(ctx, new Map<unknown, unknown>());
      ctx.targets.push((linked, slot, asKey) => map.set(asKey ? linked : `link${slot}`, linked));
      for (const [key, value] of entries) map.set(key(ctx), value(ctx));
      return map;
    });

  const setArb = fc.array(child, list).map((items): Build => (ctx) => {
    const set = share(ctx, new Set<unknown>());
    ctx.targets.push((linked) => set.add(linked));
    for (const item of items) set.add(item(ctx));
    return set;
  });

  const containers = [arrayArb, objectArb, mapArb, setArb];
  if (exact) return containers;

  const errorArb = fc
    .record({
      make: fc.constantFrom(...ERROR_MAKERS),
      message: stringArb,
      cause: fc.option(child, { nil: null, depthIdentifier }),
      code: fc.option(fc.oneof(stringArb, fc.integer()), { nil: null }),
      detail: fc.option(child, { nil: null, depthIdentifier }),
      aggregate: fc.option(fc.array(child, { maxLength: 2, depthIdentifier }), { nil: null, freq: 4 }),
    })
    .map(({ make, message, cause, code, detail, aggregate }): Build => (ctx) => {
      const options = cause === null ? undefined : { cause: cause(ctx) };
      const error =
        aggregate === null
          ? make(message, options)
          : new AggregateError(aggregate.map((item) => item(ctx)), message, options);
      if (code !== null) defineData(error, "code", code);
      if (detail !== null) defineData(error, "detail", detail(ctx));
      return share(ctx, error);
    });

  const promiseArb = fc
    .record({ state: fc.constantFrom("pending", "fulfilled", "rejected"), value: child })
    .map(({ state, value }): Build => (ctx) => {
      if (state === "pending") return share(ctx, new Promise<never>(() => undefined));
      const settled = value(ctx);
      if (state === "fulfilled") return share(ctx, Promise.resolve(settled));
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a package can reject with any value (Requirement 5.8)
      const rejected = Promise.reject(settled);
      // Handled here, so a test run raises no `unhandledRejection`.
      void rejected.catch(() => undefined);
      return share(ctx, rejected);
    });

  const iteratorArb = fc
    .record({ async: fc.boolean(), items: fc.array(child, { ...list, maxLength: 3 }) })
    .map(({ async, items }): Build => (ctx) => {
      const values = items.map((item) => item(ctx));
      return share(ctx, async ? yieldAllAsync(values) : yieldAll(values));
    });

  const classArb = fc
    .record({ child: fc.boolean(), entries: fc.array(entryArb, list) })
    .map(({ child: isChild, entries }): Build => (ctx) => {
      const instance = share(ctx, isChild ? new SampleChild() : new Sample());
      ctx.targets.push((linked, slot) => defineData(instance, `link${slot}`, linked));
      for (const entry of entries) defineEntry(instance, { ...entry, accessor: false }, ctx);
      return instance;
    });

  return [...containers, errorArb, promiseArb, iteratorArb, classArb];
}

// Links add shared references and cycles after the tree is built: each one puts an
// object already in the value into a container in the value. When the object is the
// container or one of its ancestors, the link makes a cycle.
const linksArb = fc.array(
  fc.record({ target: fc.nat(), source: fc.nat(), asKey: fc.boolean() }),
  { maxLength: 3 },
);

function valueArbitrary(exact: boolean): fc.Arbitrary<unknown> {
  const depthIdentifier = fc.createDepthIdentifier();
  const leaves: fc.Arbitrary<Build>[] = [
    primitive(fc.constantFrom(undefined, null)),
    primitive(fc.boolean()),
    primitive(numberArb),
    primitive(bigintArb),
    primitive(stringArb),
    primitive(registeredSymbolArb),
    primitive(wellKnownSymbolArb),
    dateArb,
    regexpArb,
    binaryArb,
  ];
  if (!exact) leaves.push(uniqueSymbolArb, invalidDateArb, functionArb, unsupportedArb);
  const leaf = fc.oneof(...leaves);

  const { value } = fc.letrec<{ value: Build }>((tie) => ({
    // At the depth limit `oneof` draws only its first arbitrary, the leaves.
    value: fc.oneof(
      { maxDepth: MAX_DEPTH, depthIdentifier, depthSize: "small" },
      leaf,
      ...containerArbs(tie("value"), exact, depthIdentifier),
    ),
  }));

  return fc.tuple(value, linksArb).map(([build, links]) => {
    const ctx: BuildContext = { objects: [], targets: [] };
    const root = build(ctx);
    links.forEach((link, slot) => {
      const target = ctx.targets[link.target % ctx.targets.length];
      const source = ctx.objects[link.source % ctx.objects.length];
      if (target !== undefined && source !== undefined) target(source, slot, link.asKey);
    });
    return root;
  });
}

/**
 * Random nested values that mix every Kind a live value can have: every Exact_Kind,
 * errors, unique symbols, functions, promises, iterators, class instances, plain-object
 * accessors and unsupported values such as a WeakMap, a boxed primitive or a Proxy.
 * The `tableRef` and `redacted` Kinds come from the soul format, not from a live
 * value, so they are not drawn here.
 */
export const arbitraryValue: fc.Arbitrary<unknown> = valueArbitrary(false);

/**
 * Random nested values built only from Exact_Kinds, for Properties 1 and 15.
 * An invalid Date is left out: `util.isDeepStrictEqual` compares time values with
 * `!==`, so two invalid Dates are never Deep_Equal and no round trip could pass.
 */
export const arbitraryExactValue: fc.Arbitrary<unknown> = valueArbitrary(true);
/**
 * Random symbols of each registration kind, for Property 10. Descriptions include the
 * full names of well-known symbols, such as "Symbol.iterator", so a registered or
 * unique symbol can share a description with a well-known one.
 */
export const arbitrarySymbol: fc.Arbitrary<{ kind: "registered" | "well-known" | "unique"; symbol: symbol }> = (() => {
  const lookalike = fc.constantFrom(...WELL_KNOWN_SYMBOLS.map((sym) => String(sym.description)));
  const description = fc.oneof(stringArb, lookalike);
  return fc.oneof(
    description.map((d) => ({ kind: "registered" as const, symbol: Symbol.for(d) })),
    wellKnownSymbolArb.map((sym) => ({ kind: "well-known" as const, symbol: sym })),
    fc.option(description, { nil: undefined }).map((d) => ({ kind: "unique" as const, symbol: Symbol(d) })),
  );
})();

// Souls

// A recorded class whose instances later `method`, `get` and `set` calls target.
class Widget {
  constructor(public size: unknown) {}
}

// The one function the app passes in. A single function keeps its Callback_Id naming one `name` and `length`.
function onEvent(event: unknown): void {
  void event;
}
const CALLBACK_ID = "cb-0";

function encodeArg(value: unknown): TaggedValue {
  return encode(value, { callbackIdFor: () => CALLBACK_ID }).value;
}

function encodeWidget(widget: Widget, instanceId: string): TaggedValue {
  return encode(widget, { instanceIdFor: (obj) => (obj === widget ? instanceId : undefined) }).value;
}

type PlanKind = SoulCallKind | "get-export";

interface CallPlan {
  readonly kind: PlanKind;
  readonly target: number;
  readonly args: readonly unknown[];
  readonly outcome: "result" | "thrown" | "unfinished";
  readonly value: unknown;
  readonly withState: boolean;
  readonly withTableRef: boolean;
}

const callPlanArb: fc.Arbitrary<CallPlan> = fc.record({
  kind: fc.constantFrom<PlanKind>("call", "construct", "method", "get", "get-export", "set", "callback"),
  target: fc.nat(),
  args: fc.array(arbitraryExactValue, { maxLength: 2 }),
  outcome: fc.oneof(
    { arbitrary: fc.constant("result" as const), weight: 6 },
    { arbitrary: fc.constant("thrown" as const), weight: 2 },
    { arbitrary: fc.constant("unfinished" as const), weight: 1 },
  ),
  value: arbitraryExactValue,
  withState: fc.boolean(),
  withTableRef: rarelyTrue,
});

const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const hexArb = (length: number): fc.Arbitrary<string> =>
  fc.string({ unit: fc.constantFrom(..."0123456789abcdef"), minLength: length, maxLength: length });

const soulSourceArb: fc.Arbitrary<SoulSource> = fc.oneof(
  fc.constant<SoulSource>({ kind: "local" }),
  fc
    .record({ commit: hexArb(40), runId: fc.nat().map(String), withProvenance: fc.boolean() })
    .map(({ commit, runId, withProvenance }): SoulSource => ({
      kind: "ci",
      repo: "lich-hq/sample-app",
      commit,
      runId,
      ...(withProvenance ? { provenance: { builder: "github-actions" } } : {}),
    })),
);

/**
 * Random Soul_Documents. The first call constructs an Instance_Id the later `method`,
 * `get` and `set` calls can target, and passes the function the `callback` calls name.
 * One large string lives in the Value_Table, and calls can point at it with a `tableRef`.
 * The values are Exact_Kinds only, so no call needs an "unsupported" Not_Provable_Entry.
 * The checksum is a placeholder: a test that needs the real one sets it with `soulChecksum`.
 */
export const arbitrarySoul: fc.Arbitrary<SoulDocument> = fc
  .record({
    pkg: fc.constantFrom("left-pad", "JSONStream", "@scope/name"),
    version: fc.constantFrom("1.3.0", "0.0.1", "2.0.0-beta.1"),
    integrityBytes: fc.uint8Array({ minLength: 64, maxLength: 64 }),
    env: fc.record({
      node: fc.constantFrom("22.12.0", "24.1.0"),
      platform: fc.constantFrom("linux", "darwin", "win32"),
      locale: fc.constantFrom("en-GB", "de-DE", "ja-JP"),
      timeZone: fc.constantFrom("UTC", "Europe/London", "Asia/Tokyo"),
    }),
    source: soulSourceArb,
    mocked: rarelyTrue,
    firstSize: arbitraryExactValue,
    big: fc.string({ unit: fc.constantFrom(...ALNUM), minLength: 1024, maxLength: 1100 }),
    plans: fc.array(callPlanArb, { maxLength: 6 }),
  })
  .map(({ pkg, version, integrityBytes, env, source, mocked, firstSize, big, plans }): SoulDocument => {
    // An ASCII string with keys in sorted order is already in canonical JSON form.
    const bigValue: TaggedValue = { t: "string", v: big };
    const bigKey = createHash("sha256").update(JSON.stringify(bigValue)).digest("hex");
    const bigRef: TaggedValue = { t: "tableRef", key: bigKey };

    const instances: string[] = ["inst-0"];
    const seqs = new Map<string, number>([["inst-0", 0]]);
    const calls: SoulCall[] = [
      {
        kind: "construct",
        exportPath: ["default"],
        args: [encodeArg(onEvent), bigRef],
        result: encodeWidget(new Widget(firstSize), "inst-0"),
      },
    ];
    const notProvable: NotProvableEntry[] = [];

    for (const plan of plans) {
      const position = calls.length;
      const args = plan.args.map(encodeArg);
      if (plan.withTableRef) args.push(bigRef);
      const instanceId = instances[plan.target % instances.length] ?? "inst-0";
      const nextSeq = (): number => {
        const seq = seqs.get(instanceId) ?? 0;
        seqs.set(instanceId, seq + 1);
        return seq;
      };
      const state = (): InstanceState => ({ size: encodeArg(plan.value) });

      let call: SoulCall;
      let result: TaggedValue = encodeArg(plan.value);
      let newInstance: string | undefined;
      switch (plan.kind) {
        case "construct": {
          newInstance = `inst-${String(instances.length)}`;
          result = encodeWidget(new Widget(plan.value), newInstance);
          call = { kind: "construct", exportPath: ["Widget"], args };
          break;
        }
        case "call":
          call = { kind: "call", exportPath: ["parse"], args };
          break;
        case "get-export":
          call = { kind: "get", exportPath: ["version"], args: [] };
          break;
        case "method":
          call = { kind: "method", instanceId, member: "update", seq: nextSeq(), args };
          if (plan.withState) Object.assign(call, { stateBefore: state(), stateAfter: state() });
          break;
        case "get":
          call = { kind: "get", instanceId, member: "size", seq: nextSeq(), args: [] };
          break;
        case "set":
          call = { kind: "set", instanceId, member: "size", seq: nextSeq(), args: [args[0] ?? { t: "null" }] };
          result = { t: "undefined" };
          break;
        case "callback":
          call = { kind: "callback", callbackId: CALLBACK_ID, args, duringCall: plan.target % position };
          break;
      }

      // Only a result carries an Instance_Id, so only then can later calls target it.
      if (plan.outcome === "result") {
        call.result = result;
        if (newInstance !== undefined) {
          instances.push(newInstance);
          seqs.set(newInstance, 0);
        }
      } else if (plan.outcome === "thrown") call.thrown = encodeArg(new TypeError("recorded failure"));
      else notProvable.push({ call: position, reason: "unfinished-call", detail: "the call had not finished when the tests ended" });
      calls.push(call);
    }

    if (mocked) notProvable.push({ exportPath: ["default"], reason: "mocked", detail: "the tests replaced the package with a mock" });

    return {
      formatVersion: 1,
      package: pkg,
      version,
      integrity: `sha512-${Buffer.from(integrityBytes).toString("base64")}`,
      env,
      source,
      mocked,
      recorder: { name: "lich-cli", version: "0.1.0" },
      calls,
      valueTable: { [bigKey]: bigValue },
      notProvable,
      checksum: "0".repeat(64),
    };
  });

// Package names and project ids

const MAX_NAME_LENGTH = 214;
const LOWER_DIGITS = "abcdefghijklmnopqrstuvwxyz0123456789";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
// Every character npm allows in a name besides letters and digits.
const NAME_PUNCT = "-_.!~*'()";
const DEVICE_WORDS = [
  "con", "prn", "aux", "nul",
  ..."123456789".split("").map((d) => `com${d}`),
  ..."123456789".split("").map((d) => `lpt${d}`),
];

const unitOf = (chars: string): fc.Arbitrary<string> => fc.constantFrom(...chars);
// A name may start with any allowed character except `.`, `-` and `_`.
const firstUnit = fc.oneof({ arbitrary: unitOf(ALNUM), weight: 4 }, { arbitrary: unitOf("!~*'()"), weight: 1 });
const anyUnit = unitOf(ALNUM + NAME_PUNCT);
// Characters the path mapping escapes, so long names of them give the longest segments.
const escapedUnit = fc.oneof({ arbitrary: unitOf(UPPER + "._~!*'()"), weight: 4 }, { arbitrary: anyUnit, weight: 1 });

function segmentOf(first: fc.Arbitrary<string>, rest: fc.Arbitrary<string>, minLength: number, maxLength: number): fc.Arbitrary<string> {
  return fc
    .tuple(first, fc.string({ unit: rest, minLength: minLength - 1, maxLength: maxLength - 1 }))
    .map(([head, tail]) => head + tail);
}

// One part of a name (the whole unscoped name, or a scope or name part), from 1 to `maxLength` long.
function nameSegment(minLength: number, maxLength: number): fc.Arbitrary<string> {
  return fc.oneof(
    segmentOf(unitOf(LOWER_DIGITS), unitOf(LOWER_DIGITS + "-"), minLength, maxLength),
    segmentOf(unitOf(ALNUM), unitOf(ALNUM), minLength, maxLength),
    segmentOf(firstUnit, anyUnit, minLength, maxLength),
    segmentOf(firstUnit, escapedUnit, minLength, maxLength),
  );
}

function randomCase(word: string): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: word.length, maxLength: word.length })
    .map((flips) => [...word].map((ch, i) => (flips[i] === true ? ch.toUpperCase() : ch)).join(""));
}

const deviceNameArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...DEVICE_WORDS).chain(randomCase),
    fc.oneof(
      fc.constantFrom("", "", ".js", ".json", ".txt", ".d.ts", "."),
      nameSegment(1, 8).map((ext) => `.${ext}`),
    ),
  )
  .map(([word, ext]) => word + ext);

// A length that is often exactly the limit and otherwise near it.
const longLengthArb = (limit: number): fc.Arbitrary<number> =>
  fc.oneof(fc.constant(limit), fc.integer({ min: Math.floor(limit / 2), max: limit }));

// validate-npm-package-name@8.0.0 checks the first character of the full name only, plus a
// leading `.` after `@scope/`. So a scope may start with `.`, `-` or `_`, and the part after
// `@scope/` may start with `-` or `_`.
function scopePart(minLength: number, maxLength: number): fc.Arbitrary<string> {
  return fc.oneof(
    { arbitrary: nameSegment(minLength, maxLength), weight: 4 },
    { arbitrary: segmentOf(unitOf(".-_"), anyUnit, minLength, maxLength), weight: 1 },
  );
}
function namePart(minLength: number, maxLength: number): fc.Arbitrary<string> {
  return fc.oneof(
    { arbitrary: nameSegment(minLength, maxLength), weight: 4 },
    { arbitrary: segmentOf(unitOf("-_"), anyUnit, minLength, maxLength), weight: 1 },
  );
}
// A scoped name `@scope/name` whose full length is `total`.
function scopedOfLength(total: number): fc.Arbitrary<string> {
  return fc
    .integer({ min: 1, max: total - 3 })
    .chain((scopeLength) => fc.tuple(scopePart(scopeLength, scopeLength), namePart(total - 2 - scopeLength, total - 2 - scopeLength)))
    .map(([scope, name]) => `@${scope}/${name}`);
}

/**
 * Random valid existing npm names for Properties 24 to 26: unscoped and scoped names,
 * legacy names with capitals, names full of `.`, `_`, `~` and the other allowed
 * punctuation, scoped names such as `@scope/-foo`, `@scope/_foo` and `@_scope/foo`, device words in any case with and without an extension, and names whose
 * full length reaches the 214-character limit, including ones made mostly of characters
 * the path mapping escapes. Every value passes `isValidPackageName`.
 */
export const arbitraryNpmName: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: nameSegment(1, 20), weight: 3 },
  { arbitrary: deviceNameArb, weight: 2 },
  { arbitrary: longLengthArb(MAX_NAME_LENGTH).chain((length) => nameSegment(length, length)), weight: 2 },
  {
    arbitrary: fc
      .tuple(scopePart(1, 12), fc.oneof(namePart(1, 20), deviceNameArb))
      .map(([scope, name]) => `@${scope}/${name}`),
    weight: 2,
  },
  { arbitrary: longLengthArb(MAX_NAME_LENGTH).chain(scopedOfLength), weight: 2 },
);

function flipCase(name: string): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: name.length, maxLength: name.length })
    .map((flips) =>
      [...name]
        .map((ch, i) => (flips[i] === true ? (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()) : ch))
        .join(""),
    );
}

/**
 * Pairs of different valid npm names for Property 24. Half the pairs differ only in
 * the case of some letters, such as `JSONStream` and `jsonstream`.
 */
export const arbitraryNpmNamePair: fc.Arbitrary<[string, string]> = fc
  .oneof(
    arbitraryNpmName.chain((name) => flipCase(name).map((other): [string, string] => [name, other])),
    fc.tuple(arbitraryNpmName, arbitraryNpmName),
  )
  .filter(([a, b]) => a !== b);

function insertInto(base: fc.Arbitrary<string>, piece: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return fc.tuple(base, fc.nat(), piece).map(([text, at, p]) => {
    const i = at % (text.length + 1);
    return text.slice(0, i) + p + text.slice(i);
  });
}

const badLeadArb = fc
  .tuple(unitOf(".-_"), fc.string({ unit: anyUnit, maxLength: 20 }))
  .map(([lead, rest]) => lead + rest);

/**
 * Random invalid npm names for Property 26: the empty string, a leading `.`, `-` or `_`
 * in an unscoped name, a leading `.` after `@scope/`, spaces and other disallowed
 * characters, a bare `@scope`, and names of 215 characters or more.
 * No value passes `isValidPackageName`.
 */
export const arbitraryInvalidNpmName: fc.Arbitrary<string> = fc.oneof(
  fc.constant(""),
  badLeadArb,
  fc.tuple(nameSegment(1, 12), fc.string({ unit: anyUnit, maxLength: 20 })).map(([scope, rest]) => `@${scope}/.${rest}`),
  insertInto(arbitraryNpmName, fc.constant(" ")),
  insertInto(arbitraryNpmName, fc.constantFrom("/", "@", "#", "%", "?", ":", "é", "\0", "\ud800")),
  fc.oneof(fc.constant("@"), nameSegment(1, 20).map((scope) => `@${scope}`), nameSegment(1, 20).map((scope) => `@${scope}/`)),
  nameSegment(1, 20).map((name) => `@/${name}`),
  fc.oneof(fc.constant(MAX_NAME_LENGTH + 1), fc.integer({ min: MAX_NAME_LENGTH + 1, max: 300 })).chain((length) => nameSegment(length, length)),
  fc.constant(MAX_NAME_LENGTH + 1).chain(scopedOfLength),
);

const MAX_PROJECT_ID_LENGTH = 128;
const projectIdArb = (minLength: number, maxLength: number): fc.Arbitrary<string> =>
  segmentOf(unitOf(LOWER_DIGITS), unitOf(LOWER_DIGITS + "-_"), minLength, maxLength);

/**
 * Random invalid project ids for Property 26: the empty string, ids holding `/`, `\`,
 * `..` or an upper-case letter, a leading `-`, `_` or `.`, a device word, and ids of
 * 129 characters or more. No value matches `PROJECT_ID_PATTERN`.
 */
export const arbitraryInvalidProjectId: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("", ".", ".."),
  insertInto(projectIdArb(1, 20), fc.constantFrom("/", "\\", "..", "../", "..\\")),
  insertInto(projectIdArb(1, 20), unitOf(UPPER)),
  fc.tuple(unitOf("-_."), fc.string({ unit: unitOf(LOWER_DIGITS + "-_"), maxLength: 20 })).map(([lead, rest]) => lead + rest),
  fc.constantFrom(...DEVICE_WORDS),
  fc
    .oneof(fc.constant(MAX_PROJECT_ID_LENGTH + 1), fc.integer({ min: MAX_PROJECT_ID_LENGTH + 1, max: 200 }))
    .chain((length) => projectIdArb(length, length)),
);
