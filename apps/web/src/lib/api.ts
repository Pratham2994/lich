// The Data_Module. Screens and the Film_Engine read data only through these
// functions, and only as View_Types. The Sample_Data is held here in the
// @lich/core formats, so the backend that replaces it changes this file alone.
// The functions are synchronous until that backend makes them async.

import type {
  Advisory,
  CatalogueEntry,
  CatalogueIndex,
  DeadEntry,
  DeadReason,
  Forecast,
  Heartbeat,
  ScanResult,
} from "@lich/core";
import {
  ALIVE_AT,
  DEAD_EXTRAS,
  FIX_LABELS,
  HOW_EXTRAS,

  KIRO_PROMPT,
  LIVE_STEPS,
  PACKAGE_SHEETS,
  PROOF,
  REPLAY_ROWS,
  REPLAY_TOTAL_CALLS,
  REPO_EXTRAS,
  REVIVAL_DETAIL_EXTRAS,
  REVIVAL_EXTRAS,
  SKELETON,
  SOUL,
  SOUL_CALLS,
  TODAY,
  USER,
} from "./extras";
import type { RepoExtra } from "./extras";
import { formatNumber } from "./format";
import type {
  DeadView,
  FixKindView,
  FixRequest,
  FixSheet,
  RedirectSheet,
  HowFacts,

  LiveStep,
  PackageSheet,
  PlateBone,
  ProofView,
  ReasonWord,
  RepoView,
  ReplayRow,
  RevivalDetail,
  RevivalView,
  ReviveCheck,
  ScanFacts,
  ScanStep,
  ScanView,
  SkeletonTree,
  SoulView,
  UserView,
} from "./view";

// The catalogue entry format of core, without its format version.
type RevivalRecord = Omit<CatalogueEntry, "formatVersion"> & {
  /** From the latest proof report, added by /api/catalogue; absent on sample data. */
  proof?: { oldVersion: string; replayed: number; matched: number } | null;
};

// Sample_Data in the core formats. The repos are synthetic, but the dead
// packages are real, so each advisory, release date and deprecation message
// is the package's real one as npm, GitHub and the advisory give it.

const URL_REGEX_ADVISORY: Advisory = {
  id: "GHSA-v4rh-8p82-6h5w",
  aliases: ["CVE-2020-7661"],
  severity: "high",
  range: "<=5.0.0",
  fixed: "none",
};

// One count per quarter from 2014 Q1 to 2026 Q4. Each count is X's activity
// value times 100, so dividing by 100 gives X's trace back exactly.
function quarterly(counts: readonly number[]): Heartbeat {
  if (counts.length !== 52) {
    throw new Error(`A Heartbeat needs 52 quarters, got ${counts.length}`);
  }
  return {
    points: counts.map((count, i) => {
      const year = 2014 + Math.floor(i / 4);
      const month = String(1 + 3 * (i % 4)).padStart(2, "0");
      return { date: `${year}-${month}-01`, count };
    }),
  };
}

function sampleForecast(probability: number): Forecast {
  return { probability, modelVersion: "sample" };
}

const URL_REGEX: DeadEntry = {
  name: "url-regex",
  versions: ["5.0.0"],
  direct: false,
  path: ["get-urls", "url-regex"],
  reasons: [
    { kind: "advisory", advisories: [URL_REGEX_ADVISORY] },
    // The repository is not archived. Its last commit is the 5.0.0 release
    // commit on master.
    {
      kind: "stale",
      lastRelease: "2019-04-21T13:40:03.628Z",
      lastCommit: "2019-04-21T13:38:27Z",
    },
  ],
  tier: "dead",
  pulse: 9,
  heartbeat: quarterly([
    0, 0, 48, 33, 43, 50, 37, 39, 95, 79, 65, 93, 86, 55, 89, 91, 59, 83, 40,
    29, 32, 40, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]),
  forecast: sampleForecast(0.96),
  recommended: {
    fix: "revive",
    reason:
      "Keep it. Swap in a fixed copy, proven against every call your tests make.",
  },
  revival: { exists: true, name: "@lich-afterlife/url-regex" },
};

const REQUEST: DeadEntry = {
  name: "request",
  versions: ["2.88.2"],
  direct: true,
  reasons: [
    {
      kind: "deprecated",
      versions: [
        {
          version: "2.88.2",
          message:
            "request has been deprecated, see https://github.com/request/request/issues/3142",
        },
      ],
    },
  ],
  tier: "plan",
  pulse: 26,
  heartbeat: quarterly([
    55, 92, 97, 65, 86, 100, 75, 77, 100, 83, 68, 98, 63, 41, 66, 67, 44, 61,
    69, 50, 28, 35, 28, 25, 35, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]),
  forecast: sampleForecast(0.82),
  recommended: {
    fix: "replace",
    reason: "Move to undici, built into Node 18+ as fetch.",
  },
  revival: { exists: false },
};

const LEFT_PAD: DeadEntry = {
  name: "left-pad",
  versions: ["1.3.0"],
  direct: false,
  path: ["table-print", "left-pad"],
  reasons: [
    {
      kind: "deprecated",
      versions: [
        { version: "1.3.0", message: "use String.prototype.padStart()" },
      ],
    },
  ],
  tier: "plan",
  pulse: 62,
  heartbeat: quarterly([
    33, 55, 58, 39, 51, 60, 45, 46, 60, 83, 17, 24, 23, 14, 23, 24, 16, 22, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
  ]),
  forecast: sampleForecast(0.41),
  recommended: {
    fix: "remove",
    reason: "One call site. Use String.prototype.padStart instead.",
  },
  revival: { exists: false },
};

function sampleScan(
  scannedAt: string,
  totalPackages: number,
  dead: DeadEntry[],
): ScanResult {
  return {
    formatVersion: 2,
    scannedAt,
    lockfile: { type: "package-lock", version: "3" },
    totalPackages,
    dead,
    sources: (["advisories", "npm", "repo-host", "replacements"] as const).map(
      (source) => ({ source, fetchedAt: scannedAt, answered: true }),
    ),
    notChecked: [],
  };
}

// By repo slug. acme/legacy-cron has no entry because its scan failed.
// acme/old-admin was never scanned in the sample, so its result is what its
// first scan finds.
const SCANS: Readonly<Record<string, ScanResult>> = {
  "acme/linkboard": sampleScan("2026-11-27T09:12:00.000Z", 1284, [
    URL_REGEX,
    REQUEST,
    LEFT_PAD,
  ]),
  "acme/billing-api": sampleScan("2026-11-24T15:40:00.000Z", 412, []),
  "acme/old-admin": sampleScan("2026-11-27T09:30:00.000Z", 903, [REQUEST]),
};

