// Property tests for the tagged codec (design, Correctness Properties).
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { canonicalJson, type JsonValue } from "../src/checksum.js";
import { internLargeValues, type SoulDocument } from "../src/soul.js";
import {
  completePending, decode, DecodeError, encode, type EncodeOptions, equalTagged, type PendingHandle,
  type TaggedValue, type ValueTable, VALUE_TABLE_THRESHOLD,
} from "../src/tagged.js";
import { arbitraryExactValue, arbitrarySoul, arbitrarySymbol, arbitraryValue } from "./arbitraries.js";
import { deepStrictEqualExact } from "./deep-equal.js";

// The Node-only checks the recorder passes (D7). The arbitraries hold Buffers, which keep
// their own type name only with Buffer.prototype (5.9).
const NODE_CHECKS = { isProxy: types.isProxy, bufferPrototype: Buffer.prototype as object };

// The decoder reads stored JSON, so each value goes through JSON on the way.
function throughJson(value: unknown): TaggedValue {
  return JSON.parse(JSON.stringify(encode(value, NODE_CHECKS).value)) as TaggedValue;
}

const isObjectLike = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

// Kinds whose Tagged_Value has no `id` field, so the format cannot share them. A Date that
// appears twice decodes as two Dates, which is a known gap in the design's `TDate`. The rest
// become Unsupported_Markers, which carry no id either.
function keepsNoIdentity(value: object): boolean {
  return (
    types.isDate(value) || types.isProxy(value) || types.isBoxedPrimitive(value) ||
    types.isWeakMap(value) || types.isWeakSet(value) || value instanceof WeakRef
  );
}

// Each child slot that `encode` walks, named the same way on the original and the decoded value.
// A unique symbol key decodes to a fresh symbol, so keys go by description and position.
function childSlots(value: object): [string, unknown][] {
  const slots: [string, unknown][] = [];
  if (types.isMap(value)) {
    [...value].forEach(([key, item], i) => slots.push([`key ${i}`, key], [`get ${i}`, item]));
  } else if (types.isSet(value)) {
    [...value].forEach((item, i) => slots.push([`item ${i}`, item]));
  }
  const counts = new Map<string, number>();
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc === undefined || !("value" in desc)) continue;
    const registered = typeof key === "symbol" ? Symbol.keyFor(key) : undefined;
    const name =
      typeof key === "string" ? JSON.stringify(key)
      : registered !== undefined ? `Symbol.for(${JSON.stringify(registered)})`
      : `Symbol(${String(key.description)})`;
    const n = counts.get(name) ?? 0;
    counts.set(name, n + 1);
    slots.push([`${name}#${n}`, desc.value]);
  }
  return slots;
}

// Walks both values side by side. Two paths reach the same object in the original exactly when
// they reach the same object in the decoded value, so the identity graphs match (8.4).
function expectSameSharing(original: unknown, decoded: unknown): void {
  const forward = new Map<object, object>();
  const backward = new Map<object, object>();
  const stack: [unknown, unknown, string][] = [[original, decoded, "$"]];
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    const [o, d, path] = task;
    if (!isObjectLike(o) || keepsNoIdentity(o)) continue;
    expect(isObjectLike(d), `${path} decoded to a primitive`).toBe(true);
    const seen = forward.get(o);
    if (seen !== undefined) {
      expect(d === seen, `${path} is a shared object that decoded as two objects`).toBe(true);
      continue;
    }
    expect(backward.has(d as object), `${path} is a new object that decoded as one met before`).toBe(false);
    expect(d === o, `${path} decoded to the original object`).toBe(false);
    forward.set(o, d as object);
    backward.set(d as object, o);
    // `encode` keeps no own field of a function, such as its `prototype` object.
    if (typeof o === "function") continue;
    const decodedSlots = new Map(childSlots(d as object));
    for (const [name, child] of childSlots(o)) stack.push([child, decodedSlots.get(name), `${path} ${name}`]);
  }
}

// Reads the Tagged_Value in document order, which is the walk's first-reach order, so each
// `id` is the next number and each `ref` points back at an id already given (8.1, 8.3).
function expectFirstReachIds(tagged: TaggedValue): void {
  let next = 0;
  const stack: unknown[] = [tagged];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== "object" || item === null) continue;
    const fields = item as Record<string, unknown>;
    if (fields.t === "ref") expect(fields.ref as number).toBeLessThan(next);
    else if (fields.id !== undefined) expect(fields.id).toBe(next++);
    stack.push(...Object.values(fields).toReversed());
  }
}

// Feature: core-contracts, Property 1: Exact round trip.
// Validates: Requirements 3.2, 3.3, 3.4, 4.1, 4.4, 4.7, 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.8, 13.1
// Deep_Equal skips non-enumerable keys and does not compare shared structure.
// Property 15 checks the first and Property 9 the second, so this property leaves them alone.
test("Property 1: exact round trip", () => {
  fc.assert(
    fc.property(arbitraryExactValue, (x) => {
      expect(deepStrictEqualExact(decode(throughJson(x), undefined, NODE_CHECKS), x)).toBe(true);
    }),
    { numRuns: 1000 },
  );
});

// Feature: core-contracts, Property 1: Exact round trip (invalid Date).
// Validates: Requirements 5.1
// Node 22's isDeepStrictEqual compares Date time values with `!==`, so two invalid Dates never
// match and `arbitraryExactValue` leaves them out. This example keeps 5.1 covered for them.
test("Property 1 example: an invalid Date round-trips as an invalid Date", () => {
  const decoded = decode(throughJson([new Date(NaN)])) as unknown[];
  expect(decoded).toHaveLength(1);
  expect(decoded[0]).toBeInstanceOf(Date);
  expect(Number.isNaN((decoded[0] as Date).getTime())).toBe(true);
});

// Feature: core-contracts, Property 9: Shared and circular structure is preserved.
// Validates: Requirements 8.1, 8.2, 8.3, 8.4
test("Property 9: shared and circular structure is preserved", () => {
  fc.assert(
    fc.property(arbitraryValue, (x) => {
      // 8.2: a circular value encodes without error.
      const tagged = throughJson(x);
      expectFirstReachIds(tagged);
      // 8.3: the same value always gets the same ids.
      expect(JSON.stringify(encode(x, NODE_CHECKS).value)).toBe(JSON.stringify(tagged));
      expectSameSharing(x, decode(tagged, undefined, NODE_CHECKS));
    }),
    { numRuns: 1000 },
  );
});

// Each settled value comes from its own `encode` call, so its ids start at 0 like the main value's.
const sharedTwice = (value: unknown): { a: unknown[]; b: unknown[] } => {
  const box = [value];
  return { a: box, b: box };
};

// Feature: core-contracts, Property 9: Shared and circular structure is preserved (settled values).
// Validates: Requirements 8.1, 8.2, 8.4
test("Property 9: shared structure in settled promise and iterator values is preserved", async () => {
  await fc.assert(
    fc.asyncProperty(fc.tuple(arbitraryExactValue, arbitraryExactValue, arbitraryExactValue, arbitraryExactValue), async (parts) => {
      const [main, settled, yielded, ended] = parts.map(sharedTwice);
      const result = encode({ main, promise: Promise.resolve(), iterator: [][Symbol.iterator]() });
      const [promise, iterator] = result.pending as [PendingHandle, PendingHandle];
      completePending(promise, { kind: "fulfilled", value: encode(settled).value, at: 1 });
      completePending(iterator, { kind: "yield", value: encode(yielded).value, at: 2 });
      completePending(iterator, { kind: "end", end: "return", value: encode(ended).value, at: 3 });
      const decoded = decode(JSON.parse(JSON.stringify(result.value)) as TaggedValue) as {
        main: unknown; promise: Promise<unknown>; iterator: Iterator<unknown, unknown>;
      };
      const values = [decoded.main, await decoded.promise, decoded.iterator.next().value, decoded.iterator.next().value];
      expectSameSharing([main, settled, yielded, ended], values);
    }),
    { numRuns: 200 },
  );
});

