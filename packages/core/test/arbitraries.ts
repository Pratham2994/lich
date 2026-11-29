// Shared fast-check generators for the tagged codec and comparator properties.
//
// The generators draw immutable plans (`Build` functions) and turn each plan into a
// fresh value only at the top level. fast-check reuses generated parts while it
// shrinks, and the links that add shared references and cycles mutate the objects
// they join, so building fresh values keeps every run independent.
import { createHash } from "node:crypto";
import * as fc from "fast-check";
import { catalogueEntryPath, revivalName, revivalProofReportPath } from "../src/afterlife.js";
import type { CatalogueEntry, CatalogueIndex } from "../src/catalogue.js";
import type {
  AdvisoryResult,
  DeadReasonKind,
  FailureEntry,
  FixCandidate,
  GrowthClass,
  ProofReport,
  SafetyCheck,
  SafetyName,
  SoulUsage,
  TimedInput,
  Verdict,
} from "../src/report.js";
import { REASON_KINDS_BY_SOURCE, type DataSource, type DeadEntry, type DeadReason, type ScanResult } from "../src/scan.js";
import type { InstanceState, NotProvableEntry, SoulCall, SoulCallKind, SoulDocument, SoulSource } from "../src/soul.js";
import {
  CATALOGUE_ENTRY_FORMAT_VERSION,
  CATALOGUE_INDEX_FORMAT_VERSION,
  PROOF_REPORT_FORMAT_VERSION,
  SCAN_RESULT_FORMAT_VERSION,
} from "../src/versions.js";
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

// The named edge cases get half the number draws, so each one turns up often.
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

