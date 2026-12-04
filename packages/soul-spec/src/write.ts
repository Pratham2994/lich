// Builds the folder name and the text of the four generated files (Requirements 2, 5, 7 and 8).
// Each writer builds an array of lines and joins them with "\n", so every file ends with one "\n".
import type { DeadReason } from "@lich/core";
import { current, expected, oneLine, type Clause } from "./ears.js";
import type { SoulToSpecInput } from "./index.js";
import { isSlowInput } from "./reason.js";

export interface ClauseCounts {
  readonly current: number;
  readonly expected: number;
  readonly unchanged: number; // includes the Pointer_Clause
}

export function packagePart(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function writeConfig(specId: string): string {
  return `{"specId": ${JSON.stringify(specId)}, "workflowType": "requirements-first", "specType": "bugfix"}\n`;
}

function toText(lines: readonly string[]): string {
  return lines.join("\n") + "\n";
}

// "2.1, 2.2, 2.3" for section 2 with three clauses; an empty list is "none".
function numbers(section: number, count: number): string {
  if (count === 0) return "none";
  return Array.from({ length: count }, (_, i) => `${section}.${i + 1}`).join(", ");
}

function distinct(values: readonly string[]): string[] {
  return [...new Set(values)];
}

// "this reason: advisory" for one kind, "these reasons: advisory, stale" for more.
function kindsText(reasons: readonly DeadReason[]): string {
  const kinds = distinct(reasons.map((r) => r.kind));
  if (kinds.length === 0) return "these reasons: none";
  return `${kinds.length === 1 ? "this reason" : "these reasons"}: ${kinds.join(", ")}`;
}

function fileNames(input: SoulToSpecInput): string {
  return input.souls.map((s) => oneLine(s.fileName)).join(", ");
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// Each clause is its own paragraph, so a Markdown viewer does not run two clauses together.
function clauseLines(section: number, texts: readonly string[]): string[] {
  const out: string[] = [];
  texts.forEach((text, i) => {
    out.push(`${section}.${i + 1} ${text}`, "");
  });
  return out;
}

export function writeBugfix(
  input: SoulToSpecInput,
  currentClauses: Clause[],
  expectedClauses: Clause[],
  unchanged: string[],
): string {
  const versions = distinct(input.souls.map((s) => oneLine(s.soul.version))).join(", ");
  const total = input.souls.reduce((sum, s) => sum + s.soul.calls.length, 0);
  const lines = [
    "# Bugfix Requirements Document",
    "",
    "## Introduction",
    "",
    `${input.packageName}@${versions} is dead for ${kindsText(input.deadReasons)}. ` +
      "This spec asks for the smallest change that removes the defect below and keeps every recorded call the same. " +
      `The souls are ${fileNames(input)}, with ${plural(total, "recorded call")}.`,
    "",
    "## Bug Analysis",
    "",
    "### Current Behavior (Defect)",
    "",
    ...clauseLines(1, currentClauses.map(current)),
    "### Expected Behavior (Correct)",
    "",
    ...clauseLines(2, expectedClauses.map(expected)),
    "### Unchanged Behavior (Regression Prevention)",
    "",
    ...clauseLines(3, unchanged),
  ];
  // The last clause section leaves a blank line; drop it so the file ends with exactly one "\n".
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return toText(lines);
}

function deprecatedText(reason: Extract<DeadReason, { kind: "deprecated" }>): string {
  return reason.versions.map((v) => `${oneLine(v.version)}: ${oneLine(v.message)}`).join("; ");
}

function bugDetailLines(input: SoulToSpecInput): string[] {
  const out: string[] = [];
  for (const reason of input.deadReasons) {
    switch (reason.kind) {
      case "advisory":
        for (const a of reason.advisories) {
          const aliases = a.aliases.length > 0 ? `, also ${a.aliases.map(oneLine).join(", ")}` : "";
          out.push(
            `- ${oneLine(a.id)}${aliases}, severity ${oneLine(a.severity)}, range ${oneLine(a.range)}, fixed ${oneLine(a.fixed)}`,
          );
          const detail = input.advisoryDetails?.[a.id];
          if (detail?.cwes !== undefined && detail.cwes.length > 0) {
            out.push(`  - CWE: ${detail.cwes.map(oneLine).join(", ")}`);
          }
          if (detail?.summary !== undefined && oneLine(detail.summary) !== "") {
            out.push(`  - Summary: ${oneLine(detail.summary)}`);
          }
        }
        break;
      case "node-incompatible":
        out.push(`- Breaks on Node ${oneLine(reason.node)}: ${oneLine(reason.detail)}`);
        break;
      case "deprecated":
        out.push(`- npm marks it deprecated (${deprecatedText(reason)})`);
        break;
      case "archived":
        out.push(`- Its source repo ${oneLine(reason.repoUrl)} was archived on ${oneLine(reason.archivedAt)}`);
        break;
      case "stale":
        out.push(`- Its last release was on ${oneLine(reason.lastRelease)}`);
        break;
      case "replaceable":
        break;
    }
  }
  return out;
}

const UNMAINTAINED_CAUSE = "- There is no behaviour defect. The package is only unmaintained.";

// One sentence per reason kind, in Dead_Reasons order. Kinds that share a sentence write it once.
function rootCauseLines(input: SoulToSpecInput): string[] {
  const out: string[] = [];
  for (const reason of input.deadReasons) {
    switch (reason.kind) {
      case "advisory":
        for (const a of reason.advisories) {
          out.push(
            isSlowInput(a.id, input)
              ? "- The package uses a regular expression whose matching time grows faster than linear in the input length."
              : "- The code path named in the advisory does not check the attack input.",
          );
        }
        break;
      case "node-incompatible":
        out.push(`- The package uses behaviour that changed in Node ${oneLine(reason.node)}.`);
        break;
      case "deprecated":
      case "archived":
      case "stale":
        out.push(UNMAINTAINED_CAUSE);
        break;
      case "replaceable":
        break;
    }
  }
  return distinct(out);
}

// The allowed difference from proof-rules.md, one rule per reason kind, in Dead_Reasons order.
function fixRuleLines(input: SoulToSpecInput): string[] {
  const out: string[] = [];
  for (const reason of input.deadReasons) {
    switch (reason.kind) {
      case "advisory":
        out.push("- Handle the attack input safely, and change nothing else.");
        break;
      case "node-incompatible":
        out.push(
          `- Give zero differences on the current Node, and make the same calls pass on Node ${oneLine(reason.node)}.`,
        );
        break;
      case "deprecated":
      case "archived":
      case "stale":
        out.push("- Give zero differences.");
        break;
      case "replaceable":
        break;
    }
  }
  return distinct(out);
}

export function writeDesign(
  input: SoulToSpecInput,
  currentClauses: Clause[],
  expectedClauses: Clause[],
  counts: ClauseCounts,
): string {
  const dir = input.revivalDir;
  const lines = [
    `# ${input.packageName} Bugfix Design`,
    "",
    "## Overview",
    `${input.packageName} is dead for ${kindsText(input.deadReasons)}. ` +
      "The fix is the smallest change to the package that gives the Expected Behavior and keeps every recorded call the same. " +
      "The Lich `check` tool proves it by replaying the souls against the old and new versions.",
    "",
    "## Glossary",
    `- Soul: the recorded calls listed in ${fileNames(input)}.`,
    "- Bug Condition: the inputs named in Current Behavior (1.x).",
    `- Revival folder: \`${dir}\`, the only place the fix may change.`,
    "- The Lich `check` tool: the plain-code check that replays the souls against the old and new versions.",
    "",
    "## Bug Details",
    ...bugDetailLines(input),
    ...currentClauses.map((c, i) => `- 1.${i + 1} ${c.condition}`),
    "",
    "## Expected Behavior",
    ...expectedClauses.map((c, i) => `- 2.${i + 1} ${c.behaviour}`),
    "",
    "## Hypothesized Root Cause",
    ...rootCauseLines(input),
    "",
    "## Fix Implementation",
    ...fixRuleLines(input),
    `Make the smallest change, and only inside \`${dir}\`.`,
    "",
    "## Correctness Properties",
    "",
    "### Property 1: Bug Condition",
    "For every input in Current Behavior, the fixed package gives the Expected Behavior.",
    "Checked by the Lich `check` tool.",
    `**Validates: Requirements ${numbers(2, counts.expected)}**`,
    "",
    "### Property 2: Preservation",
    "For every recorded call in the souls, the fixed package gives the recorded result.",
    "Checked by the Lich `check` tool.",
    `**Validates: Requirements ${numbers(3, counts.unchanged)}**`,
    "",
    "## Testing Strategy",
    "Run the Lich `check` tool. It replays the souls and generated variants against the old and new versions " +
      "and allows only the difference this spec states.",
  ];
  return toText(lines);
}

export function writeTasks(input: SoulToSpecInput, counts: ClauseCounts): string {
  const dir = input.revivalDir;
  const lines = [
    "# Implementation Plan",
    "",
    "## Overview",
    `Fix ${input.packageName} inside \`${dir}\`, proved by the Lich \`check\` tool.`,
    "",
    "## Tasks",
    "",
    "- [ ] 1. Show the bug on the unfixed code",
    "  - Run the Lich `check` tool on the unfixed package and confirm the Current Behavior inputs fail.",
    `  - _Requirements: ${numbers(1, counts.current)}_`,
    "",
    "- [ ] 2. Confirm the souls pass on the unfixed code",
    "  - Run the Lich `check` tool on the unfixed package and confirm every recorded call matches.",
    `  - _Requirements: ${numbers(3, counts.unchanged)}_`,
    "",
    "- [ ] 3. Fix the package",
    `  - [ ] 3.1 Make the smallest change inside \`${dir}\` that gives the Expected Behavior`,
    `    - _Requirements: ${numbers(2, counts.expected)}_`,
    "  - [ ] 3.2 Re-run step 1 with the Lich `check` tool and confirm the bug is gone",
    "  - [ ] 3.3 Re-run step 2 with the Lich `check` tool and confirm every recorded call still matches",
    "",
    "- [ ] 4. Checkpoint: the Lich `check` tool passes with zero failures",
    "",
    "## Notes",
    "- Do not edit the souls, the recorded fixtures or the check.",
    `- The change stays inside \`${dir}\`.`,
  ];
  return toText(lines);
}
