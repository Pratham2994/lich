// Named examples and Property 12 for the Depth_Limit (Requirements 11.3 and 11.4), and crafted
// examples for safe decoding (Requirement 12, checked as Requirement 27.9 asks).
import { readFileSync } from "node:fs";
import { types } from "node:util";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  decode, DecodeError, DEPTH_LIMIT, encode, type TaggedValue, type TObjectEntry, type ValueTable, type WithIds,
} from "../src/tagged.js";
import { arbitraryValue } from "./arbitraries.js";

const TOO_DEEP: TaggedValue = { t: "unsupported", v: "depth-limit" };

// `levels` arrays, one inside the next, around a string. The innermost array sits at depth
// `levels - 1`, so `nestArrays(limit + 1)` is nested exactly to the limit.
function nestArrays(levels: number): unknown {
  let value: unknown = "leaf";
  for (let i = 0; i < levels; i++) value = [value];
  return value;
}

// The same shape written directly as a Tagged_Value, as a crafted file could hold it.
function nestTaggedArrays(levels: number): TaggedValue {
  let node: TaggedValue = { t: "string", v: "leaf" };
  for (let i = 0; i < levels; i++) node = { t: "array", v: [node] };
  return node;
}

// Follows the first item down without recursion, so the check itself cannot overflow.
function taggedChain(node: TaggedValue): { arrays: number; end: TaggedValue } {
  let arrays = 0;
  let at = node;
  while (at.t === "array") {
    arrays += 1;
    at = at.v[0] as TaggedValue;
  }
  return { arrays, end: at };
}

function valueChain(value: unknown): { arrays: number; end: unknown } {
  let arrays = 0;
  let at = value;
  while (Array.isArray(at)) {
    arrays += 1;
    at = (at as unknown[])[0];
  }
  return { arrays, end: at };
}

describe("the Depth_Limit", () => {
  test("a value nested to the limit encodes in full and decodes back", () => {
    const { value } = encode(nestArrays(DEPTH_LIMIT + 1));
    expect(taggedChain(value)).toEqual({ arrays: DEPTH_LIMIT + 1, end: { t: "string", v: "leaf" } });
    expect(valueChain(decode(value))).toEqual({ arrays: DEPTH_LIMIT + 1, end: "leaf" });
  });

  test("the first object below the limit becomes an Unsupported_Marker", () => {
    const { value } = encode(nestArrays(DEPTH_LIMIT + 2));
    expect(taggedChain(value)).toEqual({ arrays: DEPTH_LIMIT + 1, end: TOO_DEEP });
  });

  test("a value nested 100,000 levels deep encodes and decodes without a stack overflow", () => {
    const { value } = encode(nestArrays(100_000));
    expect(taggedChain(value)).toEqual({ arrays: DEPTH_LIMIT + 1, end: TOO_DEEP });
    const decoded = valueChain(decode(value));
    expect(decoded.arrays).toBe(DEPTH_LIMIT + 1);
    expect(decoded.end).toEqual({ unsupported: "depth-limit" });
  });

  test("a crafted Tagged_Value 100,000 levels deep decodes without a stack overflow", () => {
    const decoded = decode(nestTaggedArrays(100_000));
    expect(valueChain(decoded)).toEqual({ arrays: 100_000, end: "leaf" });
    // Encoding the decoded value again stops at the limit.
    expect(taggedChain(encode(decoded).value)).toEqual({ arrays: DEPTH_LIMIT + 1, end: TOO_DEEP });
  });

  test("a crafted marker with a 100,000-level extra field decodes and re-encodes", () => {
    type WithExtra = TaggedValue & { extra: TaggedValue };
    const marker: WithExtra = { t: "unsupported", v: "WeakMap", extra: nestTaggedArrays(100_000) };
    const again = encode(decode(marker)).value as WithExtra;
    // Compared by identity alone: the matchers would walk the deep trees with recursion.
    expect(again.extra === marker.extra).toBe(false);
    expect(taggedChain(again.extra)).toEqual({ arrays: 100_000, end: { t: "string", v: "leaf" } });
  });

  test("options.depthLimit sets the limit, and primitives and functions below it are kept", () => {
    const fn = function named(): void {};
    const { value } = encode([1, [2], { a: 3 }, fn], { depthLimit: 0 });
    expect(value).toEqual({
      t: "array",
      v: [{ t: "number", v: 1 }, TOO_DEEP, TOO_DEEP, { t: "function", callbackId: "cb0", name: "named", length: 0 }],
    });
  });

  test("an object at the limit keeps its keys", () => {
    const { value } = encode({ a: { b: {} } }, { depthLimit: 1 });
    expect(value).toEqual({
      t: "object",
      proto: "object",
      v: [
        {
          key: { t: "string", v: "a" },
          value: { t: "object", proto: "object", v: [{ key: { t: "string", v: "b" }, value: TOO_DEEP }] },
        },
      ],
    });
  });

  test.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "3"])(
    "a depthLimit of %s throws a TypeError",
    (depthLimit) => {
      expect(() => encode([], { depthLimit: depthLimit as number })).toThrow(TypeError);
    },
  );
});