const CHECKED_AT = "2026-11-27T00:00:00.000Z";
// An advisory as OSV gives it for the original version that was revived.
function advisoryReason(
  id: string,
  cve: string,
  range: string,
  fixed: string,
): DeadReason {
  return {
    kind: "advisory",
    advisories: [{ id, aliases: [cve], severity: "high", range, fixed }],
  };
}
function revivalEntry(
  original: string,
  version: string,
  fixes: string,
  deadReasons: DeadReason[],
  alive: boolean,
  passingProjects: number,
): RevivalRecord {
  return {
    original,
    revival: `@lich-afterlife/${original}`,
    versions: [
      { version, fixes, proofReport: `revivals/${original}/proof/${version}.json` },
    ],
    deadReasons,
    alive,
    passingProjects,
    lastCheckedAt: CHECKED_AT,
  };
}
const REVIVALS: RevivalRecord[] = [
  revivalEntry(
    "url-regex",
    "1.0.0",
    "5.0.0",
    [
      {
        kind: "advisory",
        advisories: [URL_REGEX_ADVISORY],
      },
      {
        kind: "stale",
        lastRelease: "2019-04-21T13:40:03.628Z",
        lastCommit: "2019-04-21T13:38:27Z",
      },
    ],
    true,
    14,
  ),
  revivalEntry(
    "trim",
    "1.0.1",
    "0.0.1",
    [
      advisoryReason("GHSA-w5p7-h5w8-2hfq", "CVE-2020-7753", "<0.0.3", "0.0.3"),
      {
        kind: "deprecated",
        versions: [
          { version: "0.0.1", message: "Use String.prototype.trim() instead" },
        ],
      },
    ],
    true,
    9,
  ),
  revivalEntry(
    "is-svg",
    "1.0.0",
    "4.2.1",
    [advisoryReason("GHSA-7r28-3m3f-r2pr", "CVE-2021-28092", ">=2.1.0 <4.2.2", "4.2.2")],
    true,
    6,
  ),
  revivalEntry(
    "ansi-html",
    "1.0.0",
    "0.0.7",
    [advisoryReason("GHSA-whgm-jr23-g3j9", "CVE-2021-23424", "<0.0.8", "0.0.8")],
    true,
    5,
  ),
  revivalEntry(
    "semver-regex",
    "1.0.2",
    "3.1.2",
    [advisoryReason("GHSA-44c6-4v22-4mhx", "CVE-2021-3795", "<3.1.3", "3.1.3")],
    false,
    3,
  ),
  revivalEntry(
    "fstream",
    "1.0.0",
    "1.0.12",
    [
      {
        kind: "deprecated",
        versions: [
          { version: "1.0.12", message: "This package is no longer supported." },
        ],
      },
    ],
    false,
    1,
  ),
];
const latestVersion = (r: RevivalRecord): string =>
  r.versions[r.versions.length - 1]?.version ?? "";
// Mapping from the core values to the View_Types.

// A missing extra is a mistake in the sample, so it fails loudly at start.
function extra<T>(table: Readonly<Record<string, T>>, key: string): T {
  const value = table[key];
  if (value === undefined) throw new Error(`No sample extra for ${key}`);
  return value;
}

// The door that holds each step. A version change (update, upgrade, a parent or an override)
// sits behind the middle door, since it replaces the installed copy with a fixed one; a package
// that needs nothing has no door.
const STEP_DOOR: Record<DeadEntry["recommended"]["fix"], FixKindView | null> = {
  update: "replace",
  upgrade: "replace",
  "update-parent": "replace",
  override: "replace",
  replace: "replace",
  remove: "remove",
  revive: "revive",
  "use-revival": "revive",
  watch: null,
  fine: null,
};

const VERSION_CHANGE: ReadonlySet<DeadEntry["recommended"]["fix"]> = new Set(["update", "upgrade", "update-parent", "override"]);

function stepLabel(entry: DeadEntry): string {
  const r = entry.recommended;
  switch (r.fix) {
    case "update":
      return "Update";
    case "upgrade":
      return "Upgrade";
    case "update-parent":
      return r.target ? `Update ${r.target.name}` : "Update the parent";
    case "override":
      return entry.recommended.command === undefined ? "Review versions" : "Override";
    case "replace":
      return r.target ? `Replace with ${r.target.name}` : "Replace";
    case "remove":
      return "Remove";
    case "revive":
      return "Revive";
    case "use-revival":
      return "Use the revival";
    case "watch":
      return "Watch";
    case "fine":
      return "Nothing to do";
  }
}

function breakdownOf(entry: DeadEntry): DeadView["breakdown"] {
  const lines: DeadView["breakdown"] = [];
  const byKey = new Map<string, DeadView["breakdown"][number]>();
  for (const l of entry.pulseBreakdown ?? []) {
    const key = `${l.points}|${l.label}`;
    const same = byKey.get(key);
    if (same) {
      same.count += 1;
      same.points += l.points;
      if (l.source) same.more.push(l.source);
      continue;
    }
    const line = { points: l.points, label: l.label, source: l.source ?? null, count: 1, more: [] };
    byKey.set(key, line);
    lines.push(line);
  }
  for (const line of lines) {
    if (line.count > 1) line.label = `${line.count} × ${line.label.charAt(0).toLowerCase()}${line.label.slice(1)}`;
  }
  return lines;
}