// Feature: core-contracts, Property 9: Shared and circular structure is preserved (nested handles).
// Validates: Requirements 8.1, 8.4
test("Property 9 example: a handle inside a settled value takes ids past the outer value's", async () => {
  const outer = sharedTwice(1);
  const inner = { ...sharedTwice(2), iterator: [][Symbol.iterator]() };
  const last = sharedTwice(3);
  const result = encode({ outer, promise: Promise.resolve() });
  const innerResult = encode(inner);
  completePending(result.pending[0] as PendingHandle, { kind: "fulfilled", value: innerResult.value, at: 1 });
  // The inner handle came from the inner `encode`, but its value now sits inside the outer one.
  completePending(innerResult.pending[0] as PendingHandle, { kind: "yield", value: encode(last).value, at: 2 });
  const tagged = JSON.parse(JSON.stringify(result.value)) as TaggedValue;
  expect(JSON.stringify(tagged).match(/"id":\d+/g)).toEqual(['"id":0', '"id":1', '"id":2']);
  const decoded = decode(tagged) as { outer: unknown; promise: Promise<{ iterator: Iterator<unknown, unknown> }> };
  const settled = await decoded.promise;
  expectSameSharing([outer, inner, last], [decoded.outer, settled, settled.iterator.next().value]);
});

// Feature: core-contracts, Property 10: Symbols decode by registration kind.
// Validates: Requirements 6.1, 6.2, 6.3
test("Property 10: symbols decode by registration kind", () => {
  fc.assert(
    fc.property(arbitrarySymbol, ({ kind, symbol }) => {
      const tagged = throughJson(symbol);
      // 6.1: the description and the registration kind are stored.
      const description = kind === "registered" ? Symbol.keyFor(symbol) : symbol.description;
      const expected: TaggedValue =
        description === undefined ? { t: "symbol", kind } : { t: "symbol", kind, description };
      expect(tagged).toStrictEqual(expected);

      const decoded = decode(tagged);
      if (kind === "unique") {
        // 6.3: a fresh symbol with the same description, unregistered, new on each decode.
        expect(typeof decoded).toBe("symbol");
        const fresh = decoded as symbol;
        expect(fresh).not.toBe(symbol);
        expect(fresh.description).toBe(symbol.description);
        expect(Symbol.keyFor(fresh)).toBeUndefined();
        expect(decode(tagged)).not.toBe(fresh);
      } else {
        // 6.2: the same symbol as the original.
        expect(decoded).toBe(symbol);
      }
    }),
    { numRuns: 1000 },
  );
});

type EndKind = "return" | "throw" | "early" | "unfinished";
type StandInCase =
  | { readonly kind: "promise"; readonly state: "fulfilled" | "rejected" | "pending"; readonly value: unknown }
  | {
      readonly kind: "iterator";
      readonly async: boolean;
      readonly yields: readonly unknown[];
      readonly end: EndKind;
      // `undefined` is itself a value a package can return, so a flag marks a return with no value.
      readonly hasEndValue: boolean;
      readonly endValue: unknown;
    };

// Reference_Ids come with task 4.1, and until then a cycle cannot encode, so the
// settled values here have no object reached twice.
function isTree(value: unknown): boolean {
  const seen = new Set<object>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item !== "object" || item === null) continue;
    if (seen.has(item)) return false;
    seen.add(item);
    if (item instanceof Map) for (const [key, entry] of item) stack.push(key, entry);
    if (item instanceof Set) for (const entry of item) stack.push(entry);
    for (const key of Reflect.ownKeys(item)) stack.push(Object.getOwnPropertyDescriptor(item, key)?.value);
  }
  return true;
}

const settledValue = arbitraryExactValue.filter(isTree);

const standInCase: fc.Arbitrary<StandInCase> = fc.oneof(
  fc.record({
    kind: fc.constant("promise" as const),
    state: fc.constantFrom("fulfilled" as const, "rejected" as const, "pending" as const),
    value: settledValue,
  }),
  fc.record({
    kind: fc.constant("iterator" as const),
    async: fc.boolean(),
    yields: fc.array(settledValue, { maxLength: 3 }),
    end: fc.constantFrom<EndKind>("return", "throw", "early", "unfinished"),
    hasEndValue: fc.boolean(),
    endValue: settledValue,
  }),
);

function* yieldAll(values: readonly unknown[]): Generator<unknown> {
  yield* values;
}

// eslint-disable-next-line @typescript-eslint/require-await -- an async generator with no await is enough here
async function* yieldAllAsync(values: readonly unknown[]): AsyncGenerator<unknown> {
  yield* values;
}

// The live value the package handed back. `encode` leaves it unawaited and undrained.
function liveValue(c: StandInCase): object {
  if (c.kind === "iterator") return c.async ? yieldAllAsync(c.yields) : yieldAll(c.yields);
  if (c.state === "pending") return new Promise<never>(() => undefined);
  if (c.state === "fulfilled") return Promise.resolve(c.value);
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a package can reject with any value (Requirement 5.8)
  const rejected = Promise.reject(c.value);
  void rejected.catch(() => undefined);
  return rejected;
}

// What the recorder does as the app consumes the value: one event per settlement (7.6, 7.7).
function settle(handle: PendingHandle, c: StandInCase): void {
  if (c.kind === "promise") {
    const tagged = encode(c.value, NODE_CHECKS).value;
    if (c.state === "fulfilled") completePending(handle, { kind: "fulfilled", value: tagged, at: 1 });
    if (c.state === "rejected") completePending(handle, { kind: "rejected", reason: tagged, at: 1 });
    return;
  }
  c.yields.forEach((item, i) => { completePending(handle, { kind: "yield", value: encode(item, NODE_CHECKS).value, at: i + 1 }); });
  const at = c.yields.length + 1;
  if (c.end === "early" || (c.end === "return" && !c.hasEndValue)) completePending(handle, { kind: "end", end: c.end, at });
  else if (c.end !== "unfinished") completePending(handle, { kind: "end", end: c.end, value: encode(c.endValue, NODE_CHECKS).value, at });
}

type Outcome = { status: "fulfilled" | "rejected"; value: unknown } | { status: "pending" };

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

// A settled Stand_In settles within microtasks, so one that has not settled after a turn of
// the event loop is pending.
function outcomeOf(promise: Promise<unknown>): Promise<Outcome> {
  return Promise.race([
    promise.then(
      (value): Outcome => ({ status: "fulfilled", value }),
      (reason: unknown): Outcome => ({ status: "rejected", value: reason }),
    ),
    turn().then((): Outcome => ({ status: "pending" })),
  ]);
}

// A sync `next` result is read as a settled outcome, so both kinds compare the same way.
async function nextOf(iterator: object, isAsync: boolean): Promise<Outcome> {
  if (isAsync) {
    const step: unknown = (iterator as AsyncIterator<unknown>).next();
    expect(step).toBeInstanceOf(Promise);
    return outcomeOf(step as Promise<unknown>);
  }
  try {
    const step: unknown = (iterator as Iterator<unknown>).next();
    expect(step).not.toBeInstanceOf(Promise);
    return { status: "fulfilled", value: step };
  } catch (error) {
    return { status: "rejected", value: error };
  }
}

// The settled values are Exact_Kinds, so they compare by Deep_Equal. Plain `isDeepStrictEqual`
// would fail on Node 24 when one holds a non-string `Symbol.toStringTag` (see deep-equal.ts).
function expectOutcome(actual: Outcome, expected: Outcome): void {
  expect(actual.status).toBe(expected.status);
  if (actual.status !== "pending" && expected.status !== "pending") {
    expect(deepStrictEqualExact(actual.value, expected.value)).toBe(true);
  }
}

