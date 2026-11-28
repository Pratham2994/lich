// Checks that `arbitrarySoul` builds the souls the later soul properties rely on.
import * as fc from "fast-check";
import { expect, test } from "vitest";
import type { SoulCallKind, SoulDocument } from "../src/soul.js";
import type { TaggedValue } from "../src/tagged.js";
import { arbitrarySoul, SRI_DIGEST_BYTES } from "./arbitraries.js";

// Instance_Ids and Value_Table keys anywhere inside a Tagged_Value.
function collect(value: TaggedValue, ids: Set<string>, keys: Set<string>): void {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) stack.push(...(node as unknown[]));
    else if (typeof node === "object" && node !== null) {
      const record = node as Record<string, unknown>;
      if (typeof record.instanceId === "string") ids.add(record.instanceId);
      if (record.t === "tableRef" && typeof record.key === "string") keys.add(record.key);
      stack.push(...Object.values(record));
    }
  }
}

function checkSoul(soul: SoulDocument): void {
  const earlierIds = new Set<string>();
  const tableKeys = new Set<string>();
  const callbackIds = new Set<string>();
  soul.calls.forEach((call, position) => {
    if (call.instanceId !== undefined) expect(earlierIds.has(call.instanceId)).toBe(true);
    if (call.callbackId !== undefined) expect(callbackIds.has(call.callbackId)).toBe(true);
    if (call.duringCall !== undefined) expect(call.duringCall).toBeLessThan(position);
    expect(call.result !== undefined && call.thrown !== undefined).toBe(false);
    if (call.result === undefined && call.thrown === undefined) {
      expect(soul.notProvable.some((entry) => entry.call === position && entry.reason === "unfinished-call")).toBe(true);
    }
    const parts = [...call.args, call.result, call.thrown].filter((part) => part !== undefined);
    for (const part of parts) {
      collect(part, earlierIds, tableKeys);
      if (part.t === "function") callbackIds.add(part.callbackId);
    }
  });
  for (const key of tableKeys) expect(soul.valueTable[key]).toBeDefined();
  expect(Object.keys(soul.valueTable).length).toBeGreaterThan(0);
  // One token whose base64 length matches the design's SRI regex: sha1 28, sha256 44, sha384 64, sha512 88.
  const [algorithm, digest] = soul.integrity.split("-") as [keyof typeof SRI_DIGEST_BYTES, string];
  expect(Object.keys(SRI_DIGEST_BYTES)).toContain(algorithm);
  expect(digest.length).toBe({ sha1: 28, sha256: 44, sha384: 64, sha512: 88 }[algorithm]);
  expect(Buffer.from(digest, "base64").length).toBe(SRI_DIGEST_BYTES[algorithm]);
  if (soul.source.kind === "ci") expect(soul.source.commit).toMatch(/^[0-9a-f]{40}$/);
}

test("arbitrarySoul builds well-linked souls with every Soul_Call kind", () => {
  const kinds = new Set<SoulCallKind>();
  const algorithms = new Set<string>();
  fc.assert(
    fc.property(arbitrarySoul, (soul) => {
      checkSoul(soul);
      for (const call of soul.calls) kinds.add(call.kind);
      algorithms.add(soul.integrity.split("-")[0] as string);
    }),
    { numRuns: 200 },
  );
  expect([...kinds].sort()).toEqual(["call", "callback", "construct", "get", "method", "set"]);
  expect([...algorithms].sort()).toEqual(["sha1", "sha256", "sha384", "sha512"]);
});
