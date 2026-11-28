# Design Document

## Overview

`lich-cli scan` becomes a real command. It reads `package-lock.json` and, when present, `package.json` from the Project_Dir, finds a GitHub token, calls `scan` from `@lich/scanner`, and returns a Command_Result with a short Text_Report in `message` and the Scan_Result in `data`.

The change touches `packages/cli` only: `src/commands/scan.ts`, `package.json`, the root lockfile, a small edit to `test/cli.test.ts`, and the new `test/scan.test.ts`. `@lich/scanner` and `@lich/core` do not change. The other seven commands stay Stubs.

## Decisions

1. **Exit codes.** Exit 0 whenever the scan ran. Exit 1 only with `--fail-on-dead` and at least one Dead_Entry. Exit 2 for usage errors: missing lockfile, lockfile that is not valid JSON, unsupported lockfile version, `package.json` that is not valid JSON. Why: CI opts in to failing, and the existing Exit_Codes keep their meaning.
2. **Token.** Use `GITHUB_TOKEN`, then `GH_TOKEN`, then `gh auth token` run with `execFile`, no shell, a 3 second timeout and trimmed output. Any failure means no token. The token is never printed. Why: people who use `gh` need no setup.
3. **Text layout.** One line per Dead_Entry, sorted by Pulse from highest to lowest, then by name, with no table library. Then the summary "1 dead package out of M" when there is one Dead_Entry, or "N dead packages out of M" otherwise, including 0 (M is `totalPackages`), the token hint when there is no token, and one line per Data_Source with `answered` false. Why: small output that is easy to grep.
4. **Factory.** `createScanCommand({ fetch, getToken })` is a named export. The default export wires the global `fetch` and the real Token_Source. Why: the E2E_Test injects both and makes no network calls.
5. **Missing `package.json`.** Pass `packageJsonText` as absent. Why: lockfile versions 2 and 3 carry the root manifest, so the scan is still right.
6. **Scanner errors.** Map Scanner errors to a CLI_Error by message prefix. Why: the Scanner must not change, and it throws plain `Error`s. Risk: if the Scanner's wording drifts, the error falls through to the Error_Helper with exit code 1. The E2E_Test covers only the missing-lockfile path, which the CLI detects itself, so a wording change in the Scanner would not fail a test.
7. **`cli.test.ts` edit.** Drop `scan` from the Stub checks, and use `doctor` for the `--json` sample and the usage-error samples. Why: the user chose the smallest edit.
8. **E2E file.** All new tests live in the new `packages/cli/test/scan.test.ts`. Why: one file per feature, and `cli.test.ts` stays about the shell.
9. **Subcommand help.** `program.ts` does not change. The `scan --help` E2E_Test checks only the Scan_Command's own description and its own option `--fail-on-dead`, which commander shows in subcommand help. The Global_Options are already covered by the shell's own help tests in `cli.test.ts`. Why: `program.ts` is a shared file outside this spec.

## Architecture

```mermaid
flowchart LR
  P[program.ts] --> S[scan.ts run]
  S --> F[read package-lock.json and package.json]
  S --> T[Token_Source]
  S --> SC["@lich/scanner scan()"]
  SC --> R[Scan_Result]
  R --> X[formatReport]
  X --> O[Output_Helper]
  S --> E[CliError or rethrow]
  E --> H[Error_Helper]
```

The flow inside `run`:

1. Read `<Project_Dir>/package-lock.json` with `readFile`. On `ENOENT`, throw `CliError` (exit 2). Other read errors are rethrown.
2. Read `<Project_Dir>/package.json`. On `ENOENT`, leave it absent. Other read errors are rethrown.
3. Call `getToken()`.
4. Call `scan(lockfileText, { fetch, nodeVersion: process.versions.node, packageJsonText?, githubToken? })`. Optional fields are spread in only when defined, the same pattern `stub.ts` uses for `group`.
5. If `scan` throws, map the error (Decision 6).
6. Build the Text_Report, pick the status and exit code, call `output.result`, and return the code.

## Components and Interfaces

### `src/commands/scan.ts`

```ts
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ScanResult } from "@lich/core";
import { scan } from "@lich/scanner";

export interface ScanDeps {
  fetch: typeof globalThis.fetch;
  getToken: () => Promise<string | undefined>;
}

export function createScanCommand(deps: ScanDeps): CommandModule;
export function getGithubToken(): Promise<string | undefined>; // the real Token_Source
export function formatReport(result: ScanResult, hasToken: boolean): string;

export default createScanCommand({ fetch: globalThis.fetch, getToken: getGithubToken });
```