async function checkIterator(standIn: unknown, c: Extract<StandInCase, { kind: "iterator" }>): Promise<void> {
  // 7.5: the same kind, sync or async.
  expect(typeof standIn).toBe("object");
  const iterator = standIn as object;
  expect(typeof Reflect.get(iterator, Symbol.asyncIterator)).toBe(c.async ? "function" : "undefined");
  expect(typeof Reflect.get(iterator, Symbol.iterator)).toBe(c.async ? "undefined" : "function");
  // 7.5: the recorded values in order, then the recorded end.
  for (const item of c.yields) {
    expectOutcome(await nextOf(iterator, c.async), { status: "fulfilled", value: { value: item, done: false } });
  }
  const last = await nextOf(iterator, c.async);
  if (c.end === "unfinished") {
    expect(last.status).toBe("rejected");
    expect(last.status === "rejected" && last.value instanceof Error).toBe(true);
    expect(String((last as { value: unknown }).value)).toMatch(/no recorded values/);
    return;
  }
  const expected: Outcome =
    c.end === "throw"
      ? { status: "rejected", value: c.endValue }
      : { status: "fulfilled", value: { value: c.end === "return" && c.hasEndValue ? c.endValue : undefined, done: true } };
  expectOutcome(last, expected);
}

// Feature: core-contracts, Property 11: Promise and iterator stand-ins match what was seen.
// Validates: Requirements 7.4, 7.5, 7.8, 7.9
test("Property 11: promise and iterator stand-ins match what was seen", async () => {
  const unhandled: unknown[] = [];
  const listener = (reason: unknown): void => { unhandled.push(reason); };
  process.on("unhandledRejection", listener);
  try {
    await fc.assert(
      fc.asyncProperty(standInCase, async (c) => {
        // Only this run's events count here, so shrinking blames the run that raised one.
        const before = unhandled.length;
        const result = encode(liveValue(c), NODE_CHECKS);
        expect(result.pending).toHaveLength(1);
        settle(result.pending[0] as PendingHandle, c);
        // The decoder reads stored JSON, so the completed value goes through JSON on the way.
        const standIn = decode(JSON.parse(JSON.stringify(result.value)) as TaggedValue, undefined, NODE_CHECKS);
        if (c.kind === "iterator") {
          await checkIterator(standIn, c);
        } else {
          expect(standIn).toBeInstanceOf(Promise);
          // A rejected Stand_In with no handler of its own would raise `unhandledRejection` in this turn (7.4).
          await turn();
          const expected: Outcome = c.state === "pending" ? { status: "pending" } : { status: c.state, value: c.value };
          // 7.8, 7.4 and 7.9: fulfils with the value, rejects with it, or stays pending.
          expectOutcome(await outcomeOf(standIn as Promise<unknown>), expected);
        }
        expect(unhandled.slice(before)).toEqual([]);
      }),
      { numRuns: 200 },
    );
    // One more turn, so a rejection that surfaces late is still seen.
    await turn();
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", listener);
  }
});

type Leaf = string | number | boolean | null;
interface Prop { readonly key: string | symbol; readonly accessor: boolean; readonly enumerable: boolean; readonly child: Shape }
type Shape =
  | { readonly kind: "leaf"; readonly value: Leaf }
  | { readonly kind: "object"; readonly nullProto: boolean; readonly props: readonly Prop[] }
  | { readonly kind: "array"; readonly items: readonly Shape[]; readonly props: readonly Prop[] }
  | {
      readonly kind: "class";
      readonly base: "Object" | "Map" | "Array";
      // One list of prototype getter keys per level of inheritance, base first.
      readonly levels: readonly (readonly (string | symbol)[])[];
      readonly staticGetters: boolean;
      readonly props: readonly Prop[];
    };

// Keys the encoder might be tempted to read: promise and iterator checks, class names, JSON hooks.
const temptingKeys: readonly (string | symbol)[] = [
  "then", "next", "constructor", "toJSON", "valueOf", "toString", "size", "message", "stack", "name", "0",
  Symbol.iterator, Symbol.asyncIterator, Symbol.toStringTag, Symbol.toPrimitive,
];
const getterKey = fc.oneof(fc.string(), fc.constantFrom(...temptingKeys));
// An own `length` cannot become an accessor on an array, so it is never generated.
const propKey = getterKey.filter((key) => key !== "length");
const isIndexKey = (key: string | symbol): boolean => typeof key === "string" && /^(0|[1-9]\d*)$/.test(key);

const { shape } = fc.letrec<{ shape: Shape; props: readonly Prop[] }>((tie) => ({
  shape: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.record({ kind: fc.constant("leaf" as const), value: fc.oneof(fc.integer(), fc.string(), fc.boolean(), fc.constant(null)) }),
    fc.record({ kind: fc.constant("object" as const), nullProto: fc.boolean(), props: tie("props") }),
    fc.record({
      kind: fc.constant("array" as const),
      items: fc.array(tie("shape"), { maxLength: 3 }),
      // An accessor index has no form in the format, so array props skip index keys.
      props: tie("props").map((props) => props.filter((p) => !isIndexKey(p.key))),
    }),
    fc.record({
      kind: fc.constant("class" as const),
      base: fc.constantFrom("Object" as const, "Map" as const, "Array" as const),
      levels: fc.array(fc.uniqueArray(getterKey, { maxLength: 3 }), { minLength: 1, maxLength: 3 }),
      staticGetters: fc.boolean(),
      props: tie("props"),
    }),
  ),
  props: fc.uniqueArray(
    fc.record({ key: propKey, accessor: fc.boolean(), enumerable: fc.boolean(), child: tie("shape") }),
    { maxLength: 3, selector: (p) => p.key },
  ),
}));

// Each call is logged with where the getter or setter sits, so a failure names it.
function spy(log: string[], label: string): () => string {
  return () => {
    log.push(label);
    return label;
  };
}

function addProps<T extends object>(target: T, props: readonly Prop[], log: string[], path: string): T {
  for (const { key, accessor, enumerable, child } of props) {
    const at = `${path}.${String(key)}`;
    Object.defineProperty(
      target,
      key,
      accessor
        ? { get: spy(log, `get ${at}`), set: spy(log, `set ${at}`), enumerable, configurable: true }
        : { value: build(child, log, at), enumerable, writable: true, configurable: true },
    );
  }
  return target;
}

// A fresh class per instance, so each level's prototype carries only its own generated getters.
function buildClass(c: Extract<Shape, { kind: "class" }>, log: string[], path: string): new () => object {
  let ctor: new () => object = c.base === "Map" ? Map : c.base === "Array" ? Array : Object;
  c.levels.forEach((keys, depth) => {
    const parent = ctor;
    const cls = class extends parent {};
    for (const key of keys) {
      Object.defineProperty(cls.prototype, key, { get: spy(log, `get ${path} proto${depth}.${String(key)}`), configurable: true });
    }
    if (c.staticGetters) {
      for (const key of ["name", Symbol.hasInstance]) {
        Object.defineProperty(cls, key, { get: spy(log, `get ${path} static${depth}.${String(key)}`), configurable: true });
      }
    }
    ctor = cls;
  });
  return ctor;
}

// Every node is a fresh object, so the value is a tree (Reference_Ids come with task 4.1).
function build(s: Shape, log: string[], path: string): unknown {
  switch (s.kind) {
    case "leaf":
      return s.value;
    case "object":
      return addProps(s.nullProto ? (Object.create(null) as object) : {}, s.props, log, path);
    case "array":
      return addProps(s.items.map((item, i) => build(item, log, `${path}[${String(i)}]`)), s.props, log, path);
    case "class": {
      const Ctor = buildClass(s, log, path);
      return addProps(new Ctor(), s.props, log, path);
    }
  }
}

// Any UTF-16 text, with lone surrogates drawn often since JSON text must escape them.
const anyText = fc.oneof(
  fc.string({ unit: "binary" }),
  fc.string({ unit: fc.integer({ min: 0xd800, max: 0xdfff }).map((unit) => String.fromCharCode(unit)) }),
  fc.constant(""),
);

