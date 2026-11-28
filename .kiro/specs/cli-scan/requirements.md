# Requirements Document

## Introduction

This spec replaces the `scan` stub in `lich-cli` with the real command. `lich-cli scan` reads the project's `package-lock.json` and `package.json`, calls `scan` from `@lich/scanner`, and prints the dead packages with their Pulse. With `--json` it prints the full Scan_Result.

Only `scan` changes. The other seven commands stay stubs. `@lich/scanner` and `@lich/core` do not change. The command keeps the shape every Command_Module has, and uses the existing Global_Options, Output_Helper, Error_Helper and Exit_Codes from the cli-shell spec.

Tests are end-to-end only, in a new `packages/cli/test/scan.test.ts`. The existing `packages/cli/test/cli.test.ts` gets a minimal edit because `scan` is no longer a stub.

## Glossary

- **CLI**: the `lich-cli` package in `packages/cli`, and the program its bin file runs.
- **Scan_Command**: the Command_Module in `packages/cli/src/commands/scan.ts` named `scan`.
- **Command_Module**: one file in `packages/cli/src/commands/` that exports a name, a description, its options, an optional group and a `run` function, as defined in `packages/cli/src/commands/types.ts`.
- **Global_Options**: `--cwd <path>`, `--json` and `--verbose`, already defined in `packages/cli/src/program.ts`.
- **Project_Dir**: the absolute directory given by `--cwd`, or the current directory when `--cwd` is absent.
- **Scanner**: the `scan(lockfileText, options)` function exported by `@lich/scanner`.
- **Scan_Result**: the object the Scanner returns, typed in `packages/core/src/scan.ts` and checked by `validateScanResult` from `@lich/core`.
- **Dead_Entry**: one dead package in a Scan_Result, with its name, version, direct or indirect use, dead reasons, recommended fix and Pulse.
- **Data_Source**: one of the outside sources the Scanner asks: advisories, npm, repo-host and replacements.
- **Command_Result**: the object the Output_Helper prints: `command`, `status` (`ok`, `failed` or `not-built`), `message` and an optional `data`.
- **Output_Helper**: the module in `packages/cli/src/output.ts` that prints a Command_Result as text (the `message`) or, with `--json`, as the whole Command_Result in JSON.
- **CLI_Error**: the error type in `packages/cli/src/errors.ts` with a message, a next step and an exit code.
- **Exit_Codes**: the values in `packages/cli/src/exit-codes.ts`: 0 ok, 1 check failed, 2 usage error, 3 not built.
- **Token_Source**: the part of the Scan_Command that finds a GitHub token for the Scanner.
- **Text_Report**: the plain text the Scan_Command puts in the Command_Result `message`.
- **Scan_Factory**: the `createScanCommand({ fetch, getToken })` function exported by `scan.ts`, which builds a Scan_Command with an injected fetch function and Token_Source.
- **E2E_Test**: a Vitest test that runs the Scan_Command through the CLI and checks its output and exit code against fixed values.

## Requirements

### Requirement 1: Command shape

**User Story:** As a team member, I want `scan` to be a normal Command_Module, so that it fits the shell like every other command.

#### Acceptance Criteria

1. THE Scan_Command SHALL keep the name `scan` and the description "Find dead packages in this project and show their Pulse."
2. THE Scan_Command SHALL add exactly one option of its own, `--fail-on-dead`, and SHALL use the existing Global_Options for `--cwd`, `--json` and `--verbose`.
3. THE `scan.ts` module SHALL export the Scan_Factory as a named export.
4. THE `scan.ts` module SHALL default-export a Scan_Command built by the Scan_Factory with the global `fetch` function and the real Token_Source.
5. THE `packages/cli/package.json` file SHALL list `@lich/scanner` and `@lich/core` as devDependencies at version `0.0.0`, and the root lockfile SHALL include that change.
6. WHEN the root `build` script runs, THE CLI build SHALL bundle `@lich/scanner` and `@lich/core` into the bin file.

### Requirement 2: Reading the project

**User Story:** As a developer, I want `scan` to read my project's lockfile, so that I see the dead packages in my real dependency tree.

#### Acceptance Criteria

1. WHEN the Scan_Command runs, THE Scan_Command SHALL read `package-lock.json` from the Project_Dir and pass its text to the Scanner.
2. WHEN `package.json` exists in the Project_Dir, THE Scan_Command SHALL pass its text to the Scanner as `packageJsonText`.
3. IF `package.json` is absent from the Project_Dir, THEN THE Scan_Command SHALL pass no `packageJsonText` to the Scanner and continue the scan.
4. THE Scan_Command SHALL pass the running Node version to the Scanner as `nodeVersion`.
5. IF `package-lock.json` is absent from the Project_Dir, THEN THE Scan_Command SHALL throw a CLI_Error with exit code 2 and the next step "run npm install first, or pass --cwd".
6. IF the Scanner throws an error whose message starts with "lockfile is not valid JSON", "lockfile version" or "package.json is not valid JSON", THEN THE Scan_Command SHALL throw a CLI_Error with exit code 2 that carries the Scanner's message.
7. IF the Scanner throws any other error, THEN THE Scan_Command SHALL let the error reach the existing Error_Helper unchanged.

### Requirement 3: GitHub token

**User Story:** As a developer, I want `scan` to find my GitHub token by itself, so that repo-host checks work without extra setup and the token stays private.

#### Acceptance Criteria

