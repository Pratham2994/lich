// Property tests for the tagged comparator (design, Correctness Properties).
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import type { SoulDocument } from "../src/soul.js";
import { behaviourIdsOf, encode, equalTagged, type TaggedValue, type TError } from "../src/tagged.js";
import { arbitraryExactValue, arbitrarySoul, arbitraryValue } from "./arbitraries.js";
import { deepStrictEqualExact } from "./deep-equal.js";

// The checker compares stored souls, so each value goes through JSON on the way.
function stored(value: unknown): TaggedValue {
  return JSON.parse(JSON.stringify(encode(value).value)) as TaggedValue;
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

// Node 22.23.5's `isDeepStrictEqual` throws on some inputs instead of answering:
// - a TypeError ("Cannot read properties of null") on some Sets that hold both `null` and a
//   null-prototype object, such as `new Set([0n, null, -1n])` against
//   `new Set([-1n, Object.create(null), 0n])`
// - a RangeError (stack overflow) on some Maps whose keys hold cycles, when it matches the
//   keys without regard to order
// Deep_Equal gives no answer there, so the run is skipped rather than guessed.
// `deepStrictEqualExact` takes out Node 24's identity check on `Symbol.toStringTag`.
function deepEqual(a: unknown, b: unknown): boolean {
  let result: boolean | undefined;
  try {
    result = deepStrictEqualExact(a, b);
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
  }
  fc.pre(result !== undefined);
  return result;
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as object | null;
  return !Array.isArray(value) && (proto === Object.prototype || proto === null);
}

// `length` is the one own key of an array that is not an item or an extra property.
const ownKeys = (value: object): PropertyKey[] =>
  Reflect.ownKeys(value).filter((key) => !(Array.isArray(value) && key === "length"));

// How `copyValue` changes a value. With every field at its default it makes an exact copy.
interface CopyPlan {
  // Rotates, and may reverse, the own keys of each array and object, so the copy defines them
  // in another order. Neither Deep_Equal nor `equalTagged` counts plain object key order.
  readonly shift: number;
  readonly flip: boolean;
  // Reverses the entries of every Map and Set.
  readonly reverse: boolean;
  // Puts an explicit `undefined` in the first hole of the first sparse array met.
  readonly fillHole: boolean;
  // Flips the enumerable flag of the first own property of the first plain object that has one,
  // so the copy differs from the original in that flag alone (14.18).
  readonly flipEnumerable: boolean;
  // Puts `value` in the primitive slot with this number, counted in copy order.
  readonly replace: { readonly slot: number; readonly value: unknown } | undefined;
}

const EXACT_COPY: CopyPlan = {
  shift: 0, flip: false, reverse: false, fillHole: false, flipEnumerable: false, replace: undefined,
};

type TypedArrayConstructor = new (buffer: ArrayBuffer, byteOffset: number, length: number) => ArrayBufferView;

// Copies a value built only from Exact_Kinds. A memo keeps shared and circular structure, so
// the copy shares objects exactly where the original does.
function copyValue(root: unknown, plan: CopyPlan): unknown {
  const memo = new Map<object, object>();
  let slots = 0;
  let objects = 0;
  let holeFilled = !plan.fillHole;
  let enumerableFlipped = !plan.flipEnumerable;

  function order(keys: PropertyKey[]): PropertyKey[] {
    if (keys.length === 0) return keys;
    const shift = (plan.shift + objects) % keys.length;
    const rotated = [...keys.slice(shift), ...keys.slice(0, shift)];
    return plan.flip ? rotated.reverse() : rotated;
  }

  function copyEntries(from: object, to: object): void {
    for (const key of order(ownKeys(from))) {
      const desc = Object.getOwnPropertyDescriptor(from, key);
      if (desc === undefined || !("value" in desc)) throw new Error("a value built from Exact_Kinds holds no accessor");
      let enumerable = desc.enumerable === true;
      if (!enumerableFlipped && isPlainObject(from)) {
        enumerable = !enumerable;
        enumerableFlipped = true;
      }
      Object.defineProperty(to, key, { value: copy(desc.value), enumerable, writable: true, configurable: true });
    }
  }

  function keep<T extends object>(original: object, out: T): T {
    memo.set(original, out);
    objects++;
    return out;
  }

  function copy(value: unknown): unknown {
    if (!isObject(value)) {
      const slot = slots++;
      return plan.replace?.slot === slot ? plan.replace.value : value;
    }
    const seen = memo.get(value);
    if (seen !== undefined) return seen;
    if (Array.isArray(value)) {
      const out = keep(value, new Array<unknown>(value.length));
      copyEntries(value, out);
      if (!holeFilled) {
        const hole = Array.from({ length: value.length }, (_, i) => i).find((i) => !Object.hasOwn(value, i));
        if (hole !== undefined) {
          out[hole] = undefined;
          holeFilled = true;
        }
      }
      return out;
    }
    if (isPlainObject(value)) {
      const out = keep(value, Object.create(Object.getPrototypeOf(value) as object | null) as object);
      copyEntries(value, out);
      return out;
    }
    if (types.isMap(value)) {
      const out = keep(value, new Map<unknown, unknown>());
      const entries = [...value];
      if (plan.reverse) entries.reverse();
      for (const [key, item] of entries) out.set(copy(key), copy(item));
      return out;
    }
    if (types.isSet(value)) {
      const out = keep(value, new Set<unknown>());
      const items = [...value];
      if (plan.reverse) items.reverse();
      for (const item of items) out.add(copy(item));
      return out;
    }
    if (types.isDate(value)) return keep(value, new Date(value.getTime()));
    if (types.isRegExp(value)) {
      const out = keep(value, new RegExp(value.source, value.flags));
      out.lastIndex = value.lastIndex;
      return out;
    }
    if (Buffer.isBuffer(value)) return keep(value, Buffer.from(value));
    if (types.isArrayBuffer(value)) return keep(value, value.slice(0));
    if (types.isDataView(value)) {
      return keep(value, new DataView(value.buffer.slice(0) as ArrayBuffer, value.byteOffset, value.byteLength));
    }
    if (types.isTypedArray(value)) {
      const make = (Object.getPrototypeOf(value) as { constructor: TypedArrayConstructor }).constructor;
      return keep(value, new make(value.buffer.slice(0) as ArrayBuffer, value.byteOffset, value.length));
    }
    throw new Error(`copyValue met a value outside the Exact_Kinds: ${Object.prototype.toString.call(value)}`);
  }

  return copy(root);
}

// True when the two values agree on the three things Requirement 14.10 counts on top of
// Deep_Equal: the order of Map and Set entries, shared structure, and own non-enumerable
// properties. It walks both values position by position, so a Map or Set entry pairs with the
// entry at the same index. Primitives, Dates, RegExps and binary data compare with Deep_Equal.
// Two paths reach one object in `x` exactly when they reach one object in `y` (O7).
function sameStructure(x: unknown, y: unknown): boolean {
  const forward = new Map<object, object>();
  const backward = new Map<object, object>();
  const stack: [unknown, unknown][] = [[x, y]];
  for (let pair = stack.pop(); pair !== undefined; pair = stack.pop()) {
    const [a, b] = pair;
    if (!isObject(a) || !isObject(b)) {
      if (!isDeepStrictEqual(a, b)) return false;
      continue;
    }
    // The design's `TDate` has no Reference_Id, so the format cannot record a Date that appears
    // twice as one object, and `equalTagged` cannot see it. Dates are left out of the identity check.
    if (!types.isDate(a) && !types.isDate(b)) {
      const seen = forward.get(a);
      if (seen !== undefined) {
        if (seen !== b) return false;
        continue;
      }
      if (backward.has(b)) return false;
      forward.set(a, b);
      backward.set(b, a);
    }
    if (types.isMap(a)) {
      if (!types.isMap(b) || a.size !== b.size) return false;
      const bEntries = [...b];
      [...a].forEach(([key, item], i) => {
        const [otherKey, otherItem] = bEntries[i] as [unknown, unknown];
        stack.push([key, otherKey], [item, otherItem]);
      });
    } else if (types.isSet(a)) {
      if (!types.isSet(b) || a.size !== b.size) return false;
      const bItems = [...b];
      [...a].forEach((item, i) => stack.push([item, bItems[i]]));
    } else if (Array.isArray(a) || isPlainObject(a)) {
      if (Array.isArray(a) !== Array.isArray(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
      // ownKeys leaves out an array's length, so [,] and [] would look alike; their lengths differ.
      if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
      const keys = ownKeys(a);
      if (keys.length !== ownKeys(b).length) return false;
      for (const key of keys) {
        const da = Object.getOwnPropertyDescriptor(a, key);
        const db = Object.getOwnPropertyDescriptor(b, key);
        if (da === undefined || db === undefined || da.enumerable !== db.enumerable) return false;
        stack.push([da.value, db.value]);
      }
    } else if (!isDeepStrictEqual(a, b)) {
      return false;
    }
  }
  return true;
}

// The number edge cases get their own share of replacements, so -0 meets 0 and NaN meets NaN.
const replacement: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(0, -0, NaN, Infinity, undefined, null, "", "\0", false, 0n),
  arbitraryExactValue,
);
const rarelyTrue = fc.integer({ min: 0, max: 4 }).map((n) => n === 0);

const copyPlan: fc.Arbitrary<CopyPlan> = fc.record({
  shift: fc.nat({ max: 7 }),
  flip: fc.boolean(),
  reverse: rarelyTrue,
  fillHole: rarelyTrue,
  flipEnumerable: rarelyTrue,
  replace: fc.option(fc.record({ slot: fc.nat({ max: 12 }), value: replacement }), { nil: undefined }),
});

interface Pair {
  readonly x: unknown;
  readonly y: unknown;
  readonly plan: CopyPlan | undefined;
}

// Two values drawn on their own are rarely equal, so most pairs are a value and a copy of it,
// changed or not by its plan.
const pairArb: fc.Arbitrary<Pair> = fc.oneof(
  { arbitrary: fc.tuple(arbitraryExactValue, arbitraryExactValue).map(([x, y]): Pair => ({ x, y, plan: undefined })), weight: 1 },
  { arbitrary: fc.tuple(arbitraryExactValue, copyPlan).map(([x, plan]): Pair => ({ x, y: copyValue(x, plan), plan })), weight: 3 },
);

const isExactCopy = (plan: CopyPlan): boolean =>
  !plan.reverse && !plan.fillHole && !plan.flipEnumerable && plan.replace === undefined;

// Feature: core-contracts, Property 15: Comparison agrees with Deep_Equal.
// Validates: Requirements 14.2, 14.3, 14.4, 14.7, 14.10, 14.11, 14.18
// For values built only from Exact_Kinds, `equalTagged` is true exactly when the values are
// Deep_Equal and do not differ in Map or Set order, shared structure or own non-enumerable
// properties. Deep_Equal already ignores plain object key order, NaN equals NaN, -0 differs from
// 0 and a hole differs from `undefined`, so 14.2, 14.3, 14.4 and 14.7 need no exception.
test("Property 15: comparison agrees with Deep_Equal", () => {
  let equal = 0;
  let unequal = 0;
  fc.assert(
    fc.property(pairArb, ({ x, y, plan }) => {
      const expected = deepEqual(x, y) && sameStructure(x, y);
      // An unchanged copy, keys reordered or not, must be equal, or the oracle or the copy is wrong.
      if (plan !== undefined && isExactCopy(plan)) expect(expected).toBe(true);
      expect(equalTagged(stored(x), stored(y))).toBe(expected);
      if (expected) equal++;
      else unequal++;
    }),
    { numRuns: 100 },
  );
  // Both outcomes must be common, or the property says little about one of them.
  expect(equal).toBeGreaterThan(10);
  expect(unequal).toBeGreaterThan(10);
});

// Feature: core-contracts, Property 15: Comparison agrees with Deep_Equal (Map and Set order).
// Validates: Requirements 14.7, 14.10
test("Property 15: values that differ only in Map or Set order compare as different", () => {
  fc.assert(
    fc.property(arbitraryExactValue, arbitraryExactValue, fc.boolean(), (u, v, asMap) => {
      fc.pre(!deepEqual(u, v));
      const x = asMap ? new Map([[u, v], [v, u]]) : new Set([u, v]);
      // 0 and -0 are one Map key and one Set item.
      fc.pre(x.size === 2);
      const reverse = { ...EXACT_COPY, reverse: true };
      const y = copyValue(x, reverse);
      // Reversing `y` again must give back `x` entry by entry, so `y` is `x` with only Map and
      // Set order changed. `deepEqual(x, y)` cannot show this: once cycles switch Node 22.23.5's
      // `isDeepStrictEqual` to its memo mode, it treats any two objects already on its stack as
      // equal, even when they were not paired. While it matches Set or Map entries, that false
      // match takes the wrong partner, so it answers false for some Sets and Maps whose items
      // hold cycles, such as `x` here.
      expect(sameStructure(x, copyValue(y, reverse))).toBe(true);
      expect(equalTagged(stored(x), stored(y))).toBe(false);
    }),
    { numRuns: 100 },
  );
});

// Feature: core-contracts, Property 15: Comparison agrees with Deep_Equal (shared structure).
// Validates: Requirements 14.10, 14.11
test("Property 15: values that differ only in shared structure compare as different", () => {
  fc.assert(
    fc.property(arbitraryExactValue, fc.boolean(), (a, flip) => {
      // A Date cannot be shared in the format; see `sameStructure`.
      fc.pre(isObject(a) && !types.isDate(a));
      const fresh = (): unknown => copyValue(a, EXACT_COPY);
      const b = fresh();
      const c = fresh();
      // One object twice against two copies, and two objects twice each against one object four
      // times. The second needs the pairing of shared objects to be one to one on both sides.
      const cases: [unknown[], unknown[]][] = [
        [[a, a], [fresh(), fresh()]],
        [[a, a, b, b], [c, c, c, c]],
      ];
      for (const [left, right] of cases) {
        const [x, y] = flip ? [right, left] : [left, right];
        expect(deepEqual(x, y)).toBe(true);
        expect(equalTagged(stored(x), stored(y))).toBe(false);
      }
      // The same sharing on both sides compares as equal.
      expect(equalTagged(stored([a, a]), stored([c, c]))).toBe(true);
    }),
    { numRuns: 100 },
  );
});

// Feature: core-contracts, Property 15: Comparison agrees with Deep_Equal (non-enumerable properties).
// Validates: Requirements 14.10, 14.18
test("Property 15: values that differ only in a non-enumerable property compare as different", () => {
  const hide = (target: object, value: unknown): void => {
    Object.defineProperty(target, "hidden", { value, enumerable: false, writable: true, configurable: true });
  };
  fc.assert(
    fc.property(arbitraryExactValue, arbitraryExactValue, arbitraryExactValue, fc.boolean(), (u, w, w2, drop) => {
      const x = { value: u };
      hide(x, w);
      const y = { value: copyValue(u, EXACT_COPY) };
      if (!drop) {
        fc.pre(!deepEqual(w, w2));
        hide(y, w2);
      }
      expect(deepEqual(x, y)).toBe(true);
      expect(equalTagged(stored(x), stored(y))).toBe(false);
    }),
    { numRuns: 100 },
  );
});

const ID_POOL = ["inst-0", "inst-1", "inst-2"] as const;

// Gives the objects of one value Instance_Ids from a small pool, in the order `encode` meets
// them. A different `offset` gives the same value other ids, and some objects none, so the two
// sides of a pair can disagree on which parts carry a Behaviour_Id.
function storedWithIds(value: unknown, offset: number): TaggedValue {
  let next = 0;
  const instanceIdFor = (): string | undefined => {
    const slot = (next++ + offset) % (ID_POOL.length + 1);
    return ID_POOL[slot];
  };
  return JSON.parse(JSON.stringify(encode(value, { instanceIdFor }).value)) as TaggedValue;
}

function hasMarker(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasMarker);
  if (!isObject(node)) return false;
  const kind = (node as { t?: unknown }).t;
  if (kind === "unsupported" || kind === "redacted") return true;
  return Object.values(node).some(hasMarker);
}

// Every Kind a live value can have, less the values whose encoding holds a marker.
const unmarkedValue = arbitraryValue.filter((value) => !hasMarker(storedWithIds(value, 0)));

// Feature: core-contracts, Property 16: Comparison is symmetric and reflexive.
// Validates: Requirements 14.9
// For all Tagged_Values `a` and `b` with no Unsupported_Marker and no Redacted_Marker, and for any
// Behaviour_Ids, `equalTagged(a, b)` equals `equalTagged(b, a)`, and `equalTagged(a, a)` is true.
test("Property 16: comparison is symmetric and reflexive", () => {
  let equal = 0;
  let unequal = 0;
  let changedByIds = 0;
  // Most pairs are one value encoded twice, so equal pairs are common.
  const pair = fc.oneof(
    { arbitrary: fc.tuple(unmarkedValue, unmarkedValue), weight: 1 },
    { arbitrary: unmarkedValue.map((value) => [value, value] as const), weight: 3 },
  );
  const behaviourIds = fc.subarray([...ID_POOL]).map((ids) => new Set(ids));
  fc.assert(
    fc.property(pair, fc.nat({ max: 7 }), fc.nat({ max: 7 }), behaviourIds, ([u, v], offsetA, offsetB, ids) => {
      const a = storedWithIds(u, offsetA);
      const b = storedWithIds(v, offsetB);
      const options = { behaviourIds: ids };
      const forward = equalTagged(a, b, options);
      expect(equalTagged(b, a, options)).toBe(forward);
      expect(equalTagged(a, a, options)).toBe(true);
      expect(equalTagged(b, b, options)).toBe(true);
      if (forward) equal++;
      else unequal++;
      if (forward !== equalTagged(a, b)) changedByIds++;
    }),
    { numRuns: 100 },
  );
  // Both outcomes must be common, or symmetry is only checked for one of them.
  expect(equal).toBeGreaterThan(10);
  expect(unequal).toBeGreaterThan(10);
  // The Behaviour_Ids must change some answers, or the skip path is never exercised.
  expect(changedByIds).toBeGreaterThan(1);
});

// `redacted` comes from the soul format, not from a live value, so markers are also written in.
const markerArb: fc.Arbitrary<TaggedValue> = fc.oneof(
  fc.string().map((v): TaggedValue => ({ t: "unsupported", v })),
  fc.record({ typeName: fc.string(), reason: fc.string() }).map((r): TaggedValue => ({ t: "redacted", ...r })),
);

const PRIMITIVE_KINDS: ReadonlySet<unknown> = new Set(["undefined", "null", "boolean", "number", "bigint", "string"]);

// Puts `marker` in place of the primitive node with number `slot`, counted in tree order. Object
// and Map keys are left alone, so the value stays well formed. With no primitive node, the value
// is wrapped in an array after the marker.
function withMarker(root: TaggedValue, slot: number, marker: TaggedValue): TaggedValue {
  const copy = JSON.parse(JSON.stringify(root)) as TaggedValue;
  const slots: { parent: Record<string, unknown> | unknown[]; at: string | number }[] = [];
  const visit = (parent: Record<string, unknown> | unknown[], at: string | number): void => {
    const node = (parent as Record<string | number, unknown>)[at];
    if (!isObject(node)) return;
    if (PRIMITIVE_KINDS.has((node as { t?: unknown }).t)) {
      slots.push({ parent, at });
      return;
    }
    if (Array.isArray(node)) node.forEach((_, i) => visit(node, i));
    else for (const key of Object.keys(node)) if (key !== "key") visit(node as Record<string, unknown>, key);
  };
  const holder = { root: copy };
  visit(holder, "root");
  const chosen = slots[slot % Math.max(slots.length, 1)];
  if (chosen === undefined) return { t: "array", v: [marker, copy] };
  (chosen.parent as Record<string | number, unknown>)[chosen.at] = marker;
  return holder.root;
}

const carriedId = (node: object): string | undefined => {
  const id = (node as { instanceId?: unknown }).instanceId;
  return typeof id === "string" ? id : undefined;
};

// True when some part of the value carries one of the Behaviour_Ids.
function namesAny(node: unknown, ids: ReadonlySet<string>): boolean {
  if (!isObject(node)) return false;
  const id = carriedId(node);
  if (id !== undefined && ids.has(id)) return true;
  return Object.values(node).some((child) => namesAny(child, ids));
}

// True when a marker sits where no part could be skipped (14.13). A part is skipped when either
// side names it, and only when both sides carry an Instance_Id there. So a part counts as a
// possible skip when it carries a Behaviour_Id, or carries any Instance_Id while the other value
// names some part. This leaves out some markers that are compared, never one that is skipped.
function exposedMarker(node: unknown, ids: ReadonlySet<string>, otherNames: boolean): boolean {
  if (Array.isArray(node)) return node.some((child) => exposedMarker(child, ids, otherNames));
  if (!isObject(node)) return false;
  const kind = (node as { t?: unknown }).t;
  if (kind === "unsupported" || kind === "redacted") return true;
  const id = carriedId(node);
  if (id !== undefined && (ids.has(id) || otherNames)) return false;
  return Object.values(node).some((child) => exposedMarker(child, ids, otherNames));
}

// Feature: core-contracts, Property 17: Markers never compare equal.
// Validates: Requirements 14.8
// For all pairs of Tagged_Values where either is or contains an Unsupported_Marker or a
// Redacted_Marker, outside a part skipped by Behaviour_Ids, `equalTagged` returns false.
test("Property 17: markers never compare equal", () => {
  let checked = 0;
  let checkedWithIds = 0;
  let sameValue = 0;
  const marked = fc.record({
    value: arbitraryValue,
    offset: fc.nat({ max: 7 }),
    // Some values already hold an Unsupported_Marker. The rest, and some of those, get one written in.
    inject: fc.boolean(),
    slot: fc.nat({ max: 20 }),
    marker: markerArb,
  });
  // The other side is the same Tagged_Value, the same value with other Instance_Ids and the same
  // marker, or an unrelated value with or without a marker.
  const other = fc.oneof(
    { arbitrary: fc.constant("same" as const), weight: 1 },
    { arbitrary: fc.record({ offset: fc.nat({ max: 7 }) }), weight: 2 },
    { arbitrary: fc.record({ value: arbitraryValue, offset: fc.nat({ max: 7 }), mark: fc.boolean() }), weight: 1 },
  );
  const behaviourIds = fc.subarray([...ID_POOL]).map((ids) => new Set(ids));
  fc.assert(
    fc.property(marked, other, behaviourIds, fc.boolean(), (m, o, ids, swap) => {
      const plain = storedWithIds(m.value, m.offset);
      const mark = (t: TaggedValue): TaggedValue =>
        m.inject || !hasMarker(t) ? withMarker(t, m.slot, m.marker) : t;
      const a = mark(plain);
      expect(hasMarker(a)).toBe(true);
      let b: TaggedValue;
      if (o === "same") b = a;
      else if ("value" in o) {
        const t = storedWithIds(o.value, o.offset);
        b = o.mark ? withMarker(t, m.slot, m.marker) : t;
      } else b = mark(storedWithIds(m.value, o.offset));
      const [x, y] = swap ? [b, a] : [a, b];
      // With no Behaviour_Ids nothing is skipped, so any marker makes the result false.
      expect(equalTagged(x, y)).toBe(false);
      checked++;
      const exposed = exposedMarker(a, ids, namesAny(b, ids)) || exposedMarker(b, ids, namesAny(a, ids));
      if (exposed) {
        expect(equalTagged(x, y, { behaviourIds: ids })).toBe(false);
        if (ids.size > 0) checkedWithIds++;
      }
      if (o !== "same" && !("value" in o)) sameValue++;
    }),
    { numRuns: 100 },
  );
  expect(checked).toBe(100);
  // Behaviour_Ids must be in play for many checked pairs, or the skip boundary is never tested.
  expect(checkedWithIds).toBeGreaterThan(10);
  expect(sameValue).toBeGreaterThan(10);
});

class SampleError extends Error {}

// Each constructor has its own name, so two errors built with different ones differ in name.
const ERROR_TYPES = [
  Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError, SampleError, AggregateError,
] as const;

// A field that may be absent. The wrapper keeps "present and `undefined`" apart from "absent".
type Field = { readonly v: unknown } | undefined;

interface ErrorSpec {
  readonly type: number;
  readonly message: string;
  readonly code: Field;
  readonly cause: Field;
  readonly errors: { readonly v: unknown[] } | undefined;
  readonly detail: Field;
}

const fieldArb: fc.Arbitrary<Field> = fc.option(arbitraryExactValue.map((v) => ({ v })), { nil: undefined });
const errorsArb = fc.option(fc.array(arbitraryExactValue, { maxLength: 3 }).map((v) => ({ v })), { nil: undefined });
const errorSpecArb: fc.Arbitrary<ErrorSpec> = fc.record({
  type: fc.nat({ max: ERROR_TYPES.length - 1 }),
  message: fc.string({ maxLength: 8 }),
  code: fieldArb,
  cause: fieldArb,
  errors: errorsArb,
  detail: fieldArb,
});

const defineData = (target: object, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
};

// Builds a fresh error from the spec. Each field value is copied, so two errors from one spec
// share no objects. A string `stack` replaces the engine's own; `undefined` keeps the engine's.
function makeError(spec: ErrorSpec, stack: string | undefined): Error {
  const fresh = (field: { readonly v: unknown }): unknown => copyValue(field.v, EXACT_COPY);
  const options = spec.cause === undefined ? undefined : { cause: fresh(spec.cause) };
  const type = ERROR_TYPES[spec.type] as (typeof ERROR_TYPES)[number];
  let error: Error;
  if (type === AggregateError) {
    error = new AggregateError(spec.errors === undefined ? [] : (fresh(spec.errors) as unknown[]), spec.message, options);
  } else {
    // AggregateError is handled above. Every other entry takes a message and options.
    const make = type as new (message: string, options?: ErrorOptions) => Error;
    error = new make(spec.message, options);
    if (spec.errors !== undefined) defineData(error, "errors", fresh(spec.errors));
  }
  if (spec.code !== undefined) defineData(error, "code", fresh(spec.code));
  if (spec.detail !== undefined) defineData(error, "detail", fresh(spec.detail));
  if (stack !== undefined) {
    Object.defineProperty(error, "stack", { value: stack, enumerable: false, writable: true, configurable: true });
  }
  return error;
}

// An AggregateError always has an `errors` list, so an absent one counts as empty there.
const errorsOf = (spec: ErrorSpec): Field =>
  ERROR_TYPES[spec.type] === AggregateError ? { v: spec.errors?.v ?? [] } : spec.errors;

const fieldsDiffer = (a: Field, b: Field): boolean =>
  a === undefined || b === undefined ? a !== b : !deepEqual(a.v, b.v);

const stackPair = fc
  .tuple(fc.string({ maxLength: 40 }), fc.option(fc.string({ maxLength: 40 }), { nil: undefined }))
  .filter(([a, b]) => a !== b);

// Feature: core-contracts, Property 18: Errors compare without the stack.
// Validates: Requirements 14.5
// For all errors that differ only in their `stack`, their encodings compare as equal.
test("Property 18: errors that differ only in the stack compare as equal", () => {
  fc.assert(
    fc.property(errorSpecArb, stackPair, (spec, [stackX, stackY]) => {
      const x = stored(makeError(spec, stackX)) as TError;
      const y = stored(makeError(spec, stackY)) as TError;
      // The stack must reach the encoding, or the property would not test that it is ignored.
      expect(x.stack).toBe(stackX);
      expect(y.stack).not.toBe(stackX);
      expect(equalTagged(x, y)).toBe(true);
      expect(equalTagged(y, x)).toBe(true);
    }),
    { numRuns: 100 },
  );
});

type ErrorField = "name" | "message" | "code" | "cause" | "errors" | "detail";
const ERROR_FIELDS: readonly ErrorField[] = ["name", "message", "code", "cause", "errors", "detail"];

// Feature: core-contracts, Property 18: Errors compare without the stack.
// Validates: Requirements 14.5
// Errors that differ in constructor name, `message`, `code`, `cause`, the `errors` list or any
// other own data field compare as different. The stacks differ too, so an equal stack cannot
// hide a compared field.
test("Property 18: errors that differ in a compared field compare as different", () => {
  const counts = new Map<ErrorField, number>();
  const change = fc.record({
    field: fc.constantFrom(...ERROR_FIELDS),
    type: fc.nat({ max: ERROR_TYPES.length - 1 }),
    message: fc.string({ maxLength: 8 }),
    value: fieldArb,
    errors: errorsArb,
  });
  fc.assert(
    fc.property(errorSpecArb, change, stackPair, (spec, c, [stackX, stackY]) => {
      let other: ErrorSpec;
      switch (c.field) {
        case "name": other = { ...spec, type: c.type }; break;
        case "message": other = { ...spec, message: c.message }; break;
        case "code": other = { ...spec, code: c.value }; break;
        case "cause": other = { ...spec, cause: c.value }; break;
        case "errors": other = { ...spec, errors: c.errors }; break;
        case "detail": other = { ...spec, detail: c.value }; break;
      }
      const differs: Record<ErrorField, boolean> = {
        name: spec.type !== other.type,
        message: spec.message !== other.message,
        code: fieldsDiffer(spec.code, other.code),
        cause: fieldsDiffer(spec.cause, other.cause),
        errors: fieldsDiffer(errorsOf(spec), errorsOf(other)),
        detail: fieldsDiffer(spec.detail, other.detail),
      };
      fc.pre(differs[c.field]);
      const x = stored(makeError(spec, stackX));
      const y = stored(makeError(other, stackY));
      expect(equalTagged(x, y)).toBe(false);
      expect(equalTagged(y, x)).toBe(false);
      counts.set(c.field, (counts.get(c.field) ?? 0) + 1);
    }),
    { numRuns: 100 },
  );
  // Each compared field must be changed often, or the property says little about it.
  for (const field of ERROR_FIELDS) expect(counts.get(field) ?? 0).toBeGreaterThan(5);
});

// Two live values of one Kind that can carry an Instance_Id. The content comes from every Kind,
// markers included, so a skipped part can hold anything.
const subtreeKinds = fc.constantFrom("array", "object", "map", "set", "error");
const contentArb = fc.array(arbitraryValue, { maxLength: 3 });
function subtreeOf(kind: string, content: unknown[]): object {
  switch (kind) {
    case "array": return [...content];
    case "object": return Object.fromEntries(content.map((v, i) => [`k${i}`, v]));
    case "map": return new Map(content.map((v, i) => [i, v]));
    case "set": return new Set(content);
    default: return new Error(String(content.length), { cause: content[0] });
  }
}

// Feature: core-contracts, Property 19: Behaviour ids skip content.
// Validates: Requirements 14.6, 14.13
// For all pairs of Tagged_Values that are equal outside a subtree carrying an Instance_Id,
// `equalTagged` with that Instance_Id in the Behaviour_Ids returns true, and without it returns
// false when the subtree differs, provided both parts have the same Kind and both carry an
// Instance_Id.
test("Property 19: behaviour ids skip content", () => {
  let differing = 0;
  let skippedMarker = 0;
  let otherIdsInPlay = 0;
  const shape = fc.record({
    context: fc.array(unmarkedValue, { maxLength: 4 }),
    at: fc.nat({ max: 4 }),
    wrap: fc.option(fc.string({ maxLength: 4 }), { nil: undefined }),
    kind: subtreeKinds,
    left: contentArb,
    right: contentArb,
    // The subtree's Instance_Id may differ between the two sides; both still carry one.
    leftId: fc.constantFrom(...ID_POOL),
    rightId: fc.constantFrom(...ID_POOL),
    // Behaviour_Ids beside the subtree's own, which may skip identical parts of the context.
    extra: fc.subarray([...ID_POOL]),
  });
  fc.assert(
    fc.property(shape, (s) => {
      // The context objects get the same Instance_Ids on both sides, from a small pool.
      const contextIds = new WeakMap<object, string | undefined>();
      let next = 0;
      encode(s.context, {
        instanceIdFor: (obj) => {
          const id = ID_POOL[next++ % (ID_POOL.length + 1)];
          contextIds.set(obj, id);
          return id;
        },
      });
      // Callback_Ids are fixed per function, as the recorder gives them. Numbered in reach order,
      // a function in the subtree would renumber those in the context, so the values would no
      // longer be equal outside the subtree.
      const callbackIds = new WeakMap<object, string>();
      const callbackIdFor = (fn: object): string => {
        const id = callbackIds.get(fn) ?? `fn-${String(next++)}`;
        callbackIds.set(fn, id);
        return id;
      };
      const build = (sub: object, subId: string): TaggedValue => {
        const items = [...s.context];
        items.splice(Math.min(s.at, items.length), 0, sub);
        const live = s.wrap === undefined ? items : { [s.wrap]: items };
        const instanceIdFor = (obj: object): string | undefined => (obj === sub ? subId : contextIds.get(obj));
        return JSON.parse(JSON.stringify(encode(live, { instanceIdFor, callbackIdFor }).value)) as TaggedValue;
      };
      const leftSub = subtreeOf(s.kind, s.left);
      const rightSub = subtreeOf(s.kind, s.right);
      const a = build(leftSub, s.leftId);
      const b = build(rightSub, s.rightId);
      // Naming the Instance_Id of either side is enough to skip the pair.
      const named = new Set([...s.extra, s.leftId]);
      expect(equalTagged(a, b, { behaviourIds: named })).toBe(true);
      expect(equalTagged(b, a, { behaviourIds: named })).toBe(true);
      // Without the subtree's ids, the subtree is compared, so a differing subtree gives false.
      const without = new Set(s.extra.filter((id) => id !== s.leftId && id !== s.rightId));
      const subtreeDiffers = !equalTagged(stored(leftSub), stored(rightSub));
      if (subtreeDiffers) {
        expect(equalTagged(a, b, { behaviourIds: without })).toBe(false);
        expect(equalTagged(a, b)).toBe(false);
        differing++;
        if (hasMarker(a) || hasMarker(b)) skippedMarker++;
        if (without.size > 0 && s.context.length > 0) otherIdsInPlay++;
      }
    }),
    { numRuns: 100 },
  );
  // Most subtrees must differ, or a true result could come from equal content, not the skip.
  expect(differing).toBeGreaterThan(50);
  // A marker inside a skipped part must be left uncompared (14.13) in many cases.
  expect(skippedMarker).toBeGreaterThan(5);
  // Other Behaviour_Ids must be in play often, so the result does not hinge on an empty set.
  expect(otherIdsInPlay).toBeGreaterThan(5);
});

// The Kinds that can carry an Instance_Id (Requirement 8.5), listed here so the oracle below does
// not share the helper's own list.
const ORACLE_ID_KINDS = ["array", "object", "regexp", "error", "map", "set", "binary", "function", "promise", "iterator", "class"];

// The expected Behaviour_Ids, worked out apart from `behaviourIdsOf`: a recursive walk over the
// stored JSON that collects every carried Instance_Id, then keeps those a later call targets.
// With `resolveTable` false a tableRef is not followed, which shows which ids only the table gives.
function expectedBehaviourIds(soul: SoulDocument, position: number, resolveTable = true): Set<string> {
  const later = new Set(soul.calls.slice(position + 1).map((c) => c.instanceId));
  return new Set([...carriedIds(soul, position, resolveTable)].filter((id) => later.has(id)));
}

function carriedIds(soul: SoulDocument, position: number, resolveTable = true): Set<string> {
  const json = JSON.parse(JSON.stringify(soul)) as {
    calls: { result?: unknown }[];
    valueTable?: Record<string, unknown>;
  };
  const call = json.calls[position];
  if (call?.result === undefined) return new Set();
  const carried = new Set<string>();
  const followed = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    const fields = node as Record<string, unknown>;
    if (fields.t === "tableRef") {
      const key = fields.key;
      if (resolveTable && typeof key === "string" && !followed.has(key)) {
        followed.add(key);
        visit(json.valueTable?.[key]);
      }
      return;
    }
    const id = fields.instanceId;
    if (typeof fields.t === "string" && ORACLE_ID_KINDS.includes(fields.t) && typeof id === "string" && id !== "") {
      carried.add(id);
    }
    for (const child of Object.values(fields)) visit(child);
  };
  visit(call.result);
  return carried;
}