const markerKeys = ["t", "typeName", "reason"] as const;
// The recorder may write the three keys in any order, and the marker must keep it.
const redactedMarker: fc.Arbitrary<TaggedValue> = fc
  .record({
    typeName: anyText,
    reason: anyText,
    order: fc.shuffledSubarray([...markerKeys], { minLength: 3, maxLength: 3 }),
  })
  .map(({ typeName, reason, order }) => {
    const fields = { t: "redacted", typeName, reason };
    return Object.fromEntries(order.map((key) => [key, fields[key]])) as unknown as TaggedValue;
  });

const textLeaf = anyText.map((v): TaggedValue => ({ t: "string", v }));

// Containers are written in the encoder's own form, so only the markers decide the re-encoded text.
// A Set or Map key that is a primitive could merge with an equal sibling, so those slots never hold one.
const { node: markerTree } = fc.letrec<{ node: TaggedValue; unique: TaggedValue }>((tie) => ({
  node: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    redactedMarker,
    textLeaf,
    tie("unique"),
  ),
  unique: fc.oneof(
    { depthSize: "small" },
    redactedMarker,
    fc.array(tie("node"), { maxLength: 3 }).map((v): TaggedValue => ({ t: "array", v })),
    fc
      .uniqueArray(fc.tuple(anyText, tie("node")), { maxLength: 3, selector: ([key]) => key })
      .map((entries): TaggedValue => ({
        t: "object",
        v: entries.map(([key, value]) => ({ key: { t: "string", v: key }, value })),
        proto: "object",
      })),
    fc.array(fc.tuple(tie("unique"), tie("node")), { maxLength: 3 }).map((v): TaggedValue => ({ t: "map", v })),
    fc.array(tie("unique"), { maxLength: 3 }).map((v): TaggedValue => ({ t: "set", v })),
    fc
      .tuple(anyText, tie("node"))
      .map(([message, cause]): TaggedValue => ({ t: "error", name: "Error", message, cause })),
  ),
}));

function countMarkers(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  const own = Reflect.get(value, "t") === "redacted" ? 1 : 0;
  return own + Object.values(value).reduce((sum: number, child) => sum + countMarkers(child), 0);
}

// Feature: core-contracts, Property 6: Redacted marker round trip.
// Validates: Requirements 11.7, 11.9, 13.5
test("Property 6: redacted marker round trip", () => {
  fc.assert(
    fc.property(fc.oneof(redactedMarker, markerTree.filter((tree) => countMarkers(tree) > 0)), (r) => {
      const text = JSON.stringify(r);
      // Both the marker as built and as read back from stored JSON.
      for (const input of [r, JSON.parse(text) as TaggedValue]) {
        expect(JSON.stringify(encode(decode(input)).value)).toBe(text);
      }
    }),
    { numRuns: 1000 },
  );
});

// Feature: core-contracts, Property 8: Getters are never called during encoding.
// Validates: Requirements 4.6, 9.2
test("Property 8: getters are never called during encoding", () => {
  fc.assert(
    fc.property(shape.filter((s) => s.kind !== "leaf"), (s) => {
      const log: string[] = [];
      const value = build(s, log, "$");
      encode(value);
      expect(log).toEqual([]);
    }),
    { numRuns: 500 },
  );
});

type ProxyTarget = "object" | "array" | "function" | "class" | "proxy";
type Special =
  | { readonly kind: "proxy"; readonly target: ProxyTarget; readonly form: "direct" | "heir" | "revoked" }
  | {
      readonly kind: "unknown";
      readonly type: string;
      // How the value got its prototype. Both prototype changes happen after construction.
      readonly how: "plain" | "subclass" | "nullProto" | "objectProto";
      readonly className: string; // "" gives an anonymous subclass
    };

type Ctor = new (...args: unknown[]) => object;
interface UnknownType { readonly make: () => object; readonly ctor?: Ctor; readonly args?: readonly unknown[] }
const typed = (ctor: unknown, ...args: unknown[]): UnknownType => ({
  make: () => new (ctor as Ctor)(...args),
  ctor: ctor as Ctor,
  args,
});

// Values whose data sits in internal slots that own fields cannot show. Map, Set and Date
// have a Kind, so only their subclasses and their changed prototypes count here.
const unknownTypes: Readonly<Record<string, UnknownType>> = {
  WeakMap: typed(WeakMap),
  WeakSet: typed(WeakSet),
  WeakRef: typed(WeakRef, {}),
  FinalizationRegistry: typed(FinalizationRegistry, () => undefined),
  Number: typed(Number, 1),
  String: typed(String, "s"),
  Boolean: typed(Boolean, false),
  BigInt: { make: () => Object(1n) as object },
  Symbol: { make: () => Object(Symbol("s")) as object },
  "Intl.Collator": typed(Intl.Collator, "en"),
  "Intl.DateTimeFormat": typed(Intl.DateTimeFormat, "en"),
  "Intl.DisplayNames": typed(Intl.DisplayNames, "en", { type: "region" }),
  "Intl.ListFormat": typed(Intl.ListFormat, "en"),
  "Intl.Locale": typed(Intl.Locale, "en"),
  "Intl.NumberFormat": typed(Intl.NumberFormat, "en"),
  "Intl.PluralRules": typed(Intl.PluralRules, "en"),
  "Intl.RelativeTimeFormat": typed(Intl.RelativeTimeFormat, "en"),
  "Intl.Segmenter": typed(Intl.Segmenter, "en"),
  Map: typed(Map, [["a", 1]]),
  Set: typed(Set, [1]),
  Date: typed(Date, 0),
};
const HAS_KIND: ReadonlySet<string> = new Set(["Map", "Set", "Date"]);

const special: fc.Arbitrary<Special> = fc.oneof(
  fc.record({
    kind: fc.constant("proxy" as const),
    target: fc.constantFrom<ProxyTarget>("object", "array", "function", "class", "proxy"),
    form: fc.constantFrom("direct" as const, "heir" as const, "revoked" as const),
  }),
  fc
    .record({
      kind: fc.constant("unknown" as const),
      type: fc.constantFrom(...Object.keys(unknownTypes)),
      how: fc.constantFrom("plain" as const, "subclass" as const, "nullProto" as const, "objectProto" as const),
      className: fc.constantFrom("", "Custom", "Number", "WeakMap"),
    })
    .filter(({ type, how }) => {
      if (how === "plain") return !HAS_KIND.has(type);
      return how !== "subclass" || unknownTypes[type]?.ctor !== undefined;
    }),
);

type Tree =
  | { readonly kind: "leaf"; readonly value: number | string }
  | { readonly kind: "special"; readonly special: Special }
  | { readonly kind: "object" | "array" | "class"; readonly items: readonly Tree[] }
  | { readonly kind: "map"; readonly entries: readonly (readonly [Special | null, Tree])[] }
  | { readonly kind: "set"; readonly items: readonly Special[] };

// A Set item or Map key that is a primitive could merge with an equal sibling, so those hold only specials or fixed keys.
const { tree } = fc.letrec<{ tree: Tree }>((tie) => ({
  tree: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.record({ kind: fc.constant("leaf" as const), value: fc.oneof(fc.integer(), fc.string()) }),
    fc.record({ kind: fc.constant("special" as const), special }),
    fc.record({
      kind: fc.constantFrom("object" as const, "array" as const, "class" as const),
      items: fc.array(tie("tree"), { maxLength: 3 }),
    }),
    fc.record({
      kind: fc.constant("map" as const),
      entries: fc.array(fc.tuple(fc.option(special, { nil: null }), tie("tree")), { maxLength: 3 }),
    }),
    fc.record({ kind: fc.constant("set" as const), items: fc.array(special, { maxLength: 3 }) }),
  ),
}));

const marker = (v: string): TaggedValue => ({ t: "unsupported", v });

