// Named examples for `equalTagged` (Requirement 14).
import { describe, expect, test } from "vitest";
import type { SoulCall, SoulDocument } from "../src/soul.js";
import { behaviourIdsOf, DecodeError, encode, equalTagged, type TaggedValue, type ValueTable } from "../src/tagged.js";

const tag = (value: unknown): TaggedValue => encode(value).value;
const same = (x: unknown, y: unknown): boolean => equalTagged(tag(x), tag(y));

describe("primitives", () => {
  test("NaN equals NaN, and -0 differs from 0", () => {
    expect(same(NaN, NaN)).toBe(true);
    expect(same(-0, 0)).toBe(false);
    expect(same(-0, -0)).toBe(true);
    expect(same(1n, 1)).toBe(false);
    expect(same("a\uD800", "a\uD800")).toBe(true);
  });

  test("a hole differs from undefined", () => {
    const withHole = (): unknown[] => {
      const list: unknown[] = [1];
      list[2] = 3;
      return list;
    };
    expect(same(withHole(), [1, undefined, 3])).toBe(false);
    expect(same(withHole(), withHole())).toBe(true);
  });
});

describe("objects, maps and sets", () => {
  test("the order of plain object keys does not count", () => {
    expect(same({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(same({ a: 1 }, { a: 2 })).toBe(false);
    expect(same({ a: 1 }, Object.assign(Object.create(null) as object, { a: 1 }))).toBe(false);
  });

  test("the order of Map and Set entries counts", () => {
    expect(same(new Map([[1, "a"], [2, "b"]]), new Map([[2, "b"], [1, "a"]]))).toBe(false);
    expect(same(new Set([1, 2]), new Set([2, 1]))).toBe(false);
    expect(same(new Map([[1, "a"]]), new Map([[1, "a"]]))).toBe(true);
  });

  test("the non-enumerable flag is part of an entry", () => {
    const hidden = Object.defineProperty({}, "a", { value: 1, enumerable: false });
    expect(same(hidden, { a: 1 })).toBe(false);
    expect(same(hidden, Object.defineProperty({}, "a", { value: 1, enumerable: false }))).toBe(true);
  });

  test("the extra properties of an array compare without regard to order", () => {
    const x = Object.assign([1], { p: 1, q: 2 });
    const y = Object.assign([1], { q: 2, p: 1 });
    expect(same(x, y)).toBe(true);
  });
});

describe("shared structure", () => {
  test("[a, a] differs from [a, copy of a]", () => {
    const a = { n: 1 };
    expect(same([a, a], [a, { n: 1 }])).toBe(false);
    const b = { n: 1 };
    expect(same([a, a], [b, b])).toBe(true);
  });

  test("a different key order, which moves the first reach, gives the same result", () => {
    const o = { n: 1 };
    const p = { n: 1 };
    expect(same({ x: o, y: o }, { y: p, x: p })).toBe(true);
    expect(same({ x: o, y: o, z: p }, { z: p, y: o, x: o })).toBe(true);
    // Here `z` and `y` share instead of `x` and `y`.
    expect(same({ x: o, y: o, z: p }, { z: o, y: o, x: p })).toBe(false);
  });

  test("circular values compare without looping", () => {
    const x: { self?: unknown } = {};
    x.self = x;
    const y: { self?: unknown } = {};
    y.self = y;
    expect(same(x, y)).toBe(true);
    expect(same(x, { self: {} })).toBe(false);
  });

  test("a ref to an undefined Reference_Id throws a DecodeError naming the id", () => {
    const bad: TaggedValue = { t: "array", v: [{ t: "ref", ref: 7 }] };
    expect(() => equalTagged(bad, bad)).toThrow(DecodeError);
    expect(() => equalTagged(bad, bad)).toThrow(/Reference_Id 7/);
  });
});

describe("errors, functions and symbols", () => {
  test("errors compare on name, message, code, cause and own fields, never the stack", () => {
    const x: TaggedValue = { t: "error", name: "TypeError", message: "m", stack: "at one" };
    const y: TaggedValue = { t: "error", name: "TypeError", message: "m", stack: "at two" };
    expect(equalTagged(x, y)).toBe(true);
    expect(same(new TypeError("m"), new RangeError("m"))).toBe(false);
    expect(same(new Error("m"), new Error("n"))).toBe(false);
    expect(same(new Error("m", { cause: 1 }), new Error("m", { cause: 2 }))).toBe(false);
    expect(same(Object.assign(new Error("m"), { code: "A" }), Object.assign(new Error("m"), { code: "B" }))).toBe(false);
    expect(same(Object.assign(new Error("m"), { extra: 1 }), new Error("m"))).toBe(false);
    expect(same(new AggregateError([1], "m"), new AggregateError([2], "m"))).toBe(false);
  });

  test("functions compare by Callback_Id", () => {
    const f: TaggedValue = { t: "function", callbackId: "p1#cb0", name: "f", length: 0 };
    expect(equalTagged(f, { t: "function", callbackId: "p1#cb0", name: "f", length: 0 })).toBe(true);
    expect(equalTagged(f, { t: "function", callbackId: "p2#cb0", name: "f", length: 0 })).toBe(false);
  });

  test("symbols compare by registration kind and description", () => {
    expect(same(Symbol("a"), Symbol("a"))).toBe(true);
    expect(same(Symbol("a"), Symbol.for("a"))).toBe(false);
    expect(same(Symbol(), Symbol(""))).toBe(false);
    expect(same(Symbol.iterator, Symbol.iterator)).toBe(true);
  });

  test("an Instance_Id is part of the value", () => {
    const re = (instanceId: string): TaggedValue => ({ t: "regexp", source: "a", flags: "g", lastIndex: 0, instanceId });
    expect(equalTagged(re("p1#re0"), re("p1#re0"))).toBe(true);
    expect(equalTagged(re("p1#re0"), re("p1#re1"))).toBe(false);
  });
});

describe("markers", () => {
  test("an Unsupported_Marker or a Redacted_Marker never matches, not even itself", () => {
    const redacted: TaggedValue = { t: "redacted", typeName: "string", reason: "token" };
    const unsupported: TaggedValue = { t: "unsupported", v: "WeakMap" };
    expect(equalTagged(redacted, redacted)).toBe(false);
    expect(equalTagged(unsupported, unsupported)).toBe(false);
    const inside: TaggedValue = { t: "array", v: [{ t: "null" }, unsupported] };
    expect(equalTagged(inside, inside)).toBe(false);
  });
});

describe("the Value_Table", () => {
  const key = "a".repeat(64);
  const table: ValueTable = { [key]: { t: "string", v: "big" } };

  test("a tableRef compares as the value stored under its key", () => {
    const ref: TaggedValue = { t: "tableRef", key };
    expect(equalTagged(ref, { t: "string", v: "big" }, { table })).toBe(true);
    expect(equalTagged({ t: "string", v: "other" }, ref, { table })).toBe(false);
  });

  test("a missing key throws a DecodeError that names the key", () => {
    const missing: TaggedValue = { t: "tableRef", key: "b".repeat(64) };
    expect(() => equalTagged(missing, missing, { table })).toThrow(DecodeError);
    expect(() => equalTagged({ t: "null" }, missing, { table })).toThrow("b".repeat(64));
    expect(() => equalTagged(missing, missing)).toThrow(DecodeError);
  });

  test("a table that leads back to itself throws instead of looping", () => {
    const loop: ValueTable = { [key]: { t: "array", v: [{ t: "tableRef", key }] } };
    const ref: TaggedValue = { t: "tableRef", key };
    expect(() => equalTagged(ref, ref, { table: loop })).toThrow(/leads back to itself/);
  });
});

describe("depth", () => {
  test("values nested 100,000 levels deep compare without a stack overflow", () => {
    const nest = (leaf: TaggedValue): TaggedValue => {
      let node = leaf;
      for (let i = 0; i < 100_000; i++) node = { t: "array", v: [node] };
      return node;
    };
    expect(equalTagged(nest({ t: "null" }), nest({ t: "null" }))).toBe(true);
    expect(equalTagged(nest({ t: "null" }), nest({ t: "undefined" }))).toBe(false);
  });
});
// The checksum is a placeholder until `soulChecksum` exists; nothing here reads it.
const soulOf = (calls: SoulCall[]): SoulDocument => ({
  formatVersion: 1,
  package: "dead-pkg",
  version: "1.0.0",
  integrity: "sha512-AAAA",
  env: { node: "22.12.0", platform: "linux", locale: "en-GB", timeZone: "Europe/London" },
  source: { kind: "local" },
  mocked: false,
  recorder: { name: "@lich/recorder", version: "0.0.0" },
  calls,
  valueTable: {},
  notProvable: [],
  checksum: "0".repeat(64),
});
describe("Behaviour_Ids", () => {
  test("a fixed regex factory result with a new source matches only by behaviour", () => {
    const withId = (re: RegExp): TaggedValue => encode(re, { instanceIdFor: () => "p1#re0" }).value;
    const before = withId(/a+b/g);
    const after = withId(/a{1,1000}b/g);
    expect(equalTagged(before, after)).toBe(false);
    expect(equalTagged(before, after, { behaviourIds: new Set(["p1#re0"]) })).toBe(true);
    const soul = soulOf([
      { kind: "call", exportPath: ["makeRe"], args: [tag("a+b")], result: before },
      { kind: "method", instanceId: "p1#re0", member: "test", seq: 0, args: [tag("aab")], result: tag(true) },
    ]);
    expect([...behaviourIdsOf(soul, 0)]).toEqual(["p1#re0"]);
    expect(behaviourIdsOf(soul, 1).size).toBe(0);
  });
});
describe("a soul joined from two processes", () => {
  const recordIn = (p: string): SoulCall[] => {
    const handler = (): void => undefined;
    const emitter = { on: handler };
    const result = encode(emitter, {
      instanceIdFor: (obj) => (obj === emitter ? `${p}#obj0` : undefined),
      callbackIdFor: () => `${p}#cb0`,
    }).value;
    return [
      { kind: "call", exportPath: ["create"], args: [], result },
      { kind: "method", instanceId: `${p}#obj0`, member: "on", seq: 0, args: [tag("x")], result: tag(undefined) },
    ];
  };
  const soul = soulOf([...recordIn("p1"), ...recordIn("p2")]);
  // The ids that Tagged_Values in the soul carry, one entry per carrier.
  const carriedIds = (doc: SoulDocument): string[] => {
    const ids: string[] = [];
    const stack: unknown[] = doc.calls.flatMap((c) => [...c.args, c.result, c.thrown]);
    while (stack.length > 0) {
      const value = stack.pop();
      if (typeof value !== "object" || value === null) continue;
      const fields = value as Record<string, unknown>;
      if (!Array.isArray(value) && typeof fields.t === "string") {
        if (typeof fields.instanceId === "string") ids.push(fields.instanceId);
        if (typeof fields.callbackId === "string") ids.push(fields.callbackId);
      }
      stack.push(...Object.values(fields));
    }
    return ids;
  };
  test("behaviourIdsOf returns only the ids of the call asked about", () => {
    expect([...behaviourIdsOf(soul, 0)]).toEqual(["p1#obj0"]);
    expect([...behaviourIdsOf(soul, 2)]).toEqual(["p2#obj0"]);
  });
  test("the same callback from each process compares as different", () => {
    const fn = (callbackId: string): TaggedValue => ({ t: "function", callbackId, name: "handler", length: 0 });
    expect(equalTagged(fn("p1#cb0"), fn("p2#cb0"))).toBe(false);
    const [first, , second] = soul.calls;
    expect(first?.result).toBeDefined();
    expect(second?.result).toBeDefined();
    if (first?.result === undefined || second?.result === undefined) return;
    expect(equalTagged(first.result, second.result)).toBe(false);
  });
  test("every id in the soul is distinct", () => {
    const ids = carriedIds(soul);
    expect(ids.sort()).toEqual(["p1#cb0", "p1#obj0", "p2#cb0", "p2#obj0"]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
describe("a Redacted_Marker inside a value", () => {
  test("two values that hold the same Redacted_Marker never match", () => {
    const marker = (): TaggedValue => ({ t: "redacted", typeName: "string", reason: "token" });
    const holder = (): TaggedValue => ({
      t: "object",
      proto: "object",
      v: [{ key: { t: "string", v: "auth" }, value: marker() }],
    });
    expect(equalTagged(holder(), holder())).toBe(false);
    expect(equalTagged({ t: "array", v: [marker()] }, { t: "array", v: [marker()] })).toBe(false);
  });
});
