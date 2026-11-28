# Implementation Plan: CLI record and check

## Overview

Fill the `record` and `check` stubs in `packages/cli`. Read `requirements.md` and `design.md` in this folder for the full rules. All source paths below are under `packages/cli/` unless they start with `fixtures/`.

Rules for every task:

- TypeScript only. Follow the style of the existing files in `src/` (`stub.ts`, `program.ts`, `errors.ts`, `output.ts`, `exit-codes.ts`, and `commands/scan.ts` as the one finished command). Do not edit `scan.ts` or `test/scan.test.ts`, and keep every change the scan work made.
- Every user-facing error is `new CliError(message, nextStep, EXIT.usage)`. Check the real signature in `src/errors.ts` first.
- No name of a specific npm package in `src/` other than `@lich/*` and the CLI's own dependencies (Requirement 6).
- Write no tests in tasks 1 to 5. Each of them ends with `npm run typecheck`, `npm run lint` and `npm run build` from the repo root. Fix what they report.
- Edit only the files the task owns. Tick the task's checkbox in this file in the same change.

Order: tasks 1, 2 and 4 have no dependencies. Tasks 3 and 5 need 1 and 2, and task 5 also needs 4. Task 6 needs 3 and 5.

## Tasks

- [x] 1. Positional arguments and build wiring
  - Owns: `src/commands/types.ts`, `src/program.ts`, `package.json`, `tsconfig.json`, `tsup.config.ts`. Read each file first: they already hold the scan work (`@lich/scanner` in `devDependencies`, `@lich/source` in `esbuildOptions`, `CommandContext` and `program.ts` as merged).
  - `types.ts`: add optional `args?: string` (a commander argument string such as `<package>`) to `CommandModule`, and optional `args?: string[]` to `CommandContext` (commands read `ctx.args ?? []`).
  - `program.ts`: when `mod.args` is set, call `cmd.argument(mod.args)`. The action receives the positional values first and the `Command` last. The merged action is `async (_options, self)` and calls `self.optsWithGlobals()`. Keep that, and with arguments declared read the last item as `self` and pass the rest as `ctx.args`. Commands without `args` get `ctx.args = []`. A missing required argument must still print commander's usage and exit 2.
  - `tsconfig.json`: add `references` to `../core/tsconfig.build.json`, `../recorder/tsconfig.build.json` and `../checker/tsconfig.build.json`, as `packages/checker/tsconfig.json` does for core.
  - `package.json`: keep the existing `devDependencies` (`@lich/core`, `@lich/scanner`, `commander`, `tsup`). The `build` script (now just `tsup`) builds `@lich/core`, `@lich/recorder` and `@lich/checker` first (`npm run build --workspace @lich/core && ...`), then runs `tsup`. Add `@lich/core`, `@lich/recorder` and `@lich/checker` as `devDependencies` only if the other workspace packages do the same for their internal imports; follow `packages/checker/package.json`.
  - `tsup.config.ts`: core, recorder and checker are bundled into `dist/bin.js`. The config already has `noExternal: [/^@lich\//, "commander"]`, which covers the three internal packages, and `esbuildOptions` with the `@lich/source` condition. Keep both, `clean: true` and the other fields. Turn the config into a function of `options` and add an `onSuccess` step that copies `../recorder/dist/register.cjs`, `../recorder/dist/jest-setup.cjs`, `../checker/dist/worker.cjs` and `../checker/dist/guard.cjs` into the build's output folder (`options.outDir`, default `dist`). A second entry, `hooks` from `../recorder/src/hooks.ts`, builds a self-contained `dist/hooks.js` (with `splitting: false` and `es-module-lexer` in `noExternal`), because `register.cjs` requires it. It throws an error that names the file when one is missing. The result needs nothing from the monorepo at run time.
  - Do not change any other command file.
  - _Requirements: 2.4, 4.1_

