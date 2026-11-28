// Proof_Report examples for the Format_Validator (Requirements 18.2, 18.15, 18.16, 18.17, 18.18,
// 20.1 to 20.10, 25.4, 25.5, 27.6, 27.14).
import { describe, expect, test } from "vitest";
import { sha256Hex } from "../src/checksum.js";
import type { TaggedValue } from "../src/tagged.js";
import { validateProofReport, type FormatError } from "../src/validate.js";
type Doc = Record<string, unknown>;

const ENV = { node: "22.12.0", platform: "linux", locale: "en-GB", timeZone: "Europe/London" };
const SEED = "seed-7f3a";
const INPUT: TaggedValue = { t: "string", v: "aaaaaaaaaaaaaaaaaaaaaaaa!" };
const ACCEPTED = { valid: true, errors: [] };

// A report with verdict "pass" that breaks no rule. Each test changes only what it needs.
function report(extra: Doc = {}): Doc {
  return {
    formatVersion: 1,
    package: "left-pad",
    oldVersion: "1.3.0",
    fix: { kind: "revive", name: "@lich-afterlife/left-pad", version: "1.3.1" },
    deadReasons: [{ kind: "advisory", rule: "the attack input must now be handled safely" }],
    advisories: [],
    souls: [{ checksum: "a".repeat(64), env: ENV, replayed: 3, matched: 3, allMatched: true }],
    totals: { recordedReplayed: 3, recordedMatched: 3, variantsRun: 5, variantsMatched: 5 },
    seed: { policy: "hidden until the run ends", commitment: sha256Hex(SEED), value: SEED },
    failures: [],
    mutation: { status: "run", mutantsRun: 10, mutantsCaught: 10, weakProof: false },
    safety: [{ name: "redos", status: "pass", detail: "no catastrophic backtracking" }],
    diff: { inline: "--- a/index.js\n+++ b/index.js\n" },
    specRef: ".kiro/specs/revive-left-pad",
    aiCredits: 0,
    startedAt: "2025-01-01T00:00:00Z",
    endedAt: "2025-01-01T00:01:00Z",
    stepMs: { check: 60000 },
    notProvable: [],
    verdict: "pass",
    ...extra,
  };
}

const timed = (oldMs: number, newMs: number, growth = "none", oldGrowth = "none"): Doc => ({
  input: INPUT,
  oldMs,
  newMs,
  oldGrowth,
  growth,
});

// A slow-input advisory that passes, with one attack input and one Slow_Case.
function slowAdvisory(extra: Doc = {}): Doc {
  return {
    advisoryId: "GHSA-slow",
    attackInputsRun: 1,
    attackInputsSafe: 1,
    status: "pass",
    slowInput: true,
    timingTolerance: 1.5,
    attackTimings: [timed(5000, 2)],
    slowCases: [timed(100, 120)],
    ...extra,
  };
}

function errorsOf(doc: unknown): readonly FormatError[] {
  const result = validateProofReport(doc);
  expect(result.valid).toBe(false);
  return result.errors;
}

const notPass = 'so the verdict must not be "pass"';

describe("valid reports for each fix kind", () => {
  test("a revive with a revival name and version is accepted", () => {
    expect(validateProofReport(report())).toEqual(ACCEPTED);
  });
  test("a replace with a package name and version is accepted", () => {
    const doc = report({ fix: { kind: "replace", name: "string-pad", version: "2.0.0" } });
    delete doc.diff;
    delete doc.specRef;
    expect(validateProofReport(doc)).toEqual(ACCEPTED);
  });
  test("a remove with no package is accepted", () => {
    const doc = report({ fix: { kind: "remove" } });
    delete doc.diff;
    delete doc.specRef;
    expect(validateProofReport(doc)).toEqual(ACCEPTED);
  });
});

