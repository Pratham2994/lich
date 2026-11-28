// Current and Expected clauses that follow from why the package is dead (Requirement 6), so
// the fix the spec asks for matches the allowed difference in proof-rules.md.
import type { Advisory, DeadReason, SoulDocument, TaggedValue } from "@lich/core";
import { oneLine, type Clause } from "./ears.js";
import type { SoulToSpecInput } from "./index.js";

const UNCHANGED_CONDITION = "the recorded calls run";
const ZERO_DIFFERENCES = "give zero differences from the recorded results";
const DEPENDS = "the project depends on the package";

// Object.hasOwn keeps an id such as "__proto__" from reading the prototype.
function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

function isRegexp(value: TaggedValue | undefined, soul: SoulDocument): boolean {
  if (value === undefined) return false;
  const resolved = value.t === "tableRef" ? own(soul.valueTable, value.key) : value;
  return resolved?.t === "regexp";
}

function anyRegexpCall(input: SoulToSpecInput): boolean {
  return input.souls.some(({ soul }) =>
    soul.calls.some((call) => isRegexp(call.result, soul) || call.args.some((arg) => isRegexp(arg, soul))),
  );
}

export function isSlowInput(advisoryId: string, input: SoulToSpecInput): boolean {
  const cwes = own(input.advisoryDetails, advisoryId)?.cwes ?? [];
  if (cwes.includes("CWE-1333")) return true;
  return cwes.includes("CWE-400") && anyRegexpCall(input);
}

// The first form whose data exists. An empty Bad_Inputs list or summary says nothing about the
// attack, so it falls back like a missing one.
function advisoryCondition(advisory: Advisory, input: SoulToSpecInput): string {
  const bad = own(input.badInputs, advisory.id);
  if (bad !== undefined && bad.length > 0) {
    return `the package receives the attack input for ${label(advisory)}: ${oneLine(bad.join("; "))}`;
  }
  const summary = own(input.advisoryDetails, advisory.id)?.summary;
  if (summary !== undefined && oneLine(summary) !== "") {
    return `the package receives the attack input for ${label(advisory)} (${oneLine(summary)})`;
  }
  return `the package receives an input of the kind described in ${label(advisory)}`;
}

function label(advisory: Advisory): string {
  const id = oneLine(advisory.id);
  if (advisory.aliases.length === 0) return id;
  return `${id}, also ${advisory.aliases.map(oneLine).join(", ")}`;
}

function advisoryPair(advisory: Advisory, input: SoulToSpecInput): [Clause, Clause] {
  const condition = advisoryCondition(advisory, input);
  if (isSlowInput(advisory.id, input)) {
    return [
      { condition, behaviour: "takes time that grows faster than linear in the input length" },
      { condition, behaviour: "return within the check's time limit, and nothing else may change" },
    ];
  }
  return [
    { condition, behaviour: "handles it unsafely" },
    { condition, behaviour: "handle it safely, and nothing else may change" },
  ];
}

function reasonPairs(reason: DeadReason, input: SoulToSpecInput): [Clause, Clause][] {
  switch (reason.kind) {
    case "advisory":
      return reason.advisories.map((advisory) => advisoryPair(advisory, input));
    case "node-incompatible": {
      const node = oneLine(reason.node);
      return [
        [
          { condition: `the package runs on Node ${node}`, behaviour: `fails: ${oneLine(reason.detail)}` },
          {
            condition: UNCHANGED_CONDITION,
            behaviour: `give zero differences on the current Node and also pass on Node ${node}`,
          },
        ],
      ];
    }
    case "deprecated": {
      const versions = reason.versions.map((v) => `${oneLine(v.version)}: ${oneLine(v.message)}`).join("; ");
      return [
        [
          { condition: DEPENDS, behaviour: `is unmaintained because npm marks it deprecated (${versions})` },
          { condition: UNCHANGED_CONDITION, behaviour: ZERO_DIFFERENCES },
        ],
      ];
    }
    case "archived":
      return [
        [
          {
            condition: DEPENDS,
            behaviour: `is unmaintained because its source repo ${oneLine(reason.repoUrl)} was archived on ${oneLine(reason.archivedAt)}`,
          },
          { condition: UNCHANGED_CONDITION, behaviour: ZERO_DIFFERENCES },
        ],
      ];
    case "stale":
      return [
        [
          { condition: DEPENDS, behaviour: `is unmaintained because its last release was on ${oneLine(reason.lastRelease)}` },
          { condition: UNCHANGED_CONDITION, behaviour: ZERO_DIFFERENCES },
        ],
      ];
    case "replaceable":
      return [];
  }
}

// One walk in list order, so several reasons give every matching clause in that order (6.7).
export function reasonClauses(input: SoulToSpecInput): { current: Clause[]; expected: Clause[] } {
  const current: Clause[] = [];
  const expected: Clause[] = [];
  for (const reason of input.deadReasons) {
    for (const [c, e] of reasonPairs(reason, input)) {
      current.push(c);
      expected.push(e);
    }
  }
  return { current, expected };
}
