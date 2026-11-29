// The Data_Module. Screens and the Film_Engine read data only through these
// functions, and only as View_Types. The Sample_Data is held here in the
// @lich/core formats, so the backend that replaces it changes this file alone.
// The functions are synchronous until that backend makes them async.

import type {
  Advisory,
  CatalogueEntry,
  DeadEntry,
  DeadReason,
  FixKind,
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
  HowFacts,

  LiveStep,
  PackageSheet,
  ProofView,
  ReasonWord,
  RepoView,
  ReplayRow,
  RevivalDetail,
  RevivalView,
  ScanStep,
  ScanView,
  SkeletonTree,
  SoulView,
  UserView,
} from "./view";

// The catalogue entry format of core, without its format version.
type RevivalRecord = Omit<CatalogueEntry, "formatVersion">;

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
  pulse: 91,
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
  pulse: 74,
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
  pulse: 38,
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
    formatVersion: 1,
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

const FIX_VIEW: Record<FixKind, FixKindView> = {
  remove: "remove",
  replace: "replace",
  revive: "revive",
};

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
    kind === FIX_VIEW[entry.recommended.fix]
      ? entry.recommended.reason
      : extra(DEAD_EXTRAS, entry.name).fixes[kind];
  if (detail === undefined) {
    throw new Error(`No sample ${kind} line for ${entry.name}`);
  }
  return { label: FIX_LABELS[kind], detail };
}

function toDeadView(entry: DeadEntry): DeadView {
  const more = extra(DEAD_EXTRAS, entry.name);
  const advised = FIX_VIEW[entry.recommended.fix];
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
    pulse: entry.pulse,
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
      label: "e18e lists",
      detail: `${plural(replacements, "replacement", "replacements")} known.`,
    },
  ];
}

// Built once, so every call returns the same objects and a screen can use
// them as effect dependencies.
const REPO_VIEWS: RepoView[] = REPO_EXTRAS.map(toRepoView);

const SCAN_VIEWS: ReadonlyMap<string, ScanView> = new Map(
  REPO_VIEWS.map((repo) => {
    const dead = SCANS[repo.slug]?.dead ?? [];
    return [
      repo.slug,
      {
        repo,
        total: repo.packages,
        dead: dead.map(toDeadView),
        steps: scanSteps(repo.packages, dead),
        sample: true,
      },
    ];
  }),
);

const LANDING_DEAD: DeadView[] =
  SCAN_VIEWS.get("acme/linkboard")?.dead ?? [];

const REVIVAL_VIEWS: RevivalView[] = REVIVALS.map((r) => {
  const more = extra(REVIVAL_EXTRAS, r.original);
  return {
    pkg: r.original,
    version: latestVersion(r),
    projects: r.passingProjects,
    souls: more.souls,
    sample: true,
    status: more.retired ? "retired" : r.alive ? "alive" : "not alive",
  };
});

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-11-02" as "2 Nov 2026", or as "Nov 2026" when `short` is set.
function dateText(iso: string, short: boolean): string {
  const [year, month, day] = iso.split("-").map(Number);
  const m = MONTHS[(month ?? 1) - 1];
  return short ? `${m} ${year}` : `${day} ${m} ${year}`;
}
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

  constructor(status: number, error: string, nextStep: string, retryAfter: number | null = null) {
    super(error);
    this.name = "ApiError";
    this.status = status;
    this.error = error;
    this.nextStep = nextStep;
    this.retryAfter = retryAfter;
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
  try {
    const body: unknown = await res.json();
    if (typeof body === "object" && body !== null) {
      const b = body as { error?: unknown; nextStep?: unknown };
      if (typeof b.error === "string" && b.error !== "") error = b.error;
      if (typeof b.nextStep === "string" && b.nextStep !== "") nextStep = b.nextStep;
    }
  } catch {
    // The body was not JSON, so the fixed text stays.
  }
  return new ApiError(res.status, error, nextStep, retrySeconds(res.headers.get("Retry-After")));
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
      if (promises.get(key) === started) values.set(key, value);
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

/** The settled value for the key, or undefined while it is missing or loading. */
export function peek<T>(key: string): T | undefined {
  return values.get(key) as T | undefined;
}

function evict(key: string): void {
  promises.delete(key);
  values.delete(key);
}

export const scanKey = (owner: string, name: string): string => `scan:${owner}/${name}`;

/** Drops one scan, so a scan started on purpose asks the server again. */
export function evictScan(owner: string, name: string): void {
  evict(scanKey(owner, name));
}

/** Drops the user, the repos and every scan. */
export function evictSession(): void {
  for (const key of [...promises.keys()]) {
    if (key === "user" || key === "repos" || key.startsWith("scan:")) evict(key);
  }
}

// The functions the screens call.

export function today(): string {
  return TODAY;
}

export function currentUser(): UserView {
  return USER;
}

export function listRepos(): RepoView[] {
  return REPO_VIEWS;
}

export function findRepo(owner: string, name: string): RepoView | null {
  return REPO_VIEWS.find((r) => r.owner === owner && r.name === name) ?? null;
}

// A repo whose scan failed still gets its steps, so the Scanning_Screen can
// show which step failed. Only a repo missing from the sample gives null.
export function scanFor(owner: string, name: string): ScanView | null {
  return SCAN_VIEWS.get(`${owner}/${name}`) ?? null;
}

// The three dead packages of acme/linkboard, for the Landing.
export function deadPackages(): DeadView[] {
  return LANDING_DEAD;
}

export function skeletonTree(): SkeletonTree {
  return SKELETON;
}

export function revivals(): RevivalView[] {
  return REVIVAL_VIEWS;
}

export function afterlifeTotals(): { revivals: number; projects: number } {
  return TOTALS;
}

export function replaySample(): { rows: ReplayRow[]; totalCalls: number } {
  return REPLAY;
}

/** The page of one revival, or null when the afterlife has none by that name. */
export function revivalFor(pkg: string): RevivalDetail | null {
  return REVIVAL_DETAILS.get(pkg) ?? null;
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

// What the package screen shows for one package, or null when the sample
// holds nothing for it.
export function packageSheet(id: string): PackageSheet | null {
  return PACKAGE_SHEETS[id] ?? null;
}

export function liveSteps(): LiveStep[] {
  return LIVE_STEPS;
}

// The prompt for the Kiro Power. Only url-regex has one in the sample.
const KIRO_PROMPT_PACKAGE = "url-regex";

export function kiroPrompt(pkg: string): string | null {
  return pkg === KIRO_PROMPT_PACKAGE ? KIRO_PROMPT : null;
}

export function soulFor(pkg: string): SoulView | null {
  return pkg === SOUL_VIEW.pkg ? SOUL_VIEW : null;
}

export function proofFor(pkg: string): ProofView | null {
  return pkg === PROOF.pkg ? PROOF : null;
}
