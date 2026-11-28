# Design Document

## Overview

This design fills the `record` and `check` stubs in `packages/cli`. Each command is one file under `packages/cli/src/commands/`. Both call existing code: `record()` from `@lich/recorder` and `check()` from `@lich/checker`. The new code only reads arguments, reads the lockfile, prints, writes the proof report and picks the exit code. No AI runs, and no package name is written in the CLI source.

Three facts from the code shape the design.

1. `CommandModule` has options but no positional argument, so `lich-cli record <package>` cannot be declared yet. A small change to `types.ts` and `program.ts` adds it.
2. The recorder and the checker find their helper files with `new URL("../dist/<file>", import.meta.url)`: `register.cjs` and `jest-setup.cjs` for the recorder, `worker.cjs` and `guard.cjs` for the checker. The CLI is bundled into `packages/cli/dist/bin.js`, so the same lookup lands in `packages/cli/dist/`. The build must copy those four files there.
3. The checker finds `@lich/core` at run time with `createRequire(import.meta.url).resolve("@lich/core")`. Inside this repo that resolves through the workspace link.

## Architecture

```mermaid
flowchart LR
  subgraph cli [packages/cli/src]
    P[program.ts] --> R[commands/record.ts]
    P --> C[commands/check.ts]
    R --> IO[proof-io.ts]
    C --> IO
    C --> L[lockfile.ts]
  end
  R --> REC["record() @lich/recorder"]
  C --> CHK["check() @lich/checker"]
  C --> CORE["validateSoul @lich/core"]
```

## Components and Interfaces

| File | Role | New or changed |
| --- | --- | --- |
| `src/commands/types.ts` | Add optional `args` (a commander argument string such as `<package>`) to `CommandModule`, and optional `args?: string[]` to `CommandContext` (commands read `ctx.args ?? []`). | changed |
| `src/program.ts` | Call `cmd.argument(mod.args)` when set. The action receives the positional values first and the `Command` last, so read the last item as `self` and pass the rest as `ctx.args`. | changed |
| `src/proof-io.ts` | Shared helpers, listed below. | new |
| `src/lockfile.ts` | Reads `package-lock.json` and returns the old package's version and the pins. Used by `check` only. | new |
| `src/commands/record.ts` | The `record` command. | rewritten |
| `src/commands/check.ts` | The `check` command. | rewritten |
| `package.json`, `tsconfig.json`, `tsup.config.ts` | Build wiring, see below. | changed |
| `test/record.test.ts`, `test/check.test.ts` | One end-to-end file per command. | new |
| `test/build-cli.ts`, `test/cli.test.ts` | Build the helper packages first. Take `record` and `check` out of the stub list. | changed |

`scan.ts` (already implemented on this branch, with `test/scan.test.ts`), `revive.ts`, `init.ts`, `doctor.ts`, `verify.ts`, `mcp.ts`, `stub.ts`, `output.ts`, `errors.ts` and `exit-codes.ts` stay as they are. `program.ts` already registers every command in `commands/index.ts` and reads `self.optsWithGlobals()`; the change here only adds positional arguments.

### proof-io.ts

```ts
// Where files live. `segment` comes from catalogueEntryPath() in @lich/core, the same rule the recorder uses,
// so a scoped name gives a safe file name.
export function soulFile(projectDir: string, pkg: string): string;   // <projectDir>/.lich/souls/<segment>.soul.json
export function reportFile(projectDir: string, pkg: string): string; // <projectDir>/.lich/reports/<segment>.json

// Human mode: ctx.output.result({ command, status, message: human }).
// --json mode: one JSON line of `raw` on stdout (the last line for `record`, see Decisions).
export function emit(ctx: CommandContext, command: string, status: "ok" | "failed", human: string, raw: unknown): void;

// A progress line on stderr, only with --verbose.
export function progress(ctx: CommandContext, line: string): void;
```

