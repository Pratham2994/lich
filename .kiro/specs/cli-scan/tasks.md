# Implementation Plan: cli-scan

## Overview

Replace the `scan` stub in `lich-cli` with the real command, then add its end-to-end tests. Work happens on the current branch `p2/cli-scan`. Do not switch branches and do not open a pull request.

Do not change `packages/scanner`, `packages/core`, `packages/cli/src/program.ts` or the other seven stub commands (`record`, `check`, `revive`, `verify`, `doctor`, `init`, `mcp`). If the Scanner needs a change, stop and report. Never print the GitHub token, log it, put it in an error message or put it in a URL.

Cli-only checks (used at the end of task 1). The root scripts have no workspace-scoped `typecheck` or `lint`, so run the same tools on the cli package:

- typecheck: `npx tsc -b packages/cli`
- lint: `npx eslint packages/cli`
- build: `npm run build --workspace lich-cli`

Full root checks run once, in task 2: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. Run the test suite once. Do not loop it. A test that only times out on this Mac is machine load, not a failure to fix.

## Tasks

- [x] 1. Build the real scan command
  - Files owned: `packages/cli/src/commands/scan.ts`, `packages/cli/package.json`, root `package-lock.json`, and `packages/cli/tsconfig.json` only if typecheck needs it (see below).
  - Dependencies: add `"@lich/core": "0.0.0"` and `"@lich/scanner": "0.0.0"` to `devDependencies` in `packages/cli/package.json`, then run `npm install` at the root so `package-lock.json` records the workspace links. Do not change `tsup.config.ts`: its `noExternal: [/^@lich\//, ...]` and the `@lich/source` condition already bundle both.
  - If `npx tsc -b packages/cli` reports that the Scanner or core source files are not part of the project, add `"references": [{ "path": "../core/tsconfig.build.json" }, { "path": "../scanner/tsconfig.build.json" }]` to `packages/cli/tsconfig.json`, the pattern `packages/scanner/tsconfig.json` uses, and say so in the commit body.
  - Exports of `scan.ts`:
    - `interface ScanDeps { fetch: typeof globalThis.fetch; getToken: () => Promise<string | undefined> }`
    - `createScanCommand(deps: ScanDeps): CommandModule`
    - `getGithubToken(): Promise<string | undefined>`
    - `formatReport(result: ScanResult, hasToken: boolean): string`
    - default export: `createScanCommand({ fetch: globalThis.fetch, getToken: getGithubToken })`
  - Module fields: `name` `"scan"`, `description` `"Find dead packages in this project and show their Pulse."`, `options` `[{ flags: "--fail-on-dead", description: "Exit with code 1 when any dead package is found" }]`, no `group`. Commander gives `options.failOnDead`; treat only `true` as set.
  - Token order in `getGithubToken`: non-empty `process.env.GITHUB_TOKEN`, else non-empty `process.env.GH_TOKEN`, else `execFile("gh", ["auth", "token"], { timeout: 3000, shell: false, windowsHide: true }, cb)` wrapped in a Promise. Any error (not installed, non-zero exit, timeout) resolves `undefined`. Otherwise resolve `stdout.trim()`, or `undefined` when that is empty.
  - `run` steps:
    1. Read `path.join(globals.cwd, "package-lock.json")` with `readFile(..., "utf8")`. On `ENOENT` throw `new CliError(\`package-lock.json not found in ${globals.cwd}\`, "run npm install first, or pass --cwd", EXIT.usage)`. Rethrow other read errors.
    2. Read `package.json` from the same directory. On `ENOENT` leave it absent. Rethrow other read errors.
    3. `const token = await deps.getToken()`.
    4. Call `scan(lockfileText, { fetch: deps.fetch, nodeVersion: process.versions.node, ...(pkgText !== undefined ? { packageJsonText: pkgText } : {}), ...(token !== undefined ? { githubToken: token } : {}) })`.
    5. If `scan` throws an `Error` whose message starts with `lockfile is not valid JSON`, `lockfile version` or `package.json is not valid JSON`, throw `new CliError(err.message, "fix the file, then run lich-cli scan again", EXIT.usage)`. Rethrow any other error unchanged.
    6. Status and exit code: `failed` and `EXIT.checkFailed` (1) when `failOnDead` is `true` and `result.dead.length > 0`; otherwise `ok` and `EXIT.ok` (0).
    7. Call `output.result({ command: "scan", status, message: formatReport(result, token !== undefined), data: result })` and return the exit code.
  - `formatReport` lines, joined with `"\n"` (the Output_Helper adds the final newline):
    1. One line per entry in `result.dead`, sorted by `pulse` descending, then `name` ascending with plain `<` comparison (not `localeCompare`).
    2. Summary: `1 dead package out of M` when there is exactly one dead entry, else `N dead packages out of M` (0 gives `0 dead packages out of M`). M is `result.totalPackages`.
    3. When `hasToken` is false: `No GitHub token, so repos were not checked: set GITHUB_TOKEN or run gh auth login.`
    4. For each entry in `result.sources` with `answered` false, in Scan_Result order: `<source> did not answer, so its checks did not run.`
  - Dead entry line: five fields joined by two spaces: `<name>@<versions joined by ",">`, `direct` or `indirect`, reasons joined by `"; "`, `fix: <recommended.fix>`, `Pulse <pulse>`. Read the exact field names from `DeadEntry` and `DeadReason` in `packages/core/src/scan.ts` and `packages/core/src/schema-defs.ts`.
  - Short reason text by kind:
    - `advisory`: one item per advisory, `advisory <id>, no fix` when `fixed` is `none`, else `advisory <id>, fixed in <fixed>`
    - `deprecated`: `deprecated`
    - `archived`: `repo archived`
    - `stale`: `no release since <first 10 characters of lastRelease>`
    - `node-incompatible`: `breaks on Node <node>`
    - `replaceable`: `replaceable by <replacements joined by ", ">`
  - Expected line for the fixture: `url-regex@5.0.0  direct  advisory GHSA-v4rh-8p82-6h5w, no fix; no release since 2019-04-21  fix: revive  Pulse 60`
  - `notChecked` entries are not printed as text; they stay in `data`.
  - Finish: run the cli-only typecheck, lint and build from the Overview. Tick task 1 in this file, commit with a short imperative subject under 60 characters (for example `Make lich-cli scan call the scanner`), no AI credit lines and no co-author trailers, then `git push -u origin p2/cli-scan`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.1, 5.2, 6.1, 6.2, 6.3, 6.4, 7.4_