// An extra part added to one call's result. `tableDepth` is how many tableRefs stand in front of
// it. A decoy holds the id only as a string under the key "instanceId", so it carries nothing.
const plantArb = fc.record({
  // Early calls and inst-0 are favoured, as a later call then targets the id more often.
  at: fc.oneof(fc.nat({ max: 1 }), fc.nat()),
  id: fc.oneof(fc.constant("inst-0"), fc.constantFrom("inst-1", "inst-2", "inst-3", "ghost")),
  tableDepth: fc.nat({ max: 2 }),
  decoy: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
  // Moves the call's existing result into the Value_Table, so the ids it carries sit behind a tableRef.
  moveResult: fc.boolean(),
});
type Plant = typeof plantArb extends fc.Arbitrary<infer P> ? P : never;

function plantInto(soul: SoulDocument, plants: readonly Plant[]): SoulDocument {
  const copy = structuredClone(soul);
  const table: Record<string, TaggedValue> = { ...copy.valueTable };
  for (const plant of plants) {
    const call = copy.calls[plant.at % copy.calls.length];
    if (call?.result === undefined) continue;
    const intoTable = (value: TaggedValue): TaggedValue => {
      const key = createHash("sha256").update(JSON.stringify(value)).digest("hex");
      table[key] = value;
      return { t: "tableRef", key };
    };
    if (plant.moveResult) call.result = intoTable(call.result);
    const live = plant.decoy ? { instanceId: plant.id } : { size: plant.at };
    let part = encode(live, { instanceIdFor: (obj) => (obj === live ? plant.id : undefined) }).value;
    for (let level = 0; level < plant.tableDepth; level++) part = intoTable(part);
    call.result = { t: "array", v: [call.result, part] };
  }
  return { ...copy, valueTable: table };
}