describe("20.1: a matched count larger than its run or replayed count", () => {
  test("a soul entry", () => {
    const souls = [{ checksum: "a".repeat(64), env: ENV, replayed: 3, matched: 4, allMatched: true }];
    expect(errorsOf(report({ souls }))).toContainEqual({
      pointer: "/souls/0/matched",
      message: "matched (4) must not be larger than replayed (3)",
    });
  });
  test("the recorded totals", () => {
    const totals = { recordedReplayed: 3, recordedMatched: 4, variantsRun: 5, variantsMatched: 5 };
    expect(errorsOf(report({ totals }))).toContainEqual({
      pointer: "/totals/recordedMatched",
      message: "recordedMatched (4) must not be larger than recordedReplayed (3)",
    });
  });
  test("the variant totals", () => {
    const totals = { recordedReplayed: 3, recordedMatched: 3, variantsRun: 5, variantsMatched: 6 };
    expect(errorsOf(report({ totals }))).toContainEqual({
      pointer: "/totals/variantsMatched",
      message: "variantsMatched (6) must not be larger than variantsRun (5)",
    });
  });
  test("an advisory", () => {
    const advisories = [{ advisoryId: "GHSA-a", attackInputsRun: 2, attackInputsSafe: 3, status: "pass" }];
    expect(errorsOf(report({ advisories }))).toContainEqual({
      pointer: "/advisories/0/attackInputsSafe",
      message: "attackInputsSafe (3) must not be larger than attackInputsRun (2)",
    });
  });
  test("nodeCompat on the current and the next Node", () => {
    const nodeCompat = {
      currentNode: "22.12.0",
      nextNode: "24.0.0",
      currentReplayed: 3,
      currentMatched: 4,
      nextReplayed: 3,
      nextMatched: 5,
    };
    const errors = errorsOf(report({ nodeCompat }));
    expect(errors).toContainEqual({
      pointer: "/nodeCompat/currentMatched",
      message: "currentMatched (4) must not be larger than currentReplayed (3)",
    });
    expect(errors).toContainEqual({
      pointer: "/nodeCompat/nextMatched",
      message: "nextMatched (5) must not be larger than nextReplayed (3)",
    });
  });
  test("the mutation counts", () => {
    const mutation = { status: "run", mutantsRun: 10, mutantsCaught: 11, weakProof: false };
    expect(errorsOf(report({ mutation }))).toContainEqual({
      pointer: "/mutation/mutantsCaught",
      message: "mutantsCaught (11) must not be larger than mutantsRun (10)",
    });
  });
});

describe("20.2 to 20.5: a pass verdict with an entry that contradicts it", () => {
  test("20.2: a failure entry", () => {
    const failures = [{ from: { variant: "v1" }, input: INPUT, oldOutcome: INPUT, newOutcome: INPUT }];
    expect(errorsOf(report({ failures }))).toContainEqual({
      pointer: "/failures/0",
      message: `is a failure entry, ${notPass}`,
    });
  });
  test.each(["fail", "not run"])('20.3: a safety check with status "%s"', (status) => {
    const safety = [{ name: "no-eval", status, detail: "checked" }];
    expect(errorsOf(report({ safety }))).toContainEqual({
      pointer: "/safety/0/status",
      message: `safety check "no-eval" has status "${status}", ${notPass}`,
    });
  });
  test('20.4: an advisory with status "fail"', () => {
    const advisories = [{ advisoryId: "GHSA-a", attackInputsRun: 2, attackInputsSafe: 1, status: "fail" }];
    expect(errorsOf(report({ advisories }))).toContainEqual({
      pointer: "/advisories/0/status",
      message: `advisory "GHSA-a" has status "fail", ${notPass}`,
    });
  });
  test("20.4: weakProof set", () => {
    const mutation = { status: "run", mutantsRun: 10, mutantsCaught: 4, weakProof: true };
    expect(errorsOf(report({ mutation }))).toContainEqual({
      pointer: "/mutation/weakProof",
      message: `is set, ${notPass}`,
    });
  });
  test("20.5: recordedReplayed and recordedMatched differ", () => {
    const totals = { recordedReplayed: 4, recordedMatched: 3, variantsRun: 5, variantsMatched: 5 };
    expect(errorsOf(report({ totals }))).toContainEqual({
      pointer: "/totals",
      message: 'recordedReplayed (4) must equal recordedMatched (3) when the verdict is "pass"',
    });
  });
});

describe("20.8 and 20.9", () => {
  test("20.8: a commitment that is not the sha256 of the seed value", () => {
    const seed = { policy: "hidden", commitment: sha256Hex("another seed"), value: SEED };
    expect(errorsOf(report({ seed }))).toContainEqual({
      pointer: "/seed/commitment",
      message: "seed.commitment must be the lower-case hex sha256 of seed.value",
    });
  });
  test('20.9: a "not applicable" safety check with an empty detail', () => {
    const safety = [{ name: "licence", status: "not applicable", detail: "" }];
    expect(errorsOf(report({ safety }))).toContainEqual({
      pointer: "/safety/0/detail",
      message: 'safety check "licence" has status "not applicable", so its detail must give the reason',
    });
  });
});

