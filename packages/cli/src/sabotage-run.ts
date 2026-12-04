// Runs the sabotage check: the same check on copies of a passing revival that each hold one
// planted bug. Shared by `lich-cli check --sabotage` and the Power's `check` tool, so both write
// the same count into the proof's mutation section.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { check, type CheckResult } from "@lich/checker";
import type { MutationResult } from "@lich/core";
import { plantBugs } from "./sabotage.js";

export interface SabotageResult {
  file: string;
  planted: number;
  caught: number;
  bugs: { line: number; what: string; caught: boolean }[];
}

type CheckInput = Parameters<typeof check>[0];

/**
 * A run passes when every recorded call matched and no safety check or advisory failed, so CI
 * that reads only the exit code never passes an unsafe revival. A check that could not run does not.
 */
export function passed(result: CheckResult): boolean {
  if (result.kind === "environment-mismatch") return false;
  const { recordedMatched, recordedReplayed } = result.report.totals;
  const failedCheck =
    result.report.safety.some((c) => c.status === "fail") || result.report.advisories.some((a) => a.status === "fail");
  return recordedReplayed > 0 && recordedMatched === recordedReplayed && !failedCheck;
}

/** The new version's main file, from its package.json, relative to the folder. */
export function entryFile(dir: string): string {
  try {
    const main = (JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { main?: unknown }).main;
    if (typeof main === "string" && main !== "") return path.extname(main) === "" ? `${main}.js` : main;
  } catch {
    // No readable package.json: npm's own default applies.
  }
  return "index.js";
}

export async function runSabotage(input: CheckInput, onBug?: (line: number, what: string) => void): Promise<SabotageResult> {
  const newDir = input.newDir;
  const file = entryFile(newDir);
  const bugs = plantBugs(readFileSync(path.join(newDir, file), "utf8"));
  const results: SabotageResult["bugs"] = [];
  for (const bug of bugs) {
    const copy = mkdtempSync(path.join(tmpdir(), "lich-sabotage-"));
    try {
      cpSync(newDir, copy, { recursive: true });
      writeFileSync(path.join(copy, file), bug.source);
      onBug?.(bug.line, bug.what);
      let caught = true;
      try {
        const r = await check({ ...input, newDir: copy });
        caught = r.kind === "environment-mismatch" ? true : !passed(r);
      } catch {
        // A copy the checker cannot even run is a caught bug.
      }
      results.push({ line: bug.line, what: bug.what, caught });
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }
  return { file, planted: results.length, caught: results.filter((r) => r.caught).length, bugs: results };
}

// The proof keeps both counts. A pass report may not carry weakProof, so the verdict stays the
// checker's and the counts speak for themselves.
export function mutationOf(result: SabotageResult): MutationResult {
  return { status: "run", mutantsRun: result.planted, mutantsCaught: result.caught, weakProof: false };
}

export function sabotageLines(result: SabotageResult, file: string): string[] {
  const lines = [`Sabotage: ${result.caught} of ${result.planted} planted bugs caught (${file})`];
  for (const r of result.bugs.filter((x) => !x.caught)) lines.push(`  not caught: line ${r.line}, ${r.what}`);
  return lines;
}
