// Sample values the screens show that @lich/core has no field for. The repos,
// the user and the counts are synthetic, as the Sample_Stamp says, but a fact
// stated about a real npm package is true for that package. api.ts joins them to
// the core values by package name or repo slug, so this file never imports
// core and the screens never import this file.

import type {
  CallSite,
  DeadView,
  DiffFile,
  FixKindView,
  HowFacts,
  PlateBone,

  DiffLine,
  LiveStep,
  PackageSheet,
  ProofView,
  RepoView,
  ReplayRow,
  RevivalView,
  SkeletonTree,
  SoulCall,
  SoulFacts,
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
      "Slow-regex security hole (ReDoS) GHSA-v4rh-8p82-6h5w (CVE-2020-7661). No fixed version. No release since April 2019.",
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
  "owner" | "name" | "visibility" | "lastScan" | "failed" | "pushedAt" | "language" | "archived"
> & { packagesWithoutResult: number | null };

// In the order the film cabinet lists them.
export const REPO_EXTRAS: RepoExtra[] = [
  {
    owner: "acme",
    name: "linkboard",
    pushedAt: "2026-11-20T10:00:00Z",
    language: "TypeScript",
    archived: false,
    visibility: "private",
    lastScan: TODAY,
    failed: null,
    packagesWithoutResult: null,
  },
  {
    owner: "acme",
    name: "billing-api",
    pushedAt: "2025-06-02T09:00:00Z",
    language: "JavaScript",
    archived: false,
    visibility: "private",
    lastScan: "24 Nov 2026",
    failed: null,
    packagesWithoutResult: null,
  },
  {
    owner: "acme",
    name: "old-admin",
    pushedAt: "2022-03-14T16:00:00Z",
    language: "JavaScript",
    archived: false,
    visibility: "public",
    lastScan: null,
    failed: null,
    packagesWithoutResult: null,
  },
  {
    owner: "acme",
    name: "legacy-cron",
    pushedAt: "2023-09-08T07:00:00Z",
    language: "Shell",
    archived: false,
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
  sample: true,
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
      "Slow-regex security hole (ReDoS) GHSA-v4rh-8p82-6h5w (CVE-2020-7661). No fixed version. No release since April 2019.",
    fix: "Bounds the user and password part of a URL to 256 characters each, so a long string with an @ can no longer backtrack.",
    releasedOn: "2019-04-21",
    revivedOn: "2026-11-02",
    plate: "url-regex",
    diff: URL_REGEX_DIFF,
  },
  trim: {
    original: "0.0.1",
    cause: "Slow-regex security hole (ReDoS) GHSA-w5p7-h5w8-2hfq (CVE-2020-7753). Deprecated on npm.",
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
    cause: "Slow-regex security hole (ReDoS) GHSA-7r28-3m3f-r2pr (CVE-2021-28092) in 4.2.1, the version these projects pin.",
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
    cause: "Slow-regex security hole (ReDoS) GHSA-whgm-jr23-g3j9 (CVE-2021-23424) in 0.0.7, the version these projects pin.",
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
    cause: "Slow-regex security hole (ReDoS) GHSA-44c6-4v22-4mhx (CVE-2021-3795) in 3.1.2, the version these projects pin.",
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

// Values for the package, revive, live, soul and proof screens, taken from X.
// The call sites, diffs and counts are sample values, as the Sample_Stamp says.
// Style note: this block keeps X's quoting and layout so it can be compared line by line.
// ---- Package and live: the three fixes for each package ----
const URL_SITES: CallSite[] = [
  { file: 'src/links/extract.ts', line: 14, code: 'getUrls(body)' },
  { file: 'src/links/extract.ts', line: 31, code: 'getUrls(title, { requireSchemeOrWww: true })' },
  { file: 'src/feed/import.ts', line: 52, code: 'getUrls(item.summary)' },
  { file: 'src/feed/import.ts', line: 88, code: 'getUrls(item.content)' },
  { file: 'src/api/preview.ts', line: 23, code: 'getUrls(req.body.text)' },
  { file: 'src/jobs/unfurl.ts', line: 40, code: 'getUrls(message.text)' },
]

const REQUEST_SITES: CallSite[] = [
  { file: 'src/http/client.ts', line: 12, code: 'request.get(url, opts, cb)' },
  { file: 'src/http/client.ts', line: 27, code: 'request.post({ url, json: body }, cb)' },
  { file: 'src/http/client.ts', line: 44, code: 'request(url).pipe(file)' },
  { file: 'src/feed/fetch.ts', line: 19, code: 'request.get(feedUrl, cb)' },
  { file: 'src/feed/fetch.ts', line: 61, code: 'request.head(url, cb)' },
  { file: 'src/api/preview.ts', line: 47, code: 'request.get(link, { timeout: 5000 }, cb)' },
  { file: 'src/jobs/unfurl.ts', line: 22, code: 'request.get(url, cb)' },
  { file: 'src/jobs/unfurl.ts', line: 58, code: 'request.get({ url, encoding: null }, cb)' },
  { file: 'src/auth/oauth.ts', line: 33, code: 'request.post(tokenUrl, { form }, cb)' },
  { file: 'src/auth/oauth.ts', line: 71, code: 'request.get(profileUrl, { jar }, cb)' },
  { file: 'scripts/backfill.ts', line: 16, code: 'request.get(api, cb)' },
]

const PAD_SITES: CallSite[] = [{ file: 'src/report/table.ts', line: 18, code: 'leftPad(total, 5)' }]

const LICH_YML: DiffLine[] = [
  ['+', 'name: lich'],
  ['+', 'on: pull_request'],
  ['+', 'jobs:'],
  ['+', '  check:'],
  ['+', '    runs-on: ubuntu-latest'],
  ['+', '    steps:'],
  ['+', '      - uses: actions/checkout@v4'],
  ['+', '      - uses: actions/setup-node@v4'],
  ['+', '        with: { node-version: 20 }'],
  ['+', '      - run: npm ci'],
  ['+', '      # record every call your tests make into url-regex'],
  ['+', '      - run: npx lich-cli record url-regex -- npm test'],
  ['+', '      # replay them against the revival and the shared pile'],
  ['+', '      - run: npx lich-cli check url-regex --pile'],
]

export const PACKAGE_SHEETS: Record<string, PackageSheet> = {
  'url-regex': {
    drawer: 6,
    cause: 'Slow-regex security hole (ReDoS) GHSA-v4rh-8p82-6h5w, CVE-2020-7661. No fixed version.',
    causeShort: 'Slow-regex security hole (ReDoS), no fixed version',
    died: 'April 2019, version 5.0.0',
    found: 'Indirect, through get-urls',
    sites: URL_SITES,
    sheets: {
      remove: {
        kind: 'redirect',
        title: 'Remove url-regex',
        line: 'Lich cannot do this one for you.',
        why: [
          'url-regex comes in through get-urls, so removing it means removing get-urls too.',
          'Your code calls get-urls at 6 places to find links inside free text. Nothing built into Node does that, so each one is a rewrite by hand.',
          'Revive keeps every answer the same and fixes only the attack input.',
        ],
        instead: 'revive',
        insteadLabel: 'Revive instead',
        sites: { label: 'The 6 places you would rewrite', list: URL_SITES },
      },
      replace: {
        kind: 'redirect',
        title: 'Replace url-regex',
        line: 'No maintained package gives the same answers.',
        why: [
          'linkify-it is the closest. Run against your recorded calls, it answers 412 of 12,408 differently: it adds http:// to bare domains and stops at different punctuation.',
          'Each of those 412 would be a change in what your app shows.',
          'Revive keeps all 12,408 answers and fixes only the attack input.',
        ],
        instead: 'revive',
        insteadLabel: 'Revive instead',
      },
      revive: {
        kind: 'plan',
        title: 'Revive url-regex',
        line: 'Keep url-regex. Point it at the fixed copy in the afterlife, and check every pull request against your recorded calls.',
        pr: { number: 12, branch: 'lich/revive-url-regex', title: 'lich: revive url-regex with @lich-afterlife/url-regex 1.0.0' },
        change: [],
        contains: [
          {
            label: 'package.json',
            detail: 'One override. Your code still imports url-regex; npm installs the revival in its place.',
            code: '"overrides": {\n  "url-regex": "npm:@lich-afterlife/url-regex@1.0.0"\n}',
          },
          {
            label: '.github/workflows/lich.yml',
            detail: 'New file. On every pull request it records the calls your tests make into url-regex and checks them against the revival.',
          },
          {
            label: 'lich-proof.md',
            detail: 'The proof report: 12,408 of 12,408 recorded calls match. The attack input took over 10 s before and 2 ms after.',
          },
          {
            label: 'package-lock.json',
            detail: 'url-regex 5.0.0 swapped for @lich-afterlife/url-regex 1.0.0. Nothing else moves.',
          },
        ],
        fullDiff: [
          {
            path: 'package.json',
            lines: [
              [' ', '  "dependencies": {'],
              [' ', '    "get-urls": "^10.0.1",'],
              [' ', '  },'],
              ['+', '  "overrides": {'],
              ['+', '    "url-regex": "npm:@lich-afterlife/url-regex@1.0.0"'],
              ['+', '  },'],
            ],
          },
          { path: '.github/workflows/lich.yml', note: 'new file', lines: LICH_YML },
          {
            path: 'package-lock.json',
            lines: [
              ['-', '    "node_modules/url-regex": {'],
              ['-', '      "version": "5.0.0",'],
              ['-', '      "resolved": "https://registry.npmjs.org/url-regex/-/url-regex-5.0.0.tgz",'],
              ['+', '    "node_modules/url-regex": {'],
              ['+', '      "name": "@lich-afterlife/url-regex",'],
              ['+', '      "version": "1.0.0",'],
              ['+', '      "resolved": "https://registry.npmjs.org/@lich-afterlife/url-regex/-/url-regex-1.0.0.tgz",'],
            ],
          },
          { path: 'lich-proof.md', note: 'new file, 214 lines', lines: [['+', '# Proof: url-regex 5.0.0 to @lich-afterlife/url-regex 1.0.0'], ['+', ''], ['+', '12,408 of 12,408 recorded calls match.']] },
        ],
        patchName: 'lich-revive-url-regex.patch',
      },
    },
  },
  request: {
    drawer: 7,
    cause: 'Deprecated by its author. No more releases, no security fixes.',
    causeShort: 'Deprecated, no more releases',
    died: 'February 2020, version 2.88.2',
    found: 'Direct, in package.json',
    sites: REQUEST_SITES,
    sheets: {
      remove: {
        kind: 'redirect',
        title: 'Remove request',
        line: 'Your code still makes HTTP calls. It needs something.',
        why: [
          'request is called at 11 places, from the feed fetcher to the OAuth login.',
          'Removing it leaves those 11 calls with nothing to call, so your build breaks.',
          'Replace moves them to fetch, which is built into Node 18 and later.',
        ],
        instead: 'replace',
        insteadLabel: 'Replace with fetch instead',
      },
      replace: {
        kind: 'plan',
        title: 'Replace request',
        line: 'Move all 11 calls to fetch, built into Node 18 and later. Your package.json already asks for Node 20.',
        pr: { number: 13, branch: 'lich/replace-request', title: 'lich: replace request with fetch' },
        sites: { label: 'The 11 call sites', list: REQUEST_SITES },
        change: [
          {
            path: 'src/http/client.ts',
            note: 'line 12, the same shape at 10 more places',
            lines: [
              ['-', "import request from 'request'"],
              ['-', 'request.get(url, opts, (err, res, body) => done(err, body))'],
              ['+', 'const res = await fetch(url, opts)'],
              ['+', "if (!res.ok) throw new HttpError(res.status, url)"],
              ['+', 'return await res.text()'],
            ],
          },
          {
            path: 'package.json',
            lines: [
              ['-', '    "request": "^2.88.2",'],
              ['-', '    "@types/request": "^2.48.12",'],
            ],
          },
        ],
        differs: {
          title: 'What works differently',
          items: [
            'Errors: fetch does not reject on 404 or 500. The pull request checks res.ok where your code checked statusCode.',
            'Streams: request(url).pipe(file) becomes Readable.fromWeb(res.body).pipe(file), in src/http/client.ts line 44.',
            'Timeouts: { timeout: 5000 } becomes { signal: AbortSignal.timeout(5000) }, in src/api/preview.ts line 47.',
            'Cookies: request kept a cookie jar and fetch keeps none. src/auth/oauth.ts line 71 used it, so the pull request passes the cookie header itself.',
            'Callbacks become async functions. 4 callers in src/feed change to await.',
          ],
        },
        patchName: 'lich-replace-request.patch',
      },
      revive: { kind: 'choose' },
    },
  },
  'left-pad': {
    drawer: 5,
    cause: 'Deprecated. String.prototype.padStart does the same job.',
    causeShort: 'Deprecated, built into JavaScript now',
    died: 'April 2018, version 1.3.0',
    found: 'Indirect, through table-print, and called once by your code',
    sites: PAD_SITES,
    sheets: {
      remove: {
        kind: 'plan',
        title: 'Remove left-pad',
        line: 'Rewrite the one call with padStart, and move table-print to 3.0.0, which dropped left-pad. It leaves your lockfile.',
        pr: { number: 14, branch: 'lich/remove-left-pad', title: 'lich: remove left-pad' },
        sites: { label: 'The one call site', list: PAD_SITES },
        change: [
          {
            path: 'src/report/table.ts',
            lines: [
              ['-', "import leftPad from 'left-pad'"],
              [' ', ''],
              ['-', 'const cell = leftPad(total, 5)'],
              ['+', 'const cell = String(total).padStart(5)'],
            ],
          },
          {
            path: 'package.json',
            lines: [
              ['-', '    "table-print": "^2.1.0",'],
              ['+', '    "table-print": "^3.0.0",'],
            ],
          },
        ],
        same: 'Same answers: both pad with spaces to the left, and both leave longer strings alone.',
        patchName: 'lich-remove-left-pad.patch',
      },
      replace: {
        kind: 'redirect',
        title: 'Replace left-pad',
        line: 'No package needed for this.',
        why: ['String.prototype.padStart has done this since Node 8. Adding another package would replace one dependency with another.', 'Remove rewrites the one call and drops left-pad.'],
        instead: 'remove',
        insteadLabel: 'Remove instead',
      },
      revive: { kind: 'choose' },
    },
  },
}

// The steps of the live check, in order.
export const LIVE_STEPS: LiveStep[] = [
  { id: 'pr', label: 'Pull request opened' },
  { id: 'ci', label: 'lich.yml running' },
  { id: 'soul', label: 'Recording the soul' },
  { id: 'check', label: 'Checking against the revival and the pile' },
  { id: 'post', label: 'Result posted on the pull request' },
]

export const KIRO_PROMPT =
  'Revive url-regex with the Lich Power. Record its soul from my tests, write the smallest fix for GHSA-v4rh-8p82-6h5w, and prove the fixed copy against every recorded call.'

// ---- Proof report for url-regex in acme/linkboard ----
export const PROOF: ProofView = {
  pkg: 'url-regex',
  from: '5.0.0',
  to: '@lich-afterlife/url-regex 1.0.0',
  replayed: 12408,
  projects: 14,
  pileCalls: 61240,
  run: 4812,
  date: '27 Nov 2026',
  attack: {
    call: "urlRegex().test('a'.repeat(50000) + '@')",
    before: 'over 10 s',
    beforeNote: 'stopped at the 10 s limit',
    after: '2 ms',
  },
  // the slow-case rule: no recorded call may run 3 times slower than before, or over 50 ms
  slowRule: 'No recorded call may run more than 3 times slower than before, or over 50 ms.',
  slow: [
    { call: "urlRegex().test(<4,096-character URL>)", before: '0.9 ms', after: '1.6 ms', within: true },
    { call: "<12 KB page>.match(urlRegex())", before: '3.1 ms', after: '3.4 ms', within: true },
  ],
  rule: {
    name: 'Advisory',
    line: 'Only the attack input may change.',
    detail:
      'For GHSA-v4rh-8p82-6h5w the attack input is any call where url-regex 5.0.0 took over 1 s. One recorded call fits. Its answer may differ and its time must fall under 50 ms. Every other call must match exactly: the same return value, the same thrown error, the same lastIndex afterwards.',
  },
  fail: {
    call: "urlRegex({ strict: false }).test('http://[::1]:3000/')",
    test: 'test/links/extract.test.ts:88',
    input: "'http://[::1]:3000/'",
    oldAnswer: 'true',
    newAnswer: 'false',
    why: 'The fix bounds the user and password part, and the new pattern also stops at the first bracket, so IPv6 hosts no longer match.',
  },
  credits: 3.2,
  spec: {
    path: '.kiro/specs/revive-url-regex/requirements.md',
    lines: [
      '## Requirement 1: no catastrophic backtracking',
      'WHEN urlRegex() is tested against any input up to 50,000 characters',
      'THE revival SHALL return within 50 ms.',
      '',
      '## Requirement 2: the same answers',
      'WHEN any call recorded in the soul is replayed against the revival',
      'THE revival SHALL return the value url-regex 5.0.0 returned,',
      'or throw the error it threw, except for the attack input.',
    ],
  },
  audit: [
    { t: '00:00', tool: 'lich.soul.load', what: '12,408 calls from acme/linkboard, 61,240 from the pile' },
    { t: '00:03', tool: 'readFile', what: 'node_modules/url-regex/index.js (38 lines)' },
    { t: '00:05', tool: 'lich.advisory', what: 'GHSA-v4rh-8p82-6h5w: the auth group (?:\\S+(?::\\S*)?@)? backtracks' },
    { t: '00:19', tool: 'writeFile', what: 'revival/index.js: bound the user and password to 256 characters each' },
    { t: '00:21', tool: 'lich.verify', what: '12,408 of 12,408 match, attack input 2 ms' },
    { t: '00:34', tool: 'lich.verify --pile', what: '61,240 of 61,240 match across 14 projects' },
    { t: '00:36', tool: 'lich.slowcases', what: '2 slower calls, both within the rule' },
    { t: '00:38', tool: 'writeFile', what: 'proof/url-regex.json' },
  ],
  diff: [
    {
      path: 'revival/index.js',
      note: 'the only change to the package',
      lines: [
        [' ', "const ipRegex = require('ip-regex');"],
        [' ', "const tlds = require('tlds');"],
        [' ', ''],
        [' ', 'module.exports = options => {'],
        [' ', "\toptions = {strict: true, ...options};"],
        [' ', ''],
        [' ', "\tconst protocol = `(?:(?:[a-z]+:)?//)${options.strict ? '' : '?'}`;"],
        ['-', "\tconst auth = '(?:\\\\S+(?::\\\\S*)?@)?';"],
        ['+', "\tconst auth = '(?:[^\\\\s:@/]{1,256}(?::[^\\\\s@/]{0,256})?@)?';"],
        [' ', "\tconst ip = ipRegex.v4().source;"],
        [' ', "\tconst host = '(?:(?:[a-z\\\\u00a1-\\\\uffff0-9][-_]*)*[a-z\\\\u00a1-\\\\uffff0-9]+)';"],
      ],
    },
  ],
}

// ---- The soul of url-regex in acme/linkboard ----
// A call's `more` lists other calls of its shape from the same recording: the rows the proof
// replays (REPLAY_ROWS), so the soul and the proof show the same calls.
export const SOUL_CALLS: SoulCall[] = [
  {
    id: 'test',
    name: 'urlRegex().test(s)',
    what: 'call',
    count: 5212,
    spell: 'TEST',
    example: "urlRegex().test('https://acme.io/b/42')",
    result: 'true',
    answer: { kind: 'yes' },
    note: 'Is there a link anywhere in this text?',
    more: [{ example: "urlRegex().test('not a link')", result: 'false' }],
  },
  {
    id: 'match',
    name: 's.match(urlRegex())',
    what: 'call',
    count: 2906,
    spell: 'MATCH',
    example: "'see http://a.io and b.io/x'.match(urlRegex())",
    result: "['http://a.io', 'b.io/x']",
    answer: { kind: 'value', spell: '2' },
    note: 'Every link in a comment, to unfurl it.',
  },
  {
    id: 'exact',
    name: 'urlRegex({ exact: true }).test(s)',
    what: 'call',
    count: 1388,
    spell: 'EXACT',
    example: "urlRegex({ exact: true }).test('acme.io/b/42 ')",
    result: 'false',
    answer: { kind: 'no' },
    note: 'Is the whole field one link? A trailing space says no.',
    more: [{ example: "urlRegex({ exact: true }).test('acme.io')", result: 'true' }],
  },
  {
    id: 'exec',
    name: 'urlRegex().exec(s)',
    what: 'call',
    count: 1140,
    spell: 'EXEC',
    example: "urlRegex().exec('go to www.acme.io/help')",
    result: "['www.acme.io/help', index: 6]",
    answer: { kind: 'value', spell: '6' },
    note: 'Where the first link starts, to cut the preview.',
  },
  {
    id: 'last',
    name: 're.lastIndex',
    what: 'read',
    count: 812,
    spell: 'LASTINDEX',
    example: "const re = urlRegex(); re.test('a.io'); re.lastIndex",
    result: '4',
    answer: { kind: 'value', spell: '4' },
    note: 'A global regex remembers where it stopped.',
  },
  {
    id: 'strict',
    name: 'urlRegex({ strict: true }).test(s)',
    what: 'call',
    count: 604,
    spell: 'STRICT',
    example: "urlRegex({ strict: true }).test('acme.io')",
    result: 'false',
    answer: { kind: 'no' },
    note: 'Strict mode wants a protocol. acme.io has none.',
    more: [{ example: "urlRegex({ strict: true }).test('ftp://x')", result: 'true' }],
  },
  {
    id: 'flags',
    name: 're.flags',
    what: 'read',
    count: 318,
    spell: 'FLAGS',
    example: 'urlRegex().flags',
    result: "'gi'",
    answer: { kind: 'value', spell: 'GI' },
    note: 'Global and case-blind. The revival keeps both.',
  },
  {
    id: 'global',
    name: 're.global',
    what: 'read',
    count: 22,
    spell: 'GLOBAL',
    example: 'urlRegex().global',
    result: 'true',
    answer: { kind: 'yes' },
    note: 'Read before the code resets lastIndex.',
  },
  {
    id: 'throws',
    name: "urlRegex({ tlds: 'com' })",
    what: 'call',
    count: 6,
    spell: 'TLDS',
    example: "urlRegex({ tlds: 'com' })",
    result: 'TypeError: tlds.sort is not a function',
    answer: { kind: 'throws' },
    note: 'A bad option throws. The revival throws the same error.',
  },
]

export const SOUL: SoulFacts = {
  pkg: 'url-regex',
  version: '5.0.0',
  calls: 12408,
  tests: 214,
  files: 19,
  inputs: 3117,
  node: '20.11.1',
  run: 4812,
  recorded: '27 Nov 2026, 14:06',
  aiTests: 31,
}