// Property 12. Each value is a spine of containers, one inside the next, so the container at
// index i sits at depth i. Each level also holds a few leaves at depth i + 1: primitives, a
// function, a Date, an empty object or a link back to the root, which encodes as a ref.

type SpineKind = "array" | "object" | "map-value" | "map-key" | "set" | "error-cause" | "class-field";
type LeafKind = "string" | "number" | "function" | "date" | "empty-object" | "root";
interface Level { readonly kind: SpineKind; readonly extras: readonly LeafKind[] }
interface Plan { readonly levels: readonly Level[]; readonly bottom: LeafKind }

const SPINE_KINDS: readonly SpineKind[] = ["array", "object", "map-value", "map-key", "set", "error-cause", "class-field"];
const LEAF_KINDS: readonly LeafKind[] = ["string", "number", "function", "date", "empty-object", "root"];

const levelArb: fc.Arbitrary<Level> = fc.record({
  kind: fc.constantFrom(...SPINE_KINDS),
  extras: fc.array(fc.constantFrom(...LEAF_KINDS), { maxLength: 2 }),
});

// The innermost container sits at depth `levels - 1`, so `limit + 1` levels is nested exactly
// to the limit. The draws stay a few levels either side of that, with a few far beyond it.
function planArb(limit: number): fc.Arbitrary<Plan> {
  const levels = fc.oneof(
    { arbitrary: fc.integer({ min: Math.max(1, limit - 2), max: limit + 4 }), weight: 9 },
    { arbitrary: fc.constant(limit + 40), weight: 1 },
  );
  return levels.chain((n) =>
    fc.record({
      levels: fc.array(levelArb, { minLength: n, maxLength: n }),
      bottom: fc.constantFrom(...LEAF_KINDS),
    }),
  );
}

class Box {}

function makeContainer(kind: SpineKind): object {
  switch (kind) {
    case "array": return [];
    case "object": return {};
    case "map-value":
    case "map-key": return new Map();
    case "set": return new Set();
    case "error-cause": return new Error("level");
    case "class-field": return new Box();
  }
}

function makeLeaf(kind: LeafKind, root: object): unknown {
  switch (kind) {
    case "string": return "leaf";
    case "number": return 7;
    case "function": return function named(): void {};
    case "date": return new Date(0);
    case "empty-object": return {};
    case "root": return root;
  }
}

function fill(container: object, kind: SpineKind, child: unknown, extras: readonly unknown[]): void {
  const fields = container as Record<string, unknown>;
  switch (kind) {
    case "array":
      (container as unknown[]).push(child, ...extras);
      return;
    case "map-value":
    case "map-key": {
      const map = container as Map<unknown, unknown>;
      if (kind === "map-value") map.set("inner", child);
      else map.set(child, "inner");
      extras.forEach((extra, j) => map.set(`x${j}`, extra));
      return;
    }
    case "set":
      for (const item of [child, ...extras]) (container as Set<unknown>).add(item);
      return;
    case "error-cause":
      // The containers are made before their children, so the cause is defined the way the
      // `Error` constructor's `cause` option defines it: an own non-enumerable data property.
      Object.defineProperty(container, "cause", { value: child, writable: true, enumerable: false, configurable: true });
      break;
    case "object":
    case "class-field":
      fields.inner = child;
      break;
  }
  extras.forEach((extra, j) => { fields[`x${j}`] = extra; });
}

function build(plan: Plan): object {
  const containers = plan.levels.map((level) => makeContainer(level.kind));
  const root = containers[0] as object;
  plan.levels.forEach((level, i) => {
    const child = i + 1 < containers.length ? containers[i + 1] : makeLeaf(plan.bottom, root);
    fill(containers[i] as object, level.kind, child, level.extras.map((extra) => makeLeaf(extra, root)));
  });
  return root;
}

