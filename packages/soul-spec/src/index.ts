import type { DeadReason, SoulDocument } from "@lich/core";
import { oneLine, unchanged, type Clause } from "./ears.js";
import { groupCalls, type CallGroup } from "./group.js";
import { reasonClauses } from "./reason.js";
import { callText, renderOutcome } from "./render.js";
import { packagePart, writeBugfix, writeConfig, writeDesign, writeTasks, type ClauseCounts } from "./write.js";

export interface SoulInput {
  readonly fileName: string; // shown in the Pointer_Clause, e.g. "souls/my-app.json"
  readonly soul: SoulDocument;
}

export interface AdvisoryDetail {
  readonly summary?: string;
  readonly cwes?: readonly string[]; // e.g. ["CWE-400", "CWE-1333"]
}

export interface SoulToSpecInput {
  readonly packageName: string;
  readonly revivalDir: string; // the revival folder, e.g. "revivals/<name>/", written as given
  readonly souls: readonly SoulInput[]; // one or more
  readonly deadReasons: readonly DeadReason[];
  readonly badInputs?: Readonly<Record<string, readonly string[]>>; // Advisory id to attack inputs
  readonly advisoryDetails?: Readonly<Record<string, AdvisoryDetail>>; // Advisory id to details
  readonly specId?: string;
}

export interface SpecFiles {
  readonly ".config.kiro": string;
  readonly "bugfix.md": string;
  readonly "design.md": string;
  readonly "tasks.md": string;
}

export interface SpecOutput {
  readonly folderName: string; // "revive-<Package_Part>"
  readonly files: SpecFiles;
}

const CLAUSE_CAP = 30;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// After "CONTINUE TO" the verb is bare: "returns X" becomes "return X", "throws X" becomes "throw X".
function bareVerb(outcome: string): string {
  return outcome.replace(/^(return|throw)s /, "$1 ");
}

function groupClause(group: CallGroup, packageName: string): Clause {
  return {
    condition: `the project calls ${callText(group, packageName)} (${plural(group.count, "recorded call")} like this)`,
    behaviour: bareVerb(renderOutcome(group.first, group.firstSoul)),
  };
}

function pointerClause(input: SoulToSpecInput, rest: readonly CallGroup[]): Clause {
  const calls = rest.reduce((sum, g) => sum + g.count, 0);
  return {
    condition: `the project makes any other recorded call in ${input.souls.map((s) => oneLine(s.fileName)).join(", ")}`,
    behaviour: `give the recorded result for each of the ${plural(calls, "call")} in the ${plural(rest.length, "group")} past the first ${CLAUSE_CAP}`,
  };
}

export function soulToSpec(input: SoulToSpecInput): SpecOutput {
  if (input.souls.length === 0) throw new TypeError("soulToSpec needs at least one soul");
  const part = packagePart(input.packageName);
  if (part === "") throw new TypeError(`package name gives an empty folder name: ${input.packageName}`);

  const groups = groupCalls(input.souls);
  const unchangedClauses = groups.slice(0, CLAUSE_CAP).map((g) => groupClause(g, input.packageName));
  if (groups.length > CLAUSE_CAP) unchangedClauses.push(pointerClause(input, groups.slice(CLAUSE_CAP)));
  const unchangedTexts = unchangedClauses.map(unchanged);

  const reasons = reasonClauses(input);
  const counts: ClauseCounts = {
    current: reasons.current.length,
    expected: reasons.expected.length,
    unchanged: unchangedTexts.length,
  };
  const specId = input.specId ?? globalThis.crypto.randomUUID();

  return {
    folderName: `revive-${part}`,
    files: {
      ".config.kiro": writeConfig(specId),
      "bugfix.md": writeBugfix(input, reasons.current, reasons.expected, unchangedTexts),
      "design.md": writeDesign(input, reasons.current, reasons.expected, counts),
      "tasks.md": writeTasks(input, counts),
    },
  };
}