// Digest length in bytes for each SRI algorithm a soul may hold (D8).
export const SRI_DIGEST_BYTES = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 } as const;
/** One SRI token from any of the four algorithms, with a digest of that algorithm's length. */
export const arbitraryIntegrity: fc.Arbitrary<string> = fc
  .constantFrom(...(Object.keys(SRI_DIGEST_BYTES) as (keyof typeof SRI_DIGEST_BYTES)[]))
  .chain((algorithm) =>
    fc
      .uint8Array({ minLength: SRI_DIGEST_BYTES[algorithm], maxLength: SRI_DIGEST_BYTES[algorithm] })
      .map((bytes) => `${algorithm}-${Buffer.from(bytes).toString("base64")}`),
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
    integrity: arbitraryIntegrity,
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
  .map(({ pkg, version, integrity, env, source, mocked, firstSize, big, plans }): SoulDocument => {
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
      integrity,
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

// Proof_Reports

/** A Proof_Report rule of the Format_Validator, named with the requirement it comes from. */
export type ProofReportBreak =
  | "matched-count" // 20.1
  | "pass-with-failure" // 20.2
  | "pass-with-failed-safety" // 20.2
  | "pass-with-failed-advisory" // 20.2
  | "pass-with-weak-proof" // 20.3
  | "pass-with-unmatched-totals" // 20.4
  | "pass-with-safety-not-run" // 20.5
  | "exponential-growth" // 20.6
  | "slow-case-over-tolerance" // 20.7
  | "seed-commitment" // 20.8
  | "not-applicable-without-detail" // 20.9
  | "bad-timing-tolerance" // 20.10
  | "bad-project-id"; // 18.2

export const PROOF_REPORT_BREAKS: readonly ProofReportBreak[] = [
  "matched-count",
  "pass-with-failure",
  "pass-with-failed-safety",
  "pass-with-failed-advisory",
  "pass-with-weak-proof",
  "pass-with-unmatched-totals",
  "pass-with-safety-not-run",
  "exponential-growth",
  "slow-case-over-tolerance",
  "seed-commitment",
  "not-applicable-without-detail",
  "bad-timing-tolerance",
  "bad-project-id",
];

export interface ProofReportDraw {
  readonly report: ProofReport;
  /** The one rule the report breaks, or `null` when it keeps every rule. */
  readonly breaks: ProofReportBreak | null;
}

type AdvisoryStatus = AdvisoryResult["status"];
type Edit = (report: ProofReport) => void;

const SAFETY_NAMES: readonly SafetyName[] = ["redos", "no-eval", "no-network", "no-new-deps", "licence", "speed", "node-versions"];
const growthArb = fc.constantFrom<GrowthClass>("exponential", "polynomial", "none");
const calmGrowthArb = fc.constantFrom<GrowthClass>("polynomial", "none");
const msArb = fc.double({ min: 0, max: 1_000_000, noNaN: true });
const oldMsArb = fc.oneof(fc.integer({ min: 0, max: 10_000 }), fc.double({ min: 0, max: 100_000, noNaN: true }));

// A run or replayed count and a matched count of at most it. A fixed share are equal.
const countPairArb = fc.oneof(
  fc.nat({ max: 50 }).map((n) => ({ run: n, matched: n })),
  fc.tuple(fc.nat({ max: 50 }), fc.nat({ max: 50 })).map(([a, b]) => ({ run: Math.max(a, b), matched: Math.min(a, b) })),
);

// Timing_Tolerances of at least 1, with a fixed share at exactly 1.
const toleranceArb = fc.oneof(
  { arbitrary: fc.constant(1), weight: 1 },
  { arbitrary: fc.constantFrom(1.5, 2, 10), weight: 1 },
  { arbitrary: fc.double({ min: 1, max: 1000, noNaN: true }), weight: 2 },
);

// The smallest double above a finite `x >= 0`.
function nextUp(x: number): number {
  if (x === 0) return Number.MIN_VALUE;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) + 1n);
  return view.getFloat64(0);
}

// `newMs <= oldMs * tolerance` holds, evaluated as the validator does. A fixed share sit
// exactly on the product as JavaScript computes it. Scaling the product by at most 1
// cannot round above it, because the product is itself a double.
const withinTolerance =
  (tolerance: number) =>
  (oldMs: number): fc.Arbitrary<number> => {
    const limit = oldMs * tolerance;
    return fc.oneof(fc.constant(limit), fc.double({ min: 0, max: 1, noNaN: true }).map((f) => limit * f));
  };

const overTolerance =
  (tolerance: number) =>
  (oldMs: number): fc.Arbitrary<number> => {
    const limit = oldMs * tolerance;
    return fc.oneof(fc.constant(nextUp(limit)), fc.double({ min: 1, max: 1000, noNaN: true }).map((extra) => limit + extra));
  };

// `oldGrowth` is drawn apart from `growth` and includes `exponential`, because it decides no rule.
function timedInputArb(growth: fc.Arbitrary<GrowthClass>, newMsFor: (oldMs: number) => fc.Arbitrary<number>): fc.Arbitrary<TimedInput> {
  return fc
    .record({ text: fc.string({ maxLength: 30 }), oldMs: oldMsArb, oldGrowth: growthArb, growth })
    .chain(({ text, oldMs, oldGrowth, growth }) =>
      newMsFor(oldMs).map((newMs): TimedInput => ({ input: encodeArg(text), oldMs, newMs, oldGrowth, growth })),
    );
}

// An advisory that keeps every rule under `verdict`. The exponential rule covers every
// timed input when the verdict or the advisory status is `pass`; the timing rule covers
// the Slow_Cases of an advisory with status `pass`.
function advisoryArb(verdict: Verdict): fc.Arbitrary<AdvisoryResult> {
  const statuses: AdvisoryStatus[] = verdict === "pass" ? ["pass", "not run"] : ["pass", "fail", "not run"];
  return fc
    .record({
      status: fc.constantFrom(...statuses),
      counts: countPairArb,
      slow: fc.boolean(),
      tolerance: toleranceArb,
      flag: fc.constantFrom(true, false, undefined),
      withAttacks: fc.boolean(),
      withCases: fc.boolean(),
    })
    .chain(({ status, counts, slow, tolerance, flag, withAttacks, withCases }) => {
      const base: AdvisoryResult = { advisoryId: "", attackInputsRun: counts.run, attackInputsSafe: counts.matched, status };
      if (!slow) return fc.constant<AdvisoryResult>(flag === undefined ? base : { ...base, slowInput: false });
      const growth = verdict !== "pass" && status !== "pass" ? growthArb : calmGrowthArb;
      const caseMs =
        status === "pass"
          ? withinTolerance(tolerance)
          : (oldMs: number): fc.Arbitrary<number> => fc.oneof(withinTolerance(tolerance)(oldMs), msArb);
      // Without `slowInput: true` only the timings make the advisory slow-input, so one list is non-empty.
      const cases = withCases || (flag !== true && !withAttacks);
      return fc
        .record({
          attackTimings: withAttacks ? fc.array(timedInputArb(growth, () => msArb), { minLength: 1, maxLength: 2 }) : fc.constant(undefined),
          slowCases: cases ? fc.array(timedInputArb(growth, caseMs), { minLength: 1, maxLength: 3 }) : fc.constant(undefined),
        })
        .map(
          ({ attackTimings, slowCases }): AdvisoryResult => ({
            ...base,
            ...(flag === undefined ? {} : { slowInput: flag }),
            timingTolerance: tolerance,
            ...(attackTimings === undefined ? {} : { attackTimings }),
            ...(slowCases === undefined ? {} : { slowCases }),
          }),
        );
    });
}

const soulEnvArb = fc.record({
  node: fc.constantFrom("22.12.0", "24.1.0"),
  platform: fc.constantFrom("linux", "darwin", "win32"),
  locale: fc.constantFrom("en-GB", "de-DE", "ja-JP"),
  timeZone: fc.constantFrom("UTC", "Europe/London", "Asia/Tokyo"),
});

const validProjectIdArb = projectIdArb(1, 20).filter((id) => !DEVICE_WORDS.includes(id));

// Soul entries with a `projectId` (from the pile) and without one (local).
const soulUsageArb: fc.Arbitrary<SoulUsage> = fc
  .record({ checksum: hexArb(64), projectId: fc.option(validProjectIdArb, { nil: undefined }), env: soulEnvArb, counts: countPairArb })
  .map(({ checksum, projectId, env, counts }) => ({
    checksum,
    ...(projectId === undefined ? {} : { projectId }),
    env,
    replayed: counts.run,
    matched: counts.matched,
    allMatched: counts.run === counts.matched,
  }));

const failureArb: fc.Arbitrary<FailureEntry> = fc.record({
  from: fc.oneof(
    hexArb(64).map((soulChecksum) => ({ soulChecksum })),
    fc.nat({ max: 99 }).map((n) => ({ variant: `variant-${n}` })),
  ),
  input: fc.string({ maxLength: 20 }).map(encodeArg),
  oldOutcome: fc.string({ maxLength: 20 }).map(encodeArg),
  newOutcome: fc.integer().map(encodeArg),
});

function safetyArb(verdict: Verdict): fc.Arbitrary<SafetyCheck[]> {
  const statuses: SafetyCheck["status"][] = verdict === "pass" ? ["pass", "not applicable"] : ["pass", "fail", "not run", "not applicable"];
  return fc.uniqueArray(
    fc
      .record({ name: fc.constantFrom(...SAFETY_NAMES), status: fc.constantFrom(...statuses), detail: fc.string({ maxLength: 20 }) })
      .map((check) => (check.status === "not applicable" && check.detail === "" ? { ...check, detail: "nothing to check" } : check)),
    { selector: (check) => check.name, maxLength: SAFETY_NAMES.length },
  );
}

// Puts `check` in place of the check with the same name, so names stay distinct.
function setSafety(report: ProofReport, check: SafetyCheck): void {
  report.safety = [...report.safety.filter((c) => c.name !== check.name), check];
}

const fixArb = fc.constantFrom<FixCandidate>(
  { kind: "revive", name: revivalName("left-pad"), version: "1.3.1" },
  { kind: "replace", name: "string-pad", version: "2.0.0" },
  { kind: "remove" },
);

const REASON_RULES: Readonly<Record<DeadReasonKind, string>> = {
  advisory: "the attack input is handled safely and nothing else changes",
  "node-incompatible": "zero differences on the current Node and the same calls pass on the next Node",
  deprecated: "zero differences",
  archived: "zero differences",
  stale: "zero differences",
  replaceable: "zero differences",
};

const isoPairArb = fc
  .tuple(fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) }), fc.nat({ max: 3_600_000 }))
  .map(([start, length]) => [new Date(start).toISOString(), new Date(start + length).toISOString()] as const);

