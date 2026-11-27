// Named examples for the Value_Table (Requirements 10.4 and 17.3).
import { describe, expect, test } from "vitest";
import { soulChecksum } from "../src/checksum.js";
import { internLargeValues, type SoulCall, type SoulDocument } from "../src/soul.js";
import { encode, type TaggedValue } from "../src/tagged.js";

const tag = (value: unknown): TaggedValue => encode(value).value;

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

// Counts non-overlapping occurrences of `needle` in `text`.
const countOf = (text: string, needle: string): number => text.split(needle).length - 1;

describe("Value_Table", () => {
  // The marker makes the string unlikely to appear by chance anywhere else in the soul.
  const big = "lich-big-value:" + "x".repeat(10 * 1024);
  const calls = (): SoulCall[] =>
    Array.from({ length: 1000 }, () => ({ kind: "call", exportPath: ["parse"], args: [tag(big)], result: tag(true) }));

  test("a 10 KB string held by 1,000 calls is stored once (10.4)", () => {
    const before = soulOf(calls());
    const snapshot = structuredClone(before);
    const after = internLargeValues(before);

    expect(countOf(JSON.stringify(before), big)).toBe(1000);
    expect(countOf(JSON.stringify(after), big)).toBe(1);
    expect(before).toEqual(snapshot);

    const keys = Object.keys(after.valueTable);
    expect(keys).toHaveLength(1);
    expect(after.calls).toHaveLength(1000);
    for (const call of after.calls) {
      expect(call.args).toEqual([{ t: "tableRef", key: keys[0] }]);
    }
  });

  test("the checksum covers the Value_Table, so interning changes it (17.3)", () => {
    const before = soulOf(calls());
    const after = internLargeValues(before);
    expect(soulChecksum(after)).not.toBe(soulChecksum(before));
  });
});
