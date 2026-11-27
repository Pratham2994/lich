// Shared fast-check generators for the tagged codec and comparator properties.
//
// The generators draw immutable plans (`Build` functions) and turn each plan into a
// fresh value only at the top level. fast-check reuses generated parts while it
// shrinks, and the links that add shared references and cycles mutate the objects
// they join, so building fresh values keeps every run independent.
import * as fc from "fast-check";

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