const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

// A report that keeps every Format_Validator rule under `verdict`.
function baseReportArb(verdict: Verdict): fc.Arbitrary<ProofReport> {
  const pass = verdict === "pass";
  return fc
    .record({
      fix: fixArb,
      deadReasons: fc.uniqueArray(fc.constantFrom(...(Object.keys(REASON_RULES) as DeadReasonKind[])), { minLength: 1, maxLength: 3 }),
      advisories: fc.array(advisoryArb(verdict), { maxLength: 3 }),
      nodeCompat: fc.option(fc.tuple(countPairArb, countPairArb), { nil: undefined }),
      souls: fc.array(soulUsageArb, { maxLength: 3 }),
      recorded: pass ? fc.nat({ max: 50 }).map((n) => ({ run: n, matched: n })) : countPairArb,
      variants: countPairArb,
      seedValue: fc.string({ maxLength: 40 }),
      failures: pass ? fc.constant<FailureEntry[]>([]) : fc.array(failureArb, { maxLength: 2 }),
      mutantCounts: fc.option(countPairArb, { nil: undefined }),
      weakProof: pass ? fc.constant(false) : verdict === "weak" ? fc.constant(true) : fc.boolean(),
      safety: safetyArb(verdict),
      aiCredits: fc.double({ min: 0, max: 50, noNaN: true }),
      times: isoPairArb,
      steps: fc.tuple(msArb, msArb, msArb),
      notProvable: fc.array(
        fc.record({ reason: fc.constantFrom<NotProvableEntry["reason"]>("unsupported", "redacted", "proxy"), detail: fc.constant("not provable yet") }),
        { maxLength: 2 },
      ),
    })
    .map(
      (d): ProofReport => ({
        formatVersion: PROOF_REPORT_FORMAT_VERSION,
        package: "left-pad",
        oldVersion: "1.3.0",
        fix: d.fix,
        deadReasons: d.deadReasons.map((kind) => ({ kind, rule: REASON_RULES[kind] })),
        advisories: d.advisories.map((advisory, i) => ({ ...advisory, advisoryId: `GHSA-0000-0000-000${i}` })),
        ...(d.nodeCompat === undefined
          ? {}
          : {
              nodeCompat: {
                currentNode: "22.12.0",
                nextNode: "24.1.0",
                currentReplayed: d.nodeCompat[0].run,
                currentMatched: d.nodeCompat[0].matched,
                nextReplayed: d.nodeCompat[1].run,
                nextMatched: d.nodeCompat[1].matched,
              },
            }),
        souls: d.souls,
        totals: {
          recordedReplayed: d.recorded.run,
          recordedMatched: d.recorded.matched,
          variantsRun: d.variants.run,
          variantsMatched: d.variants.matched,
        },
        seed: { policy: "sha256 commitment before the run", commitment: sha256Hex(d.seedValue), value: d.seedValue },
        failures: d.failures,
        mutation:
          d.mutantCounts === undefined
            ? { status: "not run", weakProof: d.weakProof }
            : { status: "run", mutantsRun: d.mutantCounts.run, mutantsCaught: d.mutantCounts.matched, weakProof: d.weakProof },
        safety: d.safety,
        ...(d.fix.kind === "revive" ? { diff: { ref: "diff.patch", sha256: sha256Hex("diff") }, specRef: "spec/bugfix.md" } : {}),
        aiCredits: d.fix.kind === "revive" ? d.aiCredits : 0,
        startedAt: d.times[0],
        endedAt: d.times[1],
        stepMs: { record: d.steps[0], fix: d.steps[1], check: d.steps[2] },
        notProvable: d.notProvable,
        verdict,
      }),
    );
}