The default export passes `globalThis.fetch` itself, read when the module loads. `formatReport` and `getGithubToken` are exported so the file stays readable; nothing else imports them.

The module returned by `createScanCommand`:

- `name`: `"scan"`
- `description`: `"Find dead packages in this project and show their Pulse."`
- `options`: `[{ flags: "--fail-on-dead", description: "Exit with code 1 when any dead package is found" }]`
- no `group`

Commander turns `--fail-on-dead` into `options.failOnDead`. The command treats only `true` as set.

### Token_Source (`getGithubToken`)

1. If `process.env.GITHUB_TOKEN` is a non-empty string, return it.
2. Else if `process.env.GH_TOKEN` is a non-empty string, return it.
3. Else run `execFile("gh", ["auth", "token"], { timeout: 3000, shell: false, windowsHide: true }, cb)` wrapped in a Promise. On error (not installed, non-zero exit, timeout) resolve `undefined`. Otherwise resolve `stdout.trim()`, or `undefined` when that is empty.

The token is passed only as `githubToken`. The Scanner puts it in an `Authorization` header and nowhere else. The CLI never writes it to `message`, `data`, an error or a log line. With `--verbose`, the Error_Helper prints stacks, and no stack or message built here contains the token.

On Windows, `execFile` without a shell finds `gh.exe` on the `PATH`, so step 3 works on all three platforms.

### Error mapping

| Condition | Result |
| --- | --- |
| `package-lock.json` read gives `ENOENT` | `CliError("package-lock.json not found in <Project_Dir>", "run npm install first, or pass --cwd", 2)` |
| Scanner error message starts with `lockfile is not valid JSON`, `lockfile version` or `package.json is not valid JSON` | `CliError(<Scanner message>, "fix the file, then run lich-cli scan again", 2)` |
| Any other error | rethrown unchanged; the Error_Helper prints it and exits 1 |

The prefixes match the three `throw new Error` sites in `packages/scanner/src/lockfile.ts`.

### Text_Report (`formatReport`)

Lines, in order:

1. One line per Dead_Entry, sorted by `pulse` descending, then by `name` ascending (plain `<` comparison, so the order does not depend on locale).
2. `1 dead package out of M` when there is exactly one Dead_Entry, otherwise `N dead packages out of M` (so 0 gives `0 dead packages out of M`).
3. When there is no token: `No GitHub token, so repos were not checked: set GITHUB_TOKEN or run gh auth login.`
4. One line per entry in `sources` with `answered` false, in Scan_Result order: `<source> did not answer, so its checks did not run.`

Lines are joined with `\n`. The Output_Helper adds the final newline.

A Dead_Entry line is five fields joined by two spaces:

```
<name>@<versions joined by ",">  <direct|indirect>  <reasons joined by "; ">  fix: <recommended.fix>  Pulse <pulse>
```

The short text for each Dead_Reason kind, from `DeadReasonDef` in `packages/core/src/schema-defs.ts`:

| Kind | Text |
| --- | --- |
| `advisory` | one item per advisory: `advisory <id>, no fix` when `fixed` is `none`, else `advisory <id>, fixed in <fixed>` |
| `deprecated` | `deprecated` |
| `archived` | `repo archived` |
| `stale` | `no release since <first 10 characters of lastRelease>` |
| `node-incompatible` | `breaks on Node <node>` |
| `replaceable` | `replaceable by <replacements joined by ", ">` |

For the fixture, the `url-regex` line is:

```
url-regex@5.0.0  direct  advisory GHSA-v4rh-8p82-6h5w, no fix; no release since 2019-04-21  fix: revive  Pulse 60
```

`notChecked` entries are not printed as text. They are in `data` for `--json` readers.

### Status and exit code

| Case | `status` | Exit code |
| --- | --- | --- |
| Scan ran, `--fail-on-dead` absent | `ok` | `EXIT.ok` (0) |
| Scan ran, zero Dead_Entry items | `ok` | `EXIT.ok` (0) |
| Scan ran, `--fail-on-dead` set, one or more Dead_Entry items | `failed` | `EXIT.checkFailed` (1) |
| Usage error | none printed to stdout | `EXIT.usage` (2) |

### Package and build

`packages/cli/package.json` gains `"@lich/core": "0.0.0"` and `"@lich/scanner": "0.0.0"` in `devDependencies`. Run `npm install` at the root so `package-lock.json` records the workspace links. They are devDependencies because tsup bundles them: `noExternal: [/^@lich\//, ...]` and the `@lich/source` condition in `tsup.config.ts` already resolve both to their TypeScript source, so `tsup.config.ts` does not change.