type LiveKind = "array" | "object" | "map" | "set" | "error" | "class" | "date";

function liveKind(value: object): LiveKind {
  if (Array.isArray(value)) return "array";
  if (value instanceof Map) return "map";
  if (value instanceof Set) return "set";
  if (value instanceof Date) return "date";
  if (value instanceof Error) return "error";
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null ? "object" : "class";
}

function ownParts(value: object, skip: readonly string[]): unknown[] {
  return Reflect.ownKeys(value)
    .filter((key) => typeof key !== "string" || !skip.includes(key))
    .flatMap((key): unknown[] => [key, Object.getOwnPropertyDescriptor(value, key)?.value]);
}

// The children of a live value, in the order `encode` walks them: each own key comes before its value.
function liveChildren(value: object, kind: LiveKind): unknown[] {
  switch (kind) {
    case "array": return [...(value as unknown[])];
    case "object":
    case "class": return ownParts(value, []);
    case "map": return [...(value as Map<unknown, unknown>)].flat();
    case "set": return [...(value as Set<unknown>)];
    case "date": return [];
    case "error": {
      const cause: unknown[] = Object.hasOwn(value, "cause") ? [Object.getOwnPropertyDescriptor(value, "cause")?.value] : [];
      return [...cause, ...ownParts(value, ["stack", "message", "name", "cause"])];
    }
  }
}

function entryParts(entries: readonly TObjectEntry[] | undefined): TaggedValue[] {
  return (entries ?? []).flatMap((entry) => {
    if (entry.value === undefined) throw new Error("the generated values hold no accessors");
    return [entry.key, entry.value];
  });
}

function taggedChildren(node: TaggedValue): TaggedValue[] {
  switch (node.t) {
    case "array":
      return node.v.map((item) => {
        if ("hole" in item) throw new Error("the generated arrays hold no holes");
        return item;
      });
    case "object": return entryParts(node.v);
    case "map": return node.v.flat();
    case "set": return node.v;
    case "error": return [...(node.cause === undefined ? [] : [node.cause]), ...entryParts(node.own)];
    case "class": return entryParts(node.own);
    case "date": return [];
    default: throw new Error(`no children expected for kind ${node.t}`);
  }
}

interface Visit { readonly input: unknown; readonly tagged: TaggedValue; readonly decoded: unknown; readonly depth: number }

// Walks the input, its encoding and the decoded value side by side, with a stack, so the check
// cannot overflow either. Each object deeper than the limit must be the marker, and everything
// at or above the limit, and every primitive, function and ref below it, must be kept.
function checkDepthLimit(root: object, limit: number, tagged: TaggedValue, decoded: unknown): void {
  const stack: Visit[] = [{ input: root, tagged, decoded, depth: 0 }];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    const { input, depth } = at;
    if (depth > 0 && input === root) {
      expect(at.tagged).toEqual({ t: "ref", ref: (tagged as WithIds).id });
      expect(at.decoded === decoded).toBe(true);
    } else if (typeof input === "function") {
      expect(at.tagged.t).toBe("function");
      expect(typeof at.decoded).toBe("function");
    } else if (typeof input !== "object" || input === null) {
      expect(at.tagged).toEqual({ t: typeof input, v: input });
      expect(at.decoded).toBe(input);
    } else if (depth > limit) {
      expect(at.tagged).toEqual(TOO_DEEP);
      expect(at.decoded).toEqual({ unsupported: "depth-limit" });
    } else {
      const kind = liveKind(input);
      expect(at.tagged.t).toBe(kind);
      expect(typeof at.decoded === "object" && at.decoded !== null).toBe(true);
      const decodedObject = at.decoded as object;
      expect(liveKind(decodedObject)).toBe(kind);
      const inputs = liveChildren(input, kind);
      const taggeds = taggedChildren(at.tagged);
      const decodeds = liveChildren(decodedObject, kind);
      expect([taggeds.length, decodeds.length]).toEqual([inputs.length, inputs.length]);
      inputs.forEach((child, i) => {
        stack.push({ input: child, tagged: taggeds[i] as TaggedValue, decoded: decodeds[i], depth: depth + 1 });
      });
    }
  }
}

