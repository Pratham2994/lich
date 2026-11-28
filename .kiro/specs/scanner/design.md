# Design Document: Scanner

## Overview

`@lich/scanner` exports one async function, `scan(lockfileText, options)`. It parses the lockfile, asks four Data_Sources about each package, works out the Dead_Reasons, and returns one Scan_Result in the core format. All input comes through the arguments, so the same code runs in Node, in the browser and inside the Power. The source imports no `node:` module and reads no file or environment variable.

Every network call goes through one helper that adds the timeout and turns any failure into a value. No request can reject the `scan` promise. Only a bad lockfile, or a failed check when `validate` is set, rejects it.

## Architecture

### Module layout

```
packages/scanner/
├─ package.json            @lich/scanner, private, type module
├─ tsconfig.json           references ../core
├─ src/
│  ├─ index.ts             scan(), ScanOptions, the cache and revival types
│  ├─ http.ts              getJson() with timeout, and limit(n) for concurrency
│  ├─ lockfile.ts          parse v1, v2 and v3 into one package graph
│  ├─ osv.ts               batch query, advisory records, Advisory evidence
│  ├─ npm.ts               abbreviated and full documents, repository URL
│  ├─ github.ts            GraphQL queries of up to 100 repos each
│  ├─ e18e.ts              lookup in the vendored replacement data
│  ├─ replacements.json    trimmed copy of module-replacements 3.4.0
│  ├─ fix.ts               recommended fix and its one-line reason
│  └─ pulse.ts             placeholder Pulse
├─ scripts/
│  ├─ trim-replacements.ts writes src/replacements.json from the pinned package
│  └─ save-responses.ts    saves real responses for the test, run by hand
└─ test/
   ├─ scan.e2e.test.ts
   └─ fixtures/responses.json
fixtures/scan-project/
├─ v1/package-lock.json
└─ v3/package-lock.json
```

Dependencies: `@lich/core` and `semver`. Dev dependencies: `@types/semver` and `module-replacements` pinned at `3.4.0`, used only by the trim script. The `package.json` follows the core package: an `exports` entry with the `@lich/source` condition, and `typecheck` and `build` scripts that call `tsc -b`.

### Data flow

`scan` runs these steps in order. Each step reads the state the earlier steps built.

1. **Parse.** `lockfile.ts` returns the distinct name and version pairs, the versions per name, the direct flag per name and one shortest path for each indirect name.
2. **Advisories.** `osv.ts` sends the pairs to OSV in batches of up to 1,000. It collects the unique advisory ids, fetches each record once and drops withdrawn ones. It adds one `advisory` reason per affected name.
3. **npm abbreviated.** `npm.ts` fetches the abbreviated document for every name, at most `npmConcurrency` at once. It adds a `deprecated` reason listing every installed version that has a `deprecated` message.
4. **Choose full documents.** The names that get a full document are the direct ones and the ones that already hold a reason.
5. **npm full.** For those names `npm.ts` reads the last release date (`time[dist-tags.latest]`) and the repository URL.
6. **Repo host.** `github.ts` takes the GitHub repos from step 5 and asks GraphQL, 100 repos per query. It adds an `archived` reason for archived repos and keeps the last commit date for step 7.
7. **Stale.** For each name with a last release date, the scanner adds a `stale` reason when the rule in Decision 1 holds.
8. **Replacements.** `e18e.ts` looks up every name that holds a reason and adds a `replaceable` reason when the name is listed. Names with no other reason are skipped.
9. **Fix, Pulse and revival.** For each name that holds a reason, `fix.ts` sets `recommended`, `pulse.ts` sets `pulse`, and the Revival_Lookup sets `revival`.
10. **Validate.** When `validate` is true, `validateScanResult` from core runs and any error rejects the promise.

Stale runs before replacements so that a name whose only other reason is `stale` still gets its `replaceable` reason (Requirement 6.2).

Dead entries are sorted by name and Not_Checked_Entries by package then source, so the output is stable for the test. Every Data_Source_Status uses Now as `fetchedAt`.

A consequence of step 4: `stale`, `archived` and the repository are only checked for direct names and names that already hold a reason. An indirect package that is only stale is not reported. This follows Requirement 4.2.