1. WHEN the `GITHUB_TOKEN` environment variable is set and not empty, THE Token_Source SHALL return the value of `GITHUB_TOKEN`.
2. WHEN `GITHUB_TOKEN` is unset or empty and `GH_TOKEN` is set and not empty, THE Token_Source SHALL return the value of `GH_TOKEN`.
3. WHEN neither variable is set, THE Token_Source SHALL run `gh auth token` with `execFile`, with no shell and a timeout of 3 seconds, and SHALL return the trimmed standard output.
4. IF `gh auth token` fails, times out, is not installed or prints only white space, THEN THE Token_Source SHALL return no token.
5. WHEN the Token_Source returns a token, THE Scan_Command SHALL pass the token to the Scanner as `githubToken`.
6. THE Scan_Command SHALL keep the token out of every printed line, log line, error message and URL.
7. IF the Token_Source returns no token, THEN THE Scan_Command SHALL run the scan without a token.

### Requirement 4: Text output

**User Story:** As a developer, I want a short report in my terminal, so that I can see at a glance which packages are dead and what to do about each one.

#### Acceptance Criteria

1. WHEN the scan finishes without `--json`, THE Text_Report SHALL hold one line per Dead_Entry.
2. THE Text_Report SHALL show on each Dead_Entry line the package as `name@version`, the word `direct` or `indirect`, the short dead reasons, the recommended fix and the Pulse.
3. WHEN an advisory has `fixed` set to `none`, THE Text_Report SHALL write the advisory reason as the word "advisory", the advisory id and ", no fix", for example "advisory GHSA-v4rh-8p82-6h5w, no fix".
4. THE Text_Report SHALL sort Dead_Entry lines by Pulse from highest to lowest, and by package name for equal Pulse.
5. THE Text_Report SHALL follow the Dead_Entry lines with a summary line, where N is the number of Dead_Entry items and M is the Scan_Result `totalPackages`: "1 dead package out of M" when N is 1, and "N dead packages out of M" for every other N, including 0.
6. WHEN one or more Data_Sources have `answered` set to false in the Scan_Result `sources`, THE Text_Report SHALL end with one line per Data_Source that did not answer.
7. WHEN the Token_Source returned no token, THE Text_Report SHALL include one line that says to set `GITHUB_TOKEN` or run `gh auth login`.

### Requirement 5: JSON output

**User Story:** As a tool author, I want `scan --json` to print the full Scan_Result, so that my tool can read it without parsing text.

#### Acceptance Criteria

1. WHEN the scan finishes, THE Scan_Command SHALL return a Command_Result with `command` set to `scan`, the Text_Report in `message` and the Scan_Result in `data`.
2. WHEN `--json` is set, THE CLI SHALL print the whole Command_Result as JSON through the Output_Helper.
3. WHEN `--json` is set, THE `data` field of the printed Command_Result SHALL pass `validateScanResult`.

### Requirement 6: Exit codes

**User Story:** As a CI author, I want clear exit codes from `scan`, so that a pipeline can fail on dead packages only when I ask it to.

#### Acceptance Criteria

1. WHEN the scan finishes and `--fail-on-dead` is absent, THE Scan_Command SHALL exit with code 0 and Command_Result status `ok`.
2. WHEN the scan finishes with zero Dead_Entry items, THE Scan_Command SHALL exit with code 0 and Command_Result status `ok`.
3. WHEN the scan finishes with `--fail-on-dead` set and one or more Dead_Entry items, THE Scan_Command SHALL exit with code 1 and Command_Result status `failed`.
4. IF a usage error occurs, THEN THE CLI SHALL exit with code 2.

### Requirement 7: Existing shell tests

**User Story:** As a team member, I want the shell tests to keep passing, so that making `scan` real does not break the CLI shell checks.

#### Acceptance Criteria

1. THE `packages/cli/test/cli.test.ts` file SHALL drop `scan` from its list of Stubs.
2. THE `packages/cli/test/cli.test.ts` file SHALL use `doctor` in place of `scan` in its `--json` sample and its usage-error samples.
3. THE `packages/cli/test/cli.test.ts` file SHALL keep every other line unchanged.
4. THE `record`, `check`, `revive`, `verify`, `doctor`, `init` and `mcp` Command_Modules SHALL stay Stubs.

### Requirement 8: End-to-end tests

**User Story:** As a team member, I want end-to-end tests for `scan`, so that we know the command works on real fixture projects on Node 22 and Node 24.

#### Acceptance Criteria

1. THE E2E_Test file SHALL be the new file `packages/cli/test/scan.test.ts`.
2. WHEN the E2E_Test runs the Scan_Command through the CLI `run` function with an injected fetch that serves `packages/scanner/test/fixtures/responses.json`, on `fixtures/scan-project/v3` and on `fixtures/scan-project/v1`, THE Text_Report SHALL hold `url-regex@5.0.0`, its advisory and the fix `revive`.
3. WHEN the same E2E_Test runs with `--json`, THE printed `data` SHALL pass `validateScanResult`.
4. WHEN the E2E_Test runs the built CLI as a child process with `scan --help`, THE CLI SHALL list the Scan_Command's description and its `--fail-on-dead` option.
5. WHEN the E2E_Test runs the built CLI as a child process with `scan --cwd` set to an empty temporary directory, THE CLI SHALL exit with code 2 and print "run npm install first".
6. THE E2E_Test SHALL make no network calls.
7. THE E2E_Test SHALL compare output against fixed expected values only.
8. WHEN the root `typecheck`, `lint`, `test` and `build` scripts run on Node 22 and on Node 24, THE scripts SHALL pass.