// Feature: core-contracts, Property 12: Values at or beyond the depth limit are safe.
// Validates: Requirements 11.3, 11.4
describe("Property 12: values at or beyond the depth limit are safe", () => {
  test("with a small options.depthLimit", () => {
    const arb = fc.integer({ min: 0, max: 20 }).chain((limit) => planArb(limit).map((plan) => ({ limit, plan })));
    fc.assert(
      fc.property(arb, ({ limit, plan }) => {
        const root = build(plan);
        const { value } = encode(root, { depthLimit: limit });
        checkDepthLimit(root, limit, value, decode(value));
      }),
      { numRuns: 100 },
    );
  });

  test("with the default DEPTH_LIMIT", () => {
    fc.assert(
      fc.property(planArb(DEPTH_LIMIT), (plan) => {
        const root = build(plan);
        const { value } = encode(root);
        checkDepthLimit(root, DEPTH_LIMIT, value, decode(value));
      }),
      // Shrinking a 1,000-level plan takes minutes and cannot go below the limit, so it is skipped.
      { numRuns: 5, endOnFailure: true },
    );
  });
});

// Crafted examples for safe decoding (Requirements 12.1 to 12.5 and 27.9). Each input is the
// kind of text a pile soul from another project could hold, so most are read with JSON.parse.

const str = (v: string): TaggedValue => ({ t: "string", v });
const entry = (key: string, value: TaggedValue): TObjectEntry => ({ key: str(key), value });

function decodeFailure(tagged: unknown, options?: Parameters<typeof decode>[2]): DecodeError {
  try {
    decode(tagged as TaggedValue, undefined, options);
  } catch (error) {
    if (error instanceof DecodeError) return error;
    throw error;
  }
  throw new Error("decode did not throw");
}

// Node reports an unhandled rejection once the microtask queue drains, so a short timer is enough.
async function unhandledRejectionsDuring(run: () => void): Promise<unknown[]> {
  const seen: unknown[] = [];
  const listener = (reason: unknown): void => { seen.push(reason); };
  process.on("unhandledRejection", listener);
  try {
    run();
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.off("unhandledRejection", listener);
  }
  return seen;
}

const prototypeKeys = (): string[][] =>
  [Object.prototype, Array.prototype, Function.prototype].map((p) => Object.getOwnPropertyNames(p));

describe("crafted keys become own data properties and change no prototype", () => {
  test("a __proto__ key that would pollute Object.prototype", () => {
    const before = prototypeKeys();
    const text = JSON.stringify({
      t: "object",
      proto: "object",
      v: [entry("__proto__", { t: "object", proto: "object", v: [entry("polluted", { t: "boolean", v: true })] })],
    });
    const decoded = decode(JSON.parse(text) as TaggedValue) as Record<string, unknown>;
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(decoded, "__proto__")?.value).toEqual({ polluted: true });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(prototypeKeys()).toEqual(before);
    // The key survives a round trip as an own key.
    expect(encode(decoded).value).toEqual(JSON.parse(text));
  });

  test("constructor and prototype keys on a plain object, a class Stand_In and an error", () => {
    const before = prototypeKeys();
    const fields = [entry("constructor", str("c")), entry("prototype", str("p")), entry("__proto__", str("x"))];
    const decoded = [
      decode({ t: "object", proto: "object", v: fields }),
      decode({ t: "class", className: "Box", own: fields }),
      decode({ t: "error", name: "TypeError", message: "m", own: fields }),
    ] as object[];
    for (const value of decoded) {
      for (const [key, v] of [["constructor", "c"], ["prototype", "p"], ["__proto__", "x"]]) {
        expect(Object.getOwnPropertyDescriptor(value, key as string)).toMatchObject({ value: v, writable: true });
      }
    }
    expect(Object.getPrototypeOf(decoded[2])).toBe(TypeError.prototype);
    expect(Object.prototype.constructor).toBe(Object);
    expect(prototypeKeys()).toEqual(before);
  });
});

