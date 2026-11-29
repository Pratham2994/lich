// Sample values the screens show that @lich/core has no field for. The repos,
// the user and the counts are synthetic, as the Sample_Stamp says, but a fact
// stated about a real npm package is true for that package. api.ts joins them to
// the core values by package name or repo slug, so this file never imports
// core and the screens never import this file.

import type {
  DeadView,
  DiffFile,
  FixKindView,
  HowFacts,
  PlateBone,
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

// What the revival page shows beyond the catalogue entry. Each cause, advisory
// and release date of a real package is a fact checked against npm and the
// OSV advisory. The revival dates, the fixes and the diffs are sample values.
export type RevivalDetailExtra = {
  /** The version of the original that the revival fixes. */
  original: string;
  cause: string;
  fix: string;
  /** Release date of that original version, as npm gives it. */
  releasedOn: string;
  /** The sample day the revival was published. */
  revivedOn: string;
  plate: PlateBone;
  retiredBy?: { version: string; note: string };
  diff: DiffFile[];
};
const URL_REGEX_DIFF: DiffFile[] = [
  {
    path: "revival/index.js",
    note: "the only change to the package",
    lines: [
      [" ", "const ipRegex = require('ip-regex');"],
      [" ", "const tlds = require('tlds');"],
      [" ", ""],
      [" ", "module.exports = options => {"],
      [" ", "\toptions = {strict: true, ...options};"],
      [" ", ""],
      [" ", "\tconst protocol = `(?:(?:[a-z]+:)?//)${options.strict ? '' : '?'}`;"],
      ["-", "\tconst auth = '(?:\\\\S+(?::\\\\S*)?@)?';"],
      ["+", "\tconst auth = '(?:[^\\\\s:@/]{1,256}(?::[^\\\\s@/]{0,256})?@)?';"],
      [" ", "\tconst ip = ipRegex.v4().source;"],
      [
        " ",
        "\tconst host = '(?:(?:[a-z\\\\u00a1-\\\\uffff0-9][-_]*)*[a-z\\\\u00a1-\\\\uffff0-9]+)';",
      ],
    ],
  },
];
export const REVIVAL_DETAIL_EXTRAS: Readonly<Record<string, RevivalDetailExtra>> = {
  "url-regex": {
    original: "5.0.0",
    cause:
      "ReDoS advisory GHSA-v4rh-8p82-6h5w (CVE-2020-7661). No fixed version. No release since April 2019.",
    fix: "Bounds the user and password part of a URL to 256 characters each, so a long string with an @ can no longer backtrack.",
    releasedOn: "2019-04-21",
    revivedOn: "2026-11-02",
    plate: "url-regex",
    diff: URL_REGEX_DIFF,
  },
  trim: {
    original: "0.0.1",
    cause: "ReDoS advisory GHSA-w5p7-h5w8-2hfq (CVE-2020-7753). Deprecated on npm.",
    fix: "Replaces the trailing whitespace regex with a loop from the end of the string.",
    releasedOn: "2013-03-12",
    revivedOn: "2026-11-09",
    plate: "left-pad",
    diff: [
      {
        path: "revival/index.js",
        lines: [
          [" ", "exports.right = function(str){"],
          ["-", "  return str.replace(/\\s*$/, '');"],
          ["+", "  let end = str.length;"],
          ["+", "  while (end > 0 && /\\s/.test(str[end - 1])) end--;"],
          ["+", "  return str.slice(0, end);"],
          [" ", "};"],
        ],
      },
    ],
  },
  "is-svg": {
    original: "4.2.1",
    cause: "ReDoS advisory GHSA-7r28-3m3f-r2pr (CVE-2021-28092) in 4.2.1, the version these projects pin.",
    fix: "Strips comments with a bounded pattern before the SVG check, so a long run of comment openers stays linear.",
    releasedOn: "2020-01-17",
    revivedOn: "2026-11-13",
    plate: "request",
    diff: [
      {
        path: "revival/index.js",
        lines: [
          ["-", "const cleanEntities = svg => svg.replace(/<!--([\\s\\S]*?)-->/g, '');"],
          ["+", "const cleanEntities = svg => svg.replace(/<!--(?:(?!-->)[\\s\\S]){0,65536}-->/g, '');"],
        ],
      },
    ],
  },
  "ansi-html": {
    original: "0.0.7",
    cause: "ReDoS advisory GHSA-whgm-jr23-g3j9 (CVE-2021-23424) in 0.0.7, the version these projects pin.",
    fix: "Matches one escape code at a time instead of a nested repeat, with the same colours out.",
    releasedOn: "2017-01-02",
    revivedOn: "2026-11-18",
    plate: "url-regex",
    diff: [
      {
        path: "revival/index.js",
        lines: [
          ["-", "var re = /(?:\\033\\[)(\\d+;)*\\d*m/g"],
          ["+", "var re = /\\033\\[(?:\\d{1,3};){0,16}\\d{0,3}m/g"],
        ],
      },
    ],
  },
  "semver-regex": {
    original: "3.1.2",
    cause: "ReDoS advisory GHSA-44c6-4v22-4mhx (CVE-2021-3795) in 3.1.2, the version these projects pin.",
    fix: "Bounds the pre-release and build parts.",
    releasedOn: "2020-12-25",
    revivedOn: "2026-10-21",
    plate: "left-pad",
    retiredBy: {
      version: "3.1.3",
      note: "The original released its own fix in 3.1.3. Move to it and drop the override.",
    },
    diff: [
      {
        path: "revival/index.js",
        lines: [
          ["-", "\\b(?<=v)?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-[\\da-z-]+(?:\\.[\\da-z-]+)*)?"],
          ["+", "\\b(?<=v)?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-[\\da-z-]{1,64}(?:\\.[\\da-z-]{1,64}){0,16})?"],
        ],
      },
    ],
  },
  fstream: {
    original: "1.0.12",
    cause: "Deprecated on npm: \"This package is no longer supported.\" Repository archived.",
    fix: "Replaces the removed graceful-fs 3 calls with fs.promises, with the same events in the same order.",
    releasedOn: "2019-05-15",
    revivedOn: "2026-11-25",
    plate: "request",
    diff: [
      {
        path: "revival/lib/writer.js",
        lines: [
          ["-", "var fs = require('graceful-fs')"],
          ["+", "var fs = require('fs')"],
        ],
      },
    ],
  },
};

// Projects a revival needs passing souls from before it counts as alive. The
// soul pile spec sets the real value.
export const ALIVE_AT = 2;
// The sample numbers of the acme/linkboard walkthrough that no other value holds.
export const HOW_EXTRAS: Pick<HowFacts, "osvQueries" | "tests" | "inputs" | "credits"> = {
  osvQueries: 1,
  tests: 214,
  inputs: 3117,
  credits: 3.2,
};