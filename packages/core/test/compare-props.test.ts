// Property tests for the tagged comparator (design, Correctness Properties).
import { isDeepStrictEqual, types } from "node:util";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { encode, equalTagged, type TaggedValue } from "../src/tagged.js";
import { arbitraryExactValue } from "./arbitraries.js";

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
function deepEqual(a: unknown, b: unknown): boolean {
  let result: boolean | undefined;
  try {
    result = isDeepStrictEqual(a, b);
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
    { numRuns: 1000 },
  );
  // Both outcomes must be common, or the property says little about one of them.
  expect(equal).toBeGreaterThan(100);
  expect(unequal).toBeGreaterThan(100);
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
      const y = copyValue(x, { ...EXACT_COPY, reverse: true });
      expect(deepEqual(x, y)).toBe(true);
      expect(equalTagged(stored(x), stored(y))).toBe(false);
    }),
    { numRuns: 1000 },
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
    { numRuns: 1000 },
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
    { numRuns: 1000 },
  );
});