// One edit per rule. Each breaks its rule and keeps every other rule, whatever the verdict.
const BREAK_EDITS: Readonly<Record<ProofReportBreak, fc.Arbitrary<Edit>>> = {
  "matched-count": fc.record({ which: fc.nat(), extra: fc.integer({ min: 1, max: 5 }) }).map(
    ({ which, extra }): Edit =>
      (r) => {
        const options: (() => void)[] = [() => (r.totals.variantsMatched = r.totals.variantsRun + extra)];
        // On a pass, unequal recorded totals would also break 20.4.
        if (r.verdict !== "pass") options.push(() => (r.totals.recordedMatched = r.totals.recordedReplayed + extra));
        const soul = r.souls[0];
        if (soul) options.push(() => (soul.matched = soul.replayed + extra));
        const advisory = r.advisories[0];
        if (advisory) options.push(() => (advisory.attackInputsSafe = advisory.attackInputsRun + extra));
        const compat = r.nodeCompat;
        if (compat) {
          options.push(() => (compat.currentMatched = compat.currentReplayed + extra));
          options.push(() => (compat.nextMatched = compat.nextReplayed + extra));
        }
        const mutation = r.mutation;
        if (mutation.mutantsRun !== undefined) options.push(() => (mutation.mutantsCaught = (mutation.mutantsRun ?? 0) + extra));
        options[which % options.length]?.();
      },
  ),
  "pass-with-failure": failureArb.map((failure): Edit => (r) => void r.failures.push(failure)),
  "pass-with-failed-safety": fc
    .record({ name: fc.constantFrom(...SAFETY_NAMES), detail: fc.string({ minLength: 1, maxLength: 20 }) })
    .map(({ name, detail }): Edit => (r) => setSafety(r, { name, status: "fail", detail })),
  "pass-with-failed-advisory": countPairArb.map(
    (counts): Edit =>
      (r) =>
        void r.advisories.push({ advisoryId: "GHSA-fail", attackInputsRun: counts.run, attackInputsSafe: counts.matched, status: "fail" }),
  ),
  "pass-with-weak-proof": fc.constant<Edit>((r) => (r.mutation.weakProof = true)),
  "pass-with-unmatched-totals": fc.integer({ min: 1, max: 5 }).map((extra): Edit => (r) => (r.totals.recordedReplayed += extra)),
  "pass-with-safety-not-run": fc
    .record({ name: fc.constantFrom(...SAFETY_NAMES), detail: fc.string({ minLength: 1, maxLength: 20 }) })
    .map(({ name, detail }): Edit => (r) => setSafety(r, { name, status: "not run", detail })),
  // An exponential input on an advisory with status `pass`, or on a `not run` one under a pass verdict.
  "exponential-growth": fc
    .record({ tolerance: toleranceArb, inCases: fc.boolean(), notRun: fc.boolean() })
    .chain(({ tolerance, inCases, notRun }) =>
      timedInputArb(fc.constant<GrowthClass>("exponential"), withinTolerance(tolerance)).map(
        (input): Edit =>
          (r) =>
            void r.advisories.push({
              advisoryId: "GHSA-expo",
              attackInputsRun: 1,
              attackInputsSafe: 1,
              status: r.verdict === "pass" && notRun ? "not run" : "pass",
              slowInput: true,
              timingTolerance: tolerance,
              ...(inCases ? { slowCases: [input] } : { attackTimings: [input] }),
            }),
      ),
    ),
  "slow-case-over-tolerance": toleranceArb.chain((tolerance) =>
    timedInputArb(calmGrowthArb, overTolerance(tolerance)).map(
      (input): Edit =>
        (r) =>
          void r.advisories.push({
            advisoryId: "GHSA-slow",
            attackInputsRun: 1,
            attackInputsSafe: 1,
            status: "pass",
            slowInput: true,
            timingTolerance: tolerance,
            slowCases: [input],
          }),
    ),
  ),
  "seed-commitment": fc.nat({ max: 63 }).map(
    (at): Edit =>
      (r) => {
        const c = r.seed.commitment;
        r.seed.commitment = c.slice(0, at) + (c[at] === "0" ? "1" : "0") + c.slice(at + 1);
      },
  ),
  "not-applicable-without-detail": fc
    .constantFrom(...SAFETY_NAMES)
    .map((name): Edit => (r) => setSafety(r, { name, status: "not applicable", detail: "" })),
  // The status is never `pass`, so the timing rule does not also fire on a missing tolerance.
  "bad-timing-tolerance": fc
    .record({
      tolerance: fc.constantFrom(undefined, 0, 0.5, 1 - Number.EPSILON / 2, Infinity, -Infinity, NaN),
      byFlag: fc.boolean(),
      failed: fc.boolean(),
      input: timedInputArb(calmGrowthArb, () => msArb),
    })
    .map(
      ({ tolerance, byFlag, failed, input }): Edit =>
        (r) =>
          void r.advisories.push({
            advisoryId: "GHSA-tolr",
            attackInputsRun: 1,
            attackInputsSafe: 1,
            status: r.verdict !== "pass" && failed ? "fail" : "not run",
            ...(byFlag ? { slowInput: true } : { attackTimings: [input] }),
            ...(tolerance === undefined ? {} : { timingTolerance: tolerance }),
          }),
    ),
  "bad-project-id": fc
    .tuple(arbitraryInvalidProjectId, soulUsageArb)
    .map(([projectId, usage]): Edit => (r) => void r.souls.push({ ...usage, projectId })),
};

