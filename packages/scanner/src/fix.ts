// The recommended fix for one dead name. Rules run in the design's order and the first match
// wins (Requirement 8.1 to 8.6).
import type { Advisory, DeadReason, FixKind } from "@lich/core";
import coerce from "semver/functions/coerce.js";
import gte from "semver/functions/gte.js";
import rcompare from "semver/functions/rcompare.js";
import valid from "semver/functions/valid.js";
import type { Replacement } from "./e18e.js";

export interface RecommendedFix {
  fix: FixKind;
  reason: string;
}

// Same naming as the `replaceable` reason in e18e.ts, so the fix and the reason agree.
const replacementName = (r: Replacement): string =>
  r.type === "documented" ? (r.replacementModule ?? r.id) : r.id;

const advisoriesOf = (reasons: readonly DeadReason[]): Advisory[] =>
  reasons.flatMap((r) => (r.kind === "advisory" ? r.advisories : []));

// A native replacement only helps when the project's Node already has the feature. With no
// Node version we cannot tell, so it does not match. `coerce` accepts "v22", "22" or "22.12.0".
const nodeHas = (nodeMin: string | undefined, nodeVersion: string | undefined): boolean => {
  if (nodeMin === undefined || nodeVersion === undefined) return false;
  const node = coerce(nodeVersion);
  const min = coerce(nodeMin);
  return node !== null && min !== null && gte(node, min);
};

const describe = (reason: DeadReason): string => {
  switch (reason.kind) {
    case "advisory": {
      const open = reason.advisories.find((a) => a.fixed === "none") ?? reason.advisories[0];
      if (!open) return "security advisory";
      return open.fixed === "none"
        ? `advisory ${open.id} has no fixed version`
        : `advisory ${open.id} has no usable fixed version`;
    }
    case "deprecated":
      return "deprecated on npm";
    case "archived":
      return `source repo ${reason.repoUrl} is archived`;
    case "stale":
      return `no release since ${reason.lastRelease}`;
    case "node-incompatible":
      return `breaks on Node ${reason.node}`;
    case "replaceable":
      return `replaceable by ${reason.replacements.join(", ")}`;
  }
};

export function recommendFix(
  reasons: readonly DeadReason[],
  replacements: readonly Replacement[] = [],
  nodeVersion?: string,
): RecommendedFix {
  const advisories = advisoriesOf(reasons);

  // Decision 4: no code from a malware package should stay.
  const malware = advisories.find((a) => a.id.startsWith("MAL-"));
  if (malware) return { fix: "remove", reason: `malware advisory ${malware.id}` };

  // Decision 2: one advisory without a fix still needs a revival. A fixed value that is not a
  // valid version cannot be ranked, so it cannot name the version to upgrade to.
  if (advisories.length > 0 && advisories.every((a) => valid(a.fixed) !== null)) {
    const highest = advisories.map((a) => a.fixed).sort(rcompare)[0];
    return { fix: "replace", reason: `upgrade to ${highest}` };
  }

  const removable = replacements.find(
    (r) =>
      r.type === "removal" || r.type === "simple" || (r.type === "native" && nodeHas(r.nodeMin, nodeVersion)),
  );
  if (removable) return { fix: "remove", reason: `use ${replacementName(removable)} instead` };

  const documented = replacements.find((r) => r.type === "documented");
  if (documented) return { fix: "replace", reason: `switch to ${replacementName(documented)}` };

  const first = reasons[0];
  return { fix: "revive", reason: first ? describe(first) : "no maintained alternative" };
}