describe("invalid input throws a DecodeError naming its JSON Pointer", () => {
  test("an unknown Kind deep in a tree names the Kind and its pointer", () => {
    const deep = {
      t: "array",
      v: [str("a"), { t: "object", proto: "object", v: [{ key: str("k"), value: { t: "weird" } }] }],
    };
    const error = decodeFailure(deep);
    expect(error.pointer).toBe("/v/1/v/0/value");
    expect(error.message).toBe('unknown Kind "weird" at /v/1/v/0/value');
  });

  test.each(["constructor", "__proto__", "toString", "tableRef_"])("the Kind %s is unknown", (kind) => {
    expect(decodeFailure({ t: kind }).message).toBe(`unknown Kind ${JSON.stringify(kind)} at the root`);
  });

  test("an undefined Reference_Id names the id", () => {
    const error = decodeFailure({ t: "set", v: [str("a"), { t: "ref", ref: 7 }] });
    expect(error.message).toBe("Reference_Id 7 is not defined at /v/1");
  });

  test.each([
    ["a number", { t: 5 }, "number"],
    ["null", { t: null }, "null"],
    ["missing", { v: "x" }, "undefined"],
    ["an object", { t: { toString: "string" } }, "object"],
  ])("a t field that is %s", (_name, node, found) => {
    const error = decodeFailure({ t: "array", v: [node] });
    expect(error.message).toBe(`the Kind field t is not a string but ${found} at /v/0`);
  });

  test.each([null, "x", 1, [str("a")]])("a part that is not a JSON object, such as %j", (part) => {
    expect(decodeFailure(part).message).toBe("a Tagged_Value is not a JSON object at the root");
    expect(decodeFailure({ t: "map", v: [[str("k"), part]] }).pointer).toBe("/v/0/1");
  });

  test("fields of the wrong type", () => {
    const cases: [unknown, RegExp][] = [
      [{ t: "array", v: {} }, /the array payload is not a list at \/v$/],
      [{ t: "object", proto: "object", v: [{ key: str("a"), value: str("b"), accessor: "yes" }] }, /accessor is not true at \/v\/0$/],
      [{ t: "object", proto: "object", v: [{ key: str("a"), value: str("b"), enumerable: 0 }] }, /enumerable is not false at \/v\/0$/],
      [{ t: "object", proto: "object", v: [entry("a", str("1")), entry("a", str("2"))] }, /entry key is repeated at \/v\/1\/key$/],
      [{ t: "promise", state: "fulfilled" }, /the promise state is not a JSON object at \/state$/],
      [{ t: "iterator", async: false, yields: [{ value: str("a"), at: 1.5 }], end: { kind: "early", at: 2 } }, /at is not a whole number .* at \/yields\/0\/at$/],
      [{ t: "function", callbackId: "cb0", name: "f", length: 1e300 }, /length is not a whole number/],
      [{ t: "array", v: [], id: -1 }, /id is not a whole number/],
      [{ t: "binary", sub: "__proto__", v: "" }, /not a known Binary/],
    ];
    for (const [tagged, message] of cases) expect(decodeFailure(tagged).message).toMatch(message);
  });

  test("an error class name maps only to a known global", () => {
    const decoded = decode({ t: "error", name: "constructor", message: "m" }) as Error;
    expect(Object.getPrototypeOf(decoded)).toBe(Error.prototype);
    expect(decoded.name).toBe("constructor");
  });

  test("a sparse list with a huge length is rejected without walking its slots", () => {
    const items: unknown[] = [];
    items.length = 2 ** 32 - 1;
    expect(decodeFailure({ t: "array", v: items }).message).toMatch(/not a list with no holes or extra fields at \/v$/);
  });
});