// Every trap the engine looks up on the handler is logged, whether or not it would then run.
function trackedProxy<T extends object>(target: T, log: string[], at: string): T {
  const handler = new Proxy({}, {
    get: (_handler, trap) => {
      log.push(`${at}: ${String(trap)}`);
      return undefined;
    },
  });
  return new Proxy(target, handler);
}

function buildSpecial(s: Special, log: string[], at: string): [unknown, TaggedValue] {
  if (s.kind === "proxy") {
    if (s.form === "revoked") {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return [proxy, marker("Proxy")];
    }
    const targets: Record<ProxyTarget, () => object> = {
      object: () => ({ a: 1 }),
      array: () => [1, 2],
      function: () => function named() { return 1; },
      class: () => new (class Point { x = 1; })(),
      proxy: () => trackedProxy({ a: 1 }, log, `${at} inner`),
    };
    const proxy = trackedProxy(targets[s.target](), log, at);
    return [s.form === "heir" ? (Object.create(proxy) as object) : proxy, marker("Proxy")];
  }
  const type = unknownTypes[s.type] as UnknownType;
  if (s.how === "subclass") {
    const Base = type.ctor as Ctor;
    // A computed key names the class; an arrow's return leaves it anonymous.
    const Sub = s.className === "" ? (() => class extends Base {})() : { [s.className]: class extends Base {} }[s.className] as Ctor;
    return [new Sub(...(type.args ?? [])), marker(s.className === "" ? s.type : s.className)];
  }
  const value = type.make();
  if (s.how === "nullProto") Object.setPrototypeOf(value, null);
  if (s.how === "objectProto") Object.setPrototypeOf(value, Object.prototype);
  return [value, marker(s.type)];
}

// Returns the value and the Tagged_Value the encoder must give for it. Every node is fresh, so the value is a tree.
function buildTree(t: Tree, log: string[], at: string): [unknown, TaggedValue] {
  const key = (i: number): TaggedValue => ({ t: "string", v: `k${String(i)}` });
  switch (t.kind) {
    case "leaf":
      return [t.value, typeof t.value === "number" ? { t: "number", v: t.value } : { t: "string", v: t.value }];
    case "special":
      return buildSpecial(t.special, log, at);
    case "array": {
      const built = t.items.map((item, i) => buildTree(item, log, `${at}[${String(i)}]`));
      return [built.map(([v]) => v), { t: "array", v: built.map(([, e]) => e) }];
    }
    case "object":
    case "class": {
      const built = t.items.map((item, i) => buildTree(item, log, `${at}.k${String(i)}`));
      const target = t.kind === "object" ? {} : new (class Holder {})();
      built.forEach(([v], i) => { Reflect.set(target, `k${String(i)}`, v); });
      const entries = built.map(([, e], i) => ({ key: key(i), value: e }));
      return [
        target,
        t.kind === "object" ? { t: "object", v: entries, proto: "object" } : { t: "class", className: "Holder", own: entries },
      ];
    }
    case "map": {
      const map = new Map<unknown, unknown>();
      const v: [TaggedValue, TaggedValue][] = [];
      t.entries.forEach(([k, item], i) => {
        const [kv, ke] = k === null ? [`k${String(i)}`, key(i)] : buildSpecial(k, log, `${at} key ${String(i)}`);
        const [iv, ie] = buildTree(item, log, `${at}.get(${String(i)})`);
        map.set(kv, iv);
        v.push([ke, ie]);
      });
      return [map, { t: "map", v }];
    }
    case "set": {
      const built = t.items.map((item, i) => buildSpecial(item, log, `${at} item ${String(i)}`));
      return [new Set(built.map(([v]) => v)), { t: "set", v: built.map(([, e]) => e) }];
    }
  }
}

// Feature: core-contracts, Property 13: Proxies and unknown types become unsupported markers without running.
// Validates: Requirements 11.1, 11.2, 11.5
test("Property 13: proxies and unknown types become unsupported markers without running", () => {
  fc.assert(
    fc.property(special, tree, fc.nat({ max: 200 }), (first, rest, depth) => {
      const log: string[] = [];
      const [firstValue, firstTagged] = buildSpecial(first, log, "$[0]");
      const [restValue, restTagged] = buildTree(rest, log, "$[1]");
      // Wrapping in single-item arrays puts the markers at any depth below the Depth_Limit.
      let value: unknown = [firstValue, restValue];
      let expected: TaggedValue = { t: "array", v: [firstTagged, restTagged] };
      for (let i = 0; i < depth; i++) {
        value = [value];
        expected = { t: "array", v: [expected] };
      }
      // Building a Proxy runs no trap, so anything logged from here on came from `encode`.
      expect(log).toEqual([]);
      const result = encode(value, { isProxy: types.isProxy });
      expect(log).toEqual([]);
      // 11.1 and 11.5: each marker sits in its place, and every other part, a revoked Proxy's siblings included (11.2), is still encoded.
      expect(result.value).toStrictEqual(expected);
      expect(result.pending).toEqual([]);
    }),
    { numRuns: 500 },
  );
});

// One settlement the recorder could write for a pending promise or iterator. `pick` chooses the
// event that fits the handle's kind, and `value` is encoded on its own, as the recorder does.
const settlement = fc.record({ pick: fc.nat(), withValue: fc.boolean(), value: arbitraryValue });

// Settles the pending parts of `result` in place, handle by handle, including handles that a
// settled value brings with it. An iterator can take more than one event, so it stays in the queue
// until it ends.
function settleSome(
  result: { readonly pending: readonly PendingHandle[] },
  plan: readonly { readonly pick: number; readonly withValue: boolean; readonly value: unknown }[],
  optionsFor?: (at: number) => EncodeOptions,
): void {
  const queue = [...result.pending];
  plan.forEach(({ pick, withValue, value }, at) => {
    const handle = queue.shift();
    if (handle === undefined) return;
    const encoded = encode(value, optionsFor?.(at));
    queue.push(...encoded.pending);
    if (handle.kind === "promise") {
      // A promise that resolves with a promise adopts it, so no promise is ever fulfilled with
      // one. A recorder can only see that value as a rejection reason.
      completePending(handle, pick % 2 === 0 && encoded.value.t !== "promise"
        ? { kind: "fulfilled", value: encoded.value, at }
        : { kind: "rejected", reason: encoded.value, at });
      return;
    }
    const end = (["return", "throw", "early"] as const)[pick % 4];
    if (end === undefined) {
      completePending(handle, { kind: "yield", value: encoded.value, at });
      queue.push(handle);
    } else {
      completePending(handle, withValue ? { kind: "end", end, value: encoded.value, at } : { kind: "end", end, at });
    }
  });
}

// Walks a Tagged_Value and names the first part that is not plain JSON data: only null, booleans,
// finite numbers other than -0, strings, plain objects and dense arrays, with string keys and
// enumerable data properties, and no object reached twice, so JSON text writes each part once.
function firstNonJsonPart(tagged: unknown): string | undefined {
  const seen = new Set<object>();
  const stack: [unknown, string][] = [[tagged, "$"]];
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    const [item, path] = task;
    if (item === null || typeof item === "string" || typeof item === "boolean") continue;
    if (typeof item === "number") {
      if (!Number.isFinite(item) || Object.is(item, -0)) return `${path} is the number ${String(item)}`;
      continue;
    }
    if (typeof item !== "object") return `${path} is of type ${typeof item}`;
    if (seen.has(item)) return `${path} is an object reached twice`;
    seen.add(item);
    const proto = Object.getPrototypeOf(item) as unknown;
    const isArray = Array.isArray(item);
    if (proto !== (isArray ? Array.prototype : Object.prototype)) return `${path} has a prototype other than Object or Array`;
    for (const key of Reflect.ownKeys(item)) {
      if (typeof key === "symbol") return `${path} has a symbol key`;
      if (isArray && key === "length") continue;
      const desc = Object.getOwnPropertyDescriptor(item, key);
      if (desc === undefined || !("value" in desc) || desc.enumerable !== true) return `${path}.${key} is not an enumerable data property`;
      stack.push([desc.value, `${path}.${key}`]);
    }
    // JSON text writes an array's indices only, so any hole or extra key would change.
    const length = isArray ? (item as unknown[]).length : 0;
    if (isArray && (Object.keys(item).length !== length || Array.from({ length }, (_, i) => i).some((i) => !Object.hasOwn(item, i)))) {
      return `${path} has a hole or a key that is not an index`;
    }
  }
  return undefined;
}