/**
 * Random Proof_Reports for Property 27. Half keep every Format_Validator rule and half
 * break exactly the one rule named in `breaks`, with each rule an equal share. Every
 * draw is a fresh copy, so a test may change it.
 */
export const arbitraryProofReport: fc.Arbitrary<ProofReportDraw> = fc
  .oneof(
    { arbitrary: fc.constant(null), weight: PROOF_REPORT_BREAKS.length },
    { arbitrary: fc.constantFrom(...PROOF_REPORT_BREAKS), weight: PROOF_REPORT_BREAKS.length },
  )
  .chain((breaks) => {
    const verdict = breaks?.startsWith("pass-") ? fc.constant<Verdict>("pass") : fc.constantFrom<Verdict>("pass", "fail", "weak");
    const edit = breaks === null ? fc.constant<Edit>(() => undefined) : BREAK_EDITS[breaks];
    return fc.tuple(verdict.chain(baseReportArb), edit).map(([base, apply]): ProofReportDraw => {
      const report = structuredClone(base);
      apply(report);
      return { report, breaks };
    });
  });

// Scan_Results

export interface ScanResultDraw {
  readonly result: ScanResult;
  /** Names of the Dead_Entries whose only Dead_Reason is `replaceable` (21.18). Empty when valid. */
  readonly loneReplaceable: readonly string[];
}