// Feature: core-contracts, Property 20: Behaviour ids helper is exact.
// Validates: Requirements 14.15
// For all Soul_Documents and Call_Positions, `behaviourIdsOf` returns exactly the Instance_Ids
// that the result of that call carries and that a later call targets.
test("Property 20: behaviour ids helper is exact", () => {
  let nonEmpty = 0;
  let fromTable = 0;
  let noResult = 0;
  let carriedNotTargeted = 0;
  fc.assert(
    fc.property(arbitrarySoul, fc.array(plantArb, { maxLength: 4 }), (base, plants) => {
      const soul = plantInto(base, plants);
      const count = soul.calls.length;
      for (let position = 0; position < count; position++) {
        const actual = behaviourIdsOf(soul, position);
        const expected = expectedBehaviourIds(soul, position);
        expect([...actual].sort()).toEqual([...expected].sort());
        if (soul.calls[position]?.result === undefined) noResult++;
        if (expected.size > 0) nonEmpty++;
        const direct = expectedBehaviourIds(soul, position, false);
        if ([...expected].some((id) => !direct.has(id))) fromTable++;
        // A carried id that no later call targets, such as "ghost", must be left out.
        if (carriedIds(soul, position).size > expected.size) carriedNotTargeted++;
      }
      for (const bad of [-1, count, count + 1, 0.5, Number.NaN]) {
        expect(() => behaviourIdsOf(soul, bad)).toThrow(RangeError);
      }
    }),
    { numRuns: 300 },
  );
  // The property must reach non-empty results, ids found only through the Value_Table, calls with
  // no result and carried ids no later call targets, or it says little about each.
  expect(nonEmpty).toBeGreaterThan(50);
  expect(fromTable).toBeGreaterThan(10);
  expect(noResult).toBeGreaterThan(10);
  expect(carriedNotTargeted).toBeGreaterThan(10);
});