## Components and Interfaces

### Options

```ts
export interface ScanCache {
  getCached(key: string): Promise<unknown | undefined>;
  putCached(key: string, value: unknown): Promise<void>;
}

export interface RevivalInfo {
  exists: boolean;
  name?: string; // for example "@lich-afterlife/url-regex"
}

export type RevivalLookup = (name: string) => RevivalInfo | Promise<RevivalInfo>;

export interface ScanOptions {
  fetch?: typeof globalThis.fetch;    // default: global fetch
  githubToken?: string;               // no token: repo-host is not answered
  now?: Date;                         // default: new Date()
  nodeVersion?: string;               // for replacement engines, e.g. "22.12.0"
  revivalLookup?: RevivalLookup;      // none: revival { exists: false }
  npmConcurrency?: number;            // default 8
  timeoutMs?: number;                 // default 10_000
  cache?: ScanCache;                  // typed only; never called in this spec
  validate?: boolean;                 // default false
  packageJsonText?: string;           // root package.json text; when given, direct names come from it
}

export function scan(lockfileText: string, options?: ScanOptions): Promise<ScanResult>;
```

### http.ts

`getJson(fetch, url, init, timeoutMs)` calls Fetch with `signal: AbortSignal.timeout(timeoutMs)` and returns `{ ok: true, status, data }` or `{ ok: false, status?, error }`. A thrown error, a timeout, a status outside 200 to 299 or a body that is not JSON all give `ok: false`. `limit(n)` returns a function that runs at most `n` async tasks at once.

### lockfile.ts

- Versions 2 and 3: read `packages`. Skip the root, keys without `node_modules/` and entries with `link: true`. The name is the `name` field when present, else the text after the last `node_modules/`. Direct names come from the four dependency fields of `packages[""]`. Paths come from a breadth-first walk from the root that resolves each dependency the way Node does, by walking up the `node_modules` folders.
- Version 1: walk the nested `dependencies` tree. Each entry's `requires` resolves to the nearest enclosing `dependencies` scope. A version 1 file has no root manifest, so a top-level entry counts as direct when no other entry requires it.
- Version 2 files hold both maps. The scanner reads `packages`.
- With `packageJsonText`: the scanner parses it, and bad JSON throws "package.json is not valid JSON". Direct names are the keys of its `dependencies`, `devDependencies`, `optionalDependencies` and `peerDependencies`, for versions 1, 2 and 3. A name listed there but absent from the lockfile is ignored. Without `packageJsonText`, the rules above apply. Paths for indirect names still come from the lockfile walk (Decision 17).

### osv.ts

- `POST https://api.osv.dev/v1/querybatch` with `{ queries: [{ package: { ecosystem: "npm", name }, version }] }`. Answer `results[i]` belongs to query `i`. A result with `next_page_token` is queried again for that one package until no token remains.
- `GET https://api.osv.dev/v1/vulns/{id}` once per unique id.
- From each record: the affected entry for this npm name, the range that holds the installed version, and from it `range` (Decision 12) and `fixed` (lowest `fixed` event above the installed version, else `none`). `severity` follows Decision 11.
- When a name has several affected versions, each advisory appears once. Its `fixed` is taken for the highest affected installed version, so one upgrade clears every copy.

### npm.ts

- Abbreviated: `GET https://registry.npmjs.org/<name>` with `Accept: application/vnd.npm.install-v1+json`. A scoped name is written as `@scope%2Fname`.
- Full: the same URL with `Accept: application/json`.
- Repository: a string or `{ url, directory }`. Strip `git+` and `.git`, turn `git://`, `ssh://git@` and `git@github.com:` forms and the `github:owner/repo` and `owner/repo` shorthands into `https://github.com/owner/repo`, and keep `directory`.

### github.ts

`POST https://api.github.com/graphql` with `Authorization: bearer <token>`. One alias per repo:

```graphql
r0: repository(owner: $o0, name: $n0) {
  isArchived archivedAt pushedAt
  defaultBranchRef { target { ... on Commit { committedDate } } }
}
```