const DATA_SOURCES = Object.keys(REASON_KINDS_BY_SOURCE) as DataSource[];
const isoDateArb = fc.integer({ min: Date.UTC(2010, 0, 1), max: Date.UTC(2030, 0, 1) }).map((t) => new Date(t).toISOString());

const replaceableArb: fc.Arbitrary<DeadReason> = fc
  .uniqueArray(fc.constantFrom("string-pad", "pad-start", "native String#padStart"), { minLength: 1, maxLength: 3 })
  .map((replacements) => ({ kind: "replaceable", replacements, source: "replacements" }));

const NODE_INCOMPATIBLE: DeadReason = { kind: "node-incompatible", node: "24.1.0", detail: "uses the removed `process.binding`" };

// Every kind but `replaceable`, each with its evidence.
const otherReasonArb: fc.Arbitrary<DeadReason> = fc.oneof(
  fc
    .array(
      fc.record({
        id: fc.nat({ max: 9999 }).map((n) => `GHSA-${n}`),
        aliases: fc.array(fc.nat({ max: 9999 }).map((n) => `CVE-2024-${n}`), { maxLength: 2 }),
        severity: fc.constantFrom("low", "moderate", "high", "critical"),
        range: fc.constant("<=1.3.0"),
        fixed: fc.constantFrom("none", "1.3.1"),
      }),
      { minLength: 1, maxLength: 2 },
    )
    .map((advisories): DeadReason => ({ kind: "advisory", advisories })),
  fc
    .uniqueArray(fc.constantFrom("1.0.0", "1.3.0"), { minLength: 1 })
    .map((versions): DeadReason => ({ kind: "deprecated", versions: versions.map((version) => ({ version, message: "no longer maintained" })) })),
  isoDateArb.map((archivedAt): DeadReason => ({ kind: "archived", repoUrl: "https://github.com/example/left-pad", archivedAt })),
  fc
    .tuple(isoDateArb, fc.option(isoDateArb, { nil: undefined }))
    .map(([lastRelease, lastCommit]): DeadReason => ({ kind: "stale", lastRelease, ...(lastCommit === undefined ? {} : { lastCommit }) })),
  fc.constant(NODE_INCOMPATIBLE),
);

// One or more reasons with at least one that is not `replaceable`, so the entry is valid.
const validReasonsArb: fc.Arbitrary<DeadReason[]> = fc
  .tuple(fc.uniqueArray(otherReasonArb, { selector: (r) => r.kind, minLength: 1, maxLength: 3 }), fc.option(replaceableArb, { nil: undefined }))
  .map(([others, replaceable]) => (replaceable === undefined ? others : [...others, replaceable]));