describe("20.6: exponential growth", () => {
  test("a pass report with an attack input whose new growth is exponential is rejected", () => {
    const advisories = [slowAdvisory({ attackTimings: [timed(5000, 2), timed(5000, 3, "exponential")] })];
    const errors = errorsOf(report({ advisories }));
    const error = errors.find((e) => e.pointer === "/advisories/0/attackTimings/1/growth");
    expect(error?.message).toMatch(/^advisory "GHSA-slow", attack input 1, has growth "exponential" for the new version, but /);
  });
  test("exponential only in oldGrowth is accepted", () => {
    const advisories = [slowAdvisory({ attackTimings: [timed(5000, 2, "none", "exponential")] })];
    expect(validateProofReport(report({ advisories }))).toEqual(ACCEPTED);
  });
  test("a fail report with a failing advisory that holds an exponential case is accepted", () => {
    const advisories = [
      slowAdvisory({ status: "fail", attackInputsSafe: 0, attackTimings: [timed(5000, 9000, "exponential")] }),
    ];
    expect(validateProofReport(report({ advisories, verdict: "fail" }))).toEqual(ACCEPTED);
  });
});

describe("20.10: timingTolerance on a slow-input advisory", () => {
  const field = /^advisory "GHSA-slow" is a slow-input advisory, so .*timingTolerance/;
  const at = "/advisories/0/timingTolerance";
  const toleranceErrors = (doc: unknown): FormatError[] =>
    errorsOf(doc).filter((e) => e.pointer === at && field.test(e.message));

  test("a missing tolerance is rejected", () => {
    const advisory = slowAdvisory();
    delete advisory.timingTolerance;
    expect(errorsOf(report({ advisories: [advisory] }))).toContainEqual({
      pointer: at,
      message: 'advisory "GHSA-slow" is a slow-input advisory, so it must hold timingTolerance',
    });
  });
  test("a tolerance of 0.5 is rejected", () => {
    const errors = toleranceErrors(report({ advisories: [slowAdvisory({ timingTolerance: 0.5 })] }));
    expect(errors.map((e) => e.message)).toContainEqual(expect.stringMatching(/found 0\.5$/));
  });
  test("a tolerance of Infinity built in memory is rejected", () => {
    const errors = toleranceErrors(report({ advisories: [slowAdvisory({ timingTolerance: Infinity })] }));
    expect(errors.map((e) => e.message)).toContainEqual(expect.stringMatching(/found Infinity$/));
  });
  test("a tolerance of 1e400 parsed from JSON text is rejected", () => {
    const text = JSON.stringify(report({ advisories: [slowAdvisory({ timingTolerance: 1.25 })] }));
    const parsed: unknown = JSON.parse(text.replace('"timingTolerance":1.25', '"timingTolerance":1e400'));
    const errors = toleranceErrors(parsed);
    expect(errors.map((e) => e.message)).toContainEqual(expect.stringMatching(/found Infinity$/));
  });
});

describe("20.7: the Slow_Case timing boundary", () => {
  const withCase = (tolerance: number, oldMs: number, newMs: number): Doc =>
    report({ advisories: [slowAdvisory({ timingTolerance: tolerance, slowCases: [timed(oldMs, newMs)] })] });

  test("newMs exactly oldMs times the tolerance is accepted", () => {
    expect(validateProofReport(withCase(1.5, 100, 150))).toEqual(ACCEPTED);
  });
  test("newMs just over oldMs times the tolerance is rejected", () => {
    expect(errorsOf(withCase(1.5, 100, 150.001))).toContainEqual({
      pointer: "/advisories/0/slowCases/0/newMs",
      message: 'advisory "GHSA-slow" has status "pass", but Slow_Case 0 has newMs 150.001, more than oldMs 100 times timingTolerance 1.5',
    });
  });
  test("a tolerance of exactly 1 with newMs equal to oldMs is accepted", () => {
    expect(validateProofReport(withCase(1, 100, 100))).toEqual(ACCEPTED);
  });
});

describe("18.2: project ids on soul entries", () => {
  const withProject = (projectId?: string): Doc => {
    const soul: Doc = { checksum: "a".repeat(64), env: ENV, replayed: 3, matched: 3, allMatched: true };
    if (projectId !== undefined) soul.projectId = projectId;
    return report({ souls: [soul] });
  };
  test('projectId "acme-shop" is accepted', () => {
    expect(validateProofReport(withProject("acme-shop"))).toEqual(ACCEPTED);
  });
  test("no projectId is accepted", () => {
    expect(validateProofReport(withProject())).toEqual(ACCEPTED);
  });
  test('projectId "Acme/Shop" is rejected at its pointer', () => {
    expect(errorsOf(withProject("Acme/Shop")).map((e) => e.pointer)).toContain("/souls/0/projectId");
  });
});