`emit` writes the raw object itself in JSON mode because `createOutput` wraps every result in `{ command, status, message, data }`, and Requirement 5 asks for the bare `RecordResult` or `CheckResult`. `output.ts` is not changed.

### Build wiring

- `tsconfig.json` gets `references` to `../core/tsconfig.build.json`, `../recorder/tsconfig.build.json` and `../checker/tsconfig.build.json`, as `checker` does for core.
- The `build` script becomes: build `@lich/core`, `@lich/recorder` and `@lich/checker`, then run `tsup`. The root build runs workspaces in folder order, so `cli` would otherwise build before `recorder`. The helper files only exist after those builds.
- `tsup.config.ts` already bundles every `@lich/*` package with `noExternal: [/^@lich\//, "commander"]` and resolves them to source with the `@lich/source` condition. Keep both. Make the config a function of `options` and add an `onSuccess` step that copies `recorder/dist/register.cjs`, `recorder/dist/jest-setup.cjs`, `checker/dist/worker.cjs` and `checker/dist/guard.cjs` into the build's output folder (`options.outDir`, default `dist`). It fails with the missing file named when one is absent. `scan` needs no change.

## Data flow

### record

1. Commander checks that `<package>` is present. A missing one prints the usage and exits 2.
2. Preflight: look for `node_modules/<package>/package.json` in the Project_Dir and each parent folder, or a successful `createRequire(<projectDir>/package.json).resolve("<package>/package.json")`. If neither finds it, throw `CliError` "`<package>` is not installed in `<projectDir>`", next step "Run `npm install`", exit 2.
3. Call `record({ projectDir: globals.cwd, target, command })`. `command` is left out when `--command` is absent.
4. Branch on the result:
   - `soulPath` set: print the human lines below and return 0, whatever `exitCode` is.
   - `notWritten` set: throw `CliError` with the reason and detail, and a next step chosen from the reason. Exit 2.
5. Any thrown error becomes `CliError` with the error message and exit 2.

Human lines on success, each only when it applies:

```
Recorded 10 calls into <soulPath>
Not provable yet: 2 calls
Warning: the tests mocked <package>, so this soul does not count.
The test command exited with code 1.
```

Next steps by `notWritten.reason`: `no-integrity` "Install from a lockfile with `npm ci`", `env-mismatch` "Run the tests in one environment", `version-mismatch` "Make one version of the package the only one installed", `validation-failed` "Report this with --verbose", `mocked` "Run tests that call the real package".

### check

1. Commander checks `<package>`. The command itself checks that `--new` is set and prints `Usage: lich-cli check <package> --new <dir>` with exit 2 when it is not.
2. Check `--new` is a folder, and `--ai-credits` is a finite number of 0 or more (default 0). Failures exit 2.
3. Resolve the soul files: each `--soul` value resolved against the Project_Dir, or else `soulFile(...)`. A missing file exits 2 with the `lich-cli record <package>` next step.
4. For each file: `JSON.parse`, then `validateSoul` from `@lich/core`. A parse or format error prints the file path and the first error pointer and message. Exit 2.
5. `readLockfile(projectDir, package)` returns `{ version, pins }`. It reads `<projectDir>/package-lock.json`, needs `lockfileVersion` 2 or higher (a `packages` map), and takes the version from `packages["node_modules/<package>"]`. Pins are every other entry with a `node_modules/` key, a `version` and an `integrity`. The name is the text after the last `node_modules/`. Entries with the same name and version are listed once. Anything missing exits 2 with "Run `npm install`".
6. Call `check({ souls, oldPackage: { name, version, pins, tarballCache }, newDir, aiCredits })`. `tarballCache` is set only when `--tarball-cache` is given.
7. If `result.kind === "environment-mismatch"`: in `--json` mode emit the result. Write no report. Throw `CliError` listing each field as `node: recorded 22.12.0, live 24.1.0` with next step "Record again on this machine". Exit 2. A mismatch with no `fields` but a `call` prints the call position and the limit reached.
8. Otherwise create `.lich/reports/` if needed, write `result.report` as indented JSON to `reportFile(...)`, and emit.
9. Return 0 when `totals.recordedReplayed > 0` and `recordedMatched === recordedReplayed`, whatever the verdict is. Otherwise return 1.

