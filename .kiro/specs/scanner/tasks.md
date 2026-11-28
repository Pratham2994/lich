# Implementation Plan: scanner

## Overview

This plan builds `packages/scanner` (`@lich/scanner`) in small steps. Task 1 sets up the package and the shared internal types. The tasks in 2 and 3 each own their own files, so tasks in the same group can run in parallel. Task 4 wires everything into `scan`. Tasks 5 and 6 add the fixture project, the saved responses and the one end-to-end test. Task 7 runs the full root suite. Task 8 reads direct names from `package.json`, adds the `pushedAt` fallback for the archive date and covers direct names in the end-to-end test.

All code is TypeScript. Until task 6, each task ends by running `npm run typecheck`, `npm run lint` and `npm run build` from the root, and all three must pass. No task before task 6 adds tests.

All tasks run on the branch `p2/scanner`, with one pull request, because each group builds on the one before.

## Tasks

- [x] 1. Set up `@lich/scanner` and its shared types
  - Create `packages/scanner/package.json`: name `@lich/scanner`, private, `type: module`, an `exports` entry with the `@lich/source` condition as in `packages/core/package.json`, and `typecheck` and `build` scripts that call `tsc -b`.
  - Add `@lich/core` and `semver` (the version already in the tree, 7.8.6) to `dependencies`. Add `@types/semver` and `module-replacements` at exactly `3.4.0` to `devDependencies`. Install with npm workspaces so the root `package-lock.json` updates.
  - Create `packages/scanner/tsconfig.json` (src, test and scripts, no emit) and `packages/scanner/tsconfig.build.json` (src only, to `dist`), following `packages/core`. Both reference `../core`. Enable JSON module imports so `src/replacements.json` builds into `dist`.
  - Add one project reference for `./packages/scanner` to the root `tsconfig.json` (design, Decision 14). The other team member reviews this change and the lockfile change.
  - Add an ESLint rule for `packages/scanner/src/**` in `eslint.config.js` that bans imports starting with `node:`, so Requirement 1.3 is checked on every lint run.
  - Write `src/index.ts` with `ScanCache`, `RevivalInfo`, `RevivalLookup`, `ScanOptions` and the `scan` signature exactly as the design's "Options" section gives them. The body throws "not implemented" until task 4.
  - Write `src/state.ts` with the internal `PackageState` record from the design's "Data Models" section, a `ScanContext` (Fetch, timeout, Now, npm limit, optional GitHub token) and a `SourceResult` of `{ answered: boolean; notChecked: NotCheckedEntry[] }`. Each Data_Source module in task 3 takes the map of `PackageState` by name plus the `ScanContext`, adds its reasons to the states and returns a `SourceResult`.
  - Owns: `packages/scanner/package.json`, `packages/scanner/tsconfig.json`, `packages/scanner/tsconfig.build.json`, `packages/scanner/src/index.ts`, `packages/scanner/src/state.ts`, root `tsconfig.json`, `eslint.config.js`, `package-lock.json`.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_

