// Sample values the screens show that @lich/core has no field for. The repos,
// the user and the counts are synthetic, as the Sample_Stamp says, but a fact
// stated about a real npm package is true for that package. api.ts joins them to
// the core values by package name or repo slug, so this file never imports
// core and the screens never import this file.

import type {
  DeadView,
  FixKindView,
  RepoView,
  ReplayRow,
  RevivalView,
  SkeletonTree,
  UserView,
} from "./view";

// Every screen uses this date as today, whatever the device clock says.
export const TODAY = "27 Nov 2026";

export const FIX_LABELS: Readonly<Record<FixKindView, string>> = {
  remove: "Remove",
  replace: "Replace",
  revive: "Revive",
};

export type DeadExtra = Pick<
  DeadView,
  "letter" | "note" | "reasonText" | "forecast" | "lastRelease" | "callSites"
> & {
  // Only the two fixes that are not advised. The advised line is core's
  // recommended.reason, so holding it here too would let the two drift.
  fixes: Partial<Record<FixKindView, string>>;
};

export const DEAD_EXTRAS: Readonly<Record<string, DeadExtra>> = {
  "url-regex": {
    letter: "A",
    note: "Snaps on one long URL.",
    reasonText:
      "ReDoS advisory GHSA-v4rh-8p82-6h5w (CVE-2020-7661). No fixed version. No release since April 2019.",
    forecast: "No fix is coming. The last release was in April 2019.",
    lastRelease: "April 2019",
    callSites: 6,
    fixes: {
      remove: "You would rewrite 6 call sites by hand.",
      replace: "No maintained package gives the same answers.",
    },
  },
  request: {
    letter: "B",
    note: "Old break. Never set.",
    reasonText: "Deprecated since February 2020. No more releases.",
    forecast: "No more releases. Each new Node.js version is a new risk.",
    lastRelease: "Feb 2020",
    callSites: 11,
    fixes: {
      remove: "Your code still makes HTTP calls. It needs something.",
      revive: "Possible, but undici already does the job.",
    },
  },
  "left-pad": {
    letter: "C",
    note: "Hairline. One call.",
    reasonText: "Deprecated. One call site.",
    forecast: "Stable, but nobody will fix it. One line replaces it.",
    lastRelease: "Apr 2018",
    callSites: 1,
    fixes: {
      replace: "No package needed for this.",
      revive: "Not worth it for one call.",
    },
  },
};

// A repo whose last scan failed has no ScanResult to take its package count
// from, so that count lives here instead.
export type RepoExtra = Pick<
  RepoView,
  "owner" | "name" | "visibility" | "lastScan" | "failed"
> & { packagesWithoutResult: number | null };

// In the order the film cabinet lists them.
export const REPO_EXTRAS: RepoExtra[] = [
  {
    owner: "acme",
    name: "linkboard",
    visibility: "private",
    lastScan: TODAY,
    failed: null,
    packagesWithoutResult: null,
  },
  {
    owner: "acme",
    name: "billing-api",
    visibility: "private",
    lastScan: "24 Nov 2026",
    failed: null,
    packagesWithoutResult: null,
  },
  {
    owner: "acme",
    name: "old-admin",
    visibility: "public",
    lastScan: null,
    failed: null,
    packagesWithoutResult: null,
  },
  {
    owner: "acme",
    name: "legacy-cron",
    visibility: "private",
    lastScan: "19 Nov 2026",
    failed: "no-lockfile",
    packagesWithoutResult: 0,
  },
];

export const USER: UserView = {
  login: "acme-dev",
  name: "Sam Okafor",
  initials: "SO",
};

// Core's catalogue has only alive or not alive, and no souls count.
export type RevivalExtra = Pick<RevivalView, "souls"> & { retired: boolean };

export const REVIVAL_EXTRAS: Readonly<Record<string, RevivalExtra>> = {
  "url-regex": { souls: 61240, retired: false },
  trim: { souls: 18315, retired: false },
  "is-svg": { souls: 4102, retired: false },
  "ansi-html": { souls: 2877, retired: false },
  "semver-regex": { souls: 1960, retired: true },
  fstream: { souls: 388, retired: false },
};

// The skull is the project, the spine its direct dependencies and the ribs
// their children. The Film_Engine builds the Skeleton from this tree.
export const SKELETON: SkeletonTree = {
  root: "acme/linkboard",
  // Dev tooling, drawn with no children.
  cervical: ["vite", "typescript", "vitest", "eslint", "prettier"],
  thoracic: [
    { name: "react", children: ["loose-envify", "js-tokens"] },
    { name: "react-dom", children: ["scheduler", "use-sync-external-store"] },
    {
      name: "express",
      children: [
        "body-parser",
        "cookie",
        "debug",
        "finalhandler",
        "send",
        "serve-static",
      ],
    },
    { name: "get-urls", children: ["normalize-url", "url-regex"] },
    {
      name: "request",
      children: ["tough-cookie", "form-data", "har-validator", "uuid"],
    },
    { name: "table-print", children: ["left-pad", "strip-ansi"] },
    { name: "pg", children: ["pg-pool", "pg-protocol", "pg-types", "pgpass"] },
    { name: "sharp", children: ["color", "detect-libc"] },
  ],
  // Direct dependencies with nothing underneath.
  lumbar: ["zod", "dotenv", "pino", "nanoid", "dayjs"],
};

// The replay list shows a few of the recorded calls; the count beside it is
// the whole soul.
export const REPLAY_ROWS: ReplayRow[] = [
  {
    call: "urlRegex().test('https://acme.io/b/42')",
    before: "true",
    after: "true",
  },
  {
    call: "urlRegex({ exact: true }).test('acme.io')",
    before: "true",
    after: "true",
  },
  {
    call: "'see http://a.io and b.io'.match(urlRegex())",
    before: "2 urls",
    after: "2 urls",
  },
  {
    call: "urlRegex({ strict: true }).test('ftp://x')",
    before: "true",
    after: "true",
  },
  { call: "urlRegex().test('not a link')", before: "false", after: "false" },
  {
    call: "urlRegex().test('a'.repeat(50000) + '@')",
    before: "over 10 s",
    after: "2 ms",
    bug: true,
  },
];

export const REPLAY_TOTAL_CALLS = 12408;
