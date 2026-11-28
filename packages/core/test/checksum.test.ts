// Examples for the Canonical_Form and the soul checksum (Requirements 1.9, 11.4 and 17).
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { canonicalJson, sha256Hex, soulChecksum, verifyChecksum, type JsonValue } from "../src/checksum.js";
import type { SoulDocument } from "../src/soul.js";
import { DEPTH_LIMIT, VALUE_TABLE_THRESHOLD, encode } from "../src/tagged.js";
import { arbitrarySoul } from "./arbitraries.js";

// Counts the deepest nesting of brackets in JSON text, skipping string contents.
function jsonDepth(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") max = Math.max(max, ++depth);
    else if (c === "}" || c === "]") depth--;
  }
  return max;
}

describe("canonicalJson", () => {
  test("sorts object keys by UTF-16 code units at every level", () => {
    // "\u{1F600}" starts with the code unit 0xD83D, which sorts before "\uFFFD" (0xFFFD),
    // although its code point is higher. Upper case sorts before lower case.
    const value = { b: 1, a: { z: true, "\uFFFD": 2, "\u{1F600}": 3 }, B: null, "": "e" };
    expect(canonicalJson(value)).toBe('{"":"e","B":null,"a":{"z":true,"\u{1F600}":3,"\uFFFD":2},"b":1}');
  });

  test("keeps array order and writes nested arrays without whitespace", () => {
    expect(canonicalJson([[3, [2, []]], [], [{ b: [1], a: [] }], "x"])).toBe('[[3,[2,[]]],[],[{"a":[],"b":[1]}],"x"]');
  });

  test.each<[number, string]>([
    [1e21, "1e+21"],
    [5e-324, "5e-324"],
    [-0, "0"],
    [1e20, "100000000000000000000"],
    [0.1, "0.1"],
  ])("writes the number %s as %s", (n, text) => {
    expect(canonicalJson(n)).toBe(text);
    expect(canonicalJson([n])).toBe(`[${text}]`);
  });

  test("writes a lone surrogate half as an escape, as JSON.stringify does", () => {
    expect(canonicalJson("a\uD800b")).toBe('"a\\ud800b"');
    expect(canonicalJson({ "\uDC00": "\uD83D" })).toBe('{"\\udc00":"\\ud83d"}');
    expect(canonicalJson("\u{1F600}\n\u0007")).toBe(JSON.stringify("\u{1F600}\n\u0007"));
  });

  test("leaves out object members whose value is undefined", () => {
    expect(canonicalJson({ a: undefined, b: 1 } as unknown as JsonValue)).toBe('{"b":1}');
  });

  test.each<[string, unknown]>([
    ["NaN", Number.NaN],
    ["Infinity", [Number.POSITIVE_INFINITY]],
    ["undefined in an array", [undefined]],
    ["a hole", [, 1]], // eslint-disable-line no-sparse-arrays
    ["a function", { f: () => 1 }],
    ["a bigint", 1n],
  ])("throws a TypeError for %s", (_, value) => {
    expect(() => canonicalJson(value as JsonValue)).toThrow(TypeError);
  });

  test("throws a TypeError for a circular value, but not for a shared one", () => {
    const shared = { x: 1 };
    expect(canonicalJson([shared, shared])).toBe('[{"x":1},{"x":1}]');
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => canonicalJson(loop as JsonValue)).toThrow(TypeError);
  });

  test("a Tagged_Value at the Depth_Limit, about 3,000 JSON levels deep, finishes", () => {
    let value: unknown = "leaf";
    for (let i = 0; i <= DEPTH_LIMIT; i++) value = { a: value };
    const tagged = encode(value).value as unknown as JsonValue;
    const text = canonicalJson(tagged);
    expect(jsonDepth(text)).toBeGreaterThanOrEqual(3 * DEPTH_LIMIT);
    expect(text).toContain('{"t":"string","v":"leaf"}');
    // Canonical text read back and written again is unchanged.
    expect(canonicalJson(JSON.parse(text) as JsonValue)).toBe(text);
  });

  test("a value 100,000 levels deep finishes without a stack overflow", () => {
    let value: JsonValue = 0;
    for (let i = 0; i < 100_000; i++) value = i % 2 === 0 ? [value] : { k: value };
    const text = canonicalJson(value);
    expect(jsonDepth(text)).toBe(100_000);
  });
});

