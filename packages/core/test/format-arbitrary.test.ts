// Checks that the format generators label their draws correctly and cover the cases the
// later format properties rely on. `rulesBroken` restates the Format_Validator rules from
// the design so each label can be checked before the validator exists.
import { createHash } from "node:crypto";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { PROJECT_ID_PATTERN } from "../src/afterlife.js";
import type { ProofReport, TimedInput } from "../src/report.js";
import {
  arbitraryCatalogueEntry,
  arbitraryCatalogueIndex,
  arbitraryProofReport,
  arbitraryScanResult,
  PROOF_REPORT_BREAKS,
  type ProofReportBreak,
  type ProofReportDraw,
} from "./arbitraries.js";

const projectIdPattern = new RegExp(PROJECT_ID_PATTERN);

function rulesBroken(r: ProofReport): Set<ProofReportBreak> {
  const broken = new Set<ProofReportBreak>();
  const pass = r.verdict === "pass";
  const over = (matched: number, run: number): void => void (matched > run && broken.add("matched-count"));
  over(r.totals.recordedMatched, r.totals.recordedReplayed);
  over(r.totals.variantsMatched, r.totals.variantsRun);
  for (const soul of r.souls) over(soul.matched, soul.replayed);
  for (const a of r.advisories) over(a.attackInputsSafe, a.attackInputsRun);
  if (r.nodeCompat) {
    over(r.nodeCompat.currentMatched, r.nodeCompat.currentReplayed);
    over(r.nodeCompat.nextMatched, r.nodeCompat.nextReplayed);
  }
  if (r.mutation.mutantsRun !== undefined) over(r.mutation.mutantsCaught ?? 0, r.mutation.mutantsRun);
  if (pass && r.failures.length > 0) broken.add("pass-with-failure");
  if (pass && r.safety.some((s) => s.status === "fail")) broken.add("pass-with-failed-safety");
  if (pass && r.safety.some((s) => s.status === "not run")) broken.add("pass-with-safety-not-run");
  if (pass && r.advisories.some((a) => a.status === "fail")) broken.add("pass-with-failed-advisory");
  if (pass && r.mutation.weakProof) broken.add("pass-with-weak-proof");
  if (pass && r.totals.recordedReplayed !== r.totals.recordedMatched) broken.add("pass-with-unmatched-totals");
  for (const a of r.advisories) {
    const timed: TimedInput[] = [...(a.attackTimings ?? []), ...(a.slowCases ?? [])];
    if ((pass || a.status === "pass") && timed.some((t) => t.growth === "exponential")) broken.add("exponential-growth");
    const tolerance = a.timingTolerance;
    if (a.status === "pass" && (a.slowCases ?? []).some((c) => !(c.newMs <= c.oldMs * (tolerance ?? NaN)))) {
      broken.add("slow-case-over-tolerance");
    }
    const slowInput = a.slowInput === true || a.attackTimings !== undefined || a.slowCases !== undefined;
    if (slowInput && (tolerance === undefined || !Number.isFinite(tolerance) || tolerance < 1)) broken.add("bad-timing-tolerance");
  }
  if (createHash("sha256").update(r.seed.value).digest("hex") !== r.seed.commitment) broken.add("seed-commitment");
  if (r.safety.some((s) => s.status === "not applicable" && s.detail === "")) broken.add("not-applicable-without-detail");
  if (r.souls.some((s) => s.projectId !== undefined && !projectIdPattern.test(s.projectId))) broken.add("bad-project-id");
  return broken;
}

// Each draw is labelled with the cases it covers, so the test can show every case turns up.
function labelsOf({ report, breaks }: ProofReportDraw): string[] {
  const labels = [`breaks:${breaks}`, `fix:${report.fix.kind}`];
  for (const soul of report.souls) labels.push(soul.projectId === undefined ? "soul:local" : "soul:pile");
  for (const a of report.advisories) {
    if (a.timingTolerance === 1) labels.push("tolerance:1");
    for (const t of [...(a.attackTimings ?? []), ...(a.slowCases ?? [])]) {
      labels.push(`oldGrowth:${t.oldGrowth}`);
      if (t.oldGrowth !== t.growth) labels.push("growth:differs");
    }
    for (const c of a.slowCases ?? []) if (a.timingTolerance !== undefined && c.newMs === c.oldMs * a.timingTolerance) labels.push("boundary");
  }
  return labels;
}

test("arbitraryProofReport breaks exactly the rule it names and covers the timing edge cases", () => {
  fc.assert(
    fc.property(arbitraryProofReport, ({ report, breaks }) => {
      expect([...rulesBroken(report)]).toEqual(breaks === null ? [] : [breaks]);
    }),
    { numRuns: 100 },
  );
  // About 20 rules share half the draws, so 100 random runs often miss one. Coverage is
  // checked on a fixed sample instead, and each sampled draw must break exactly its rule too.
  const seen = new Set<string>();
  for (const draw of fc.sample(arbitraryProofReport, { numRuns: 1000, seed: 1 })) {
    expect([...rulesBroken(draw.report)]).toEqual(draw.breaks === null ? [] : [draw.breaks]);
    for (const label of labelsOf(draw)) seen.add(label);
  }
  for (const label of [
    ...PROOF_REPORT_BREAKS.map((b) => `breaks:${b}`),
    "breaks:null",
    "fix:revive",
    "fix:replace",
    "fix:remove",
    "soul:local",
    "soul:pile",
    "tolerance:1",
    "oldGrowth:exponential",
    "growth:differs",
    "boundary",
  ]) {
    expect(seen).toContain(label);
  }
});

test("arbitraryScanResult lists exactly the entries with a lone replaceable reason", () => {
  let lone = 0;
  let unanswered = 0;
  fc.assert(
    fc.property(arbitraryScanResult, ({ result, loneReplaceable }) => {
      const expected = result.dead.filter((e) => e.reasons.every((r) => r.kind === "replaceable")).map((e) => e.name);
      expect(loneReplaceable).toEqual(expected);
      expect(result.dead.every((e) => e.reasons.length > 0)).toBe(true);
      expect(result.sources.map((s) => s.source).sort()).toEqual(["advisories", "npm", "replacements", "repo-host"]);
      for (const s of result.sources.filter((s) => !s.answered)) {
        for (const e of result.dead) expect(result.notChecked.some((n) => n.package === e.name && n.source === s.source)).toBe(true);
      }
      if (loneReplaceable.length > 0) lone++;
      if (result.sources.some((s) => !s.answered) && result.notChecked.length > 0) unanswered++;
    }),
    { numRuns: 100 },
  );
  expect(lone).toBeGreaterThan(0);
  expect(unanswered).toBeGreaterThan(0);
});

test("arbitraryCatalogueEntry and arbitraryCatalogueIndex point at afterlife paths", () => {
  fc.assert(
    fc.property(arbitraryCatalogueEntry, arbitraryCatalogueIndex, (entry, index) => {
      expect(entry.revival.startsWith("@lich-afterlife/")).toBe(true);
      for (const v of entry.versions) expect(v.proofReport).toContain(v.version);
      expect(new Set(index.items.map((i) => i.original)).size).toBe(index.items.length);
    }),
    { numRuns: 100 },
  );
});
