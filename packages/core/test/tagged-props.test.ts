// Property tests for the tagged codec (design, Correctness Properties).
import { isDeepStrictEqual } from "node:util";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { completePending, decode, encode, type PendingHandle, type TaggedValue } from "../src/tagged.js";
import { arbitraryExactValue, arbitrarySymbol } from "./arbitraries.js";

// The decoder reads stored JSON, so each value goes through JSON on the way.
function throughJson(value: unknown): TaggedValue {
  return JSON.parse(JSON.stringify(encode(value).value)) as TaggedValue;
}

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
    const tagged = encode(c.value).value;
    if (c.state === "fulfilled") completePending(handle, { kind: "fulfilled", value: tagged, at: 1 });
    if (c.state === "rejected") completePending(handle, { kind: "rejected", reason: tagged, at: 1 });
    return;
  }
  c.yields.forEach((item, i) => { completePending(handle, { kind: "yield", value: encode(item).value, at: i + 1 }); });
  const at = c.yields.length + 1;
  if (c.end === "early" || (c.end === "return" && !c.hasEndValue)) completePending(handle, { kind: "end", end: c.end, at });
  else if (c.end !== "unfinished") completePending(handle, { kind: "end", end: c.end, value: encode(c.endValue).value, at });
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

function expectOutcome(actual: Outcome, expected: Outcome): void {
  expect(actual.status).toBe(expected.status);
  if (actual.status !== "pending" && expected.status !== "pending") {
    expect(isDeepStrictEqual(actual.value, expected.value)).toBe(true);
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
        const result = encode(liveValue(c));
        expect(result.pending).toHaveLength(1);
        settle(result.pending[0] as PendingHandle, c);
        // The decoder reads stored JSON, so the completed value goes through JSON on the way.
        const standIn = decode(JSON.parse(JSON.stringify(result.value)) as TaggedValue);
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
      const result = encode(value);
      expect(log).toEqual([]);
      // 11.1 and 11.5: each marker sits in its place, and every other part, a revoked Proxy's siblings included (11.2), is still encoded.
      expect(result.value).toStrictEqual(expected);
      expect(result.pending).toEqual([]);
    }),
    { numRuns: 500 },
  );
});
