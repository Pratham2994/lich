// Scan_Result examples for the Format_Validator (Requirements 21.1, 21.3 to 21.8, 21.11 to 21.18,
// 21.19, 21.20, 25.4, 25.5, 27.6, 27.19).
import { describe, expect, test } from "vitest";
import { validateScanResult, type FormatError } from "../src/validate.js";
type Doc = Record<string, unknown>;
const ACCEPTED = { valid: true, errors: [] };
const AT = "2025-01-01T00:00:00Z";
function entry(extra: Doc = {}): Doc {
  return {
    name: "left-pad",
    versions: ["1.3.0"],
    direct: true,
    reasons: [{ kind: "deprecated", versions: [{ version: "1.3.0", message: "use String.prototype.padStart" }] }],
    tier: "plan",
    pulse: 0.8,
    recommended: { fix: "replace", reason: "String.prototype.padStart does the same job" },
    ...extra,
  };
}
// A result that breaks no rule. `replacements` did not answer, so no entry holds a
// `replaceable` reason and a Not_Checked_Entry names it (21.15, 21.16).
function scan(extra: Doc = {}): Doc {
  return {
    formatVersion: 2,
    scannedAt: AT,
    lockfile: { type: "npm", version: "3" },
    totalPackages: 412,
    dead: [
      entry({
        name: "url-regex",
        versions: ["5.0.0"],
        direct: false,
        path: ["app-utils", "url-regex"],
        reasons: [
          {
            kind: "advisory",
            advisories: [
              {
                id: "GHSA-v4rh-8p82-6h5w",
                aliases: ["CVE-2020-7661"],
                severity: "high",
                range: "<=5.0.0",
                fixed: "none",
              },
            ],
          },
          { kind: "stale", lastRelease: "2019-03-01T00:00:00Z", lastCommit: "2019-04-02T00:00:00Z" },
        ],
        heartbeat: { points: [{ date: "2019-03-01", count: 4 }] },
        forecast: { probability: 0.9, modelVersion: "f1" },
        recommended: { fix: "revive", reason: "no fixed version exists" },
        revival: { exists: true, name: "@lich-afterlife/url-regex" },
      }),
      entry({
        name: "request",
        versions: ["2.87.0", "2.88.2"],
        reasons: [
          {
            kind: "deprecated",
            versions: [
              { version: "2.87.0", message: "request has been deprecated" },
              { version: "2.88.2", message: "request has been deprecated" },
            ],
          },
          { kind: "stale", lastRelease: "2020-02-11T00:00:00Z" },
        ],
        revival: { exists: false },
      }),
    ],
    sources: [
      { source: "advisories", fetchedAt: AT, answered: true },
      { source: "npm", fetchedAt: AT, answered: true },
      { source: "repo-host", fetchedAt: AT, answered: true },
      { source: "replacements", fetchedAt: AT, answered: false },
    ],
    notChecked: [{ package: "url-regex", source: "replacements", reasonKinds: ["replaceable"] }],
    ...extra,
  };
}
function errorsOf(doc: unknown): readonly FormatError[] {
  const result = validateScanResult(doc);
  expect(result.valid).toBe(false);
  return result.errors;
}
// The valid result with one Data_Source_Status changed.
function withSource(source: string, answered: boolean): Doc["sources"] {
  return (scan().sources as Doc[]).map((s) => (s.source === source ? { ...s, answered } : s));
}
describe("a valid Scan_Result", () => {
  test("is accepted", () => {
    expect(validateScanResult(scan())).toEqual(ACCEPTED);
  });
});
describe("broken Scan_Results", () => {
  test("a lone replaceable reason is rejected naming /dead/0", () => {
    const sources = withSource("replacements", true);
    const dead = [entry({ reasons: [{ kind: "replaceable", replacements: ["pad-left"], source: "replacements" }] })];
    expect(errorsOf(scan({ dead, sources, notChecked: [] }))).toContainEqual({
      pointer: "/dead/0/reasons",
      message:
        'Dead_Entry "left-pad" at /dead/0 has "replaceable" as its only Dead_Reason, so it needs at least one other Dead_Reason',
    });
  });
  test("an indirect entry with no path is rejected", () => {
    expect(errorsOf(scan({ dead: [entry({ direct: false })] }))).toContainEqual({
      pointer: "/dead/0/path",
      message:
        'Dead_Entry "left-pad" at /dead/0 is an indirect dependency, so it must hold a dependency path from a direct dependency',
    });
  });
  test("a missing Data_Source_Status is rejected", () => {
    const sources = (scan().sources as Doc[]).filter((s) => s.source !== "npm");
    expect(errorsOf(scan({ sources }))).toContainEqual({
      pointer: "/sources",
      message: 'must hold a Data_Source_Status for "npm"',
    });
  });
  test("an advisory reason while advisories did not answer is rejected", () => {
    const sources = withSource("advisories", false);
    expect(errorsOf(scan({ sources }))).toContainEqual({
      pointer: "/dead/0/reasons/0",
      message:
        'Dead_Entry "url-regex" at /dead/0 holds an "advisory" Dead_Reason, but Data_Source "advisories" did not answer, so that check must be not checked',
    });
  });
  // 27.19: the "stale" reason at /dead/1/reasons/1 while repo-host was not checked for "request".
  test("a stale reason with repo-host not checked for the same package is rejected", () => {
    const notChecked = [...(scan().notChecked as Doc[]), { package: "request", source: "repo-host", reasonKinds: ["archived", "stale"] }];
    expect(validateScanResult(scan({ notChecked }))).toEqual({
      valid: false,
      errors: [
        {
          pointer: "/dead/1/reasons/1",
          message:
            'Dead_Entry "request" at /dead/1 holds a "stale" Dead_Reason, but the Not_Checked_Entry at /notChecked/1 says Data_Source "repo-host" was not checked for this package',
        },
      ],
    });
  });
  test("the same Not_Checked_Entry on another package is accepted", () => {
    const notChecked = [...(scan().notChecked as Doc[]), { package: "chalk", source: "repo-host", reasonKinds: ["archived", "stale"] }];
    expect(validateScanResult(scan({ notChecked }))).toEqual(ACCEPTED);
  });
  test("a pulse parsed from 1e400 is rejected", () => {
    const text = JSON.stringify(scan()).replace('"pulse":0.8', '"pulse":1e400');
    expect(errorsOf(JSON.parse(text))).toContainEqual({
      pointer: "/dead/0/pulse",
      message: "must be a finite number, found Infinity",
    });
  });
  test("a Forecast probability of 1.5 is rejected", () => {
    const [first, ...rest] = scan().dead as Doc[];
    const dead = [{ ...first, forecast: { probability: 1.5, modelVersion: "f1" } }, ...rest];
    expect(errorsOf(scan({ dead }))).toContainEqual({
      pointer: "/dead/0/forecast/probability",
      message: "must be at most 1, found 1.5",
    });
  });
});
