// The verdict for one scanned package: which group it sits in, what the user should do, and its
// Pulse (health from 0 to 100) with every point explained. Rules run in a fixed order and the
// first one that applies decides the step; the group comes from the same facts, never from the
// score alone. A package is "dead" only when no fix exists and nobody maintains it.
import type { Advisory, DeadReason, PulsePoint, ScanStep, ScanTier } from "@lich/core";
import semver from "semver";
import type { Replacement } from "./e18e.js";
import type { PackageState } from "./state.js";

export interface Verdict {
  tier: ScanTier;
  step: ScanStep;
  reason: string;
  command?: string;
  target?: { name: string; version?: string };
  pulse: number;
  breakdown: PulsePoint[];
}

export interface VerdictInput {
  state: PackageState;
  replacements: readonly Replacement[];
  nodeVersion?: string;
  revivalExists: boolean;
  now: Date;
  canUpdateDirectParent: (name: string) => boolean;
  // The dependency ranges of every published version of a parent, newest last; undefined when
  // npm did not answer. Only asked for when a parent pins a line without the fix.
  parentVersions: (name: string) => Promise<ParentVersion[] | undefined>;
}

export interface ParentVersion {
  version: string;
  ranges: Record<string, string>;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YEAR_MS = 365.25 * 24 * 3600 * 1000;

export function monthYear(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${MONTHS[d.getUTCMonth()] ?? ""} ${d.getUTCFullYear()}`;
}

const npmPage = (name: string): string => `https://www.npmjs.com/package/${name}`;
const osvPage = (id: string): string => `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;

type Severity = "critical" | "high" | "moderate" | "low" | "unknown";

// OSV gives the database's label when it has one, else a CVSS vector; a vector alone counts
// as moderate, since its score is not in the record.
function severityOf(a: Advisory): Severity {
  const s = a.severity.toLowerCase();
  if (s === "critical" || s === "high" || s === "low") return s;
  if (s === "moderate" || s === "medium") return "moderate";
  return "unknown";
}

const SEVERITY_POINTS: Record<Severity, number> = { critical: 40, high: 30, moderate: 20, low: 10, unknown: 20 };
/** How a Pulse line names an advisory of each severity. */
const HOLE_WORDS: Record<Severity, string> = {
  critical: "Critical security hole",
  high: "High-risk security hole",
  moderate: "Medium-risk security hole",
  low: "Low-risk security hole",
  unknown: "Security hole",
};
const serious = (s: Severity): boolean => s === "critical" || s === "high";

const isMalware = (a: Advisory): boolean => a.id.startsWith("MAL-");
const hasFix = (a: Advisory): boolean => semver.valid(a.fixed) !== null;

// The same release line: the same major, or for 0.x the same minor, since npm's caret treats a
// 0.x minor as breaking.
function sameLine(a: string, b: string): boolean {
  const va = semver.parse(a);
  const vb = semver.parse(b);
  if (!va || !vb) return false;
  if (va.major !== vb.major) return false;
  return va.major > 0 || va.minor === vb.minor;
}

function satisfies(version: string, range: string): boolean {
  try {
    return semver.satisfies(version, range, { includePrerelease: false });
  } catch {
    return false;
  }
}

function highestInstalled(state: PackageState): string | undefined {
  const valid = state.versions.filter((v) => semver.valid(v) !== null).sort(semver.compare);
  return valid[valid.length - 1];
}

const advisoriesOf = (reasons: readonly DeadReason[]): Advisory[] =>
  reasons.flatMap((r) => (r.kind === "advisory" ? r.advisories : []));

const reasonOf = <K extends DeadReason["kind"]>(reasons: readonly DeadReason[], kind: K) =>
  reasons.find((r): r is Extract<DeadReason, { kind: K }> => r.kind === kind);

// A package someone still looks after: a release or a commit in the last year, not archived.
function maintained(state: PackageState, now: Date): boolean {
  if (reasonOf(state.reasons, "archived")) return false;
  const recent = (iso: string | undefined): boolean =>
    iso !== undefined && now.getTime() - Date.parse(iso) < YEAR_MS;
  return recent(state.lastRelease) || recent(state.lastCommit);
}

// A deprecation message that names the package to use instead: "use X instead", "moved to X",
// "renamed to X", "replaced by X", "is now X", "is now published under X", "please use X". Only an npm-shaped name counts.
const NAME = String.raw`(@[a-z0-9-~][a-z0-9-._~]*\/[a-z0-9-~][a-z0-9-._~]*|[a-z0-9-~][a-z0-9-._~]*)`;
const SUCCESSOR = new RegExp(
  String.raw`(?:use|moved to|renamed to|replaced by|is now(?:\s+(?:published|released|available))?(?:\s+(?:under|as))?|published (?:under|as)|switch to|migrate to|in favou?r of)\s+(?:the\s+)?(?:package\s+)?[\x60"'“]?` +
    NAME +
    String.raw`[\x60"'”]?`,
  "i",
);
const NATIVE_HINT = /\b(?:native|built-?in|String\.prototype|Array\.prototype|Object\.\w+|node:|globalThis|structuredClone|fetch\(\))/i;
const STOP_WORDS = new Set(["a", "an", "the", "it", "this", "version", "v", "latest", "instead", "native", "npm", "node", "nodejs"]);

export function successorOf(message: string, self: string): string | undefined {
  const match = SUCCESSOR.exec(message);
  const name = match?.[1]?.toLowerCase();
  if (name === undefined || STOP_WORDS.has(name) || name === self || /^\d/.test(name)) return undefined;
  return name;
}

// e18e names a "simple" replacement by a snippet id such as `snippet::is-number`.
const readable = (name: string): string => (name.startsWith("snippet::") ? "a one-line snippet" : name);
const replacementName = (r: Replacement): string => readable(r.type === "documented" ? (r.replacementModule ?? r.id) : r.id);

function nodeHas(nodeMin: string | undefined, nodeVersion: string | undefined): boolean {
  if (nodeMin === undefined) return false;
  if (nodeVersion === undefined) return semver.gte("22.0.0", semver.coerce(nodeMin) ?? "99.0.0");
  const node = semver.coerce(nodeVersion);
  const min = semver.coerce(nodeMin);
  return node !== null && min !== null && semver.gte(node, min);
}

function builtIn(input: VerdictInput): Replacement | undefined {
  return input.replacements.find(
    (r) => r.type === "removal" || r.type === "simple" || (r.type === "native" && nodeHas(r.nodeMin, input.nodeVersion)),
  );
}

const documented = (input: VerdictInput): Replacement | undefined => input.replacements.find((r) => r.type === "documented");

const install = (state: PackageState, spec: string, exact = false): string =>
  `npm install ${state.dev ? "-D " : ""}${exact ? "--save-exact " : ""}${spec}`;

// ---------------------------------------------------------------------------------------------
// Pulse

function pulseOf(state: PackageState, now: Date, wholePackageDeprecated: boolean): { pulse: number; breakdown: PulsePoint[] } {
  const lines: PulsePoint[] = [];
  const weight = state.dev ? 0.5 : 1;
  const add = (points: number, label: string, source?: string): void => {
    const p = Math.round(points * weight);
    if (p > 0) lines.push(source === undefined ? { points: p, label } : { points: p, label, source });
  };
  for (const r of state.reasons) {
    switch (r.kind) {
      case "advisory":
        for (const a of r.advisories) {
          if (isMalware(a)) {
            add(100, `Malware report ${a.id}`, osvPage(a.id));
            continue;
          }
          const sev = severityOf(a);
          const base = SEVERITY_POINTS[sev];
          add(
            hasFix(a) ? base / 2 : base,
            // The advisory id is in the link, so the words stay plain.
            `${HOLE_WORDS[sev]}, ${hasFix(a) ? `fixed in ${a.fixed}` : "no fix"}`,
            osvPage(a.id),
          );
        }
        break;
      case "deprecated":
        add(
          wholePackageDeprecated ? 30 : 15,
          wholePackageDeprecated ? "Deprecated on npm" : `Version ${r.versions[0]?.version ?? ""} is deprecated on npm`,
          npmPage(state.name),
        );
        break;
      case "archived":
        add(25, "Source repo archived", r.repoUrl);
        break;
      case "stale": {
        const years = (now.getTime() - Date.parse(r.lastRelease)) / YEAR_MS;
        add(years > 5 ? 15 : 10, `No release since ${monthYear(r.lastRelease)}`, npmPage(state.name));
        break;
      }
      case "replaceable":
        add(5, `${[...new Set(r.replacements.map(readable))].join(" or ")} can do the same job`);
        break;
      case "node-incompatible":
        add(20, `Breaks on Node ${r.node}`);
        break;
    }
  }
  if (state.dev && lines.length > 0) {
    lines.push({ points: 0, label: "Dev dependency: runs only in tests and builds, never shipped, so each line counts half" });
  }
  const total = lines.reduce((sum, l) => sum + l.points, 0);
  return { pulse: Math.max(0, 100 - total), breakdown: lines };
}

// ---------------------------------------------------------------------------------------------
// Steps

type Decision = Omit<Verdict, "pulse" | "breakdown">;

async function advisoryStep(input: VerdictInput, advisories: Advisory[]): Promise<Decision> {
  const { state } = input;
  const worst = advisories.map(severityOf).sort((a, b) => SEVERITY_POINTS[b] - SEVERITY_POINTS[a])[0] ?? "unknown";
  const urgent = serious(worst) && !state.dev;
  const first = advisories[0]?.id ?? "";
  // Plain words first, the advisory id after it in brackets, so a reader who has never seen a
  // GHSA id still knows what it is.
  const label =
    advisories.length === 1
      ? `A known security hole (${first})`
      : advisories.length === 2
        ? `Two known security holes (${first} and ${advisories[1]?.id ?? ""})`
        : `${advisories.length} known security holes (${first} and others)`;
  const is = advisories.length === 1 ? "is" : "are";
  const has = advisories.length === 1 ? "has" : "have";

  if (advisories.some((a) => !hasFix(a))) {
    // No fixed version exists, so only a revival, a replacement or the maintainer can fix it.
    const unmaintained = !maintained(state, input.now) || reasonOf(state.reasons, "deprecated") !== undefined;
    const tier: ScanTier = unmaintained ? "dead" : urgent ? "fix-now" : "plan";
    if (input.revivalExists) {
      return { tier, step: "use-revival", reason: `${label} ${has} no fix from the maintainer. A checked revival already exists.`, command: `npx lich-cli revive ${state.name}` };
    }
    const doc = documented(input);
    if (doc && unmaintained) {
      return { tier, step: "replace", reason: `${label} ${has} no fix, and nobody maintains the package. ${replacementName(doc)} is maintained and does the same job.`, target: { name: replacementName(doc) } };
    }
    return {
      tier,
      step: "revive",
      reason: unmaintained
        ? `${label} ${has} no fix, and nobody maintains the package. Lich can revive it and prove the fix on your calls.`
        : `${label} ${has} no fix yet, though the package is still maintained. Revive it now, or watch for a release.`,
    };
  }

  const tier: ScanTier = urgent ? "fix-now" : "plan";
  // A range may also accept versions that a parent never installed. Use the exact resolved copy.
  const affected = state.advisoriesByVersion ?? new Map<string, Advisory[]>();
  const holders = state.requiredBy.filter((p) => affected.has(p.installedVersion));
  const evidence = state.advisoryEvidence ?? [];
  const acceptsUpdate = (version: string, range: string): boolean =>
    satisfies(version, range) && evidence.every((advisory) => !advisory.allowsAffectedVersion(range, version));
  const candidates = [...new Set(evidence.flatMap(({ fixedVersions }) => fixedVersions))]
    .sort(semver.compare)
    .filter((version) => !evidence.some(({ affects }) => affects(version)));
  const patches = new Map<string, string>();
  for (const [version, advisories] of affected) {
    const minimum = advisories.map((advisory) => advisory.fixed).sort(semver.rcompare)[0];
    const patch = minimum === undefined ? undefined : candidates.find((candidate) => semver.gte(candidate, minimum));
    if (patch !== undefined) patches.set(version, patch);
  }
  if (patches.size === 0) {
    return {
      tier,
      step: "override",
      reason: `${label} ${has} published fixes, but other affected ranges overlap them. Review the advisory ranges before choosing a version.`,
    };
  }

  if (state.direct) {
    const current = [...state.pathsByVersion].find(([, path]) => path.length === 1)?.[0] ?? highestInstalled(state);
    const target = current === undefined ? undefined : patches.get(current);
    if (current === undefined || target === undefined || affected.size !== 1 ||
      holders.some((p) => p.dependency !== state.name || !satisfies(target, p.range))) {
      return {
        tier,
        step: "override",
        reason: `${label} ${has} a published fix. An update at the root can leave affected copies under other packages. Review those packages before applying a fix.`,
      };
    }

    // A built-in wins when the fix is a breaking upgrade and the root is the only user.
    const builtin = builtIn(input);
    if (builtin && holders.length === 0 && !sameLine(current, target)) {
      return {
        tier,
        step: "remove",
        reason: `${label} ${is} fixed only in ${target}, a new major version. ${replacementName(builtin)} does the same job, so the package can go instead.`,
      };
    }

    const same = sameLine(current, target);
    const rootRange = state.rootRange;
    const inRange = same && rootRange !== undefined && satisfies(target, rootRange);
    const installRange = `^${target}`;
    const firstChoice = inRange ? rootRange : installRange;
    const command = acceptsUpdate(target, firstChoice)
      ? inRange ? `npm update ${state.name}` : install(state, `${state.name}@${installRange}`)
      : install(state, `${state.name}@${target}`, true);
    if (same) {
      return {
        tier,
        step: "update",
        reason: `${label} ${is} fixed in ${target}, in the same major version.`,
        command,
        target: { name: state.name, version: target },
      };
    }
    return {
      tier,
      step: "upgrade",
      reason: `${label} ${is} fixed only in ${target}, a new major version. Check its changelog for breaking changes.`,
      command,
      target: { name: state.name, version: target },
    };
  }

  const covered = affected.size > 0 && [...affected.keys()].every((version) =>
    holders.some((p) => p.installedVersion === version),
  );
  const blocking = holders.filter((p) => {
    const patch = patches.get(p.installedVersion);
    return p.dependency !== state.name || patch === undefined || !acceptsUpdate(patch, p.range);
  });
  if (covered && blocking.length === 0) {
    const fixed = [...new Set(patches.values())];
    return {
      tier,
      step: "update",
      reason: fixed.length === 1
        ? `${label} ${is} fixed in ${fixed[0]}, and every parent of an affected copy accepts that version.`
        : `${label} ${is} fixed in versions allowed by the parents of the affected copies.`,
      command: `npm update ${state.name}`,
      target: fixed.length === 1 ? { name: state.name, version: fixed[0] as string } : { name: state.name },
    };
  }
  const parent = blocking[0];
  if (covered && parent && !parent.local && input.canUpdateDirectParent(parent.name) && holders.every((p) =>
    !p.local && p.name === parent.name && p.version === parent.version && p.dependency === state.name,
  )) {
    const versions = await input.parentVersions(parent.name);
    const pick = versions?.find((v) => {
      const range = v.ranges[state.name];
      return range !== undefined && semver.valid(v.version) !== null && semver.valid(parent.version) !== null &&
        semver.gt(v.version, parent.version) && !semver.prerelease(v.version) &&
        [...patches.values()].some((patch) => acceptsUpdate(patch, range));
    });
    if (pick !== undefined) {
      return {
        tier,
        step: "update-parent",
        reason: `${label} ${is} fixed in a version that ${parent.name} ${pick.version} accepts.`,
        command: install(state, `${parent.name}@${pick.version}`, true),
        target: { name: parent.name, version: pick.version },
      };
    }
  }
  return {
    tier,
    step: "override",
    reason: parent
      ? `${label} ${has} a published fix. ${parent.name} requires ${parent.range}. Check for a parent update or test a scoped override in your project.`
      : `${label} ${has} a published fix. Check which parents need an update before adding an override.`,
  };
}

function deprecatedStep(
  input: VerdictInput,
  deprecated: Extract<DeadReason, { kind: "deprecated" }>,
  wholePackage: boolean,
): Decision {
  const { state } = input;
  const affected = new Set(deprecated.versions.map(({ version }) => version));
  const current = [...affected].filter((version) => semver.valid(version) !== null).sort(semver.rcompare)[0];
  const latest = state.latest;
  if (!wholePackage && latest !== undefined && current !== undefined) {
    const same = sameLine(current, latest);
    const reason = `npm marks ${current} as no longer supported. ${latest} is the current version.${same ? "" : " Check its changelog for breaking changes."}`;
    if (!state.direct) {
      const holders = state.requiredBy.filter((parent) => affected.has(parent.installedVersion));
      const blocked = holders.find((parent) => parent.dependency !== state.name || !satisfies(latest, parent.range));
      if (blocked || [...affected].some((version) => !holders.some((parent) => parent.installedVersion === version))) {
        return {
          tier: "plan",
          step: "override",
          reason: blocked
            ? `${reason} ${blocked.name} asks for ${blocked.range}. Review that dependency before applying a fix.`
            : `${reason} Check which packages require the deprecated releases before applying a fix.`,
        };
      }
    }
    return {
      tier: "plan",
      step: same ? "update" : "upgrade",
      reason,
      command: state.direct ? install(state, `${state.name}@^${latest}`) : `npm update ${state.name}`,
      target: { name: state.name, version: latest },
    };
  }
  const message = deprecated.versions[0]?.message ?? "";
  const successor = successorOf(message, state.name);
  if (successor !== undefined && !NATIVE_HINT.test(message)) {
    return { tier: "plan", step: "replace", reason: `Deprecated on npm. Its authors point to ${successor}.`, target: { name: successor } };
  }
  const builtin = builtIn(input);
  if (builtin || NATIVE_HINT.test(message)) {
    return {
      tier: "plan",
      step: "remove",
      reason: builtin ? `Deprecated on npm. Use ${replacementName(builtin)} instead, so the package can go.` : `Deprecated on npm. Its authors say JavaScript now does this itself.`,
    };
  }
  const doc = documented(input);
  if (doc) {
    return { tier: "plan", step: "replace", reason: `Deprecated on npm. ${replacementName(doc)} is maintained and does the same job.`, target: { name: replacementName(doc) } };
  }
  if (input.revivalExists) {
    return { tier: "dead", step: "use-revival", reason: "Deprecated on npm with nothing to move to. A checked revival already exists.", command: `npx lich-cli revive ${state.name}` };
  }
  return { tier: "dead", step: "revive", reason: "Deprecated on npm with nothing to move to. Lich can revive it and prove the fix on your calls." };
}

export async function decide(input: VerdictInput): Promise<Verdict> {
  const { state } = input;
  const advisories = advisoriesOf(state.reasons);
  const deprecated = reasonOf(state.reasons, "deprecated");
  // The whole package is deprecated when its newest version is too, so no upgrade escapes it.
  const wholePackage = deprecated !== undefined && (state.latest === undefined || state.latestDeprecated === true);

  let decision: Decision;
  const malware = advisories.find(isMalware);
  if (malware) {
    decision = { tier: "fix-now", step: "remove", reason: `Malware report ${malware.id}. Remove it and check what it could reach.` };
  } else if (advisories.length > 0) {
    decision = await advisoryStep(input, advisories);
  } else if (deprecated) {
    decision = deprecatedStep(input, deprecated, wholePackage);
  } else if (reasonOf(state.reasons, "archived")) {
    const builtin = builtIn(input);
    const doc = documented(input);
    decision = builtin
      ? { tier: "plan", step: "remove", reason: `The source repo is archived. Use ${replacementName(builtin)} instead, so the package can go.` }
      : doc
        ? { tier: "plan", step: "replace", reason: `The source repo is archived. ${replacementName(doc)} is maintained and does the same job.`, target: { name: replacementName(doc) } }
        : { tier: "fine", step: "watch", reason: "The source repo is archived, so no more fixes will come. It works today; Lich can revive it if it breaks." };
  } else {
    const builtin = builtIn(input);
    const doc = documented(input);
    const stale = reasonOf(state.reasons, "stale");
    const since = stale ? `No release since ${monthYear(stale.lastRelease)}` : "Quiet for a long time";
    if (builtin) {
      decision = { tier: "plan", step: "remove", reason: `${since}. Use ${replacementName(builtin)} instead, so the package can go.` };
    } else if (doc) {
      decision = { tier: "plan", step: "replace", reason: `${since}. ${replacementName(doc)} is maintained and does the same job.`, target: { name: replacementName(doc) } };
    } else if (state.name.startsWith("@types/")) {
      decision = { tier: "fine", step: "fine", reason: `${since}, which is normal: type packages for stable libraries rarely change.` };
    } else {
      decision = { tier: "fine", step: "fine", reason: `${since}, but no advisory and no deprecation. It works today.` };
    }
  }

  if (state.rootAliases?.length && (decision.step === "update" || decision.step === "upgrade")) {
    decision = {
      tier: decision.tier,
      step: "override",
      reason: `${decision.reason} Apply the change to ${state.rootAliases.join(" and ")} in package.json.`,
    };
  }
  return { ...decision, ...pulseOf(state, input.now, wholePackage) };
}

// The order groups show in, and within a group the least healthy first.
export const TIER_ORDER: Record<ScanTier, number> = { dead: 0, "fix-now": 1, plan: 2, fine: 3 };
