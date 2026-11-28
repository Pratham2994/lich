// Soul examples for the Format_Validator (Requirements 8.6, 8.7, 11.4, 11.6, 11.10, 15.4, 15.9,
// 15.11, 15.13, 16.6, 16.9, 16.12, 25.4, 25.5, 26.2, 27.6, 27.11, 27.13, 27.15, 27.18).
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DEPTH_LIMIT, encode, type TaggedValue } from "../src/tagged.js";
import { validateSoul } from "../src/validate.js";

type Doc = Record<string, unknown>;
type Call = Record<string, unknown>;

const pinned = (): Doc =>
  JSON.parse(readFileSync(new URL("./fixtures/pinned-soul.json", import.meta.url), "utf8")) as Doc;

// The pinned soul's header with the given calls, Value_Table and Not_Provable_Entries.
function soulWith(calls: Call[], extra: Doc = {}): Doc {
  return { ...pinned(), calls, valueTable: {}, notProvable: [], ...extra };
}

const UNDEFINED: TaggedValue = { t: "undefined" };
const TRUE: TaggedValue = { t: "boolean", v: true };
const str = (v: string): TaggedValue => ({ t: "string", v });

function pointers(doc: unknown): string[] {
  return validateSoul(doc).errors.map((e) => e.pointer);
}

describe("soul header and walk", () => {
  test("a valid soul is accepted", () => {
    expect(validateSoul(pinned())).toEqual({ valid: true, errors: [] });
  });

  test("a soul with no integrity is rejected at /integrity", () => {
    const doc = pinned();
    delete doc.integrity;
    const result = validateSoul(doc);
    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual({ pointer: "/integrity", message: "is required" });
  });

  test("a soul with one sha1 integrity token is accepted (27.18)", () => {
    const doc = pinned();
    doc.integrity = "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=";
    expect(validateSoul(doc)).toEqual({ valid: true, errors: [] });
  });
  test("a soul whose integrity holds a sha512 and a sha1 token is rejected at /integrity (27.18)", () => {
    const doc = pinned();
    doc.integrity = `${String(doc.integrity)} sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=`;
    expect(validateSoul(doc)).toEqual({
      valid: false,
      errors: [
        {
          pointer: "/integrity",
          message: "must hold one Subresource Integrity hash, not a list: keep only the strongest, in the order sha512, sha384, sha256, sha1",
        },
      ],
    });
  });
  test("formatVersion 2 is rejected with a message naming 2 and the supported version 1", () => {
    const result = validateSoul({ ...pinned(), formatVersion: 2 });
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.pointer).toBe("/formatVersion");
    expect(result.errors[0]?.message).toMatch(/\b2\b/);
    expect(result.errors[0]?.message).toMatch(/supported versions: 1/);
  });

  test("an argument whose t is not a string is rejected at /calls/0/args/0/t", () => {
    const doc = pinned();
    const calls = doc.calls as Call[];
    calls[0] = { ...calls[0], args: [{ t: 5, v: true }] };
    const result = validateSoul(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => e.pointer)).toContain("/calls/0/args/0/t");
  });

  test("an argument nested to DEPTH_LIMIT validates without a stack overflow", () => {
    let value: TaggedValue = TRUE;
    for (let i = 0; i < DEPTH_LIMIT; i++) value = { t: "array", v: [value] };
    const doc = soulWith([{ kind: "call", exportPath: ["deep"], args: [value], result: TRUE }]);
    expect(validateSoul(doc)).toEqual({ valid: true, errors: [] });
  });
});

describe("RegExp state on a g-flag instance", () => {
  const re = /a/g;
  const tagged = (): TaggedValue => encode(re, { instanceIdFor: () => "re0" }).value;
  const lastIndex = (n: number): Record<string, TaggedValue> => ({ lastIndex: { t: "number", v: n } });

  function regexpSoul(): Doc {
    return soulWith([
      { kind: "call", exportPath: ["make"], args: [], result: tagged() },
      {
        kind: "method",
        instanceId: "re0",
        member: "exec",
        seq: 0,
        args: [str("aa")],
        result: { t: "null" },
        stateBefore: lastIndex(0),
        stateAfter: lastIndex(1),
      },
      {
        kind: "method",
        instanceId: "re0",
        member: "test",
        seq: 1,
        args: [str("aa")],
        result: TRUE,
        stateBefore: lastIndex(1),
        stateAfter: lastIndex(2),
      },
    ]);
  }

  test("encode gives a regexp with the instanceId and the g flag", () => {
    expect(tagged()).toMatchObject({ t: "regexp", flags: "g", instanceId: "re0" });
  });

  test("exec and test calls with lastIndex state are accepted", () => {
    expect(validateSoul(regexpSoul())).toEqual({ valid: true, errors: [] });
  });

  test("the exec call without stateAfter is rejected with a message naming the call", () => {
    const doc = regexpSoul();
    delete (doc.calls as Call[])[1]?.stateAfter;
    const result = validateSoul(doc);
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.pointer).toBe("/calls/1/stateAfter");
    expect(result.errors[0]?.message).toMatch(/lastIndex/);
  });
});