## Data Models

No new types. The command uses `ScanResult`, `DeadEntry`, `DeadReason` and `DataSourceStatus` from `@lich/core`, and `CommandResult`, `CommandModule` and `CliError` from the CLI. The printed JSON is the existing Command_Result shape:

```json
{ "command": "scan", "status": "ok", "message": "<Text_Report>", "data": { "formatVersion": "...", "dead": [] } }
```

## Error Handling

Errors follow the cli-shell rules: a `CliError` gives a message, a next step and its exit code; anything else exits 1 with the generic next step. Network failures do not throw: the Scanner records them as `answered: false` sources and Not_Checked_Entry items, and the Text_Report lists the sources that did not answer. A missing token is not an error; repo-host is not answered and the token hint is shown.

## Testing Strategy

End-to-end only, per `.kiro/steering/testing.md`. No unit tests and no property tests. Expected values are fixed strings and numbers.

### `packages/cli/test/scan.test.ts` (new)

**Fake fetch.** The file copies the small `fakeFetch` logic from `packages/scanner/test/scan.e2e.test.ts`, because that test code is not exported. It loads `packages/scanner/test/fixtures/responses.json` with `readFileSync` and a URL relative to the test file. For each request it builds the key `METHOD URL`, plus a newline and the body when the body is a non-empty string, looks it up in `responses`, and returns `new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })`, or an empty body when the saved body is `null`. An unknown key is pushed to an `unknownRequests` list and rejected; each test expects that list to be empty. The Accept header is ignored, as in the Scanner's test.

**In-process runs.** The test calls `createScanCommand({ fetch: fakeFetch, getToken })` and runs the module's `run` with a `CommandContext` whose `output` collects the Command_Result in an array instead of writing to stdout. `globals.cwd` points at the fixture directory. This keeps the network out without changing `program.ts`.

| Test | Setup | Expected |
| --- | --- | --- |
| Text report, v3 and v1 (`it.each`) | `cwd` `fixtures/scan-project/v3` or `v1`, `getToken` resolves `"test-token-placeholder"` | exit 0, status `ok`; `message` has the exact `url-regex` line above; no line contains `did not answer`; `message` does not contain the token |
| `--json` data | v3, `globals.json` true | `validateScanResult(JSON.parse(JSON.stringify(result)).data)` equals `{ valid: true, errors: [] }` |
| `--fail-on-dead` | v3, `options.failOnDead` true | exit 1, status `failed` |
| No token | v3, `getToken` resolves `undefined` | `message` contains `set GITHUB_TOKEN or run gh auth login` and `repo-host did not answer` |

The fixture directories hold only `package-lock.json`, so these runs also cover the missing `package.json` path. The Scanner's own test shows that v1 and v3 give the same Dead_Entry names and direct flags.

The CLI does not pass `now` to the Scanner, so `stale` reasons use the real clock. The test checks only the `url-regex` line, whose last release (2019) stays stale from here on, and does not check the full report or the dead count.

**Child-process runs.** `beforeAll` calls `buildCli()` from `test/build-cli.ts`, as `cli.test.ts` does. Both spawn `process.execPath` with `dist/bin.js` and `shell: false`.

| Test | Command | Expected |
| --- | --- | --- |
| Help | `scan --help` | exit 0; collapsed output contains `Find dead packages in this project and show their Pulse.` and `--fail-on-dead` |
| Missing lockfile | `scan --cwd <empty temp dir from mkdtemp>` | exit 2; stdout empty; stderr contains `run npm install first` |

Neither child-process test makes a network call: `--help` exits before `run`, and the missing lockfile throws before the Token_Source or the Scanner run. The temp directory is removed in `afterAll`.

### `packages/cli/test/cli.test.ts` (edited)

- Add `const STUBS = COMMANDS.filter(([name]) => name !== "scan");` and use `STUBS` in the "is a stub that exits with 3" test. `COMMANDS` stays for the help tests.
- The `--json` sample becomes `[["doctor", "--json"], ["--json", "doctor"]]`, expecting `{ command: "doctor", status: "not-built", message: "doctor is not built yet" }`.
- The usage-error samples use `doctor` in place of `scan`. The expected messages do not change.

Every other line stays the same.

### Checks before done

Run the root `typecheck`, `lint`, `test` and `build` scripts. CI runs them on Node 22 and Node 24.
