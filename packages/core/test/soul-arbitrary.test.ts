// Checks that `arbitrarySoul` builds the souls the later soul properties rely on.
import * as fc from "fast-check";
import { expect, test } from "vitest";
import type { SoulCallKind, SoulDocument } from "../src/soul.js";
import type { TaggedValue } from "../src/tagged.js";
import { arbitrarySoul } from "./arbitraries.js";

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
  expect(soul.integrity).toMatch(/^sha512-/);
  if (soul.source.kind === "ci") expect(soul.source.commit).toMatch(/^[0-9a-f]{40}$/);
}

test("arbitrarySoul builds well-linked souls with every Soul_Call kind", () => {
  const kinds = new Set<SoulCallKind>();
  fc.assert(
    fc.property(arbitrarySoul, (soul) => {
      checkSoul(soul);
      for (const call of soul.calls) kinds.add(call.kind);
    }),
    { numRuns: 200 },
  );
  expect([...kinds].sort()).toEqual(["call", "callback", "construct", "get", "method", "set"]);
});