- [x] 2. Write the modules that need no network
  - [x] 2.1 Write `src/http.ts`
    - `getJson(fetch, url, init, timeoutMs)` calls Fetch with `signal: AbortSignal.timeout(timeoutMs)` and returns `{ ok: true, status, data }` or `{ ok: false, status?, error }`.
    - A thrown error, a timeout, a status outside 200 to 299 and a body that is not JSON all give `ok: false`. `getJson` never throws.
    - `limit(n)` returns a function that runs at most `n` async tasks at once.
    - Owns: `packages/scanner/src/http.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 4.6, 9.1, 9.4_

  - [x] 2.2 Write `src/lockfile.ts`
    - Parse the Lockfile text into the distinct name and version pairs, the versions per name, the direct flag per name and one shortest dependency path for each indirect name.
    - Versions 2 and 3: read `packages` as the design's "lockfile.ts" section says, skipping the root, keys without `node_modules/` and `link: true` entries. Direct names come from the four dependency fields of `packages[""]`. Paths come from a breadth-first walk that resolves each dependency by walking up the `node_modules` folders.
    - Version 1: walk the nested `dependencies` tree, resolving each `requires` to the nearest enclosing scope. A top-level entry is direct when no other entry requires it (design, Decision 17). Add no option for this.
    - Throw "lockfile is not valid JSON" for bad JSON and "lockfile version <n> is not supported" for any version other than 1, 2 or 3.
    - Owns: `packages/scanner/src/lockfile.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 2.3 Write the replacement data and `src/e18e.ts`
    - Write `scripts/trim-replacements.ts`. It reads the `native`, `micro-utilities` and `preferred` manifests from the pinned `module-replacements` package and writes `src/replacements.json`: each module name mapped to its replacements as `{ id, type, nodeMin? }`, with `nodeMin` kept only for `native`, plus `{ "source": "module-replacements", "version": "3.4.0" }`.
    - Run the script once and commit `src/replacements.json`.
    - `e18e.ts` exports a lookup by package name that returns the replacements, and the replacement name for each one: `replacementModule` for `documented` and `id` for the others. It makes no network request.
    - Owns: `packages/scanner/scripts/trim-replacements.ts`, `packages/scanner/src/replacements.json`, `packages/scanner/src/e18e.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 6.1_

  - [x] 2.4 Write `src/pulse.ts`
    - `pulse(entry)` returns a finite number: Malware_Advisory 100, other advisory 40, deprecated 20, archived 20, stale 10, replaceable 5, plus 10 for a Direct_Dependency.
    - Keep all weights in this one function, since the Pulse spec replaces it later.
    - Owns: `packages/scanner/src/pulse.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 8.7_

