import { REASON_KINDS_BY_SOURCE, SCAN_RESULT_FORMAT_VERSION, validateScanResult } from "@lich/core";
import type { DataSource, DeadEntry, DeadReason, Heartbeat, NotCheckedEntry, ScanResult } from "@lich/core";
import { lookupReplacements, type ReplacementLookup } from "./e18e.js";
import { checkGitHub } from "./github.js";
import { parseLockfile } from "./lockfile.js";
import { npmAbbreviated, npmFull, npmVersionRanges } from "./npm.js";
import { checkAdvisories } from "./osv.js";
import type { PackageState, ScanContext } from "./state.js";
import { decide, TIER_ORDER, type ParentVersion } from "./verdict.js";
import { FORECAST_BACKTEST, FORECAST_THRESHOLD, FORECAST_VERSION, forecastFor } from "./forecast.js";

export interface ScanCache {
  // Resolves to undefined on a miss; `unknown` already includes it, so lint rejects `unknown | undefined`.
  getCached(key: string): Promise<unknown>;
  putCached(key: string, value: unknown): Promise<void>;
}

export interface RevivalInfo {
  exists: boolean;
  name?: string; // for example "@lich-afterlife/url-regex"
}

export type RevivalLookup = (name: string) => RevivalInfo | Promise<RevivalInfo>;

export interface ScanOptions {
  fetch?: typeof globalThis.fetch; // default: global fetch
  githubToken?: string; // no token: repo-host is not answered
  packageJsonText?: string; // root package.json text; when given, it decides the direct names
  now?: Date; // default: new Date()
  nodeVersion?: string; // for replacement engines, e.g. "22.12.0"
  revivalLookup?: RevivalLookup; // none: revival { exists: false }
  npmConcurrency?: number; // default 8
  timeoutMs?: number; // default 10_000
  cache?: ScanCache; // typed only; never called in this spec
  validate?: boolean; // default false
}

const STALE_YEARS = 2;

// The order reasons are listed in, whatever order the sources answered in.
const REASON_ORDER: Record<DeadReason["kind"], number> = {
  advisory: 0,
  deprecated: 1,
  archived: 2,
  stale: 3,
  "node-incompatible": 4,
  replaceable: 5,
};

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// Decision 1: a quiet package with recent commits is still maintained.
function applyStale(states: PackageState[], now: Date): void {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - STALE_YEARS);
  const old = (iso: string): boolean => Date.parse(iso) < cutoff.getTime();
  for (const state of states) {
    if (state.npmFailed || state.repoHostFailed || state.lastRelease === undefined) continue;
    if (!old(state.lastRelease)) continue;
    if (state.lastCommit !== undefined && !old(state.lastCommit)) continue;
    state.reasons.push(
      state.lastCommit === undefined
        ? { kind: "stale", lastRelease: state.lastRelease }
        : { kind: "stale", lastRelease: state.lastRelease, lastCommit: state.lastCommit },
    );
  }
}

// Core forbids a reason next to a Not_Checked_Entry of a source it depends on, and evidence from
// a source that did not answer. The sources can leave both behind: OSV keeps the advisories it
// did fetch for a name whose other record failed, and the abbreviated npm pass adds `deprecated`
// before the full pass fails for that name. So the reasons go here, once, before replacements,
// which keeps a lone `replaceable` from ever being left.
function dropUnprovenReasons(
  states: PackageState[],
  notChecked: readonly NotCheckedEntry[],
  silent: ReadonlySet<DataSource>,
): void {
  const blocked = new Map<string, Set<DataSource>>();
  for (const entry of notChecked) {
    const set = blocked.get(entry.package) ?? new Set<DataSource>();
    set.add(entry.source);
    blocked.set(entry.package, set);
  }
  for (const state of states) {
    const sources = blocked.get(state.name);
    state.reasons = state.reasons.filter((reason) => {
      for (const source of Object.keys(REASON_KINDS_BY_SOURCE) as DataSource[]) {
        const kinds: readonly string[] = REASON_KINDS_BY_SOURCE[source];
        if (!kinds.includes(reason.kind)) continue;
        if (sources?.has(source)) return false;
        // Decision 6: `stale` may come from npm alone, as long as it holds no repo-host evidence.
        const npmOnlyStale = reason.kind === "stale" && source === "repo-host" && reason.lastCommit === undefined;
        if (silent.has(source) && !npmOnlyStale) return false;
      }
      return true;
    });
  }
}

// Only a bad lockfile and a failed validation may reject the scan, so a lookup that throws
// counts as no known revival.
async function findRevival(lookup: RevivalLookup | undefined, name: string): Promise<RevivalInfo> {
  if (!lookup) return { exists: false };
  try {
    return await lookup(name);
  } catch {
    return { exists: false };
  }
}