- [x] 2. Shared helpers in `src/proof-io.ts`
  - Owns: `src/proof-io.ts` (new).
  - Export `soulFile(projectDir, pkg)` returning `<projectDir>/.lich/souls/<segment>.soul.json` and `reportFile(projectDir, pkg)` returning `<projectDir>/.lich/reports/<segment>.json`. `<segment>` comes from `catalogueEntryPath()` in `@lich/core`, the rule the recorder uses, so a scoped name gives a safe file name. Check how `packages/recorder/src` calls it.
  - Export `emit(ctx, command, status, human, raw)`. In `--json` mode it writes `JSON.stringify(raw)` and a newline to stdout and nothing else. Otherwise it calls `ctx.output.result({ command, status, message: human })`. Do not change `output.ts`.
  - Export `progress(ctx, line)`. It writes `line` and a newline to stderr only when `--verbose` is set.
  - Read `CommandContext` in `src/commands/types.ts` for the names of the global options.
  - _Requirements: 3.1, 3.7, 5.1, 5.2, 5.4_

- [x] 3. The `record` command
  - Owns: `src/commands/record.ts` (rewrite in place, keep the default export). Needs tasks 1 and 2.
  - Declare `args: "<package>"` and the option `--command <cmd>`.
  - Preflight: the package counts as installed when `node_modules/<package>/package.json` exists in the project dir or any parent, or `createRequire(<projectDir>/package.json).resolve("<package>/package.json")` succeeds. Otherwise throw `CliError` "`<package>` is not installed in `<projectDir>`", next step "Run `npm install`", exit 2.
  - Call `record({ projectDir: globals.cwd, target, command })` from `@lich/recorder`. Leave `command` out when the option is absent.
  - When `soulPath` is set, print these lines, each only when it applies, and return 0 whatever `exitCode` is. In `--json` mode print the `RecordResult` as one JSON line instead (use `emit`). The project's test output may come before it, so the JSON is the last line of stdout.
    - `Recorded <calls> calls into <soulPath>`
    - `Not provable yet: <notProvable> calls` (when above 0)
    - `Warning: the tests mocked <package>, so this soul does not count.` (when `mocked`)
    - `The test command exited with code <exitCode>.` (when non-zero)
  - When `notWritten` is set, throw `CliError` with its reason and detail, and a next step by reason: `no-integrity` "Install from a lockfile with `npm ci`", `env-mismatch` "Run the tests in one environment", `version-mismatch` "Make one version of the package the only one installed", `validation-failed` "Report this with --verbose", `mocked` "Run tests that call the real package". In `--json` mode print the `RecordResult` first. Exit 2.
  - Any error thrown by `record()` becomes a `CliError` with its message, exit 2. Print `progress` lines for the resolved paths and the start and end of `record()`.
  - _Requirements: 1.1 to 1.7, 2.1 to 2.4, 5.1, 5.3, 5.4, 6.2_

- [x] 4. Lockfile reader in `src/lockfile.ts`
  - Owns: `src/lockfile.ts` (new). No dependency on other tasks.
  - Export `interface LockedOld { version: string; pins: DependencyPin[] }` and `readLockfile(projectDir: string, pkg: string): LockedOld`. Import `DependencyPin` from `@lich/checker`.
  - Read `<projectDir>/package-lock.json`. It needs `lockfileVersion` 2 or higher and a `packages` map. `version` is `packages["node_modules/<pkg>"].version`.
  - `pins`: every other key that contains `node_modules/` and has a `version` and an `integrity`. The pin name is the text after the last `node_modules/`. List a name and version once. Leave out the package itself.
  - Throw `CliError` (exit 2, next step "Run `npm install`") when the file is missing, is not valid JSON, has no `packages` map, or has no entry for the package. The message says which.
  - _Requirements: 3.4, 4.4_

