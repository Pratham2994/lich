// Deep_Equal (requirements glossary) for values built from Exact_Kinds, with one Node 24 quirk
// taken out.
import { isDeepStrictEqual, types } from "node:util";

// Node 24's `isDeepStrictEqual` reads `x[Symbol.toStringTag]` on each object and compares the two
// results with `!==` (`hasUnequalTag` and `slowHasUnequalTag` in lib/internal/util/comparisons.js).
// So two plain objects whose own `Symbol.toStringTag` holds equal but distinct objects, or NaN,
// are unequal on Node 24, and equal on Node 22, which compares only
// `Object.prototype.toString`. Deep_Equal compares own properties by value, and no copy (such as
// a decoded value) can keep the identity of an object it holds. The view below moves a non-string
// tag to a private symbol key with the same descriptor, so Node compares it like any other own
// property: deeply when it is enumerable, not at all when it is not, as Node 22 does. A string tag
// stays where it is, since Node 22 and Node 24 treat it alike.
const MOVED_TAG = Symbol("moved Symbol.toStringTag");

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as object | null;
  return !Array.isArray(value) && (proto === Object.prototype || proto === null);
}

// Copies the arrays, plain objects, Maps and Sets of `root`, keeping shared and circular
// structure. Other objects are leaves that hold no plain object, so the view shares them.
function tagView(root: unknown): unknown {
  const memo = new Map<object, object>();

  function copyProps(from: object, to: object): void {
    for (const key of Reflect.ownKeys(from)) {
      if (Array.isArray(from) && key === "length") continue;
      const desc = Object.getOwnPropertyDescriptor(from, key) as PropertyDescriptor;
      if ("value" in desc) desc.value = view(desc.value);
      const moved = key === Symbol.toStringTag && typeof desc.value !== "string";
      Object.defineProperty(to, moved ? MOVED_TAG : key, desc);
    }
  }

  function view(value: unknown): unknown {
    if (typeof value !== "object" || value === null) return value;
    const seen = memo.get(value);
    if (seen !== undefined) return seen;
    if (Array.isArray(value)) {
      const out = new Array<unknown>(value.length);
      memo.set(value, out);
      copyProps(value, out);
      return out;
    }
    if (isPlainObject(value)) {
      const out = Object.create(Object.getPrototypeOf(value) as object | null) as object;
      memo.set(value, out);
      copyProps(value, out);
      return out;
    }
    if (types.isMap(value)) {
      const out = new Map<unknown, unknown>();
      memo.set(value, out);
      for (const [key, item] of value) out.set(view(key), view(item));
      return out;
    }
    if (types.isSet(value)) {
      const out = new Set<unknown>();
      memo.set(value, out);
      for (const item of value) out.add(view(item));
      return out;
    }
    return value;
  }

  return view(root);
}

export function deepStrictEqualExact(a: unknown, b: unknown): boolean {
  return isDeepStrictEqual(tagView(a), tagView(b));
}