describe("soulChecksum and verifyChecksum", () => {
  // One fixed soul from the shared arbitrary, so the examples do not depend on chance.
  const [soul] = fc.sample(arbitrarySoul, { seed: 7, numRuns: 1 }) as [SoulDocument];
  const key = "a".repeat(64);

  test("returns 64 lower-case hex characters and leaves the soul unchanged", () => {
    const before = structuredClone(soul);
    expect(soulChecksum(soul)).toMatch(/^[0-9a-f]{64}$/);
    expect(soul).toEqual(before);
  });

  test("ignores the checksum field", () => {
    expect(soulChecksum({ ...soul, checksum: "0".repeat(64) })).toBe(soulChecksum({ ...soul, checksum: "f".repeat(64) }));
  });

  test("covers the Value_Table", () => {
    const withEntry: SoulDocument = { ...soul, valueTable: { ...soul.valueTable, [key]: { t: "string", v: "x" } } };
    const otherEntry: SoulDocument = { ...soul, valueTable: { ...soul.valueTable, [key]: { t: "string", v: "y" } } };
    expect(soulChecksum(withEntry)).not.toBe(soulChecksum(soul));
    expect(soulChecksum(withEntry)).not.toBe(soulChecksum(otherEntry));
  });

  test("verifyChecksum is true for the right checksum and false otherwise", () => {
    const sealed: SoulDocument = { ...soul, checksum: soulChecksum(soul) };
    expect(verifyChecksum(sealed)).toBe(true);
    expect(verifyChecksum({ ...sealed, checksum: "0".repeat(64) })).toBe(false);
    expect(verifyChecksum({ ...sealed, version: `${sealed.version}-changed` })).toBe(false);
  });
});

// A small seeded generator, so one fast-check integer decides every shuffle and every gap in a run.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Messy {
  readonly text: string;
  // True when at least one object was written in an order other than its sorted key order.
  readonly reordered: boolean;
}

// Writes a JSON value with shuffled object keys and random whitespace between tokens.
// Strings and numbers are written whole by `JSON.stringify`, so no whitespace lands inside them.
// Every newline in the gaps is `eol`, so a run uses `\n` or `\r\n` line endings throughout.
function messyJson(value: JsonValue, random: () => number, eol: "\n" | "\r\n"): Messy {
  const gaps = [" ", "\t", eol];
  const gap = (): string => {
    let out = "";
    const count = Math.floor(random() * 4);
    for (let i = 0; i < count; i++) out += gaps[Math.floor(random() * gaps.length)];
    return out;
  };
  let reordered = false;
  const write = (item: JsonValue): string => {
    if (item === null || typeof item !== "object") return JSON.stringify(item);
    if (Array.isArray(item)) {
      const items = item as readonly JsonValue[];
      return `[${gap()}${items.map((x) => `${gap()}${write(x)}${gap()}`).join(",")}${gap()}]`;
    }
    const record = item as { readonly [key: string]: JsonValue };
    const keys = Object.keys(record);
    const sorted = [...keys].sort();
    for (let i = keys.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [keys[i], keys[j]] = [keys[j] as string, keys[i] as string];
    }
    if (keys.some((key, i) => key !== sorted[i])) reordered = true;
    const members = keys.map((key) => `${gap()}${JSON.stringify(key)}${gap()}:${gap()}${write(record[key] as JsonValue)}${gap()}`);
    return `{${gap()}${members.join(",")}${gap()}}`;
  };
  const text = `${gap()}${write(value)}${gap()}`;
  return { text, reordered };
}