Human lines on a report, when every call matched but the verdict is "fail" (core allows no pass before the safety checks run):

```
15 of 15 calls match. Verdict: fail (safety checks not run yet)
Report: <reportFile>
AI credits: 0
```

The first line is `<N> of <M> calls match. Verdict: <verdict>`. The suffix ` (safety checks not run yet)` is added only when `N === M`, `M > 0` and the verdict is "fail". When a call differed, the line is for example `13 of 15 calls match. Verdict: fail`, and `First difference: soul <soulChecksum>, call <call>` follows it.

## Exit-code mapping

| Situation | Code |
| --- | --- |
| `record`: soul written, tests passed or failed | 0 |
| `check`: every replayed call matched, whatever the verdict | 0 |
| `check`: any replayed call differed, or none were replayed | 1 |
| Missing argument, bad option value, missing file, bad soul, bad lockfile | 2 |
| Package not installed, `notWritten`, any thrown error from `record()` or `check()` | 2 |
| Environment mismatch | 2 |
| Command not built (other commands only) | 3 |

Commands throw `CliError(message, nextStep, EXIT.usage)` for every code-2 case. `main()` in `program.ts` already turns it into stderr text and the exit code. `--json` does not change any code.

## JSON output shapes

`check --json` goes on stdout as exactly one line, and nothing else goes there. `record --json` goes on stdout as one JSON line that is the last line, and the project's own test output may come before it.

`record --json` prints the `RecordResult` as returned: `exitCode`, `soulPath?`, `notWritten?`, `calls`, `notProvable`, `mocked`, `processes`, `otherCopies`. When the result has `notWritten`, the JSON is printed and the exit code is still 2. When the package is not installed or `record()` throws, nothing goes to stdout.

`check --json` prints the `CheckResult` as returned: either `{ kind: "report", report, firstDifference? }`, or `{ kind: "environment-mismatch", soulChecksum, fields?, call? }`. Errors before `check()` returns print nothing on stdout.

## Error handling

- Every user-facing error is a `CliError` with a one-line message and a next step. No stack trace shows unless `--verbose` is set.
- `CheckError` from `check()` keeps its `code` in the message prefix (`invalid-report: ...`). Next steps by code: `fetch-failed` "Check the network, or pass --tarball-cache", `integrity-mismatch` "Run `npm ci` and record again", `package-mismatch` and `checksum-mismatch` "Record again with `lich-cli record <package>`", `bad-new-dir` "Check the --new folder", every other code "Run again with --verbose and report the output".
- Progress lines (`--verbose`): the resolved paths, the number of pins, and the start and end of `record()` and `check()`.
- A report that fails `validateProofReport` is a `CheckError` inside `check()`, so the CLI never writes an invalid report.

## Data models

No new stored format. The CLI writes the `ProofReport` that `check()` returns and reads souls in the `@lich/core` soul format. Both live under `<projectDir>/.lich/`, which `record()` already marks as ignored.

```ts
// lockfile.ts
export interface LockedOld { version: string; pins: DependencyPin[] }
export function readLockfile(projectDir: string, pkg: string): LockedOld; // throws CliError, exit 2
```

## File ownership

Each row is one task. No two tasks write the same file, so tasks 3, 4 and 5 can run in parallel once task 2 is merged. Tasks 1 and 2 are small and have no dependency on each other.

| # | Task | Files it owns | Needs |
| --- | --- | --- | --- |
| 1 | Positional arguments and build wiring | `src/commands/types.ts`, `src/program.ts`, `package.json`, `tsconfig.json`, `tsup.config.ts` | none |
| 2 | Shared helpers | `src/proof-io.ts` | none |
| 3 | `record` command | `src/commands/record.ts` | 1, 2 |
| 4 | Lockfile reader | `src/lockfile.ts` | none |
| 5 | `check` command | `src/commands/check.ts` | 1, 2, 4 |
| 6 | End-to-end tests | `test/record.test.ts`, `test/check.test.ts`, `test/prepare.ts`, `test/build-cli.ts`, `test/cli.test.ts` | 3, 5 |

