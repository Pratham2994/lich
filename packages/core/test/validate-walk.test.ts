// The validator walk: version first, pointers and rules in messages, no throw (Requirements 11.4, 25.4, 25.5, 26.2).
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  validateCatalogueEntry,
  validateCatalogueIndex,
  validateProofReport,
  validateScanResult,
  validateSoul,
} from "../src/validate.js";
import { arbitraryProofReport, arbitrarySoul } from "./arbitraries.js";

const pinned = (): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL("./fixtures/pinned-soul.json", import.meta.url), "utf8")) as Record<
    string,
    unknown
  >;

// A soul whose first call has the given args, so the walk reaches Tagged_Values.
function soulWithArgs(args: unknown[]): Record<string, unknown> {
  const doc = pinned();
  const calls = doc.calls as Record<string, unknown>[];
  calls[0] = { ...calls[0], args };
  return doc;
}

describe("validator walk", () => {
  test("accepts a valid soul with no errors", () => {
    expect(validateSoul(pinned())).toEqual({ valid: true, errors: [] });
  });

  test("an unsupported format version gives one error naming found and supported versions", () => {
    const doc = { ...pinned(), formatVersion: 7, package: 5 };
    const result = validateSoul(doc);
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.pointer).toBe("/formatVersion");
    expect(result.errors[0]?.message).toMatch(/7/);
    expect(result.errors[0]?.message).toMatch(/supported versions: 1/);
    for (const validate of [validateProofReport, validateCatalogueEntry, validateCatalogueIndex]) {
      const other = validate({ formatVersion: 2 });
      expect(other.errors).toHaveLength(1);
      expect(other.errors[0]?.message).toMatch(/format version 2 is not supported \(supported versions: 1\)/);
    }
    // The scan format moved to 2 with the verdict groups, so 1 is now the unsupported one.
    const scanResult = validateScanResult({ formatVersion: 1 });
    expect(scanResult.errors).toHaveLength(1);
    expect(scanResult.errors[0]?.message).toMatch(/format version 1 is not supported \(supported versions: 2\)/);
  });

  test("returns every error with its JSON Pointer and the rule broken", () => {
    const doc = pinned();
    delete doc.integrity;
    (doc.env as Record<string, unknown>).node = 22;
    doc.checksum = "not-hex";
    const { valid, errors } = validateSoul(doc);
    expect(valid).toBe(false);
    expect(errors).toEqual(
      expect.arrayContaining([
        { pointer: "/integrity", message: "is required" },
        { pointer: "/env/node", message: "must be a string, found 22" },
        { pointer: "/checksum", message: "must match the pattern ^[0-9a-f]{64}$" },
      ]),
    );
  });

  test("resolves the shared Tagged_Value reference and names the bad field", () => {
    const result = validateSoul(soulWithArgs([{ t: "string", v: 5 }, { t: "bogus" }]));
    expect(result.errors).toContainEqual({
      pointer: "/calls/0/args/0/v",
      message: "must be a string, found 5",
    });
    expect(result.errors.some((e) => e.pointer === "/calls/0/args/1/t")).toBe(true);
  });

  test("a literal union lists the allowed values", () => {
    const doc = pinned();
    (doc.source as Record<string, unknown>).kind = "laptop";
    expect(validateSoul(doc).errors).toContainEqual({
      pointer: "/source/kind",
      message: 'must be "local" or "ci", found "laptop"',
    });
  });

  test("a value nested 100,000 levels deep does not throw", () => {
    let deep: unknown = { t: "null" };
    for (let i = 0; i < 100_000; i++) deep = { t: "array", v: [deep] };
    expect(validateSoul(soulWithArgs([deep]))).toEqual({ valid: true, errors: [] });

    let bad: unknown = { t: "number", v: "seven" };
    for (let i = 0; i < 100_000; i++) bad = { t: "set", v: [bad] };
    const result = validateSoul(soulWithArgs([bad]));
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.pointer.startsWith("/calls/0/args/0/v/0/v/0")).toBe(true);
    expect(result.errors[0]?.pointer.endsWith("/v")).toBe(true);
  });

  test("a cycle gives an error rather than a loop", () => {
    const node: Record<string, unknown> = { t: "set" };
    node.v = [node];
    const result = validateSoul(soulWithArgs([node]));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      {
        pointer: "/calls/0/args/0/v/0",
        message: 'must not be a cycle: this value is its own ancestor at "/calls/0/args/0"',
      },
    ]);
  });

  test("a value shared without a cycle is not a cycle", () => {
    const shared = { t: "string", v: "x" };
    expect(validateSoul(soulWithArgs([shared, shared, { t: "set", v: [shared] }])).valid).toBe(true);
  });

  test("the soul rules run after the shape check", () => {
    const doc = pinned();
    doc.integrity = "md5-abc";
    (doc.source as Record<string, unknown>).commit = "ABC";
    const calls = doc.calls as Record<string, unknown>[];
    calls[0] = { ...calls[0], thrown: { t: "null" }, args: [{ t: "tableRef", key: "0".repeat(64) }] };
    delete calls[1]?.result;
    expect(validateSoul(doc).errors).toEqual([
      { pointer: "/integrity", message: 'must be a Subresource Integrity hash such as "sha512-<base64 digest>"' },
      { pointer: "/source/commit", message: 'must be 40 lower-case hex characters, found "ABC"' },
      { pointer: "/calls/0", message: "must not hold both result and thrown" },
      {
        pointer: "/calls/0/args/0/key",
        message: `names no Value_Table entry: "${"0".repeat(64)}" is not a key in /valueTable`,
      },
      {
        pointer: "/calls/1",
        message: 'holds neither result nor thrown, so it needs a Not_Provable_Entry with reason "unfinished-call" and call 1',
      },
    ]);
  });

  test("random souls from arbitrarySoul pass the soul rules", () => {
    fc.assert(
      fc.property(arbitrarySoul, (soul) => {
        expect(validateSoul(soul)).toEqual({ valid: true, errors: [] });
      }),
      { numRuns: 100 },
    );
  });

  test("never throws on hostile input", () => {
    const getter = soulWithArgs([]);
    Object.defineProperty(getter, "package", {
      enumerable: true,
      get() {
        throw new Error("getter ran");
      },
    });
    expect(validateSoul(getter).errors).toContainEqual({
      pointer: "/package",
      message: "must be a data property, not an accessor",
    });
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    for (const input of [undefined, null, 5, "x", [], proxy, Object.create(null)]) {
      expect(() => validateSoul(input)).not.toThrow();
      expect(validateSoul(input).valid).toBe(false);
    }
  });
});