Owner and name are passed as GraphQL variables, never pasted into the query text. GitHub answers HTTP 200 with partial `data` and an `errors` list. The scanner reads each error's `path` and `type` to tell the repos' outcomes apart.

For an archived repo the archive date is `archivedAt`. When `archivedAt` is missing, the scanner uses `pushedAt`, and when both are missing, the empty string (Decision 18).

### e18e.ts and replacements.json

`replacements.json` maps each module name to its replacements: `{ id, type, nodeMin? }`, where `type` is `native`, `simple`, `removal` or `documented`. `nodeMin` is the `nodejs` engine version, kept only for `native`. The file also records `{ "source": "module-replacements", "version": "3.4.0" }`. Replacement names in the reason are the `replacementModule` for `documented` and the `id` for the others.

### fix.ts

Rules in order, first match wins:

1. Any Malware_Advisory: `remove`, "malware advisory <id>".
2. At least one advisory, and every advisory has a fixed version: `replace`, "upgrade to <highest fixed version>". An entry with no advisory never matches this rule.
3. A replacement of type `removal` or `simple`, or `native` whose `nodeMin` is at or below `nodeVersion`: `remove`, "use <replacement> instead". With no `nodeVersion`, a `native` replacement does not match.
4. A replacement of type `documented`: `replace`, "switch to <replacement>".
5. Otherwise: `revive`, naming the first reason, for example "advisory GHSA-... has no fixed version".

### pulse.ts

`pulse(entry)` sums fixed weights and returns a finite number. Weights: Malware_Advisory 100, other advisory 40, deprecated 20, archived 20, stale 10, replaceable 5, direct bonus 10. The Pulse spec replaces this function later.

## Data Models

The scanner uses the core types `ScanResult`, `DeadEntry`, `DeadReason`, `Advisory`, `NotCheckedEntry` and `DataSourceStatus`, and `REASON_KINDS_BY_SOURCE` for the reason kinds of each Not_Checked_Entry. It adds no core type. Its own internal state is one record per name:

```ts
interface PackageState {
  name: string;
  versions: string[];
  direct: boolean;
  path?: string[];
  reasons: DeadReason[];
  lastRelease?: string;      // ISO 8601, from the full npm document
  repo?: { owner: string; name: string; url: string; directory?: string };
  lastCommit?: string;       // ISO 8601, from GitHub
  repoHostFailed?: boolean;  // per-repo error, blocks stale and archived
  npmFailed?: boolean;       // per-package npm error, blocks deprecated and stale
}
```

## Error Handling

| Data_Source | Fails as a whole when | Per-package failure |
| --- | --- | --- |
| `advisories` | any batch request fails or its `results` length does not match the queries | a record fetch fails: Not_Checked_Entry for each package that listed the id, kinds `advisory`, and no `advisory` reason for it |
| `npm` | every abbreviated request fails | an abbreviated or full request fails: Not_Checked_Entry, kinds `deprecated` and `stale` |
| `repo-host` | no token, or every GraphQL query fails | an error other than `NOT_FOUND` for one repo, or a failed query for its repos: Not_Checked_Entry, kinds `archived` and `stale` |
| `replacements` | never, the data is local | never |

A source that fails as a whole is marked `answered: false`, gets no Not_Checked_Entries and adds none of its reason kinds, except `stale` from npm alone as Decision 6 says. Every other source is marked `answered: true`. A bad lockfile rejects with a message such as "lockfile is not valid JSON" or "lockfile version 4 is not supported".

## Testing Strategy

There is one end-to-end test file, `test/scan.e2e.test.ts`, run by the root `npm test`. It makes no network call.