- [x] 5. The `check` command
  - Owns: `src/commands/check.ts` (rewrite in place, keep the default export). Needs tasks 1, 2 and 4.
  - Declare `args: "<package>"` and options `--new <dir>`, `--soul <files...>` (variadic), `--ai-credits <n>` and `--tarball-cache <dir>`.
  - Validation, all exit 2 with a `CliError`:
    - No `--new`: message `Usage: lich-cli check <package> --new <dir>`.
    - `--new` is not a folder: message names the path.
    - `--ai-credits` is not a finite number of 0 or more: message shows the value. Default 0.
    - A soul file is missing: names the path, next step "Run `lich-cli record <package>`". Souls are each `--soul` value resolved against the project dir, or else `soulFile(...)`.
    - A soul file is not valid JSON or fails `validateSoul` from `@lich/core`: message has the file path, the first error pointer and its message.
  - Call `readLockfile(projectDir, pkg)`, then `check({ souls, oldPackage: { name, version, pins, tarballCache }, newDir, aiCredits })` from `@lich/checker`. Set `tarballCache` only when `--tarball-cache` is given.
  - `result.kind === "environment-mismatch"`: write no report. In `--json` mode print the result first. Throw `CliError` listing each field as `node: recorded 22.12.0, live 24.1.0`, next step "Record again on this machine". A mismatch with no `fields` but a `call` names the call position and the limit reached. Exit 2.
  - Otherwise create `.lich/reports/` if needed and write `result.report` as indented JSON (2 spaces) to `reportFile(...)`. Print these lines, or in `--json` mode print the `CheckResult` as one JSON line:
    - `<recordedMatched> of <recordedReplayed> calls match. Verdict: <verdict>` (counts from `report.totals`). Add ` (safety checks not run yet)` at the end only when `recordedReplayed > 0`, every call matched and the verdict is `fail`. Example: `15 of 15 calls match. Verdict: fail (safety checks not run yet)`.
    - `First difference: soul <soulChecksum>, call <call>` (only when `firstDifference` is set)
    - `Report: <reportFile>`
    - `AI credits: <n>`
  - Return 0 when `recordedReplayed > 0` and `recordedMatched === recordedReplayed`. Otherwise return 1. The verdict does not decide the exit code, so a good revival with verdict `fail` still returns 0.
  - A `CheckError` from `check()` becomes a `CliError` with message `<code>: <message>`, exit 2. Next steps by code: `fetch-failed` "Check the network, or pass --tarball-cache", `integrity-mismatch` "Run `npm ci` and record again", `package-mismatch` and `checksum-mismatch` "Record again with `lich-cli record <package>`", `bad-new-dir` "Check the --new folder", any other "Run again with --verbose and report the output".
  - `progress` lines: resolved paths, number of pins, start and end of `check()`.
  - _Requirements: 3.1 to 3.12, 4.1 to 4.8, 5.2 to 5.4, 6.2_