// Feature: core-contracts, Property 2: Tagged value survives JSON.
// Validates: Requirements 2.3
test("Property 2: tagged value survives JSON", () => {
  fc.assert(
    fc.property(arbitraryValue, fc.array(settlement, { maxLength: 4 }), (x, plan) => {
      const result = encode(x);
      settleSome(result, plan);
      const t = result.value;
      expect(firstNonJsonPart(t)).toBeUndefined();
      expect(isDeepStrictEqual(JSON.parse(JSON.stringify(t)), t)).toBe(true);
    }),
    { numRuns: 1000 },
  );
});

// Feature: core-contracts, Property 3: Encoding is deterministic.
// Validates: Requirements 2.4
// `JSON.stringify` stands in for the canonical form until task 7, since both calls build their
// objects the same way. An `idPrefix` changes the default Callback_Ids, so each option set is
// compared with itself.
test("Property 3: encoding is deterministic", () => {
  fc.assert(
    fc.property(arbitraryValue, (x) => {
      for (const options of [undefined, { idPrefix: "p:" }]) {
        expect(JSON.stringify(encode(x, options).value)).toBe(JSON.stringify(encode(x, options).value));
      }
    }),
    { numRuns: 1000 },
  );
});

// Gives every other object it is asked about an Instance_Id, as a recorder tags only the values
// that later calls use. The prefix keeps the ids of separate `encode` calls apart (8.7).
function instanceIdsFrom(prefix: string): (obj: object) => string | undefined {
  const given = new WeakMap<object, string | undefined>();
  let next = 0;
  return (obj) => {
    if (!given.has(obj)) {
      given.set(obj, next % 2 === 0 ? `${prefix}i${String(next)}` : undefined);
      next += 1;
    }
    return given.get(obj);
  };
}

const recorderOptions = (prefix: string): EncodeOptions => ({ idPrefix: prefix, instanceIdFor: instanceIdsFrom(prefix) });

// A live value never encodes to a Redacted_Marker, so decoded markers are put beside it.
const valueWithRedacted = fc
  .tuple(arbitraryValue, fc.array(redactedMarker, { maxLength: 2 }))
  .map(([x, markers]) => (markers.length === 0 ? x : [x, ...markers.map((r) => decode(r))]));

const recordedSettlement = fc.record({ pick: fc.nat(), withValue: fc.boolean(), value: valueWithRedacted });

// Feature: core-contracts, Property 4: Codec idempotence over tagged values.
// Validates: Requirements 13.3
test("Property 4: codec idempotence over tagged values", () => {
  fc.assert(
    fc.property(valueWithRedacted, fc.array(recordedSettlement, { maxLength: 4 }), (x, plan) => {
      const result = encode(x, recorderOptions("p1#"));
      settleSome(result, plan, (at) => recorderOptions(`p1#s${String(at)}:`));
      const text = JSON.stringify(result.value);
      const t = JSON.parse(text) as TaggedValue;
      expect(JSON.stringify(encode(decode(t)).value)).toBe(text);
    }),
    { numRuns: 1000 },
  );
});

// True when some object in the JSON tree passes `test`. The tree is shallow, but the walk keeps
// to a work stack like the codec does.
function someNode(json: unknown, test: (node: Record<string, unknown>) => boolean): boolean {
  const stack: unknown[] = [json];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (typeof item !== "object" || item === null) continue;
    const fields = item as Record<string, unknown>;
    if (test(fields)) return true;
    stack.push(...Object.values(fields));
  }
  return false;
}

// The Stand_In_Kinds from the glossary, plus a plain-object accessor, which the design also
// decodes as a Stand_In (Open point 4).
const STAND_IN_KINDS: ReadonlySet<unknown> = new Set(["error", "function", "promise", "iterator", "class"]);
const isStandInNode = (node: Record<string, unknown>): boolean =>
  STAND_IN_KINDS.has(node.t) || (node.t === "symbol" && node.kind === "unique") || node.accessor === true;
const isMarkerNode = (node: Record<string, unknown>): boolean => node.t === "unsupported" || node.t === "redacted";

// Feature: core-contracts, Property 5: Stand-in re-encode equality.
// Validates: Requirements 6.5, 7.5, 9.4, 13.2
// An Unsupported_Marker or a Redacted_Marker never compares equal (14.8), so values that hold
// one are skipped. Property 4 checks their text and Property 6 the Redacted_Marker byte for byte.
// Settled promises and iterators are included, so their Stand_Ins replay what was recorded.
test("Property 5: stand-in re-encode equality", () => {
  fc.assert(
    fc.property(arbitraryValue, fc.array(settlement, { maxLength: 4 }), (x, plan) => {
      const result = encode(x, recorderOptions("p1#"));
      settleSome(result, plan, (at) => recorderOptions(`p1#s${String(at)}:`));
      // The decoder reads stored JSON, so the first encoding goes through JSON on the way.
      const first = JSON.parse(JSON.stringify(result.value)) as TaggedValue;
      fc.pre(someNode(first, isStandInNode) && !someNode(first, isMarkerNode));
      expect(equalTagged(encode(decode(first)).value, first)).toBe(true);
    }),
    { numRuns: 1000 },
  );
});

// The snapshot calls only built-ins saved here, so a value that overrides `forEach`, `getTime` or
// a view getter cannot run code during it, and it reads every property through its descriptor.
function saved(proto: object, key: string, part: "value" | "get"): (target: object, ...args: unknown[]) => unknown {
  const fn: unknown = Reflect.get(Object.getOwnPropertyDescriptor(proto, key) ?? {}, part);
  if (typeof fn !== "function") throw new Error(`no built-in ${part} for ${key}`);
  return (target, ...args) => Reflect.apply(fn, target, args) as unknown;
}
const typedArrayProto = Object.getPrototypeOf(Uint8Array.prototype) as object;
const viewParts = ["buffer", "byteOffset", "byteLength"];
const savedBuiltIns = {
  mapForEach: saved(Map.prototype, "forEach", "value"),
  setForEach: saved(Set.prototype, "forEach", "value"),
  getTime: saved(Date.prototype, "getTime", "value"),
  arrayBufferLength: saved(ArrayBuffer.prototype, "byteLength", "get"),
  typed: viewParts.map((key) => saved(typedArrayProto, key, "get")),
  dataView: viewParts.map((key) => saved(DataView.prototype, key, "get")),
};

// A primitive is written as text. Objects, symbols and accessor functions are written by identity,
// as a number from a table that the before and after snapshots share.
type Slot = string | { readonly ref: number };
interface PropSnapshot {
  readonly key: Slot;
  readonly enumerable: boolean;
  readonly configurable: boolean;
  readonly value?: Slot;
  readonly writable?: boolean;
  readonly get?: Slot;
  readonly set?: Slot;
}
interface NodeSnapshot {
  readonly ref: number;
  readonly proto: Slot;
  readonly extensible: boolean;
  readonly props: readonly PropSnapshot[];
  readonly entries?: readonly Slot[];
  readonly time?: string;
  readonly bytes?: { readonly buffer: Slot; readonly byteOffset: number; readonly byteLength: number; readonly data: readonly number[] };
}