- **Fixture project.** `fixtures/scan-project/` holds a version 1 and a version 3 lockfile for the same `package.json`. It installs `url-regex@5.0.0`, one deprecated package, one package with an archived repo, one package listed in the replacement data and one healthy package. The packages are chosen when the responses are first saved, with as few dependencies as possible.
- **Fake_Fetch.** `responses.json` maps `METHOD URL` plus the request body to a saved status and body. Unknown requests fail the test.
- **Save script.** `scripts/save-responses.ts` runs both lockfiles against the real services once and writes the trimmed answers. It keeps only the fields the scanner reads. It reads the GitHub token from the environment and never writes it to the file.
- **Cases.**
  1. Scan each lockfile with `validate: true` and a fixed `now`. Check that the validator accepts the result, that `url-regex` has an advisory with `fixed: "none"` and fix `revive`, and that the whole result equals a fixed expected value written in the test.
  2. Check that both lockfiles give the same dead names, versions and direct flags.
  3. Fail every npm request. Check that `npm` is not answered and that no entry holds `deprecated` or `stale`.
  4. Scan the version 1 lockfile with `packageJsonText` set to the text of `fixtures/scan-project/package.json`. Check the direct flags against plain fixed values written in the test. This case uses the saved responses. If it makes a request that no other case makes, the save script adds that one response and nothing else. The expected values of cases 1 to 3 do not change.

## Decisions

1. **Stale rule.** Last release more than 2 years before Now, and last commit unknown or also older than 2 years. A quiet package with recent commits is still maintained.
2. **Fixed advisories.** An advisory with a fix is still reported with its fixed version. The fix is `replace`, "upgrade to <highest fixed version>", only when every advisory has a fix, since one advisory without a fix still needs a revival.
3. **No `node-incompatible`.** It needs its own Node compatibility data, so a later spec adds it.
4. **Malware.** A `MAL-` advisory is an `advisory` reason with the record's severity, and the fix is `remove`, because no code from that package should stay.
5. **Full npm document.** Only for direct names and names with a reason, because full documents can be megabytes each.
6. **Repo host missing.** With no token or a whole GitHub failure, `repo-host` is not answered with no per-package entries, and `stale` may come from npm alone without `lastCommit`. The core validator allows this, and the user still learns the release date is old.
7. **`NOT_FOUND` repos.** They count as answered with an unknown commit date and no Not_Checked_Entry, since a missing repo is a fact. Other per-repo errors give a `repo-host` Not_Checked_Entry for `archived` and `stale`.
8. **No GitHub URL.** No repo-host check, commit unknown, no Not_Checked_Entry, because there is nothing to ask.
9. **e18e data is vendored.** `module-replacements` 3.4.0 does export plain JSON manifests, but they total about 440 KB. The trimmed copy keeps only names, ids, types and the Node engine, which keeps the browser bundle small. The trim script records the upstream version.
10. **`semver` dependency.** It is browser-safe, already in the tree at 7.8.6, and handles ranges and engines correctly. Importing single functions from `semver/functions/*` keeps the bundle small.
11. **Severity string.** `database_specific.severity` when present, else the CVSS vector from `severity[]`, else "unknown", so the field is never empty.
12. **Range string.** Built from the range events, for example ">=0 <5.0.1", or ">=0" when there is no fix. When the record lists only versions, they are joined with " || ".
13. **Validation.** `options.validate` defaults to false and the test sets it to true. An invalid result rejects, because it is a scanner bug.
14. **Root tsconfig.** One new project reference for `packages/scanner` in the shared root file.
15. **Timeouts.** 10 seconds per request by default, through `AbortSignal.timeout`, which works in Node and in browsers.
16. **Last commit date.** `defaultBranchRef.target` on `Commit`, field `committedDate`, because `pushedAt` changes on pushes to any branch.
17. **Direct flags.** With `packageJsonText`, direct names come from `package.json` for every lockfile version, so version 1 no longer marks a direct dependency as indirect. Without it, versions 2 and 3 read `packages[""]`, and in version 1 a top-level entry counts as direct when nothing else requires it. Version 1 files hold no root manifest, so in that case a direct dependency that is also required by another package shows as indirect. The CLI and the web API can both read `package.json`, so they pass it. `package.json` is the only file that lists what the project itself asked for.
18. **Archive date fallback.** With no `archivedAt`, the archive date is `pushedAt`, else the empty string. An archived repo takes no pushes, so `pushedAt` is the closest known date to archiving.

## Needs the other teammate

- The new project reference in the root `tsconfig.json`.
- The `package-lock.json` changes from adding the workspace and its dependencies.

Nothing changes in `@lich/core`.