describe("Proof_Report rules", () => {
  test("accept a report that keeps every rule and reject one that breaks a rule", () => {
    fc.assert(
      fc.property(arbitraryProofReport, ({ report, breaks }) => {
        expect(validateProofReport(report).valid).toBe(breaks === null);
      }),
      { numRuns: 100 },
    );
  });

  test("a tolerance of 1e400 parsed from JSON is rejected naming the advisory and the field", () => {
    const report = fc.sample(
      arbitraryProofReport.filter((d) => d.breaks === null),
      { numRuns: 1, seed: 1 },
    )[0]?.report;
    const text = JSON.stringify({
      ...report,
      advisories: [{ advisoryId: "GHSA-big", attackInputsRun: 0, attackInputsSafe: 0, status: "not run", slowInput: true, timingTolerance: 1 }],
    }).replace('"timingTolerance":1', '"timingTolerance":1e400');
    const { valid, errors } = validateProofReport(JSON.parse(text));
    expect(valid).toBe(false);
    expect(errors).toContainEqual({
      pointer: "/advisories/0/timingTolerance",
      message: 'advisory "GHSA-big" is a slow-input advisory, so timingTolerance must be a finite number of at least 1, found Infinity',
    });
  });
});

describe("Scan_Result rules", () => {
  const scan = (dead: unknown[], answered: Partial<Record<string, boolean>> = {}): Record<string, unknown> => ({
    formatVersion: 2,
    scannedAt: "2025-01-01T00:00:00.000Z",
    lockfile: { type: "package-lock", version: "3" },
    totalPackages: 10,
    dead,
    sources: ["advisories", "npm", "repo-host", "replacements"].map((source) => ({
      source,
      fetchedAt: "2025-01-01T00:00:00.000Z",
      answered: answered[source] ?? true,
    })),
    notChecked: [],
  });
  const entry = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    name: "left-pad",
    versions: ["1.3.0"],
    direct: true,
    reasons: [{ kind: "node-incompatible", node: "24.1.0", detail: "uses process.binding" }],
    tier: "dead",
    pulse: 40,
    recommended: { fix: "revive", reason: "no maintained replacement" },
    ...extra,
  });

  test("accepts a valid result", () => {
    expect(validateScanResult(scan([entry()]))).toEqual({ valid: true, errors: [] });
  });

  // Exactly one error, at `pointer`, with a message matching `message`.
  const expectOne = (doc: unknown, pointer: string, message: RegExp): void => {
    const { errors } = validateScanResult(doc);
    expect(errors.map((e) => e.pointer)).toEqual([pointer]);
    expect(errors[0]?.message).toMatch(message);
  };

  test("each rule gives a clear message at its pointer", () => {
    expectOne(
      scan([entry({ reasons: [{ kind: "replaceable", replacements: ["pad"], source: "replacements" }] })]),
      "/dead/0/reasons",
      /"left-pad" at \/dead\/0 .*only Dead_Reason/,
    );
    expectOne(scan([entry({ direct: false })]), "/dead/0/path", /indirect dependency/);

    const missing = scan([entry()]);
    (missing.sources as unknown[]).pop();
    expectOne(missing, "/sources", /"replacements"/);

    const advisory = { kind: "advisory", advisories: [{ id: "GHSA-1", aliases: [], severity: "high", range: "<=1.3.0", fixed: "none" }] };
    expectOne(scan([entry({ reasons: [advisory] })], { advisories: false }), "/dead/0/reasons/0", /"advisories" did not answer/);

    const parsed: unknown = JSON.parse(JSON.stringify(scan([entry({ pulse: 1 })])).replace('"pulse":1', '"pulse":1e400'));
    expectOne(parsed, "/dead/0/pulse", /^must be a finite number, found Infinity$/);
    expectOne(scan([entry({ forecast: { probability: 1.5, modelVersion: "f-1" } })]), "/dead/0/forecast/probability", /^must be at most 1, found 1.5$/);

    const notChecked = scan([entry()]);
    notChecked.notChecked = [{ package: "left-pad", source: "npm", reasonKinds: ["advisory"] }];
    expectOne(notChecked, "/notChecked/0/reasonKinds/0", /"advisory" does not depend on Data_Source "npm"/);
  });
});