type DeadEntryPlan = Omit<DeadEntry, "name" | "path">;

function entryPlanArb(reasons: fc.Arbitrary<DeadReason[]>): fc.Arbitrary<DeadEntryPlan> {
  return fc
    .record({
      versions: fc.uniqueArray(fc.constantFrom("1.0.0", "1.3.0", "2.0.0"), { minLength: 1 }),
      direct: fc.boolean(),
      reasons,
      pulse: fc.double({ min: 0, max: 100, noNaN: true }),
      heartbeat: fc.option(fc.array(fc.record({ date: isoDateArb, count: fc.nat({ max: 100 }) }), { maxLength: 4 }), { nil: undefined }),
      forecast: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
      fix: fc.constantFrom<DeadEntry["recommended"]["fix"]>("update", "upgrade", "update-parent", "override", "remove", "replace", "revive", "use-revival", "watch", "fine"),
      tier: fc.constantFrom<DeadEntry["tier"]>("dead", "fix-now", "plan", "fine"),
      revival: fc.option(fc.boolean(), { nil: undefined }),
    })
    .map((d) => ({
      versions: d.versions,
      direct: d.direct,
      reasons: d.reasons,
      tier: d.tier,
      pulse: d.pulse,
      ...(d.heartbeat === undefined ? {} : { heartbeat: { points: d.heartbeat } }),
      ...(d.forecast === undefined ? {} : { forecast: { probability: d.forecast, modelVersion: "forecast-1" } }),
      recommended: { fix: d.fix, reason: `${d.fix} fits this app` },
      ...(d.revival === undefined ? {} : { revival: d.revival ? { exists: true, name: revivalName("left-pad") } : { exists: false } }),
    }));
}

/**
 * Random Scan_Results for Property 29. About half hold one or more Dead_Entries whose only
 * reason is `replaceable`, listed in `loneReplaceable`. Every Data_Source has a status;
 * one that did not answer gets a Not_Checked_Entry for every dead package and the
 * reason kinds that depend on it, and answered sources can still miss one package, dead or
 * not (21.16). No reason holds evidence from a source that did not answer or that a
 * Not_Checked_Entry names for its package (21.15, 21.17, 21.19), so a result is valid exactly
 * when `loneReplaceable` is empty.
 */