- [x] 6. End-to-end tests for both commands
  - Owns: `test/record.test.ts`, `test/check.test.ts`, `test/prepare.ts` (all new), `test/build-cli.ts`, `test/cli.test.ts` and this file's checkbox. Do not touch `test/scan.test.ts`. Needs tasks 3 and 5. This is the only task that writes or runs tests.
  - Rules: one test file per command. Each test runs `dist/bin.js` as a child process with `spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false })`. Use the existing fixtures and the checker's tarball cache. No network. Expected values are the plain fixed values below. Never use Node's own comparison functions as the oracle. The tests must pass on Node 22 and Node 24.
  - `test/prepare.ts`: export `prepare()`. It runs `npm run build --workspace` for `@lich/core`, `@lich/recorder` and `@lich/checker`, runs `npm ci` in `fixtures/recorder/cjs node-test é` (skip when `node_modules` exists), then calls `buildCli()`. Copy the child-process pattern of `packages/recorder/test/global-setup.ts`: `shell: true` for npm, and delete `npm_config_workspace` and `npm_config_workspaces` from the child environment. CI runs tests before the build, so the tests cannot rely on an earlier build.
  - `test/build-cli.ts`: keep `cliDir`, `binPath` and `buildCli(outDir?)` as merged (`scan.test.ts` and `cli.test.ts` use them). Tests that run `record` or `check` must build into the default `packages/cli/dist`, because the recorder and the checker find their helper files next to `dist/bin.js` by a `../dist/` path, so a separate outDir does not work for them. Before running tsup, `buildCli()` builds `@lich/core`, `@lich/recorder` and `@lich/checker` (`tsc -b` on their `tsconfig.build.json`, run with Node on the `tsc` file of the `typescript` package, `shell: false`), because the tsup `onSuccess` step needs their `dist` files. Test files run in parallel, so if two builds clash, build the three once in a vitest `globalSetup`, as `packages/recorder/test/global-setup.ts` does.
  - `test/cli.test.ts`: the stub test (`STUBS`) now covers `record` and `check`, which stop being stubs. Change the filter to exclude `scan`, `record` and `check`. The help test still lists all eight commands. Make no other change.
  - `record.test.ts`: `beforeAll(prepare)` with a long timeout. Run `record url-regex --cwd <repo>/fixtures/recorder/cjs node-test é`. Expect exit 0. Expect stdout to contain `Recorded 10 calls into`. Expect the file `.lich/souls/url-regex.soul.json` to exist. Parse it and expect `calls.length` 10, `package` "url-regex", `version` "5.0.0", `validateSoul` from `@lich/core` valid, and `notProvable.length` 0. A second run with `--json` must print a last non-empty stdout line that parses to an object with `calls` 10 and `notProvable` 0, and exit 0. The project's test output may come before that line. Remove `.lich` in `afterAll`.
  - `check.test.ts`: `beforeAll(prepare)`. Make a temporary project folder holding a copy of `fixtures/checker/package-lock.json`. The soul is `fixtures/checker/souls/url-regex@5.0.0.node<major>.json`, where `<major>` is `process.versions.node.split(".")[0]` (22 or 24, both have 15 calls). Always pass `--soul <that file> --tarball-cache <repo>/fixtures/checker/cache --cwd <temp folder>`. Remove the temp folder in `afterAll`.
    - Good revival: `check url-regex --new <repo>/fixtures/checker/revivals/url-regex-good`. Expect exit 0, stdout containing the exact line `15 of 15 calls match. Verdict: fail (safety checks not run yet)` (core forbids a pass until the safety checks run), `AI credits: 0`, and no `First difference`. Expect `<temp>/.lich/reports/url-regex.json` to exist and parse with `totals.recordedReplayed` 15 and `totals.recordedMatched` 15.
    - Wrong revival: `--new <repo>/fixtures/checker/revivals/url-regex-wrong`. Expect exit 1, stdout containing the line `13 of 15 calls match. Verdict: fail` and `First difference: soul <checksum>, call 6`, where `<checksum>` is the `checksum` field read from the soul file.
    - Usage: `check url-regex` without `--new` exits 2 and stderr contains `Usage: lich-cli check <package> --new <dir>`.
  - Fixed values come from `packages/checker/test/check.test.ts` and `packages/recorder/test/cjs-node-test.test.ts`. If a real run gives a different value, stop and report it. Do not edit souls, fixtures, the checker or its tests.
  - Final step: tick this task, then run `npm run typecheck`, `npm run lint`, `npm run test` and `npm run build` from the repo root. All four must pass.
  - _Requirements: 7.1 to 7.6_

## Notes

- There are no optional tasks and no unit or property tests, by the team's testing rules.
- Task 4 sits in wave 0 because task 5 imports `readLockfile` and needs it to typecheck.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2", "4"] },
    { "id": 1, "tasks": ["3", "5"] },
    { "id": 2, "tasks": ["6"] }
  ]
}
```