/**
 * The release history as a heartbeat: one point per quarter that had a
 * release, dated on the first day of the quarter, counting the versions
 * published in it. No releases, no heartbeat.
 */
function heartbeatOf(releases: PackageState["releases"], now: Date): { heartbeat: Heartbeat } | Record<string, never> {
  const counts = new Map<string, number>();
  for (const r of releases ?? []) {
    const at = new Date(r.at);
    if (Number.isNaN(at.getTime()) || at > now) continue;
    const quarter = `${at.getUTCFullYear()}-${String(Math.floor(at.getUTCMonth() / 3) * 3 + 1).padStart(2, "0")}-01`;
    counts.set(quarter, (counts.get(quarter) ?? 0) + 1);
  }
  if (counts.size === 0) return {};
  const points = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }));
  return { heartbeat: { points } };
}

export async function scan(lockfileText: string, options: ScanOptions = {}): Promise<ScanResult> {
  const now = options.now ?? new Date();
  const ctx: ScanContext = {
    fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
    timeoutMs: options.timeoutMs ?? 10_000,
    now,
    // npm answers each document in about 250 ms, and a large lockfile needs over a thousand, so
    // eight at a time made a 1,135-package scan take 35 s. The registry takes this many easily.
    npmConcurrency: options.npmConcurrency ?? 32,
    ...(options.githubToken === undefined ? {} : { githubToken: options.githubToken }),
  };

  // 1. Parse. A bad lockfile or package.json throws here, which rejects the promise.
  const parsed = parseLockfile(lockfileText, options.packageJsonText);
  const stateMap = new Map<string, PackageState>();
  for (const [name, pkg] of parsed.packages) stateMap.set(name, { ...pkg, reasons: [] });
  const states = [...stateMap.values()];

  // 2 and 3. Advisories and the abbreviated npm documents need nothing from each other, so they
  // run together. Their reasons land in either order, so they are put in one fixed order after.
  const [advisories, npmAbbr] = await Promise.all([checkAdvisories(stateMap, ctx), npmAbbreviated(states, ctx)]);
  for (const state of states) state.reasons.sort((a, b) => REASON_ORDER[a.kind] - REASON_ORDER[b.kind]);

  // 4 and 5. Full documents only for direct names and names with a reason (Decision 5). With no
  // npm answer at all there is nothing to gain from a second pass that would fail the same way.
  let npmFullNotChecked: NotCheckedEntry[] = [];
  if (npmAbbr.answered) {
    const chosen = states.filter((s) => !s.npmFailed && (s.direct || s.reasons.length > 0));
    npmFullNotChecked = (await npmFull(chosen, ctx)).notChecked;
  }

  // 6. Repo host.
  const repoHost = await checkGitHub(
    states.filter((s) => s.repo !== undefined),
    ctx,
  );

  // 7. Stale. Skipped when npm did not answer, since there is no release date to judge.
  if (npmAbbr.answered) applyStale(states, now);

  const answered: Record<DataSource, boolean> = {
    advisories: advisories.answered,
    npm: npmAbbr.answered,
    "repo-host": repoHost.answered,
    replacements: true,
  };
  const silent = new Set((Object.keys(answered) as DataSource[]).filter((s) => !answered[s]));
  // A source that did not answer gives no Not_Checked_Entries; its status says it all.
  const notChecked = [
    ...(advisories.answered ? advisories.notChecked : []),
    ...(npmAbbr.answered ? [...npmAbbr.notChecked, ...npmFullNotChecked] : []),
    ...(repoHost.answered ? repoHost.notChecked : []),
  ];
  dropUnprovenReasons(states, notChecked, silent);

  // 8. Replacements, only for names that already hold a reason (Requirement 6.2).
  const lookups = new Map<string, ReplacementLookup>();
  for (const state of states) {
    if (state.reasons.length === 0) continue;
    const lookup = lookupReplacements(state.name);
    if (!lookup) continue;
    lookups.set(state.name, lookup);
    state.reasons.push({ kind: "replaceable", replacements: lookup.names, source: "replacements" });
  }

  // 9. Verdict, Pulse and revival. A parent's versions are fetched once, only when a parent
  // pins a line without the fix.
  const deadStates = states.filter((s) => s.reasons.length > 0).sort((a, b) => byText(a.name, b.name));
  const parentCache = new Map<string, Promise<ParentVersion[] | undefined>>();
  const parentVersions = (name: string): Promise<ParentVersion[] | undefined> => {
    let hit = parentCache.get(name);
    if (!hit) {
      hit = npmVersionRanges(name, ctx).catch(() => undefined);
      parentCache.set(name, hit);
    }
    return hit;
  };
  const canUpdateDirectParent = (name: string): boolean => {
    const state = stateMap.get(name);
    return state?.direct === true && state.rootAliases === undefined;
  };
  const dead: DeadEntry[] = await Promise.all(
    deadStates.map(async (state) => {
      const revival = await findRevival(options.revivalLookup, state.name);
      const verdict = await decide({
        state,
        replacements: lookups.get(state.name)?.replacements ?? [],
        ...(options.nodeVersion === undefined ? {} : { nodeVersion: options.nodeVersion }),
        revivalExists: revival.exists,
        now,
        canUpdateDirectParent,
        parentVersions,
      });
      // Forecast only speaks for packages that work today; a dead or broken one needs no guess.
      const probability = verdict.tier === "fine" || verdict.tier === "plan" ? forecastFor(state, now) : undefined;
      const path = state.reasons.some((reason) => reason.kind === "advisory")
        ? [...state.pathsByVersion].find(([version]) => state.advisoriesByVersion?.has(version))?.[1]
        : state.path;
      const entry: DeadEntry = {
        name: state.name,
        versions: state.versions,
        direct: state.direct,
        ...(!state.direct && path !== undefined ? { path } : {}),
        // Several installed copies: each with its own path, so the fix review can count them and name every parent.
        ...((state.copies?.length ?? 0) > 1
          ? {
              copies: (state.copies ?? []).map(({ version, path: copyPath, parents }) => ({
                version,
                path: copyPath,
                ...(parents.length > 0 ? { parents } : {}),
              })),
            }
          : {}),
        ...(state.dev ? { dev: true } : {}),
        reasons: state.reasons,
        tier: verdict.tier,
        pulse: verdict.pulse,
        pulseBreakdown: verdict.breakdown,
        ...(probability === undefined ? {} : { forecast: { probability: Math.round(probability * 1000) / 1000, modelVersion: FORECAST_VERSION } }),
        ...heartbeatOf(state.releases, now),
        recommended: {
          fix: verdict.step,
          reason: verdict.reason,
          ...(verdict.command === undefined ? {} : { command: verdict.command }),
          ...(verdict.target === undefined ? {} : { target: verdict.target }),
        },
        revival: revival.name === undefined ? { exists: revival.exists } : { exists: revival.exists, name: revival.name },
      };
      return entry;
    }),
  );
  dead.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.pulse - b.pulse || byText(a.name, b.name));

  // Healthy direct dependencies (no reason at all) that Forecast expects to go quiet. Only direct
  // names have their full npm document, so only they can be scored.
  const watch = states
    .filter((s) => s.direct && s.reasons.length === 0 && !s.npmFailed)
    .map((s) => ({ s, p: forecastFor(s, now) }))
    .filter((w): w is { s: PackageState; p: number } => w.p !== undefined && w.p >= FORECAST_THRESHOLD)
    .sort((a, b) => b.p - a.p || byText(a.s.name, b.s.name))
    .map(({ s, p }) => ({ name: s.name, version: s.versions[s.versions.length - 1] ?? "", probability: Math.round(p * 1000) / 1000 }));

  const fetchedAt = now.toISOString();
  const result: ScanResult = {
    formatVersion: SCAN_RESULT_FORMAT_VERSION,
    scannedAt: fetchedAt,
    lockfile: { type: "package-lock", version: parsed.lockfileVersion },
    totalPackages: parsed.installed.length,
    dead,
    ...(watch.length > 0 ? { watch } : {}),
    forecastModel: {
      version: FORECAST_VERSION,
      testCutoff: String(FORECAST_BACKTEST["testCutoff"] ?? ""),
      precision: Number(FORECAST_BACKTEST["precisionAtThreshold"] ?? 0),
      recall: Number(FORECAST_BACKTEST["recallAtThreshold"] ?? 0),
    },
    sources: (Object.keys(answered) as DataSource[]).map((source) => ({
      source,
      fetchedAt,
      answered: answered[source],
    })),
    notChecked: notChecked.sort((a, b) => byText(a.package, b.package) || byText(a.source, b.source)),
  };

  // 10. Validate. An invalid result is a scanner bug (Decision 13). When every error sits inside
  // single dead entries, those entries are left out and named in the log, so one entry the
  // scanner got wrong never costs the person the rest of their scan.
  if (options.validate) {
    let check = validateScanResult(result);
    if (!check.valid) {
      const bad = new Set<number>();
      const allInDead = check.errors.every((e) => {
        const match = /^\/dead\/(\d+)(\/|$)/.exec(e.pointer);
        if (match) bad.add(Number(match[1]));
        return match !== null;
      });
      if (allInDead) {
        console.warn(
          `scan: left out ${bad.size} invalid finding(s): ${check.errors.map((e) => `${e.pointer} ${e.message}`).join("; ")}`,
        );
        result.dead = result.dead.filter((_, i) => !bad.has(i));
        check = validateScanResult(result);
      }
    }
    if (!check.valid) {
      throw new Error(
        `scan result is not valid: ${check.errors.map((e) => `${e.pointer} ${e.message}`).join("; ")}`,
      );
    }
  }
  return result;
}