function snapshotOf(root: unknown, identities: Map<unknown, number>): NodeSnapshot[] {
  const nodes: NodeSnapshot[] = [];
  const queue: object[] = [];
  const queued = new Set<object>();
  const identity = (value: unknown): { readonly ref: number } => {
    let ref = identities.get(value);
    if (ref === undefined) {
      ref = identities.size;
      identities.set(value, ref);
    }
    return { ref };
  };
  // A walked object joins the queue. Prototypes and accessor functions are compared by identity only.
  const slot = (value: unknown, walk = true): Slot => {
    if (typeof value === "number") return `number:${Object.is(value, -0) ? "-0" : String(value)}`;
    if (typeof value === "bigint") return `bigint:${String(value)}`;
    if (typeof value === "string") return `string:${value}`;
    if (typeof value === "boolean" || value === undefined || value === null) return String(value);
    if (typeof value === "symbol") return identity(value);
    const obj = value;
    if (walk && !queued.has(obj)) {
      queued.add(obj);
      queue.push(obj);
    }
    return identity(obj);
  };
  slot(root);
  for (let obj = queue.shift(); obj !== undefined; obj = queue.shift()) {
    const props = Reflect.ownKeys(obj).map((key): PropSnapshot => {
      const desc = Reflect.getOwnPropertyDescriptor(obj, key) as PropertyDescriptor;
      const base = { key: slot(key), enumerable: desc.enumerable === true, configurable: desc.configurable === true };
      // A RegExp's `lastIndex` is an own data property, so its value is recorded here (13.4).
      return "value" in desc
        ? { ...base, value: slot(desc.value), writable: desc.writable === true }
        : { ...base, get: slot(Reflect.get(desc, "get"), false), set: slot(Reflect.get(desc, "set"), false) };
    });
    const node: NodeSnapshot = { ref: identity(obj).ref, proto: slot(Reflect.getPrototypeOf(obj), false), extensible: Reflect.isExtensible(obj), props };
    const entries: Slot[] = [];
    let extra: Partial<NodeSnapshot> = {};
    if (types.isMap(obj)) {
      savedBuiltIns.mapForEach(obj, (value: unknown, key: unknown) => entries.push(slot(key), slot(value)));
      extra = { entries };
    } else if (types.isSet(obj)) {
      savedBuiltIns.setForEach(obj, (value: unknown) => entries.push(slot(value)));
      extra = { entries };
    } else if (types.isDate(obj)) {
      extra = { time: String(savedBuiltIns.getTime(obj)) };
    } else if (types.isArrayBuffer(obj)) {
      const byteLength = savedBuiltIns.arrayBufferLength(obj) as number;
      extra = { bytes: { buffer: identity(obj), byteOffset: 0, byteLength, data: [...new Uint8Array(obj)] } };
    } else if (types.isArrayBufferView(obj)) {
      const getters = types.isDataView(obj) ? savedBuiltIns.dataView : savedBuiltIns.typed;
      const [buffer, byteOffset, byteLength] = getters.map((get) => get(obj)) as [ArrayBuffer, number, number];
      extra = { bytes: { buffer: identity(buffer), byteOffset, byteLength, data: [...new Uint8Array(buffer, byteOffset, byteLength)] } };
    }
    nodes.push({ ...node, ...extra });
  }
  return nodes;
}

// RegExps that keep state between matches, so a stray `exec` or `test` during encoding moves `lastIndex`.
const statefulRegExpPlan = fc.record({
  source: fc.constantFrom("a", "[a-z]+", "(?<word>\\w+)", "", "\\d"),
  stateful: fc.constantFrom("g", "y", "gy"),
  more: fc.subarray(["d", "i", "m", "s", "u"]),
  lastIndex: fc.integer({ min: 1, max: 20 }),
});

// Feature: core-contracts, Property 7: Encode does not mutate its input.
// Validates: Requirements 13.4
test("Property 7: encode does not mutate its input", () => {
  fc.assert(
    fc.property(arbitraryValue, fc.array(statefulRegExpPlan, { minLength: 1, maxLength: 3 }), (x, plans) => {
      // Built here, not in the generator, so a shrink never reuses a RegExp an earlier run touched.
      const regexps = plans.map(({ source, stateful, more, lastIndex }) => {
        const re = new RegExp(source, stateful + more.join(""));
        re.lastIndex = lastIndex;
        return re;
      });
      // Each RegExp is reached three times: as an item, as a Map key and as a Map value.
      const value = [x, regexps, new Map(regexps.map((re) => [re, re]))];
      const identities = new Map<unknown, number>();
      const before = snapshotOf(value, identities);
      encode(value);
      expect(snapshotOf(value, identities)).toStrictEqual(before);
      regexps.forEach((re, i) => { expect(re.lastIndex).toBe(plans[i]?.lastIndex); });
    }),
    { numRuns: 1000 },
  );
});
// A Tagged_Value is a JSON object with a string `t`. Entries, holes, promise states and iterator
// ends have no `t`, so a deep walk over the JSON finds every place that holds a Tagged_Value.
const isTaggedNode = (json: unknown): json is TaggedValue =>
  typeof json === "object" && json !== null && !Array.isArray(json) && typeof (json as { t?: unknown }).t === "string";
// Moving a subtree with an `id` or a `ref` could change which place defines a Reference_Id,
// so only subtrees without either move into the table.
function holdsIdOrRef(json: unknown): boolean {
  if (typeof json !== "object" || json === null) return false;
  if (isTaggedNode(json) && ("id" in json || json.t === "ref")) return true;
  return Object.values(json).some(holdsIdOrRef);
}
// Each place without an id or ref moves into the table 0, 1 or 2 times, as the next pick says.
// Two moves leave an entry that is itself a tableRef, so chains are covered, and a subtree that
// is already stored reuses its key, so one key can serve several places. Any 64-hex key works
// for lookup, so keys are a counter followed by the salt.
function moveToTable(tagged: TaggedValue, picks: readonly number[], salt: string): { tagged: TaggedValue; table: ValueTable } {
  const table: ValueTable = {};
  const keyOf = new Map<string, string>();
  let next = 0;
  const store = (node: TaggedValue): TaggedValue => {
    const text = JSON.stringify(node);
    let key = keyOf.get(text);
    if (key === undefined) {
      key = (keyOf.size.toString(16).padStart(8, "0") + salt).slice(0, 64);
      keyOf.set(text, key);
      table[key] = node;
    }
    return { t: "tableRef", key };
  };
  const visit = (json: unknown): unknown => {
    if (typeof json !== "object" || json === null) return json;
    const copy: unknown = Array.isArray(json)
      ? json.map(visit)
      : Object.fromEntries(Object.entries(json).map(([field, item]) => [field, visit(item)]));
    if (!isTaggedNode(json) || holdsIdOrRef(json)) return copy;
    let node = copy as TaggedValue;
    const times = picks[next % picks.length] ?? 0;
    next += 1;
    for (let i = 0; i < times; i += 1) node = store(node);
    return node;
  };
  return { tagged: visit(tagged) as TaggedValue, table };
}
const movePicks = fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 40 });
const hexKey = fc.stringMatching(/^[0-9a-f]{64}$/);