describe("souls joined from two processes", () => {
  const regexpIn = (p: string): TaggedValue => encode(/a/, { instanceIdFor: () => `${p}#re0` }).value;
  const callbackIn = (p: string): TaggedValue =>
    encode(function each(x: unknown) { return x; }, { callbackIdFor: () => `${p}#cb0` }).value;

  function joined(): Doc {
    const records = (p: string): Call[] => [
      { kind: "call", exportPath: ["make"], args: [], result: regexpIn(p) },
      { kind: "call", exportPath: ["each"], args: [callbackIn(p)], result: UNDEFINED },
    ];
    return soulWith([...records("p1"), ...records("p2")]);
  }

  // Every Instance_Id and Callback_Id that any Tagged_Value in the calls holds.
  function idsIn(doc: Doc): string[] {
    const ids: string[] = [];
    const stack: unknown[] = [doc.calls];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      if (Array.isArray(node)) stack.push(...(node as unknown[]));
      else if (typeof node === "object" && node !== null) {
        const rec = node as Record<string, unknown>;
        if (typeof rec.instanceId === "string" && "t" in rec) ids.push(rec.instanceId);
        if (typeof rec.callbackId === "string" && "t" in rec) ids.push(rec.callbackId);
        stack.push(...Object.values(rec));
      }
    }
    return ids;
  }

  test("a joined soul with p1# and p2# ids is accepted and every id is distinct", () => {
    const doc = joined();
    expect(validateSoul(doc)).toEqual({ valid: true, errors: [] });
    const ids = idsIn(doc);
    expect(ids.sort()).toEqual(["p1#cb0", "p1#re0", "p2#cb0", "p2#re0"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("p1#re0 naming a RegExp in one call and a plain object in another is rejected", () => {
    const doc = joined();
    (doc.calls as Call[])[2] = {
      kind: "call",
      exportPath: ["make"],
      args: [],
      result: { t: "object", v: [], proto: "object", instanceId: "p1#re0" },
    };
    const result = validateSoul(doc);
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.pointer).toBe("/calls/2/result/instanceId");
    expect(result.errors[0]?.message).toMatch(/p1#re0/);
  });
});

describe("markers, unfinished calls, tableRefs and ci sources", () => {
  const redactedCall: Call = {
    kind: "call",
    exportPath: ["login"],
    args: [{ t: "redacted", typeName: "String", reason: "secret" }],
    result: TRUE,
  };

  test("a Redacted_Marker with a redacted Not_Provable_Entry is accepted", () => {
    const doc = soulWith([redactedCall], {
      notProvable: [{ call: 0, reason: "redacted", detail: "password argument" }],
    });
    expect(validateSoul(doc)).toEqual({ valid: true, errors: [] });
  });

  test("a Redacted_Marker without its Not_Provable_Entry is rejected", () => {
    const result = validateSoul(soulWith([redactedCall]));
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.pointer).toBe("/calls/0");
    expect(result.errors[0]?.message).toMatch(/redacted/);
  });

  const outer: Call = {
    kind: "call",
    exportPath: ["each"],
    args: [{ t: "function", callbackId: "cb0", name: "", length: 1 }],
    result: UNDEFINED,
  };

  test("a callback call with duringCall naming an earlier call is accepted", () => {
    const doc = soulWith([outer, { kind: "callback", callbackId: "cb0", args: [TRUE], result: UNDEFINED, duringCall: 0 }]);
    expect(validateSoul(doc)).toEqual({ valid: true, errors: [] });
  });

  test("a callback call with duringCall naming itself is rejected", () => {
    const doc = soulWith([outer, { kind: "callback", callbackId: "cb0", args: [TRUE], result: UNDEFINED, duringCall: 1 }]);
    expect(pointers(doc)).toEqual(["/calls/1/duringCall"]);
  });

  const unfinished: Call = { kind: "call", exportPath: ["wait"], args: [] };

  test("an unfinished call with its Not_Provable_Entry is accepted", () => {
    const doc = soulWith([unfinished], {
      notProvable: [{ call: 0, reason: "unfinished-call", detail: "the test run ended first" }],
    });
    expect(validateSoul(doc)).toEqual({ valid: true, errors: [] });
  });

  test("an unfinished call without its Not_Provable_Entry is rejected", () => {
    const result = validateSoul(soulWith([unfinished]));
    expect(result.errors.map((e) => e.pointer)).toEqual(["/calls/0"]);
    expect(result.errors[0]?.message).toMatch(/unfinished-call/);
  });

  test("a tableRef to a missing key is rejected at its key", () => {
    const key = "0".repeat(64);
    const doc = soulWith([{ kind: "call", exportPath: ["f"], args: [{ t: "tableRef", key }], result: TRUE }]);
    const result = validateSoul(doc);
    expect(result.errors.map((e) => e.pointer)).toEqual(["/calls/0/args/0/key"]);
    expect(result.errors[0]?.message).toContain(key);
  });

  test("a ci source with no commit is rejected at /source/commit", () => {
    const doc = pinned();
    delete (doc.source as Doc).commit;
    const result = validateSoul(doc);
    expect(result.errors.map((e) => e.pointer)).toEqual(["/source/commit"]);
    expect(result.errors[0]?.message).toMatch(/ci/);
  });
});