// Feature: core-contracts, Property 22: Checksum is stable under re-serialisation.
// Validates: Requirements 17.1, 17.2, 17.3, 17.4
// The reparsed soul must deep-equal the original, which shows the messy writer is faithful,
// and most runs must really reorder keys, so the test does not pass on sorted text alone.
test("Property 22: checksum is stable under re-serialisation", () => {
  const numRuns = 100;
  let runs = 0;
  let reorderedRuns = 0;
  let crlfRuns = 0;
  let lfRuns = 0;
  fc.assert(
    fc.property(arbitrarySoul, fc.integer(), fc.boolean(), (soul, seed, crlf) => {
      runs++;
      const eol = crlf ? "\r\n" : "\n";
      const { text, reordered } = messyJson(soul as unknown as JsonValue, mulberry32(seed), eol);
      if (reordered) reorderedRuns++;
      if (text.includes("\r\n")) crlfRuns++;
      else if (text.includes("\n")) lfRuns++;
      const reparsed = JSON.parse(text) as SoulDocument;
      // fast-check 4 records sometimes have a null prototype, which JSON cannot carry.
      // `structuredClone` gives plain prototypes but keeps every value, including -0 and undefined.
      expect(isDeepStrictEqual(reparsed, structuredClone(soul))).toBe(true);
      const checksum = soulChecksum(reparsed);
      expect(checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(checksum).toBe(soulChecksum(soul));
    }),
    { numRuns },
  );
  expect(runs).toBeGreaterThanOrEqual(numRuns);
  expect(reorderedRuns).toBeGreaterThan(runs * 0.9);
  expect(crlfRuns).toBeGreaterThan(0);
  expect(lfRuns).toBeGreaterThan(0);
});

type ChangeArea = "call" | "env" | "package" | "version" | "integrity" | "recorder";
type CallChange = "arg" | "outcome" | "name";

interface Change {
  readonly area: ChangeArea;
  readonly callChange: CallChange;
  readonly pick: number;
  readonly suffix: string;
}

const changeArb: fc.Arbitrary<Change> = fc.record({
  area: fc.constantFrom<ChangeArea>("call", "env", "package", "version", "integrity", "recorder"),
  callChange: fc.constantFrom<CallChange>("arg", "outcome", "name"),
  pick: fc.nat(),
  // Never empty, so appending it always changes the text.
  suffix: fc.string({ minLength: 1, maxLength: 8 }),
});

const hexArb64: fc.Arbitrary<string> = fc.string({ unit: fc.constantFrom(..."0123456789abcdef"), minLength: 64, maxLength: 64 });

type Loose = Record<string, unknown>;
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Returns a copy of the soul with exactly one change in the chosen area. Every change appends,
// pushes, moves a member or swaps a character for a different one, so it cannot leave a field
// at the value it already had.
function applyChange(soul: SoulDocument, change: Change): SoulDocument {
  // `structuredClone` also gives plain prototypes to the null-prototype records fast-check makes.
  const copy = structuredClone(soul) as unknown as Loose;
  const { pick, suffix } = change;
  switch (change.area) {
    case "package":
    case "version": {
      copy[change.area] = `${String(copy[change.area])}${suffix}`;
      break;
    }
    case "env": {
      const env = copy.env as Loose;
      const keys = Object.keys(env).sort();
      const key = keys[pick % keys.length] as string;
      env[key] = `${String(env[key])}${suffix}`;
      break;
    }
    case "recorder": {
      const recorder = copy.recorder as Loose;
      const key = pick % 2 === 0 ? "name" : "version";
      recorder[key] = `${String(recorder[key])}${suffix}`;
      break;
    }
    case "integrity": {
      // Swap one base64 character of the hash for a different one, as a corrupted hash would.
      const integrity = String(copy.integrity);
      const start = "sha512-".length;
      const at = start + (pick % (integrity.length - start - 2));
      const old = integrity[at] as string;
      const replacement = BASE64[(BASE64.indexOf(old) + 1 + (pick % 63)) % 64] as string;
      copy.integrity = `${integrity.slice(0, at)}${replacement}${integrity.slice(at + 1)}`;
      break;
    }
    case "call": {
      const calls = copy.calls as Loose[];
      const call = calls[pick % calls.length] as Loose;
      if (change.callChange === "arg") {
        (call.args as unknown[]).push({ t: "string", v: suffix });
      } else if (change.callChange === "outcome") {
        // A result becomes a thrown value and back, and an unfinished call gets a result.
        if (call.result !== undefined) {
          call.thrown = call.result;
          delete call.result;
        } else if (call.thrown !== undefined) {
          call.result = call.thrown;
          delete call.thrown;
        } else call.result = { t: "undefined" };
      } else if (typeof call.member === "string") {
        call.member = `${call.member}${suffix}`;
      } else if (typeof call.callbackId === "string") {
        call.callbackId = `${call.callbackId}${suffix}`;
      } else {
        call.exportPath = [...(call.exportPath as string[]), suffix];
      }
      break;
    }
  }
  return copy as unknown as SoulDocument;
}

// The canonical text the checksum hashes: the soul without its `checksum` field.
function hashedText(soul: SoulDocument): string {
  const rest: Loose = { ...soul };
  delete rest.checksum;
  return canonicalJson(rest as JsonValue);
}

// Feature: core-contracts, Property 23: Checksum is sensitive to any change.
// Validates: Requirements 17.5, 17.7
// Each change must alter the canonical text, and every change area must be hit often,
// so the test cannot pass on changes the checksum never sees. The coverage counts come
// from a fixed sample of 1,000 changes, because 100 runs are too few to hit every area
// often enough on every seed.
test("Property 23: checksum is sensitive to any change", () => {
  const numRuns = 100;
  let runs = 0;
  fc.assert(
    fc.property(arbitrarySoul, changeArb, hexArb64, (soul, change, otherChecksum) => {
      runs++;
      const original = soulChecksum(soul);
      const changed = applyChange(soul, change);
      expect(hashedText(changed)).not.toBe(hashedText(soul));
      expect(soulChecksum(changed)).not.toBe(original);

      // verifyChecksum is true exactly when the stored checksum matches.
      const sealed: SoulDocument = { ...soul, checksum: original };
      expect(verifyChecksum(sealed)).toBe(true);
      expect(verifyChecksum({ ...changed, checksum: original })).toBe(false);
      expect(verifyChecksum({ ...changed, checksum: soulChecksum(changed) })).toBe(true);
      expect(verifyChecksum({ ...soul, checksum: otherChecksum })).toBe(otherChecksum === original);
    }),
    { numRuns },
  );
  expect(runs).toBeGreaterThanOrEqual(numRuns);

  const sampleSize = 1000;
  const areaHits = new Map<ChangeArea, number>();
  const callHits = new Map<CallChange, number>();
  for (const change of fc.sample(changeArb, { numRuns: sampleSize, seed: 1 })) {
    areaHits.set(change.area, (areaHits.get(change.area) ?? 0) + 1);
    if (change.area === "call") callHits.set(change.callChange, (callHits.get(change.callChange) ?? 0) + 1);
  }
  for (const area of ["call", "env", "package", "version", "integrity", "recorder"] as const) {
    expect(areaHits.get(area) ?? 0).toBeGreaterThan(sampleSize / 12);
  }
  for (const kind of ["arg", "outcome", "name"] as const) {
    expect(callHits.get(kind) ?? 0).toBeGreaterThan(sampleSize / 60);
  }
});
// The checksum of `fixtures/pinned-soul.json`, computed once when this test was written.
// Never change the fixture or this value to make the test pass: a different value on any
// Supported_OS or Node version means the checksum is not stable (17.6, O20).
// CI runs this on Ubuntu with Node 22 and Node 24. Run it by hand on Windows and macOS
// until those join CI (27.7).
const PINNED_CHECKSUM = "341fede3a02802d4e4ed423f564919cd490f40e853c67e8a948561b42112d706";
describe("pinned soul checksum", () => {
  const raw = readFileSync(new URL("./fixtures/pinned-soul.json", import.meta.url), "utf8");
  const soul = JSON.parse(raw) as SoulDocument;
  // Every object inside a JSON value, so the feature checks below do not depend on where they sit.
  function objects(value: unknown): Record<string, unknown>[] {
    const found: Record<string, unknown>[] = [];
    const stack: unknown[] = [value];
    for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
      if (item === null || typeof item !== "object") continue;
      if (!Array.isArray(item)) found.push(item as Record<string, unknown>);
      stack.push(...Object.values<unknown>(item as Record<string, unknown>));
    }
    return found;
  }
  test("the fixture still holds every feature the pin is meant to cover", () => {
    // The lone surrogate is written as an escape, so it survives as text, and parses to a lone half.
    expect(raw).toContain("\\ud800");
    const strings = objects(soul.calls).filter((node) => node.t === "string" && typeof node.v === "string");
    expect(strings.some((node) => !(node.v as string).isWellFormed())).toBe(true);
    expect(objects(soul.calls).some((node) => node.t === "number" && node.v === "NaN")).toBe(true);
    // At least one tableRef points at a Value_Table entry keyed by the sha256 of its canonical JSON.
    const refs = objects(soul.calls).filter((node) => node.t === "tableRef");
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(Object.hasOwn(soul.valueTable, ref.key as string)).toBe(true);
    const entries = Object.entries(soul.valueTable);
    expect(entries.length).toBeGreaterThan(0);
    for (const [key, entry] of entries) {
      const text = canonicalJson(entry as unknown as JsonValue);
      expect(key).toBe(sha256Hex(text));
      expect(Buffer.byteLength(text, "utf8")).toBeGreaterThanOrEqual(VALUE_TABLE_THRESHOLD);
    }
    // `JSON.parse` keeps the text's key order, so this shows the raw text is not in sorted order.
    const keys = Object.keys(soul);
    expect(keys).not.toEqual([...keys].sort());
  });
  test("soulChecksum gives the pinned value, and the stored checksum verifies", () => {
    expect(soulChecksum(soul)).toBe(PINNED_CHECKSUM);
    expect(soul.checksum).toBe(PINNED_CHECKSUM);
    expect(verifyChecksum(soul)).toBe(true);
  });
  test("the same soul written with \\r\\n line endings gives the pinned value", () => {
    expect(raw).toContain("\n");
    expect(raw).not.toContain("\r");
    const crlf = raw.replace(/\n/g, "\r\n");
    expect(crlf).not.toBe(raw);
    const reparsed = JSON.parse(crlf) as SoulDocument;
    expect(soulChecksum(reparsed)).toBe(PINNED_CHECKSUM);
    expect(verifyChecksum(reparsed)).toBe(true);
  });
});