// Cases the "stored once" test must reach, counted from the oracle's output so the test fails
// if the generator stops producing them.
interface InternStats { atThreshold: number; justBelow: number; multiByte: number; nested: number; repeated: number }
const utf8Bytes = (text: string): number => Buffer.byteLength(text, "utf8");
const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
// The expected calls, written from Requirement 10.3 rather than from soul.ts: every JSON object
// with a string `t` is a Tagged_Value, children are interned before their parent is measured,
// and a tableRef stays where it is. New entries go into `table` under the sha256 of the text.
function internOracle(json: unknown, table: ValueTable, stats: InternStats): unknown {
  if (typeof json !== "object" || json === null) return json;
  if (isTaggedNode(json) && json.t === "tableRef") return json;
  const copy: unknown = Array.isArray(json)
    ? json.map((item) => internOracle(item, table, stats))
    : Object.fromEntries(Object.entries(json).map(([field, item]) => [field, internOracle(item, table, stats)]));
  if (!isTaggedNode(json)) return copy;
  const text = canonicalJson(copy as JsonValue);
  const bytes = utf8Bytes(text);
  if (bytes === VALUE_TABLE_THRESHOLD - 1) stats.justBelow += 1;
  if (bytes < VALUE_TABLE_THRESHOLD) return copy;
  if (bytes === VALUE_TABLE_THRESHOLD) stats.atThreshold += 1;
  if (text.length < VALUE_TABLE_THRESHOLD) stats.multiByte += 1;
  const key = sha256(text);
  if (!Object.hasOwn(table, key)) table[key] = copy as TaggedValue;
  return { t: "tableRef", key };
}
// Follows every tableRef, including those inside table entries, back to the stored value.
function resolveRefs(json: unknown, table: ValueTable): unknown {
  if (typeof json !== "object" || json === null) return json;
  if (isTaggedNode(json) && json.t === "tableRef") {
    if (!Object.hasOwn(table, json.key)) throw new Error(`no Value_Table entry for ${json.key}`);
    return resolveRefs(table[json.key], table);
  }
  return Array.isArray(json)
    ? json.map((item) => resolveRefs(item, table))
    : Object.fromEntries(Object.entries(json).map(([field, item]) => [field, resolveRefs(item, table)]));
}
function tableRefCounts(json: unknown, counts: Map<string, number>): Map<string, number> {
  if (typeof json !== "object" || json === null) return counts;
  if (isTaggedNode(json) && json.t === "tableRef") counts.set(json.key, (counts.get(json.key) ?? 0) + 1);
  else for (const item of Object.values(json)) tableRefCounts(item, counts);
  return counts;
}

const tString = (v: string): TaggedValue => ({ t: "string", v });
const alnum = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789");
// `{"t":"string","v":""}` is 21 bytes, so 1,002, 1,003 and 1,004 ASCII characters give 1,023,
// 1,024 and 1,025 bytes. The "é" and "€" strings are under 1,024 characters but over 1,024 bytes.
const largeLeaf = fc
  .oneof(
    fc.string({ unit: alnum, minLength: 1002, maxLength: 1004 }),
    fc.string({ unit: alnum, minLength: 1005, maxLength: 3000 }),
    fc.string({ unit: fc.constantFrom("é", "€"), minLength: 520, maxLength: 1000 }),
  )
  .map(tString);
// An array or object holding a large value among 100-character strings. With enough of them the
// parent is still large once its large child is a tableRef, so it is interned too.
const wrapLarge = (inner: fc.Arbitrary<TaggedValue>): fc.Arbitrary<TaggedValue> =>
  fc
    .record({
      inner,
      filler: fc.array(fc.string({ unit: alnum, minLength: 80, maxLength: 120 }).map(tString), { maxLength: 14 }),
      at: fc.nat(),
      asObject: fc.boolean(),
    })
    .map(({ inner: value, filler, at, asObject }): TaggedValue => {
      const items = [...filler];
      items.splice(at % (items.length + 1), 0, value);
      if (!asObject) return { t: "array", v: items };
      return { t: "object", proto: "object", v: items.map((item, i) => ({ key: tString(`k${String(i)}`), value: item })) };
    });
const largeOnce = wrapLarge(largeLeaf);
const largeTree = fc.oneof(largeLeaf, largeOnce, wrapLarge(largeOnce));
// A soul from `arbitrarySoul` with up to 3 large values placed up to 8 times, so the same
// value often sits in several calls. Each place gets its own copy, as a parsed soul would.
const soulWithLargeValues: fc.Arbitrary<SoulDocument> = fc
  .record({
    soul: arbitrarySoul,
    pool: fc.array(largeTree, { minLength: 1, maxLength: 3 }),
    places: fc.array(fc.record({ value: fc.nat(), call: fc.nat(), inState: fc.boolean() }), { minLength: 1, maxLength: 8 }),
  })
  .map(({ soul, pool, places }) => {
    const out = structuredClone(soul);
    places.forEach((place, i) => {
      const call = out.calls[place.call % out.calls.length];
      const value = structuredClone(pool[place.value % pool.length]);
      if (call === undefined || value === undefined) return;
      if (place.inState && call.stateBefore !== undefined) call.stateBefore[`large${String(i)}`] = value;
      else call.args.push(value);
    });
    return out;
  });

// Feature: core-contracts, Property 21: Large values are stored once.
// Validates: Requirements 10.3, 10.4, 10.5, 10.6
describe("Property 21: large values are stored once", () => {
  test("internLargeValues stores each large value once and loses nothing", () => {
    const stats: InternStats = { atThreshold: 0, justBelow: 0, multiByte: 0, nested: 0, repeated: 0 };
    fc.assert(
      fc.property(soulWithLargeValues, (soul) => {
        const before = structuredClone(soul);
        const interned = internLargeValues(soul);
        expect(isDeepStrictEqual(soul, before)).toBe(true);

        const expectedTable = structuredClone(soul.valueTable);
        const expectedCalls = internOracle(soul.calls, expectedTable, stats);
        expect(canonicalJson(interned.calls as unknown as JsonValue)).toBe(canonicalJson(expectedCalls as JsonValue));
        expect(Object.keys(interned.valueTable).sort()).toEqual(Object.keys(expectedTable).sort());
        for (const [key, entry] of Object.entries(expectedTable)) {
          expect(canonicalJson(interned.valueTable[key] as unknown as JsonValue)).toBe(canonicalJson(entry as unknown as JsonValue));
        }

        // Each new entry's text appears once in the serialised soul: in the table, not in a call.
        const serialised = JSON.stringify(interned);
        const newKeys = Object.keys(expectedTable).filter((key) => !Object.hasOwn(soul.valueTable, key));
        const refs = tableRefCounts([interned.calls, interned.valueTable], new Map());
        for (const key of newKeys) {
          const text = JSON.stringify(interned.valueTable[key]);
          expect(serialised.split(text).length - 1).toBe(1);
          if ((refs.get(key) ?? 0) >= 2) stats.repeated += 1;
          if (newKeys.some((other) => other !== key && text.includes(other))) stats.nested += 1;
        }

        const resolved = resolveRefs(interned.calls, interned.valueTable);
        expect(canonicalJson(resolved as JsonValue)).toBe(canonicalJson(resolveRefs(soul.calls, soul.valueTable) as JsonValue));
        expect(JSON.stringify(internLargeValues(interned))).toBe(serialised);
      }),
      { numRuns: 1000 },
    );
    for (const [name, count] of Object.entries(stats)) expect(count, name).toBeGreaterThan(0);
  });
  test("a tableRef decodes to the value stored under its key", () => {
    fc.assert(
      fc.property(arbitraryExactValue, movePicks, hexKey, (x, picks, salt) => {
        const tagged = throughJson(x);
        // The table goes through JSON too, as a stored soul would.
        const moved = JSON.parse(JSON.stringify(moveToTable(tagged, picks, salt))) as { tagged: TaggedValue; table: ValueTable };
        expect(deepStrictEqualExact(decode(moved.tagged, moved.table, NODE_CHECKS), decode(tagged, undefined, NODE_CHECKS))).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
  test("a tableRef to a missing key throws a DecodeError naming the key", () => {
    fc.assert(
      fc.property(arbitraryExactValue, movePicks, hexKey, hexKey, fc.nat(), (x, picks, salt, fresh, pick) => {
        const { tagged, table } = moveToTable(throughJson(x), picks, salt);
        fc.pre(!Object.hasOwn(table, fresh));
        // Either one stored key is removed, or a tableRef to a key never stored sits beside the value.
        const keys = Object.keys(table);
        const missing = keys[pick % (keys.length + 1)] ?? fresh;
        const input: TaggedValue = missing === fresh ? { t: "array", v: [tagged, { t: "tableRef", key: fresh }] } : tagged;
        const rest = Object.fromEntries(Object.entries(table).filter(([key]) => key !== missing));
        let thrown: unknown;
        try {
          decode(input, rest, NODE_CHECKS);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(DecodeError);
        expect((thrown as DecodeError).message).toContain(missing);
      }),
      { numRuns: 1000 },
    );
  });
});