// GitHub has a page for a GHSA id; OSV has one for every id it serves.
function advisoriesOf(entry: DeadEntry): DeadView["advisories"] {
  const links = new Map<string, DeadView["advisories"][number]>();
  for (const reason of entry.reasons) {
    if (reason.kind !== "advisory") continue;
    for (const { id, severity, range, fixed } of reason.advisories) {
      links.set(id, {
        id,
        severity: severity.toLowerCase(),
        range,
        fixed,
        url: id.startsWith("GHSA-") ? `https://github.com/advisories/${id}` : `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
      });
    }
  }
  return [...links.values()];
}

// A Record over every core kind, so a kind core adds later fails the typecheck
// here until it is given a word or none. The Sample_Data holds no
// node-incompatible or replaceable reason, so the screens have no word for them.
const REASON_WORD: Record<DeadReason["kind"], ReasonWord | null> = {
  advisory: "advisory",
  deprecated: "deprecated",
  archived: "archived",
  stale: "stale",
  "node-incompatible": null,
  replaceable: null,
};

function reasonWords(reasons: readonly DeadReason[]): ReasonWord[] {
  return reasons.flatMap((r) => REASON_WORD[r.kind] ?? []);
}

// The advised line is core's recommended.reason; the other two come from
// extras.
function fixLine(
  entry: DeadEntry,
  kind: FixKindView,
): { label: string; detail: string } {
  const detail =
    kind === STEP_DOOR[entry.recommended.fix]
      ? entry.recommended.reason
      : extra(DEAD_EXTRAS, entry.name).fixes[kind];
  if (detail === undefined) {
    throw new Error(`No sample ${kind} line for ${entry.name}`);
  }
  return { label: FIX_LABELS[kind], detail };
}

function toDeadView(entry: DeadEntry): DeadView {
  const more = extra(DEAD_EXTRAS, entry.name);
  const advised = STEP_DOOR[entry.recommended.fix];
  const revival = entry.revival?.exists
    ? REVIVALS.find((r) => r.revival === entry.revival?.name)
    : undefined;
  if (entry.revival?.exists && !revival) {
    throw new Error(`No sample revival for ${entry.name}`);
  }
  return {
    id: entry.name,
    letter: more.letter,
    version: entry.versions[0] ?? "",
    versions: [...entry.versions],
    copies: (entry.copies ?? []).map((c) => ({ version: c.version, path: [...c.path], parents: [...(c.parents ?? [])] })),
    advisories: advisoriesOf(entry),
    pulse: entry.pulse,
    breakdown: breakdownOf(entry),
    tier: entry.tier,
    step: entry.recommended.fix,
    stepLabel: stepLabel(entry),
    command: entry.recommended.command ?? null,
    advice: entry.recommended.reason,
    target: entry.recommended.target?.name ?? null,
    dev: entry.dev === true,
    path: entry.path ?? [],
    reasons: reasonWords(entry.reasons),
    reasonText: more.reasonText,
    note: more.note,
    forecast: more.forecast,
    lastRelease: more.lastRelease,
    callSites: more.callSites,
    direct: entry.direct,
    parent: entry.direct
      ? null
      : (entry.path?.[entry.path.length - 2] ?? null),
    replacements: [],
    advised,
    fixes: {
      remove: fixLine(entry, "remove"),
      replace: fixLine(entry, "replace"),
      revive: fixLine(entry, "revive"),
    },
    revival: revival
      ? {
          name: revival.revival,
          version: latestVersion(revival),
          projects: revival.passingProjects,
        }
      : null,
    beat: (entry.heartbeat?.points ?? []).map((p) => p.count / 100),
    sample: true,
  };
}

function toRepoView(more: RepoExtra): RepoView {
  const slug = `${more.owner}/${more.name}`;
  const scan = SCANS[slug];
  return {
    owner: more.owner,
    name: more.name,
    slug,
    visibility: more.visibility,
    lastScan: more.lastScan,
    packages: scan ? scan.totalPackages : (more.packagesWithoutResult ?? 0),
    dead: scan ? scan.dead.map((d) => d.name) : null,
    failed: more.failed,
    sample: true,
    pushedAt: more.pushedAt,
    language: more.language,
    archived: more.archived,
  };
}

function plural(n: number, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

// The details X computes for each step: packages with an advisory, packages
// deprecated, about one source repo per six packages with the archived count,
// and the dead packages whose advised fix is Replace or Remove.
function scanSteps(packages: number, dead: DeadEntry[]): ScanStep[] {
  const withReason = (kind: DeadReason["kind"]) =>
    dead.filter((d) => d.reasons.some((r) => r.kind === kind)).length;
  const replacements = dead.filter(
    (d) => d.recommended.fix === "replace" || d.recommended.fix === "remove",
  ).length;
  const archived = withReason("archived");
  const n = formatNumber(packages);
  return [
    {
      id: "lock",
      label: "Lockfile read",
      detail: `package-lock.json, ${n} packages`,
    },
    {
      id: "osv",
      label: "OSV",
      detail: `One batched query. ${plural(withReason("advisory"), "advisory", "advisories")}.`,
    },
    {
      id: "npm",
      label: "npm registry",
      detail: `${n} manifests. ${formatNumber(withReason("deprecated"))} deprecated.`,
    },
    {
      id: "gh",
      label: "GitHub",
      // X writes a count of 0 as "None".
      detail: `${formatNumber(Math.round(packages / 6))} source repos. ${archived ? formatNumber(archived) : "None"} archived.`,
    },
    {
      id: "e18e",
      label: "Known replacements",
      detail: `${plural(replacements, "replacement", "replacements")} known.`,
    },
  ];
}

// Built once, so every call returns the same objects and a screen can use
// them as effect dependencies.
const REPO_VIEWS: RepoView[] = REPO_EXTRAS.map(toRepoView);

const SCAN_VIEWS: ReadonlyMap<string, ScanView> = new Map(
  REPO_VIEWS.map((repo) => {
    const scan = SCANS[repo.slug];
    const dead = scan?.dead ?? [];
    return [
      repo.slug,
      {
        repo,
        total: repo.packages,
        dead: dead.map(toDeadView),
        steps: scanSteps(repo.packages, dead),
        watch: [],
        sample: true,
        ...(scan ? { facts: scanFacts(scan) } : {}),
      },
    ];
  }),
);

const LANDING_DEAD: DeadView[] =
  SCAN_VIEWS.get("acme/linkboard")?.dead ?? [];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-11-02" as "2 Nov 2026", or as "Nov 2026" when `short` is set.
function dateText(iso: string, short: boolean): string {
  const [year, month, day] = iso.split("-").map(Number);
  const m = MONTHS[(month ?? 1) - 1];
  return short ? `${m} ${year}` : `${day} ${m} ${year}`;
}
// The sample site's own day, as an ISO day: TODAY in extras.ts.
const SAMPLE_DAY = "2026-11-27";
const DAY_MS = 24 * 60 * 60 * 1000;
/** The day of an ISO time as text, or null when it is not a date. */
function dayText(iso: string): string | null {
  return Number.isNaN(Date.parse(iso)) ? null : dateText(iso.slice(0, 10), false);
}
/** True when the check ran on today's date or yesterday's, in UTC: the nightly job runs at 03:17 UTC. */
function ranLastNight(iso: string): boolean {
  const at = Date.parse(iso.slice(0, 10));
  // isSampleSite is declared further down, after the sample views are built, so this reads the flag itself.
  const sample = import.meta.env.VITE_SAMPLE_SITE === "1";
  const now = Date.parse(sample ? SAMPLE_DAY : new Date().toISOString().slice(0, 10));
  if (Number.isNaN(at)) return false;
  const days = (now - at) / DAY_MS;
  return days >= 0 && days <= 1;
}

const REVIVAL_VIEWS: RevivalView[] = REVIVALS.map((r) => {
  const more = extra(REVIVAL_EXTRAS, r.original);
  return {
    pkg: r.original,
    version: latestVersion(r),
    projects: r.passingProjects,
    souls: more.souls,
    sample: true,
    status: more.retired ? "retired" : r.alive ? "alive" : "not alive",
    checkedOn: dayText(r.lastCheckedAt),
    checkedLastNight: ranLastNight(r.lastCheckedAt),
    revivedAt: extra(REVIVAL_DETAIL_EXTRAS, r.original).revivedOn,
  };
});

// The quarter of a date, counted from 2014 Q1 and held to the 52 of a Heartbeat.
function quarterOf(iso: string): number {
  const [year, month] = iso.split("-").map(Number);
  const q = ((year ?? 2014) - 2014) * 4 + Math.floor(((month ?? 1) - 1) / 3);
  return Math.min(51, Math.max(0, q));
}
const REVIVAL_DETAILS: ReadonlyMap<string, RevivalDetail> = new Map(
  REVIVALS.map((r, i) => {
    const view = REVIVAL_VIEWS[i];
    const more = extra(REVIVAL_DETAIL_EXTRAS, r.original);
    if (!view) throw new Error(`No revival view for ${r.original}`);
    return [
      r.original,
      {
        pkg: r.original,
        name: r.revival,
        version: view.version,
        original: more.original,
        status: view.status,
        projects: view.projects,
        calls: view.souls,
        revivedOn: dateText(more.revivedOn, false),
        releasedOn: dateText(more.releasedOn, true),
        cause: more.cause,
        fix: more.fix,
        spec: `revivals/${r.original}/spec/`,
        plate: more.plate,
        retiredBy: more.retiredBy ?? null,
        diff: more.diff,
        sample: true,
        beatFrom: quarterOf(more.releasedOn),
        beatRevival: quarterOf(more.revivedOn),
        proofHref:
          r.original === "url-regex" ? "/repo/acme/linkboard/url-regex/proof" : null,
        checkedOn: view.checkedOn,
      },
    ];
  }),
);
const TOTALS = {
  revivals: REVIVALS.length,
  projects: REVIVALS.reduce((sum, r) => sum + r.passingProjects, 0),
};

const REPLAY = { rows: REPLAY_ROWS, totalCalls: REPLAY_TOTAL_CALLS };

// The request helper and the cache.

/** A failed request. `status` is 0 when there was no response at all. */
export class ApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly nextStep: string;
  /** Seconds from the Retry-After header, or null. */
  readonly retryAfter: number | null;
  readonly code: string | null;

  constructor(status: number, error: string, nextStep: string, retryAfter: number | null = null, code: string | null = null) {
    super(error);
    this.name = "ApiError";
    this.status = status;
    this.error = error;
    this.nextStep = nextStep;
    this.retryAfter = retryAfter;
    this.code = code;
  }
}

const NO_REPLY = "Lich could not reach the server.";
const NO_REPLY_STEP = "Check your connection, then try again.";
const FALLBACK = "Lich could not finish that request.";
const FALLBACK_STEP = "Try again in a moment.";

// Retry-After is whole seconds. Anything else is treated as absent.
function retrySeconds(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header.trim())) return null;
  return Number(header.trim());
}

async function errorFrom(res: Response): Promise<ApiError> {
  let error = FALLBACK;
  let nextStep = FALLBACK_STEP;
  let code: string | null = null;
  try {
    const body: unknown = await res.json();
    if (typeof body === "object" && body !== null) {
      const b = body as { error?: unknown; nextStep?: unknown; code?: unknown };
      if (typeof b.error === "string" && b.error !== "") error = b.error;
      if (typeof b.nextStep === "string" && b.nextStep !== "") nextStep = b.nextStep;
      if (typeof b.code === "string") code = b.code;
    }
  } catch {
    // The body was not JSON, so the fixed text stays.
  }
  return new ApiError(res.status, error, nextStep, retrySeconds(res.headers.get("Retry-After")), code);
}

/** Calls the API. A 204 resolves to undefined. Any failure rejects with an ApiError. */
export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", ...init });
  } catch {
    throw new ApiError(0, NO_REPLY, NO_REPLY_STEP);
  }
  if (!res.ok) throw await errorFrom(res);
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(res.status, FALLBACK, FALLBACK_STEP);
  }
}

// One page load. `values` holds what has settled, so a screen can start ready.
const promises = new Map<string, Promise<unknown>>();
const values = new Map<string, unknown>();

/** The stored promise for the key, or the result of starting `load`. A rejection is not kept. */
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const held = promises.get(key);
  if (held) return held as Promise<T>;
  const started = load().then(
    (value) => {
      if (promises.get(key) === started) {
        values.set(key, value);
        changed();
      }
      return value;
    },
    (reason: unknown) => {
      if (promises.get(key) === started) promises.delete(key);
      throw reason;
    },
  );
  promises.set(key, started);
  return started;
}

/**
 * Loads the key again and swaps the new value in when it arrives, so a screen keeps showing the
 * old value meanwhile and never blanks. A failed refresh keeps the old value.
 */
export function refreshCached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const before = values.has(key) ? Promise.resolve(values.get(key) as T) : undefined;
  const started: Promise<T> = load().then(
    (value) => {
      if (promises.get(key) === started) {
        values.set(key, value);
        changed();
      }
      return value;
    },
    (reason: unknown) => {
      if (promises.get(key) === started) {
        if (before) promises.set(key, before);
        else promises.delete(key);
      }
      throw reason;
    },
  );
  promises.set(key, started);
  return started;
}

// The sample answers are held in memory, so a screen can start ready on them
// and a Back to a sample screen never shows a wait.
function sampleValue(key: string): unknown {
  if (key === "catalogue") return isSampleSite ? SAMPLE_CATALOGUE : undefined;
  if (key.startsWith("scan:")) {
    const slug = key.slice("scan:".length);
    if (isSampleSite || slug === SAMPLE_PATIENT) return SCAN_VIEWS.get(slug);
  }
  return undefined;
}

/** The settled value for the key, or undefined while it is missing or loading. */
export function peek<T>(key: string): T | undefined {
  if (!values.has(key)) {
    const sample = sampleValue(key);
    if (sample !== undefined) {
      values.set(key, sample);
      promises.set(key, Promise.resolve(sample));
    }
  }
  return values.get(key) as T | undefined;
}

// Screens that only read what another screen loaded, such as the edge strip,
// are told when a value settles or is dropped.
const listeners = new Set<() => void>();

/** Calls `listener` whenever a cached value settles or is dropped. Returns the way to stop. */
export function subscribeCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(): void {
  for (const listener of [...listeners]) listener();
}

function evict(key: string): void {
  promises.delete(key);
  values.delete(key);
  changed();
}

export const scanKey = (owner: string, name: string): string => `scan:${owner}/${name}`;

// A real scan takes about 10 s and counts against the public scan limit, so the
// result is kept on this device for 30 days: a reload, a new tab, a later visit
// or signing in again shows it without scanning, with the time it was made, and
// "Scan again" or a repo typed into the scan box asks for a fresh one. Only the
// deployment that made a kept scan reuses it: a new deploy can change the advice
// rules, and old advice must never come back from storage. A signed-out scan is of a public repo and is
// kept for anyone on the device. A signed-in scan may be of a private repo, so it
// is kept under the GitHub login and only that login sees it again.
const KEPT_SCAN_MS = 30 * 24 * 60 * 60 * 1000;
const KEPT_PREFIX = "lich:scan:";
const keptKey = (owner: string, name: string, login: string | null): string =>
  login === null ? `lich:${scanKey(owner, name)}` : `${KEPT_PREFIX}@${login}:${owner}/${name}`;

/** The signed-in login, once the user has loaded; null signed out or before. */
function keptLogin(): string | null {
  const user = peek<UserView | null>("user");
  return user && !user.sample ? user.login : null;
}

// Typed by core, so a format bump there fails the typecheck here. The web app imports only
// types from core, never its runtime.
const SCAN_FORMAT: ScanResult["formatVersion"] = 2;

function incompleteScan(scan: ScanResult): boolean {
  return scan.notChecked.length > 0 || scan.sources.some((source) =>
    (source.source === "advisories" || source.source === "npm") && !source.answered,
  );
}

function readKeptScan(key: string): ScanResult | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return undefined;
    const kept = JSON.parse(raw) as { savedAt: number; build?: unknown; result: ScanResult };
    if (Date.now() - kept.savedAt > KEPT_SCAN_MS) return undefined;
    if (kept.build !== __LICH_BUILD__) return undefined;
    // A scan kept before a format change has none of the newer fields.
    if ((kept.result as { formatVersion?: unknown }).formatVersion !== SCAN_FORMAT) return undefined;
    if (incompleteScan(kept.result)) return undefined;
    return kept.result;
  } catch {
    return undefined;
  }
}

/** The kept scan for this login, or the device's public one. */
function keptScan(owner: string, name: string, login: string | null): ScanResult | undefined {
  const own = readKeptScan(keptKey(owner, name, login));
  return login === null ? own : own ?? readKeptScan(keptKey(owner, name, null));
}

function keepScan(owner: string, name: string, result: ScanResult, login: string | null): void {
  if (incompleteScan(result)) return;
  const key = keptKey(owner, name, login);
  const value = JSON.stringify({ savedAt: Date.now(), build: __LICH_BUILD__, result });
  // A full store gives up its oldest kept scans until the new one fits.
  for (let tries = 0; tries < 20; tries++) {
    try {
      localStorage.setItem(key, value);
      return;
    } catch {
      if (!dropOldestKeptScan()) return;
    }
  }
}

/** Removes the kept scan saved longest ago. False when there is none, or storage is blocked. */
function dropOldestKeptScan(): boolean {
  try {
    let oldest: { key: string; at: number } | null = null;
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(KEPT_PREFIX)) continue;
      let at = 0;
      try {
        at = Number((JSON.parse(localStorage.getItem(key) ?? "{}") as { savedAt?: unknown }).savedAt) || 0;
      } catch {
        // An unreadable entry goes first.
      }
      if (oldest === null || at < oldest.at) oldest = { key, at };
    }
    if (oldest === null) return false;
    localStorage.removeItem(oldest.key);
    return true;
  } catch {
    return false;
  }
}

/** Drops one scan, so a scan started on purpose asks the server again. */
export function evictScan(owner: string, name: string): void {
  try {
    const login = keptLogin();
    if (login !== null) localStorage.removeItem(keptKey(owner, name, login));
    localStorage.removeItem(keptKey(owner, name, null));
  } catch {
    // Nothing kept to drop.
  }
  evict(scanKey(owner, name));
}

/**
 * Drops the user, the repos, every scan and every pull request opened from this page load. Scans
 * kept on the device stay: they are filed under their login, so signing in again brings them back.
 */
export function evictSession(): void {
  for (const key of [...promises.keys()]) {
    if (key === "user" || key === "repos" || key.startsWith("scan:") || key.startsWith("pull:")) evict(key);
  }
}

// The functions the screens call.

// The real date everywhere, except on the sample site, which keeps the sample's own day.
export function today(): string {
  return isSampleSite ? TODAY : todayText();
}

/** True on a build made with VITE_SAMPLE_SITE=1, which has no API behind it. */
export const isSampleSite = import.meta.env.VITE_SAMPLE_SITE === "1";

// Repos whose scan answered 422 in this page load. The scan wiring fills it.
const noLockfile = new Set<string>();

/** Records that a scan of the repo found no lockfile. */
export function markNoLockfile(owner: string, name: string): void {
  noLockfile.add(`${owner}/${name}`);
}

/** The signed-in user, or null when signed out. */
export function currentUser(): Promise<UserView | null> {
  return cached("user", loadUser);
}

/** Asks the server again, for when the visitor comes back to the tab: a sign-out elsewhere shows here. */
export function refreshUser(): Promise<UserView | null> {
  return refreshCached("user", loadUser);
}

async function loadUser(): Promise<UserView | null> {
  try {
    const me = await call<{ signedIn?: boolean; login?: string }>("/api/auth/me");
    if (me.signedIn === false || me.login === undefined) return null;
    return {
      login: me.login,
      name: me.login,
      initials: me.login.slice(0, 2).toUpperCase(),
      sample: false,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    // A Sample_Site has no API, so an unanswered request leaves the sample user.
    if (isSampleSite) return USER;
    throw error;
  }
}

type ApiRepo = { owner: string; name: string; private: boolean; pushedAt?: string | null; language?: string | null; archived?: boolean };

function todayText(): string {
  const d = new Date();
  return `${d.getDate()} ${MONTHS[d.getMonth()] ?? ""} ${d.getFullYear()}`;
}

/** "2 Dec 2026" for an ISO time; today when the time cannot be read. */
function scanDateText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? todayText() : `${d.getDate()} ${MONTHS[d.getMonth()] ?? ""} ${d.getFullYear()}`;
}

/** "3 Dec 2026, 10:42" in the visitor's time: a result says how fresh its advice is. */
function scanTimeText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return todayText();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${scanDateText(iso)}, ${hm}`;
}

// A repo counts as scanned when this page load scanned it or a scan of it is kept on the
// device. Until then it has no scan date, no dead list and no package count.
function realRepoView(r: ApiRepo): RepoView {
  const slug = `${r.owner}/${r.name}`;
  const scan = peek<ScanView>(scanKey(r.owner, r.name));
  const kept = scan ? undefined : keptScan(r.owner, r.name, keptLogin());
  return {
    owner: r.owner,
    name: r.name,
    slug,
    visibility: r.private ? "private" : "public",
    lastScan: scan ? scan.repo.lastScan : kept ? scanDateText(kept.scannedAt) : null,
    packages: scan ? scan.total : (kept?.totalPackages ?? 0),
    dead: scan ? scan.dead.map((d) => d.id) : kept ? kept.dead.map((d) => d.name) : null,
    failed: noLockfile.has(slug) ? "no-lockfile" : null,
    sample: false,
    pushedAt: r.pushedAt ?? null,
    language: r.language ?? null,
    archived: r.archived === true,
  };
}

/** The repos the user can scan. A real user sees only real repos. */
async function loadRepos(): Promise<RepoView[]> {
  try {
    const answer = await call<{ repos: ApiRepo[] }>("/api/repos");
    return answer.repos.map(realRepoView);
  } catch (error) {
    // A Sample_Site has no API, so an unanswered request leaves the sample repos.
    if (isSampleSite) return REPO_VIEWS;
    throw error;
  }
}

/** Which lockfile each repo has at its root; see api/_lib/lockfiles.ts. */
export type LockKind = "npm" | "other" | "none" | "unknown";

/**
 * The lockfile kind of each listed repo, from one request for all of them. A sample site has no
 * API, so it answers with no kinds and the cabinet falls back to the language.
 */
export function lockfileKinds(slugs: readonly string[]): Promise<Record<string, LockKind>> {
  if (isSampleSite || slugs.length === 0) return Promise.resolve({});
  const key = `lockfiles:${slugs.join(",")}`;
  return cached(key, () =>
    call<{ kinds: Record<string, LockKind> }>(`/api/repos?lockfiles=${encodeURIComponent(slugs.join(","))}`).then((a) => a.kinds),
  );
}

export function listRepos(): Promise<RepoView[]> {
  return cached("repos", loadRepos);
}

/** Asks GitHub again, for when the visitor comes back from installing the app on more repos. */
export function refreshRepos(): Promise<RepoView[]> {
  return refreshCached("repos", loadRepos);
}

/** Ends the session. A sample user sends nothing. */
export async function signOutRemote(): Promise<void> {
  if (!isSampleSite) await call<void>("/api/auth/logout", { method: "POST" });
  evictSession();
  noLockfile.clear();
}

const SAMPLE_PATIENT = "acme/linkboard";
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function monthYear(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${MONTH_NAMES[d.getUTCMonth()] ?? ""} ${d.getUTCFullYear()}`;
}

// The text of one reason, built only from the evidence the scan holds.
function reasonSentence(reason: DeadReason): string {
  switch (reason.kind) {
    case "advisory": {
      const list = reason.advisories;
      const unfixed = list.some((a) => a.fixed === "none");
      const head = list.length === 1 ? "A known security hole" : `${list.length} known security holes`;
      return `${head}, ${unfixed ? "with no fixed version" : "fixed in a later version"}.`;
    }
    case "deprecated": {
      // npm's own words only when they are short and say something; a link or a paragraph is
      // left to the npm page the Pulse line links to.
      const message = (reason.versions[0]?.message ?? "").trim().replace(/[.\s]+$/, "");
      const plain = message !== "" && message.length <= 80 && !/https?:\/\//.test(message);
      return plain ? `Deprecated on npm: “${message}.”` : "Deprecated on npm.";
    }
    case "archived":
      return `Source repo archived${monthYear(reason.archivedAt) ? ` ${monthYear(reason.archivedAt)}` : ""}.`;
    case "stale": {
      const when = monthYear(reason.lastRelease);
      return when ? `No release since ${when}.` : "No recent release.";
    }
    case "node-incompatible":
      return reason.detail;
    case "replaceable":
      return `Other packages do the same job: ${reason.replacements.map((r) => (r.startsWith("snippet::") ? "a one-line snippet" : r)).join(", ")}.`;
  }
}

// One count per quarter from 2014 Q1, the busiest quarter set to 1. A trace
// with no activity stays empty.
function realBeat(heartbeat: Heartbeat | undefined): number[] {
  if (!heartbeat) return [];
  const quarters = new Array<number>(52).fill(0);
  for (const p of heartbeat.points) {
    const q = quarterOf(p.date);
    quarters[q] = Math.max(quarters[q] ?? 0, p.count);
  }
  const top = Math.max(...quarters);
  return top === 0 ? [] : quarters.map((c) => c / top);
}

// A, B, ... Z, then AA, AB, so a long list never repeats a letter (E1.3).
export function letterFor(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

function realDeadView(
  entry: DeadEntry,
  index: number,
  details: ReadonlyMap<string, RevivalDetail>,
): DeadView {
  const advised = STEP_DOOR[entry.recommended.fix];
  const replacements = entry.reasons.flatMap((r) => (r.kind === "replaceable" ? r.replacements : []));
  const line = (kind: FixKindView) => ({
    // The middle door says what the version change is ("Update", "Override"), not "Replace".
    label: kind === advised && VERSION_CHANGE.has(entry.recommended.fix) ? stepLabel(entry) : FIX_LABELS[kind],
    detail:
      kind === advised
        ? entry.recommended.reason
        : kind === "replace"
          ? replacements.length > 0
            ? `Replacement from the scan: ${replacements.join(", ")}.`
            : "The scan names no replacement."
          : null,
  });
  const stale = entry.reasons.find((r) => r.kind === "stale");
  const named = entry.revival?.exists ? entry.revival.name : undefined;
  const found = named
    ? [...details.values()].find((d) => d.name === named)
    : undefined;
  return {
    id: entry.name,
    letter: letterFor(index),
    version: entry.versions[0] ?? "",
    versions: [...entry.versions],
    copies: (entry.copies ?? []).map((c) => ({ version: c.version, path: [...c.path], parents: [...(c.parents ?? [])] })),
    advisories: advisoriesOf(entry),
    pulse: entry.pulse,
    breakdown: breakdownOf(entry),
    tier: entry.tier,
    step: entry.recommended.fix,
    stepLabel: stepLabel(entry),
    command: entry.recommended.command ?? null,
    advice: entry.recommended.reason,
    target: entry.recommended.target?.name ?? null,
    dev: entry.dev === true,
    path: entry.path ?? [],
    reasons: reasonWords(entry.reasons),
    reasonText: entry.reasons.map(reasonSentence).join(" "),
    note: null,
    forecast: entry.forecast
      ? `Score ${Math.round(entry.forecast.probability * 100)}/100. Forecast looks for signs a package could go quiet within a year.`
      : null,
    lastRelease: stale?.kind === "stale" ? monthYear(stale.lastRelease) : null,
    callSites: null,
    direct: entry.direct,
    parent: entry.direct ? null : (entry.path?.[entry.path.length - 2] ?? null),
    replacements,
    advised,
    fixes: { remove: line("remove"), replace: line("replace"), revive: line("revive") },
    revival: found
      ? { name: found.name, version: found.version, projects: found.projects }
      : null,
    beat: realBeat(entry.heartbeat),
    sample: false,
  };
}

/** What the scan read and which sources answered, straight from the result. */
function scanFacts(scan: ScanResult): ScanFacts {
  // Each source by the name the screens give it. Kept inside, because the sample views are
  // built at load, above this line.
  const SOURCE_NAMES: Readonly<Record<ScanResult["sources"][number]["source"], string>> = {
    advisories: "OSV",
    npm: "npm",
    "repo-host": "GitHub",
    replacements: "Known replacements",
  };
  return {
    lockfile: `${scan.lockfile.type} v${scan.lockfile.version}`,
    packages: scan.totalPackages,
    answered: scan.sources.filter((s) => s.answered).map((s) => SOURCE_NAMES[s.source]),
    silent: scan.sources.filter((s) => !s.answered).map((s) => SOURCE_NAMES[s.source]),
    notChecked: new Set(scan.notChecked.map((n) => n.package)).size,
    incomplete: incompleteScan(scan),
  };
}

// The five steps with the exact numbers of this scan. A source that did not
// answer says so instead of showing a count.
function realSteps(scan: ScanResult): ScanStep[] {
  const answered = (source: ScanResult["sources"][number]["source"]) =>
    scan.sources.find((s) => s.source === source)?.answered === true;
  const withReason = (kind: DeadReason["kind"]) =>
    scan.dead.filter((d) => d.reasons.some((r) => r.kind === kind)).length;
  const silent = "Did not answer.";
  const archived = withReason("archived");
  // Advisories and the packages they hit are different counts: three packages can carry five.
  const holePackages = withReason("advisory");
  const holes = new Set(
    scan.dead.flatMap((d) => d.reasons.flatMap((r) => (r.kind === "advisory" ? r.advisories.map((a) => a.id) : []))),
  ).size;
  return [
    {
      id: "lock",
      label: "Lockfile read",
      detail: `${scan.lockfile.type}, ${formatNumber(scan.totalPackages)} packages`,
    },
    {
      id: "osv",
      label: "OSV",
      detail: !answered("advisories")
        ? silent
        : holePackages === 0
          ? "No advisories."
          : `${plural(holes, "advisory", "advisories")} across ${plural(holePackages, "package", "packages")}.`,
    },
    {
      id: "npm",
      label: "npm registry",
      detail: answered("npm") ? `${formatNumber(withReason("deprecated"))} deprecated.` : silent,
    },
    {
      id: "gh",
      label: "GitHub",
      detail: answered("repo-host") ? `${archived ? formatNumber(archived) : "None"} archived.` : silent,
    },
    {
      id: "e18e",
      label: "Known replacements",
      detail: answered("replacements")
        ? `${plural(withReason("replaceable"), "replacement", "replacements")} known.`
        : silent,
    },
  ];
}

function realScanView(
  owner: string,
  name: string,
  scan: ScanResult,
  details: ReadonlyMap<string, RevivalDetail>,
): ScanView {
  const listed = peek<RepoView[]>("repos")?.find((r) => r.owner === owner && r.name === name);
  const dead = scan.dead.map((d, i) => realDeadView(d, i, details));
  const repo: RepoView = {
    owner,
    name,
    slug: `${owner}/${name}`,
    visibility: listed?.visibility ?? "public",
    lastScan: scanTimeText(scan.scannedAt),
    packages: scan.totalPackages,
    dead: dead.map((d) => d.id),
    failed: null,
    sample: false,
    pushedAt: listed?.pushedAt ?? null,
    language: listed?.language ?? null,
    archived: listed?.archived ?? false,
  };
  return {
    repo,
    total: scan.totalPackages,
    dead,
    steps: realSteps(scan),
    facts: scanFacts(scan),
    watch: (scan.watch ?? []).map((w) => ({ name: w.name, version: w.version, score: Math.round(w.probability * 100) })),
    sample: false,
  };
}

/**
 * The scan of one repo. The Sample_Patient, and every repo on a Sample_Site,
 * is answered from memory. Any other repo is scanned through the API: for a
 * signed-in user by owner and name, otherwise by public URL. A 422 marks the
 * repo as having no lockfile. A finished scan drops the repos cache, so the
 * list shows the new numbers.
 */
export function scanFor(owner: string, name: string): Promise<ScanView | null> {
  const slug = `${owner}/${name}`;
  // A repo the sample does not hold goes to the API even on a Sample_Site.
  const sample = SCAN_VIEWS.get(slug);
  if (sample && (isSampleSite || slug === SAMPLE_PATIENT)) {
    return Promise.resolve(sample);
  }
  return cached(scanKey(owner, name), async () => {
    const user = await currentUser().catch(() => null);
    try {
      const login = user && !user.sample ? user.login : null;
      const kept = keptScan(owner, name, login);
      const publicScan = () =>
        call<ScanResult>("/api/scan-public", jsonPost({ url: `https://github.com/${owner}/${name}` }));
      const result = kept ?? (login !== null ? await signedInScan(owner, name, publicScan) : await publicScan());
      if (kept === undefined) keepScan(owner, name, result, login);
      // A catalogue that cannot be read leaves the revival fields null.
      const details = result.dead.some((d) => d.revival?.exists)
        ? await catalogue().then(
            (c) => c.details,
            () => new Map<string, RevivalDetail>(),
          )
        : new Map<string, RevivalDetail>();
      const view = realScanView(owner, name, result, details);
      evict("repos");
      return view;
    } catch (error) {
      if (error instanceof ApiError && (error.code === "missing-lockfile" || error.code === "unsupported-lockfile")) {
        markNoLockfile(owner, name);
        evict("repos");
      }
      throw error;
    }
  });
}

// A public repo can still be scanned when the app has no access or the sign-in has ended.
async function signedInScan(
  owner: string,
  name: string,
  publicScan: () => Promise<ScanResult>,
): Promise<ScanResult> {
  try {
    return await call<ScanResult>("/api/scan", jsonPost({ owner, repo: name }));
  } catch (error) {
    if (!(error instanceof ApiError) || ![401, 403, 404].includes(error.status)) throw error;
    try {
      return await publicScan();
    } catch (publicError) {
      if (publicError instanceof ApiError && publicError.status === 404) throw error;
      throw publicError;
    }
  }
}

/** The pull request F5 opens for a revival: a new one, or the one already open. */
export type RevivePull = { url: string; number: number; created: boolean };

/** One update for "Update all in one pull request": the package and the scan's command for it. */
export type UpdateItem = { package: string; command: string };

/** How Lich opens the pull request: with the revival (none), Kiro in CI ("ci"), a fix, or every update. */
export type PullMode = "ci" | { fix: FixRequest } | { updates: UpdateItem[] };

const modeKey = (mode?: PullMode): string =>
  mode === undefined ? "" : typeof mode === "string" ? `:${mode}` : "fix" in mode ? `:fix-${mode.fix.kind}` : ":updates";

export const pullKey = (owner: string, repo: string, pkg: string, mode?: PullMode): string =>
  `pull:${owner}/${repo}/${pkg}${modeKey(mode)}`;

/**
 * Closes the revive pull request Lich opened for the package (both ways use its lich/revive-
 * branch), then forgets it, so the revive screen offers it again. `mode` names the one this tab
 * opened: "ci" for Kiro in your CI, none for the revival's override. Resolves with the closed
 * number, or null when none was open.
 */
export async function closeCiPull(owner: string, repo: string, pkg: string, mode?: "ci"): Promise<number | null> {
  const done = await call<{ closed: number | null }>("/api/revive", jsonPost({ owner, repo, package: pkg, mode: "close-ci" }));
  evict(pullKey(owner, repo, pkg, mode));
  return done.closed;
}

/** Reads the live check of one pull request from GitHub. Never cached: each poll asks again. */
export function reviveCheck(owner: string, repo: string, pkg: string, pr: number): Promise<ReviveCheck> {
  const query = new URLSearchParams({ owner, repo, package: pkg, pr: String(pr) });
  return call<ReviveCheck>(`/api/revive?${query.toString()}`);
}

/**
 * Asks Lich to open the revive pull request in the user's repo. The request is
 * held under its key, so a second click, or the same popup opened again while
 * it runs, waits on the same request, and a screen opened later shows the pull
 * request that came back. The server also returns the open one on a repeat call.
 */
export function openRevivePull(owner: string, repo: string, pkg: string, mode?: PullMode): Promise<RevivePull> {
  const extra =
    mode === undefined
      ? {}
      : typeof mode === "string"
        ? { mode }
        : "fix" in mode
          ? { mode: "fix", fix: mode.fix }
          : { mode: "updates", updates: mode.updates };
  return cached(pullKey(owner, repo, pkg, mode), () =>
    call<RevivePull>("/api/revive", jsonPost({ owner, repo, package: pkg, ...extra })),
  );
}

function jsonPost(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

// The three dead packages of acme/linkboard, for the Landing.
export function deadPackages(): DeadView[] {
  return LANDING_DEAD;
}

export function skeletonTree(): SkeletonTree {
  return SKELETON;
}

export function replaySample(): { rows: ReplayRow[]; totalCalls: number } {
  return REPLAY;
}

// The catalogue as the screens read it: built once from the index and every
// entry, then cached under "catalogue".
export type Catalogue = {
  views: RevivalView[];
  details: ReadonlyMap<string, RevivalDetail>;
  totals: { revivals: number; projects: number };
  /** Packages whose entry could not be read, left out of the lists. */
  skipped: string[];
};

const SAMPLE_CATALOGUE: Catalogue = {
  views: REVIVAL_VIEWS,
  details: REVIVAL_DETAILS,
  totals: TOTALS,
  skipped: [],
};

// The bone of the plate is a drawing choice, so a real revival gets its own
// bone when there is one and the request bone otherwise.
const PLATE_BONES: readonly PlateBone[] = ["url-regex", "request", "left-pad"];

function realRevival(entry: RevivalRecord): { view: RevivalView; detail: RevivalDetail } {
  const version = latestVersion(entry);
  const status: RevivalView["status"] = entry.alive ? "alive" : "not alive";
  const view: RevivalView = {
    pkg: entry.original,
    version,
    projects: entry.passingProjects,
    souls: null,
    sample: false,
    status,
    checkedOn: dayText(entry.lastCheckedAt),
    checkedLastNight: ranLastNight(entry.lastCheckedAt),
    revivedAt: null,
  };
  const stale = entry.deadReasons.find((r) => r.kind === "stale");
  const detail: RevivalDetail = {
    pkg: entry.original,
    name: entry.revival,
    version,
    original: entry.versions[entry.versions.length - 1]?.fixes ?? entry.proof?.oldVersion ?? "",
    status,
    projects: entry.passingProjects,
    calls: entry.proof !== undefined && entry.proof !== null && entry.proof.matched === entry.proof.replayed ? entry.proof.matched : null,
    revivedOn: null,
    releasedOn: null,
    cause: entry.deadReasons.map(reasonSentence).join(" "),
    fix: null,
    spec: `revivals/${entry.original}/spec/`,
    plate: PLATE_BONES.find((b) => b === entry.original) ?? "request",
    retiredBy: null,
    diff: [],
    sample: false,
    beatFrom: stale?.kind === "stale" ? quarterOf(stale.lastRelease.slice(0, 10)) : 51,
    beatRevival: 51,
    proofHref: null,
    checkedOn: view.checkedOn,
  };
  return { view, detail };
}

async function loadCatalogue(): Promise<Catalogue> {
  if (isSampleSite) return SAMPLE_CATALOGUE;
  const index = await call<CatalogueIndex>("/api/catalogue");
  const answers = await Promise.allSettled(
    index.items.map((item) =>
      call<RevivalRecord>(`/api/catalogue?package=${encodeURIComponent(item.original)}`),
    ),
  );
  const views: RevivalView[] = [];
  const details = new Map<string, RevivalDetail>();
  const skipped: string[] = [];
  let projects = 0;
  answers.forEach((answer, i) => {
    if (answer.status === "rejected") {
      skipped.push(index.items[i]?.original ?? "");
      return;
    }
    const { view, detail } = realRevival(answer.value);
    views.push(view);
    details.set(view.pkg, detail);
    projects += view.projects;
  });
  return { views, details, totals: { revivals: views.length, projects }, skipped };
}

/**
 * The example revival with this name, from the sample afterlife, or null. The example patient on
 * the live site links to it, so its page opens, stamped as sample data, until a real one exists.
 */
export function exampleRevival(pkg: string): RevivalDetail | null {
  return REVIVAL_DETAILS.get(pkg) ?? null;
}

/**
 * The sample afterlife, stamped as sample data. The wall shows it while the real catalogue is
 * still empty, so a visitor sees what a film looks like before the first proof passes.
 */
export function exampleCatalogue(): Catalogue {
  return SAMPLE_CATALOGUE;
}

export function catalogue(): Promise<Catalogue> {
  return cached("catalogue", loadCatalogue);
}

/** Every revival in the afterlife. */
export async function revivals(): Promise<RevivalView[]> {
  return (await catalogue()).views;
}

/** Packages whose catalogue entry failed to load, for one Toast. */
export async function catalogueSkipped(): Promise<string[]> {
  return (await catalogue()).skipped;
}
/** How many projects must pass a revival's souls before it counts as alive. */
export function aliveAt(): number {
  return ALIVE_AT;
}
export function howFacts(): HowFacts {
  const linkboard = SCAN_VIEWS.get("acme/linkboard");
  return {
    ...HOW_EXTRAS,
    packages: linkboard?.total ?? 0,
    fractures: linkboard?.dead.length ?? 0,
    calls: REPLAY.totalCalls,
    proofProjects: REVIVAL_DETAILS.get("url-regex")?.projects ?? 0,
    revivals: TOTALS.revivals,
    projects: TOTALS.projects,
    aliveAt: ALIVE_AT,
  };
}

const SOUL_VIEW: SoulView = { ...SOUL, ledger: SOUL_CALLS };

// Drawers 1 to 12 of the morgue, without 8, which an empty drawer opens.
const REAL_DRAWERS = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12];

// Every door ends in the change itself: the command to run, and what to check after it.
const AFTER = "Run your tests, then scan again.";

/** A fix's name with its package: "Remove q", or "Update karma-mocha for minimist" when the step names another package. */
export function fixName(label: string, pkg: string): string {
  return label.includes(" ") ? `${label} for ${pkg}` : `${label} ${pkg}`;
}

function removeFix(f: DeadView): FixRequest {
  // A built-in has a capital or a dot (crypto.randomUUID, structuredClone); a package name has neither.
  const builtin = f.replacements.find((r) => !r.startsWith("snippet::") && /^[A-Za-z][A-Za-z0-9.]*$/.test(r) && /[A-Z.]/.test(r));
  return builtin ? { kind: "remove", instead: builtin } : { kind: "remove" };
}

/** The numeric parts of a version, prerelease dropped: "10.5.0-rc.1" is [10, 5, 0]. */
function versionParts(v: string): number[] {
  return v.replace(/^[=v]+/, "").split("-")[0]!.split(".").map((p) => Number.parseInt(p, 10) || 0);
}

function compareVersions(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * True when the version falls in an advisory range as the scanner writes it: comparator sets
 * joined by "||" (">=9.0.0 <9.0.7 || 10.0.0"). A range it cannot read counts as covering, so a
 * copy is never shown as safe by mistake.
 */
function inAdvisoryRange(version: string, range: string): boolean {
  if (range.trim() === "") return true;
  return range.split("||").some((set) =>
    set
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .every((part) => {
        const m = /^(>=|<=|>|<|=)?\s*(.+)$/.exec(part);
        if (!m) return true;
        const c = compareVersions(version, m[2]!);
        switch (m[1]) {
          case ">=":
            return c >= 0;
          case "<=":
            return c <= 0;
          case ">":
            return c > 0;
          case "<":
            return c < 0;
          default:
            return c === 0;
        }
      }),
  );
}

/** Each installed version with the path to every copy and the advisories that cover it, so a review can see what each needs. */
function copiesOf(f: DeadView): NonNullable<RedirectSheet["copies"]> {
  return f.versions.map((version) => {
    const copies = f.copies.filter((c) => c.version === version);
    const found = copies.length > 0 ? copies : f.versions.length === 1 ? [{ version, path: f.path, parents: [] }] : [];
    // Every package that requires a copy; an older scan without parents gives the one on each path.
    const parents = new Set<string>();
    for (const c of found) {
      if (c.parents.length > 0) for (const p of c.parents) parents.add(p);
      else if (c.path.length > 1) parents.add(c.path[c.path.length - 2] ?? "");
    }
    parents.delete("");
    return {
      version,
      count: Math.max(1, found.length),
      parents: [...parents].sort(),
      holes: f.advisories
        .filter((a) => inAdvisoryRange(version, a.range))
        .map(({ id, url, severity, fixed }) => ({ id, url, severity, fixed })),
    };
  });
}

/** "a", "a and b", "a, b and c". */
function andList(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1] ?? ""}`;
}

/** The packages in package.json that bring in an indirect copy: the first name on each path. */
function bringersOf(f: DeadView): string[] {
  const paths = f.copies.length > 0 ? f.copies.map((c) => c.path) : [f.path];
  return [...new Set(paths.filter((p) => p.length > 1).map((p) => p[0] ?? ""))].filter((n) => n !== "").sort();
}

/** The plain next step for a fix the person must review: no single command can move every copy. */
function reviewNext(f: DeadView): string {
  const bringers = bringersOf(f);
  const through = bringers.length > 0 ? ` ${f.id} comes in through ${andList(bringers)}.` : "";
  const update = bringers.length > 0 ? `Update ${bringers.length === 1 ? "it" : "them"} when they ship a fixed ${f.id}, or add` : "Add";
  const dev = f.dev ? " Development only, so this never ships to your users." : "";
  return `No one-click fix.${through} ${update} an override for ${f.id} in package.json and run your tests.${dev}`;
}

function infoSheet(kind: FixKindView, f: DeadView, why: string[]): FixSheet {
  const detail = f.fixes[kind].detail;
  const dev = f.dev ? "-D " : "";
  // The advised step with a command is complete as it is: the command is the change.
  if (kind === f.advised && f.command !== null) {
    // An update's one command can run in the user's CI, so Lich can open it as a pull request.
    const fix: FixRequest | undefined =
      f.command.startsWith("npm ") || f.command.startsWith('"overrides"') ? { kind: "update", command: f.command } : undefined;
    return { kind: "redirect", title: fixName(f.stepLabel, f.id), line: detail ?? f.stepLabel, why: [...why, AFTER], command: f.command, ...(fix ? { fix } : {}) };
  }
  if (kind === f.advised && f.step === "override") {
    return {
      kind: "redirect",
      title: fixName(f.stepLabel, f.id),
      line: detail ?? f.advice,
      why,
      ...(f.advisories.length > 0 ? { copies: copiesOf(f), next: reviewNext(f) } : {}),
    };
  }
  if (kind === "replace") {
    const to = f.target ?? f.replacements.find((r) => !r.startsWith("snippet::")) ?? null;
    if (to !== null) {
      return {
        kind: "redirect",
        title: `Replace ${f.id} with ${to}`,
        line: kind === f.advised && detail ? detail : `${to} can take the place of ${f.id}. Its API differs, so the calls to ${f.id} change too.`,
        why: [...why, "Change each call to the new package.", AFTER],
        command: `npm uninstall ${f.id} && npm install ${dev}${to}`,
        // Only a replacement the scan named is a package Kiro can move the code to.
        ...(f.target !== null ? { fix: { kind: "replace" as const, target: f.target } } : {}),
      };
    }
    return {
      kind: "redirect",
      title: `Replace ${f.id}`,
      line: `No replacement is known for ${f.id}. Revive keeps your code as it is.`,
      why,
    };
  }
  if (kind === "remove") {
    return {
      kind: "redirect",
      title: `Remove ${f.id}`,
      line:
        kind === f.advised && detail
          ? detail
          : `Remove ${f.id} only if nothing in your code needs it any more, or a built-in does its job.`,
      why: [...why, f.direct ? `Delete each import of ${f.id} first.` : `${f.parent ?? "Another package"} pulls it in, so removing it means changing or dropping that package.`, AFTER],
      ...(f.direct ? { command: `npm uninstall ${f.id}` } : {}),
      // Only a direct dependency can go from package.json; a built-in it names takes its place.
      ...(f.direct ? { fix: removeFix(f) } : {}),
    };
  }
  return { kind: "redirect", title: `${f.fixes[kind].label} ${f.id}`, line: detail ?? f.advice, why };
}

// A sheet for a dead package of a real scan. It holds only what the scan
// gave: no call sites, no pull request, no diff.
function realSheet(f: DeadView, drawer: number): PackageSheet {
  const text = f.reasonText;
  // Several copies can come in through several packages, so the summary names each one.
  const bringers = bringersOf(f);
  const found = f.direct
    ? "Direct, in package.json"
    : bringers.length > 1
      ? `Indirect, through ${andList(bringers)}`
      : f.parent
        ? `Indirect, through ${f.parent}`
        : "Indirect";
  const revived = f.revival
    ? [`${f.revival.name} ${f.revival.version}, protecting ${formatNumber(f.revival.projects)} projects.`]
    : [];
  return {
    drawer,
    cause: text,
    causeShort: text.endsWith(".") ? text.slice(0, -1) : text,
    died: f.lastRelease,
    found,
    sites: [],
    sheets: {
      remove: infoSheet("remove", f, []),
      replace: infoSheet("replace", f, []),
      revive: f.revival ? infoSheet("revive", f, revived) : { kind: "choose" },
    },
  };
}

const REAL_SHEETS = new WeakMap<DeadView, PackageSheet>();

/**
 * What the package screen shows for one dead package of a scan, or null when
 * the sample holds nothing for a sample package.
 */
export function sheetFor(scan: ScanView, f: DeadView): PackageSheet | null {
  if (f.sample) return PACKAGE_SHEETS[f.id] ?? null;
  let sheet = REAL_SHEETS.get(f);
  if (!sheet) {
    const at = Math.max(0, scan.dead.indexOf(f));
    sheet = realSheet(f, REAL_DRAWERS[at % REAL_DRAWERS.length] ?? 1);
    REAL_SHEETS.set(f, sheet);
  }
  return sheet;
}

export function liveSteps(): LiveStep[] {
  return LIVE_STEPS;
}

// The prompt for the Kiro Power. Only url-regex has one in the sample.
const KIRO_PROMPT_PACKAGE = "url-regex";

export function kiroPrompt(pkg: string): string | null {
  return pkg === KIRO_PROMPT_PACKAGE ? KIRO_PROMPT : null;
}

/** The prompt for Kiro. The sample one is for a sample package only. */
export function promptFor(f: DeadView): string {
  return (
    (f.sample ? kiroPrompt(f.id) : null) ??
    `Revive ${f.id} with the Lich Power. Record its soul from my tests, write the smallest fix, prove the fixed copy against every recorded call, then install it and open a pull request.`
  );
}

export function soulFor(pkg: string): SoulView | null {
  return pkg === SOUL_VIEW.pkg ? SOUL_VIEW : null;
}

export function proofFor(pkg: string): ProofView | null {
  return pkg === PROOF.pkg ? PROOF : null;
}