describe("decode runs no code from the input", () => {
  test("no eval, new Function or dynamic import in the codec", () => {
    const source = readFileSync(new URL("../src/tagged.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\beval\s*\(|new\s+Function\b|\bimport\s*\(/);
  });

  test("a getter, a Proxy and a toString in the input are never called", () => {
    let calls = 0;
    const getterNode = Object.defineProperty({ t: "string" }, "v", { get: () => { calls++; return "x"; }, enumerable: true });
    const proxyNode = new Proxy({ t: "null" }, { get: () => { calls++; return "null"; }, ownKeys: () => { calls++; return []; } });
    const sneakyKind = { toString: () => { calls++; return "unique"; } };
    expect(decodeFailure({ t: "set", v: [getterNode] }).message).toBe("field v of a Tagged_Value is an accessor, not data at /v/0");
    // Plain code cannot find a Proxy without running a trap, so the caller passes the Node check (D7).
    const checks = { isProxy: types.isProxy };
    expect(decodeFailure({ t: "set", v: [proxyNode] }, checks).message).toBe("a Tagged_Value is not a JSON object at /v/0");
    expect(decodeFailure({ t: "symbol", kind: sneakyKind }).message).toMatch(/symbol kind is not/);
    expect(decodeFailure({ t: "array", v: new Proxy([], {}) }, checks).message).toMatch(/not a list/);
    expect(() => decode({ t: "null" }, new Proxy({}, {}) as never, checks)).toThrow(TypeError);
    expect(calls).toBe(0);
  });

  test("an absent field does not fall through to a changed Object.prototype", () => {
    const proto = Object.prototype as Record<string, unknown>;
    proto.state = { status: "pending" };
    try {
      expect(decodeFailure({ t: "promise" }).message).toBe("the promise state is not a JSON object at /state");
    } finally {
      delete proto.state;
    }
  });
});

describe("a decoded promise is never adopted and raises no unhandledRejection", () => {
  // An object whose own `then` is an accessor. Its Stand_In getter throws, so a promise that
  // adopted it would reject.
  const thenable: TaggedValue = { t: "object", proto: "object", id: 0, v: [{ key: str("then"), accessor: true }] };
  const fulfilled = (value: TaggedValue): TaggedValue => ({ t: "promise", state: { status: "fulfilled", value, at: 1 } });

  test("fulfilled with a ref to an object with an accessor then", async () => {
    const tagged: TaggedValue = { t: "array", v: [thenable, fulfilled({ t: "ref", ref: 0 })] };
    let decoded: unknown[] = [];
    const seen = await unhandledRejectionsDuring(() => { decoded = decode(tagged) as unknown[]; });
    expect(seen).toEqual([]);
    const [object, promise] = decoded as [object, Promise<unknown>];
    // The Stand_In stays fulfilled with the recorded object itself.
    await expect(promise.then((v) => v === object)).resolves.toBe(true);
    expect(typeof Object.getOwnPropertyDescriptor(object, "then")?.get).toBe("function");
    expect(encode(decoded).value).toEqual(tagged);
  });

  test("fulfilled with a ref to a rejected promise", async () => {
    const rejected: TaggedValue = { t: "promise", id: 0, state: { status: "rejected", reason: str("no"), at: 1 } };
    const tagged: TaggedValue = { t: "array", v: [rejected, fulfilled({ t: "ref", ref: 0 })] };
    let decoded: unknown[] = [];
    const seen = await unhandledRejectionsDuring(() => { decoded = decode(tagged) as unknown[]; });
    expect(seen).toEqual([]);
    const [inner, outer] = decoded as [Promise<unknown>, Promise<unknown>];
    await expect(outer.then((v) => v === inner)).resolves.toBe(true);
    expect(Object.hasOwn(inner, "then")).toBe(false);
  });

  test("fulfilled with itself is a DecodeError", () => {
    const self: TaggedValue = { t: "promise", id: 0, state: { status: "fulfilled", value: { t: "ref", ref: 0 }, at: 1 } };
    expect(decodeFailure(self).message).toBe("a promise cannot be fulfilled with itself at /state/value");
  });
});
// Property 14. Each input is JSON text, the way a pile soul from another project arrives, so
// `__proto__`, `constructor` and `prototype` keys are own keys once parsed. The text holds a
// root Tagged_Value and an optional Value_Table. The root starts as arbitrary JSON, as a node of
// a known Kind with random fields, or as `encode` of a random value, and then takes a few
// mutations at random places: a part replaced, a field set or deleted, or a string renamed.
type JsonRecord = Record<string, unknown>;
const KIND_NAMES = [
  "undefined", "null", "boolean", "number", "bigint", "string", "array", "object", "date", "regexp",
  "error", "map", "set", "binary", "symbol", "function", "promise", "iterator", "class", "ref",
  "tableRef", "unsupported", "redacted",
];
const DANGER_NAMES = ["__proto__", "constructor", "prototype"];
const ODD_NAMES = [...DANGER_NAMES, "toString", "valueOf", "hasOwnProperty", "then", "weird", ""];
const FIELD_NAMES = [
  "t", "v", "id", "instanceId", "proto", "props", "key", "value", "accessor", "enumerable", "hole", "ref",
  "name", "message", "stack", "code", "cause", "errors", "own", "sub", "kind", "description", "callbackId",
  "length", "state", "status", "reason", "at", "async", "yields", "end", "className", "source", "flags",
  "lastIndex", "typeName",
];
const TABLE_KEYS = [...DANGER_NAMES, "toString", "hasOwnProperty", "", "a", "b", "0".repeat(64)];
// Copies through JSON text, so no generated part is shared between places or runs.
const fresh = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null") as unknown;
// `defineProperty` keeps a key such as `__proto__` an own key, so JSON.stringify writes it.
function defineJson(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
}
function fromPairs(pairs: readonly (readonly [string, unknown])[]): JsonRecord {
  const out: JsonRecord = {};
  for (const [key, value] of pairs) defineJson(out, key, fresh(value));
  return out;
}
const jsonArb = fc.jsonValue({ maxDepth: 3 });
const tableKeyArb = fc.oneof(
  { arbitrary: fc.constantFrom(...TABLE_KEYS), weight: 4 },
  { arbitrary: fc.string({ maxLength: 3 }), weight: 1 },
);
const encodedArb = arbitraryValue.map((value) => encode(value).value);
// Wrong types, bad numbers, Kind names and names that reach a prototype on a plain lookup.
const fieldValueArb: fc.Arbitrary<unknown> = fc.oneof(
  jsonArb,
  fc.integer({ min: -2, max: 6 }),
  fc.constantFrom(1.5, 1e300, ...KIND_NAMES, ...ODD_NAMES),
);
const shapedArb = fc
  .record({
    t: fc.oneof(fc.constantFrom(...KIND_NAMES, ...ODD_NAMES), jsonArb),
    fields: fc.array(fc.tuple(fc.constantFrom(...FIELD_NAMES, ...DANGER_NAMES), fieldValueArb), { maxLength: 4 }),
  })
  .map(({ t, fields }) => fromPairs([["t", t], ...fields]));
const nodeArb: fc.Arbitrary<unknown> = fc.oneof(
  jsonArb,
  shapedArb,
  fc.oneof(fc.nat({ max: 8 }), fieldValueArb).map((ref) => ({ t: "ref", ref })),
  fc.oneof(tableKeyArb, fieldValueArb).map((key) => ({ t: "tableRef", key })),
  fc.constant({ hole: true }),
);
type Mutation =
  | { readonly op: "replace"; readonly at: number; readonly value: unknown }
  | { readonly op: "field"; readonly at: number; readonly field: string; readonly value: unknown }
  | { readonly op: "delete"; readonly at: number; readonly key: number }
  | { readonly op: "rename"; readonly at: number; readonly name: string };
const mutationArb: fc.Arbitrary<Mutation> = fc.oneof(
  fc.record({ op: fc.constant("replace" as const), at: fc.nat(), value: nodeArb }),
  fc.record({
    op: fc.constant("field" as const),
    at: fc.nat(),
    field: fc.constantFrom(...FIELD_NAMES, ...DANGER_NAMES),
    value: fc.oneof(fieldValueArb, nodeArb),
  }),
  fc.record({ op: fc.constant("delete" as const), at: fc.nat(), key: fc.nat() }),
  fc.record({ op: fc.constant("rename" as const), at: fc.nat(), name: fc.constantFrom(...ODD_NAMES, ...KIND_NAMES) }),
);
interface Slot { readonly parent: JsonRecord; readonly key: string }
const isRecord = (value: unknown): value is JsonRecord => typeof value === "object" && value !== null;
// Every place a mutation can change. The holder's `table` field itself is left out, so the
// Value_Table stays a JSON object and only its keys and entries vary.
function placesIn(holder: JsonRecord): { slots: Slot[]; objects: JsonRecord[] } {
  const slots: Slot[] = [{ parent: holder, key: "root" }];
  const objects: JsonRecord[] = [];
  const todo: unknown[] = [holder.root];
  if (isRecord(holder.table)) todo.push(holder.table);
  while (todo.length > 0) {
    const value = todo.pop();
    if (!isRecord(value)) continue;
    if (!Array.isArray(value)) objects.push(value);
    for (const key of Object.keys(value)) {
      slots.push({ parent: value, key });
      todo.push(value[key]);
    }
  }
  return { slots, objects };
}
function mutate(holder: JsonRecord, mutation: Mutation): void {
  const { slots, objects } = placesIn(holder);
  const object = objects[mutation.at % objects.length];
  switch (mutation.op) {
    case "replace": {
      const slot = slots[mutation.at % slots.length] as Slot;
      defineJson(slot.parent, slot.key, fresh(mutation.value));
      return;
    }
    case "field":
      if (object !== undefined) defineJson(object, mutation.field, fresh(mutation.value));
      return;
    case "delete": {
      const keys = object === undefined ? [] : Object.keys(object);
      const key = keys[mutation.key % keys.length];
      if (object !== undefined && key !== undefined) Reflect.deleteProperty(object, key);
      return;
    }
    case "rename": {
      const strings = slots.filter((slot) => typeof slot.parent[slot.key] === "string");
      const slot = strings[mutation.at % strings.length];
      if (slot !== undefined) defineJson(slot.parent, slot.key, mutation.name);
      return;
    }
  }
}
const untrustedTextArb: fc.Arbitrary<string> = fc
  .record({
    root: fc.oneof(
      { arbitrary: jsonArb, weight: 1 },
      { arbitrary: shapedArb, weight: 1 },
      { arbitrary: encodedArb, weight: 3 },
    ),
    table: fc.option(
      fc.array(
        fc.tuple(tableKeyArb, fc.oneof(encodedArb, jsonArb, tableKeyArb.map((key) => ({ t: "tableRef", key })))),
        { maxLength: 3 },
      ),
      { nil: undefined },
    ),
    mutations: fc.array(mutationArb, { maxLength: 4 }),
  })
  .map(({ root, table, mutations }) => {
    const holder: JsonRecord = { root: fresh(root) };
    if (table !== undefined) holder.table = fromPairs(table);
    for (const mutation of mutations) mutate(holder, mutation);
    return JSON.stringify(holder);
  });
const PROTOTYPES: readonly (readonly [string, object])[] = [
  ["Object.prototype", Object.prototype],
  ["Array.prototype", Array.prototype],
  ["Function.prototype", Function.prototype],
];
interface ProtoState {
  readonly parent: unknown;
  readonly extensible: boolean;
  readonly own: ReadonlyMap<PropertyKey, PropertyDescriptor>;
}
const protoState = (proto: object): ProtoState => ({
  parent: Object.getPrototypeOf(proto),
  extensible: Object.isExtensible(proto),
  own: new Map(Reflect.ownKeys(proto).map((key) => [key, Object.getOwnPropertyDescriptor(proto, key) as PropertyDescriptor])),
});
const DESCRIPTOR_FIELDS = ["value", "get", "set", "writable", "enumerable", "configurable"] as const;
// Names each prototype property that was added, removed or changed since `before`.
function prototypeChanges(before: readonly ProtoState[]): string[] {
  return PROTOTYPES.flatMap(([name, proto], i) => {
    const was = before[i] as ProtoState;
    const now = protoState(proto);
    const changes: string[] = [];
    if (now.parent !== was.parent) changes.push(`${name} has a new prototype`);
    if (now.extensible !== was.extensible) changes.push(`${name} changed extensibility`);
    for (const key of new Set([...was.own.keys(), ...now.own.keys()])) {
      const a = was.own.get(key) as Readonly<Record<string, unknown>> | undefined;
      const b = now.own.get(key) as Readonly<Record<string, unknown>> | undefined;
      const same = a !== undefined && b !== undefined && DESCRIPTOR_FIELDS.every((field) => Object.is(a[field], b[field]));
      if (!same) changes.push(`${name}.${String(key)}`);
    }
    return changes;
  });
}
// Feature: core-contracts, Property 14: Decoding is safe against untrusted input.
// Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5
describe("Property 14: decoding is safe against untrusted input", () => {
  test("decode returns or throws a DecodeError naming a JSON Pointer, and changes no prototype", async () => {
    const rejections: unknown[] = [];
    const listener = (reason: unknown): void => { rejections.push(reason); };
    const outcomes = { returned: 0, threw: 0 };
    process.on("unhandledRejection", listener);
    try {
      await fc.assert(
        fc.asyncProperty(untrustedTextArb, async (text) => {
          const before = PROTOTYPES.map(([, proto]) => protoState(proto));
          const { root, table } = JSON.parse(text) as { root?: unknown; table?: unknown };
          const start = performance.now();
          try {
            decode(root as TaggedValue, table as ValueTable | undefined);
            outcomes.returned += 1;
          } catch (error) {
            expect(error).toBeInstanceOf(DecodeError);
            const { pointer, message } = error as DecodeError;
            expect(pointer).toMatch(/^(?:\/(?:[^~/]|~[01])*)*$/);
            expect(message.endsWith(` at ${pointer === "" ? "the root" : pointer}`)).toBe(true);
            outcomes.threw += 1;
          }
          // A sync decode cannot be stopped part way, so a hang shows as a slow run.
          expect(performance.now() - start).toBeLessThan(1000);
          // Node reports an unhandled rejection once the microtask queue drains.
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(rejections).toEqual([]);
          expect(prototypeChanges(before)).toEqual([]);
        }),
        { numRuns: 100 },
      );
    } finally {
      process.off("unhandledRejection", listener);
    }
    // Both outcomes were reached, so the runs covered decoding as well as rejection.
    expect(outcomes.returned).toBeGreaterThan(0);
    expect(outcomes.threw).toBeGreaterThan(0);
  });
});