- [x] 3. Write the Data_Source modules and the fix rules
  - [x] 3.1 Write `src/osv.ts`
    - Send the name and version pairs to `POST https://api.osv.dev/v1/querybatch` in batches of at most 1,000, and match `results[i]` to query `i`. Query a result with `next_page_token` again for that one package until no token remains.
    - Fetch each unique advisory id once from `GET https://api.osv.dev/v1/vulns/{id}`. Drop records with a `withdrawn` time.
    - Add one `advisory` reason per affected name, holding each advisory's id, aliases, severity (Decision 11), range (Decision 12) and fixed version. The fixed version is the lowest `fixed` event above the installed version, else `none`. When a name has several affected versions, list each advisory once, with `fixed` taken for the highest affected installed version.
    - Report a `MAL-` advisory as an `advisory` reason with the record's severity.
    - Failures follow the design's "Error Handling" table: a failed batch or a `results` length mismatch fails the source as a whole. A failed record fetch gives a Not_Checked_Entry of kind `advisory` for each package that listed the id, and no `advisory` reason for it.
    - Owns: `packages/scanner/src/osv.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 9.2, 9.3, 9.4, 9.5_

  - [x] 3.2 Write `src/npm.ts`
    - Abbreviated pass: fetch `https://registry.npmjs.org/<name>` with `Accept: application/vnd.npm.install-v1+json` for every name, at most `npmConcurrency` at once through `limit`. Add a `deprecated` reason listing each installed version with a `deprecated` message, and the message.
    - Full pass, a separate exported function: for the names the caller passes, fetch the same URL with `Accept: application/json`. Set `lastRelease` from `time[dist-tags.latest]` and never from `time.modified`. Set `repo` from the `repository` field, string or object, as the design's "npm.ts" section says: strip `git+` and `.git`, turn the git, ssh and shorthand forms into `https://github.com/owner/repo`, and keep `directory`.
    - Write a scoped name as `@scope%2Fname` in the URL.
    - The source fails as a whole only when every abbreviated request fails. A failed abbreviated or full request for one name sets `npmFailed` and gives a Not_Checked_Entry of kinds `deprecated` and `stale`.
    - Owns: `packages/scanner/src/npm.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 4.1, 4.3, 4.4, 4.5, 4.6, 9.2, 9.3, 9.4, 9.5_

  - [x] 3.3 Write `src/github.ts`
    - With no GitHub token, return `answered: false` and make no request.
    - Otherwise send `POST https://api.github.com/graphql` with `Authorization: bearer <token>`, at most 100 repos per query, one alias per repo, reading `isArchived`, `archivedAt`, `pushedAt` and `defaultBranchRef.target.committedDate`. Pass owner and name as GraphQL variables, never inside the query text.
    - Add an `archived` reason with the repo URL and archive date for each archived repo. Set `lastCommit` from `committedDate` (Decision 16).
    - Read each error's `path` and `type`. A `NOT_FOUND` repo counts as answered with an unknown commit date and no Not_Checked_Entry (Decision 7). Any other per-repo error, or a failed query for its repos, sets `repoHostFailed` and gives a Not_Checked_Entry of kinds `archived` and `stale`. When every query fails, the source fails as a whole.
    - Names with no GitHub repo get no check and no Not_Checked_Entry (Decision 8).
    - Owns: `packages/scanner/src/github.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 9.2, 9.3, 9.4, 9.5_

  - [x] 3.4 Write `src/fix.ts`
    - Apply the rules from the design's "fix.ts" section in order, first match wins: Malware_Advisory gives `remove`; at least one advisory with every advisory fixed gives `replace`, "upgrade to <highest fixed version>"; a `removal`, `simple` or `native` replacement whose `nodeMin` is at or below the project's Node version gives `remove`; a `documented` replacement gives `replace`; anything else gives `revive`, naming the first reason.
    - With no Node version, a `native` replacement does not match. Use single functions from `semver/functions/*`.
    - Every fix carries a one-line reason.
    - Owns: `packages/scanner/src/fix.ts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_

- [x] 4. Wire the steps together in `scan`
  - Replace the stub in `src/index.ts` with the ten steps of the design's "Data flow" section, in order: parse, advisories, npm abbreviated, choose full documents (direct names and names with a reason), npm full, repo host, stale, replacements, fix with Pulse and revival, validate.
  - Stale: add a `stale` reason with the last release date when the last release is more than 2 years before Now and the last commit is unknown or also older than 2 years. Include the last commit date when it is known. Skip names with `npmFailed` or `repoHostFailed`. When `repo-host` is not answered as a whole, `stale` may come from npm alone (Decision 6).
  - Replacements: add a `replaceable` reason with the replacement names and source `replacements` only to names that already hold a reason.
  - Revival: fill each entry's `revival` from the Revival_Lookup, or `{ exists: false }` when none is passed.
  - Build the Scan_Result: format version 1, scan time from Now in ISO 8601 UTC, lockfile type `package-lock`, version as a string, total package count, one Data_Source_Status per source with `fetchedAt` set to Now, `replacements` always answered. Sort dead entries by name and Not_Checked_Entries by package then source.
  - Defaults: global `fetch`, `new Date()`, 8 npm requests at once, 10,000 ms timeout, `validate` false. Never call the cache.
  - When `validate` is true, run `validateScanResult` from core and reject with its messages when it fails. Only a bad lockfile and a failed validation reject the promise.
  - Owns: `packages/scanner/src/index.ts`.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 1.2, 1.4, 1.5, 1.6, 4.2, 6.2, 6.3, 7.1, 7.2, 8.8, 9.2, 9.4, 9.5, 10.1, 10.2, 10.3_

- [x] 5. Add the fixture project and the saved responses
  - Create `fixtures/scan-project/package.json` with `url-regex@5.0.0`, one deprecated package, one package whose repo is archived, one package listed in `src/replacements.json` and one healthy package. Pick packages with as few dependencies as possible, and none that is both direct and required by another package (Decision 17).
  - Generate `fixtures/scan-project/v3/package-lock.json` with the current npm and `fixtures/scan-project/v1/package-lock.json` with npm 6, both from that `package.json`, with `--package-lock-only`. Do not write the lockfiles by hand.
  - Write `packages/scanner/scripts/save-responses.ts`. It wraps the real `fetch`, runs `scan` on both lockfiles with a fixed `now`, and writes `packages/scanner/test/fixtures/responses.json`: a map from method, URL and request body to the saved status and body. Trim each body to the fields the scanner reads. Read the GitHub token from the environment and never write it, or the `Authorization` header, to the file.
  - Run the script once against the live services and commit `responses.json`. Check the file for secrets before committing.
  - Owns: `fixtures/scan-project/`, `packages/scanner/scripts/save-responses.ts`, `packages/scanner/test/fixtures/responses.json`.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 11.1, 11.2, 11.3_

- [x] 6. Write the end-to-end test in `packages/scanner/test/scan.e2e.test.ts`
  - Write a Fake_Fetch in the same file that serves `responses.json` and fails the test on any request it does not hold. No test calls the network.
  - Case 1: scan each fixture lockfile with `validate: true`, a GitHub token placeholder, and the same fixed `now` as the save script. Check that `validateScanResult` accepts the result, that `url-regex` is dead with an advisory whose `fixed` is `none` and a recommended fix of `revive`, and that the result equals a plain fixed expected value written in the test. Also check that both lockfiles give the same dead names, versions and direct flags.
  - Case 2: use a Fake_Fetch that fails every request to `registry.npmjs.org`. Check that `npm` is marked not answered and that no dead entry holds a `deprecated` or `stale` reason.
  - Write the expected values once from the first correct run. After that, never change them, the fixtures or the saved responses to make the test pass.
  - Owns: `packages/scanner/test/scan.e2e.test.ts`.
  - Run `npm test`.
  - _Requirements: 2.7, 9.2, 10.2, 11.2, 11.3, 11.4, 11.5, 11.6_

- [x] 7. Final check
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the root once, and fix any failure at its cause.
  - Read the full diff against `origin/main`. Remove anything no task asked for, and check it holds no secret and no change to `packages/core`.
  - Tick every task in this file.
  - _Requirements: 1.1, 10.2_

- [x] 8. Read direct names from `package.json` and fix the archive date
  - [x] 8.1 Use `package.json` for direct names and fall back to `pushedAt` for the archive date
    - Add `packageJsonText?: string` to `ScanOptions` in `src/index.ts` and pass it to the lockfile parser.
    - In `src/lockfile.ts`, when `packageJsonText` is given, parse it. Bad JSON throws "package.json is not valid JSON". Take direct names from the keys of its four dependency fields for lockfile versions 1, 2 and 3, and ignore names absent from the lockfile. Without it, keep the current rules (design, Decision 17).
    - In `src/github.ts`, an archived repo with no `archivedAt` uses `pushedAt`. Use the empty string only when both are missing (design, Decision 18).
    - Owns: `packages/scanner/src/index.ts`, `packages/scanner/src/lockfile.ts`, `packages/scanner/src/github.ts`.
    - Run `npx tsc -b packages/scanner` and `npx eslint packages/scanner`.
    - _Requirements: 1.7, 2.8, 2.9, 2.10, 2.11, 5.6, 5.7_

  - [x] 8.2 Cover direct names in the end-to-end test, then run the full check
    - In `packages/scanner/test/scan.e2e.test.ts`, add a case that scans `fixtures/scan-project/v1/package-lock.json` with `packageJsonText` read from `fixtures/scan-project/package.json`, the same fixed `now` and the Fake_Fetch. Check each dead entry's direct flag against plain fixed values written in the test.
    - Use the saved responses. Add a response to `responses.json` only if the case makes a request that no saved response holds, and save only that one, with no secret. Do not change the existing expected values.
    - Run `npx vitest run packages/scanner`, then the root `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` once. Tick task 8.
    - Owns: `packages/scanner/test/scan.e2e.test.ts`, `packages/scanner/test/fixtures/responses.json` (only if a new request appears), this `tasks.md`.
    - _Requirements: 11.7_

## Notes

- Tasks in the same group own different files, so they can run in parallel. The dependency graph below shows the order.
- The only tests are the end-to-end cases in tasks 6 and 8.2, as the design's "Testing Strategy" section says.
- The root `tsconfig.json` and `package-lock.json` changes need a review from the other team member.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3", "3.4"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8.1"] },
    { "id": 8, "tasks": ["8.2"] }
  ]
}
```