Nobody else edits `index.ts` in `commands/`: the stubs are replaced in place and keep their default exports, so the registration order does not change.

## Decisions

- Telling "not installed" apart from other `record()` errors: the CLI checks for the package before calling `record()`. This avoids matching error text, and `record()` has no error code. If the check and `record()` disagree, `record()` still throws and the exit code is 2 either way, with its own message.
- `--json` is written by `emit` and not by `Output`: Requirement 5 wants the bare result object, and `output.ts` is shared.
- Positional argument support goes into `types.ts` and `program.ts`: it is the smallest change that gives `record <package>`, and it keeps the commander usage and exit-2 behaviour for a missing argument.
- `--soul` is a variadic option (`--soul <files...>`): it can repeat, and it needs no change to `OptionSpec`. The package argument goes before it on the command line.
- `check` exits 1 when no call was replayed: a proof of zero calls proves nothing.
- Exit code comes from the counts, not from the verdict: Requirement 3 says "every replayed call matched". The verdict is printed on the summary line, with " (safety checks not run yet)" when every call matched but the verdict is "fail".
- Published install: `@lich/core`, `@lich/recorder` and `@lich/checker` are bundled into `packages/cli/dist` with tsup (`noExternal` for the three), and the four helper files (`register.cjs`, `jest-setup.cjs`, `worker.cjs`, `guard.cjs`) are copied into `dist`, so the package needs nothing from the monorepo.
- `--tarball-cache <dir>` is added to `check` and passed as `oldPackage.tarballCache`: Requirement 7.4 needs a no-network run, and the checker already takes this field.
- The old package's pins are every locked dependency with an integrity, not only the package's own tree: Requirement 3.4 says "every other dependency", and the checker keeps pins it does not need unused.
- Soul files from `--soul` are not copied into the project: the report records their checksums, so the files can stay where they are.
- The build copies the four helper files into `packages/cli/dist/`: it keeps the recorder and checker lookups unchanged.

## Testing Strategy

One end-to-end test file per command, `test/record.test.ts` and `test/check.test.ts`. Each runs the built CLI (`dist/bin.js`) as a child process on the existing fixtures, with fixed expected values. `check` uses the checker's tarball cache in `fixtures/checker/cache` through `--tarball-cache`, so no network is used. The tests are written and run only in the last task. Every earlier task ends with typecheck, lint and build.

- `record.test.ts`: runs `record url-regex --cwd` on `fixtures/recorder/cjs node-test é` and expects exit 0, a valid soul under `.lich/souls/` and 10 calls. It removes `.lich` afterwards.
- `cli.test.ts`: the only change is that `record` and `check` leave the list of stubs, as `scan` did.
- `check.test.ts`: uses a temporary project folder holding a copy of `fixtures/checker/package-lock.json`, and the soul `fixtures/checker/souls/url-regex@5.0.0.node<major>.json` for the running Node major. A run on `revivals/url-regex-good` expects "N of N calls match. Verdict: fail (safety checks not run yet)", a report file and exit 0. A run on `revivals/url-regex-wrong` expects the first differing call in the output and exit 1. The tasks fix N as a literal from the soul's call count.

`test/prepare.ts` builds `@lich/core`, `@lich/recorder`, `@lich/checker` and the CLI, and runs `npm ci` in the recorder fixture, the same way `packages/recorder/test/global-setup.ts` does, because CI runs tests before the build.

## Needs a decision from others

None
- `record --json` puts the result on the last line, not the only line: the recorder runs the project's test command with inherited stdout and has no option to silence it, and the recorder is not ours to change in this spec. `check --json` stays exactly one line.