export const arbitraryScanResult: fc.Arbitrary<ScanResultDraw> = fc
  .record({
    entries: fc.array(entryPlanArb(validReasonsArb), { maxLength: 4 }),
    lone: fc.oneof(fc.constant<DeadEntryPlan[]>([]), fc.array(entryPlanArb(replaceableArb.map((r) => [r])), { minLength: 1, maxLength: 2 })),
    lonePositions: fc.array(fc.nat(), { minLength: 2, maxLength: 2 }),
    answered: fc.tuple(mostlyTrue, mostlyTrue, mostlyTrue, mostlyTrue),
    fetchedAt: isoDateArb,
    missed: fc.array(
      fc.record({ target: fc.oneof(fc.constantFrom("chalk", "debug"), fc.nat()), source: fc.constantFrom(...DATA_SOURCES) }),
      { maxLength: 3 },
    ),
    extraPackages: fc.nat({ max: 500 }),
  })
  .map((d): ScanResultDraw => {
    // A lone `replaceable` reason holds evidence from `replacements`, so that source answers
    // whenever one is drawn. The lone reason is then the only rule the result breaks.
    const answered = new Map(
      DATA_SOURCES.map((source, i) => [source, (source === "replacements" && d.lone.length > 0) || (d.answered[i] ?? true)]),
    );
    const silent = DATA_SOURCES.filter((source) => answered.get(source) === false);
    const plans = d.entries.map((plan) => ({ plan, lone: false }));
    d.lone.forEach((plan, i) => plans.splice((d.lonePositions[i] ?? 0) % (plans.length + 1), 0, { plan, lone: true }));
    const names = plans.map((_, i) => `dead-package-${i}`);
    // A missed source names a package that is not dead or one of the dead ones. It never names
    // `replacements` for a lone entry, so the lone reason stays the only rule the result breaks.
    const missed = d.missed.map(({ target, source }) => {
      const i = typeof target === "number" && plans.length > 0 ? target % plans.length : undefined;
      const name = i === undefined ? String(target) : names[i];
      const lone = i !== undefined && plans[i]?.lone === true;
      return { package: name === undefined || (lone && source === "replacements") ? "chalk" : name, source };
    });
    // 21.15, 21.17, 21.19: a silent source gets a Not_Checked_Entry for every dead package, so
    // no reason may depend on it or on a source a missed entry names for that package. A
    // `stale` reason goes when either `npm` or `repo-host` is ruled out.
    const keepValid = (name: string, reasons: readonly DeadReason[]): DeadReason[] => {
      const ruledOut = new Set([...silent, ...missed.filter((m) => m.package === name).map((m) => m.source)]);
      const kept = reasons.filter((reason) => ![...ruledOut].some((source) => REASON_KINDS_BY_SOURCE[source].includes(reason.kind)));
      // An entry left with no reason, or only `replaceable`, gets one that depends on no source.
      return kept.some((reason) => reason.kind !== "replaceable") ? kept : [NODE_INCOMPATIBLE, ...kept];
    };
    const dead: DeadEntry[] = plans.map(({ plan, lone }, i) => {
      const name = names[i] ?? `dead-package-${i}`;
      const reasons = lone ? plan.reasons : keepValid(name, plan.reasons);
      return { name, ...plan, reasons, ...(plan.direct ? {} : { path: ["direct-dep", name] }) };
    });
    const sources = DATA_SOURCES.map((source) => ({ source, fetchedAt: d.fetchedAt, answered: answered.get(source) ?? true }));
    const notChecked = [
      ...sources
        .filter((s) => !s.answered)
        .flatMap((s) => dead.map((entry) => ({ package: entry.name, source: s.source, reasonKinds: [...REASON_KINDS_BY_SOURCE[s.source]] }))),
      ...missed.map((m) => ({ ...m, reasonKinds: [...REASON_KINDS_BY_SOURCE[m.source]] })),
    ];
    return {
      result: {
        formatVersion: SCAN_RESULT_FORMAT_VERSION,
        scannedAt: d.fetchedAt,
        lockfile: { type: "package-lock", version: "3" },
        totalPackages: dead.length + d.extraPackages,
        dead,
        sources,
        notChecked,
      },
      loneReplaceable: dead.filter((_, i) => plans[i]?.lone === true).map((entry) => entry.name),
    };
  });

// Catalogue

const cataloguedArb = fc.constantFrom("left-pad", "JSONStream", "@scope/name");

/** Random valid Catalogue_Entries, alive or not, with zero or more published revival versions. */
export const arbitraryCatalogueEntry: fc.Arbitrary<CatalogueEntry> = fc
  .record({
    original: cataloguedArb,
    patches: fc.uniqueArray(fc.nat({ max: 9 }), { maxLength: 4 }),
    deadReasons: validReasonsArb,
    alive: fc.boolean(),
    passingProjects: fc.nat({ max: 500 }),
    lastCheckedAt: isoDateArb,
  })
  .map(({ original, patches, deadReasons, alive, passingProjects, lastCheckedAt }) => ({
    formatVersion: CATALOGUE_ENTRY_FORMAT_VERSION,
    original,
    revival: revivalName(original),
    versions: patches.map((patch) => {
      const version = `1.3.${patch + 1}`;
      return { version, fixes: "1.3.0", proofReport: revivalProofReportPath(original, version) };
    }),
    deadReasons,
    alive,
    passingProjects,
    lastCheckedAt,
  }));

/** Random valid Catalogue_Indexes with one Catalogue_Summary per revived package. */
export const arbitraryCatalogueIndex: fc.Arbitrary<CatalogueIndex> = fc
  .uniqueArray(fc.record({ original: cataloguedArb, patch: fc.nat({ max: 9 }), alive: fc.boolean() }), {
    selector: (item) => item.original,
    maxLength: 3,
  })
  .map((items) => ({
    formatVersion: CATALOGUE_INDEX_FORMAT_VERSION,
    items: items.map(({ original, patch, alive }) => ({
      original,
      revival: revivalName(original),
      latestVersion: `1.3.${patch + 1}`,
      alive,
      entry: catalogueEntryPath(original),
    })),
  }));
