// The plain sha256 in src/sha256.ts checked against node:crypto (Requirements 1.5, 27.17, D7).
import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { sha256Hex } from "../src/sha256.js";

const nodeSha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

describe("known vectors", () => {
  // FIPS 180-4 examples and NIST test vectors, so a shared mistake with node:crypto is impossible.
  test.each([
    ["the empty string", "", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "a 56-byte text, which needs a second block for the length",
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    ],
    ["a million a characters", "a".repeat(1_000_000), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"],
  ])("%s", (_name, text, hex) => {
    expect(sha256Hex(text)).toBe(hex);
  });

  test("non-ASCII text hashes its UTF-8 bytes", () => {
    for (const text of ["é", "€uro", "😀", "日本語のテキスト"]) expect(sha256Hex(text)).toBe(nodeSha256(text));
  });

  test("a lone surrogate half hashes as U+FFFD, as TextEncoder writes it", () => {
    for (const text of ["\ud800", "\udfff", "a\ud83d", "\ude00b"]) {
      expect(sha256Hex(text)).toBe(nodeSha256(text));
      expect(sha256Hex(text)).toBe(sha256Hex(text.replace(/[\ud800-\udfff]/g, "\ufffd")));
    }
  });
});

// Any UTF-16 code unit, so lone surrogate halves and astral pairs both appear.
const codeUnit = fc.integer({ min: 0, max: 0xffff }).map((c) => String.fromCharCode(c));
const anyText = fc.oneof(
  fc.string({ unit: codeUnit, maxLength: 200 }),
  fc.string({ unit: "binary", maxLength: 200 }),
);
// A text whose UTF-8 length sits a few bytes either side of a block boundary. 55 bytes is the
// longest message whose padding fits in one block; 56 is the shortest that needs two.
const nearBoundary = fc
  .tuple(
    fc.constantFrom(55, 56, 64, 119, 120, 128),
    fc.integer({ min: -3, max: 3 }),
    fc.constantFrom("", "é", "€", "😀"),
  )
  .map(([boundary, offset, tail]) => "a".repeat(boundary + offset - utf8Length(tail)) + tail);

// Feature: core-contracts, Property 33: Plain sha256 matches node:crypto.
// Validates: Requirements 1.5, 27.17
test("Property 33: plain sha256 matches node:crypto", () => {
  let boundaryRuns = 0;
  fc.assert(
    fc.property(fc.oneof(anyText, nearBoundary), (text) => {
      const length = utf8Length(text);
      if (length >= 52 && (length % 64 >= 52 || length % 64 <= 3)) boundaryRuns++;
      expect(sha256Hex(text)).toBe(nodeSha256(text));
    }),
    { numRuns: 1000 },
  );
  // The boundary texts must really be generated, or the padding cases go unchecked.
  expect(boundaryRuns).toBeGreaterThan(100);
});