- [~] 2. Add the scan end-to-end tests and run the full checks
  - Files owned: new `packages/cli/test/scan.test.ts`, and `packages/cli/test/cli.test.ts` (minimal edit only).
  - Edit to `cli.test.ts`, every other line unchanged:
    - Add `const STUBS = COMMANDS.filter(([name]) => name !== "scan");` and use `STUBS` in the "is a stub that exits with 3" test. `COMMANDS` stays for the help tests.
    - The `--json` sample becomes `[["doctor", "--json"], ["--json", "doctor"]]`, expecting `{ command: "doctor", status: "not-built", message: "doctor is not built yet" }`.
    - The usage-error samples use `doctor` in place of `scan`. Their expected messages do not change.
  - Fake fetch in `scan.test.ts`: copy the `fakeFetch` logic from `packages/scanner/test/scan.e2e.test.ts` (it is not exported). Load `packages/scanner/test/fixtures/responses.json` with `readFileSync` and a URL relative to the test file. Key is `METHOD URL`, plus `"\n"` and the body when the body is a non-empty string. Return `new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })`, or an empty body when the saved body is `null`. Push unknown keys to an `unknownRequests` list and reject; each test expects that list to be empty. Ignore the Accept header.
  - In-process runs: `createScanCommand({ fetch: fakeFetch, getToken })`, then call `run` with a `CommandContext` whose `output.result` pushes into an array. `globals` is `{ cwd: <fixture dir>, json, verbose: false }`. The fixture directories `fixtures/scan-project/v3` and `fixtures/scan-project/v1` hold only `package-lock.json`, so they also cover the missing `package.json` path.
    - Text report, `it.each` over v3 and v1, `getToken` resolves `"test-token-placeholder"`: exit 0, status `ok`, `message` contains the exact line `url-regex@5.0.0  direct  advisory GHSA-v4rh-8p82-6h5w, no fix; no release since 2019-04-21  fix: revive  Pulse 60`, no line contains `did not answer`, and `message` does not contain `test-token-placeholder`.
    - `--json`: v3 with `json: true`; `validateScanResult(JSON.parse(JSON.stringify(result)).data)` equals `{ valid: true, errors: [] }`.
    - `--fail-on-dead`: v3 with `options: { failOnDead: true }`: exit 1, status `failed`.
    - No token: v3, `getToken` resolves `undefined`: `message` contains `set GITHUB_TOKEN or run gh auth login` and `repo-host did not answer`.
    - Check only the `url-regex` line, not the full report or the dead count, because `stale` uses the real clock.
  - Child-process runs: `beforeAll` calls `buildCli()` from `test/build-cli.ts`, as `cli.test.ts` does. Spawn `process.execPath` with `dist/bin.js` and `shell: false`.
    - `scan --help`: exit 0; output with white space collapsed contains `Find dead packages in this project and show their Pulse.` and `--fail-on-dead`.
    - `scan --cwd <empty dir from mkdtemp>`: exit 2, stdout empty, stderr contains `run npm install first`. Remove the temp directory in `afterAll`.
  - No network calls, and expected values are fixed strings and numbers only. Do not use `util.isDeepStrictEqual` or other Node comparison functions as the oracle.
  - Finish: run the full root checks once: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. Tick task 2 in this file, commit with a short imperative subject under 60 characters (for example `Add end-to-end tests for lich-cli scan`), no AI credit lines and no co-author trailers, then `git push -u origin p2/cli-scan`.
  - _Requirements: 5.3, 7.1, 7.2, 7.3, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_

## Notes

- No unit tests and no property-based tests, per `.kiro/steering/testing.md`. The only tests are the end-to-end tests in task 2.
- Each task ends with its own commit and push on `p2/cli-scan`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] }
  ]
}
```
