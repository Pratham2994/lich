# Requirements Document

## Introduction

This feature fills the `record` and `check` stubs in `packages/cli`, so a user can run the whole proof from a terminal. `lich-cli record <package>` runs the project's own tests and writes the soul. `lich-cli check <package> --new <dir>` replays the soul against a revival, prints how many calls match, and writes the proof report.

Both commands call the existing `record()` of `@lich/recorder` and `check()` of `@lich/checker`. They add argument handling, reading of `package-lock.json`, printing, report writing and exit codes. They follow the pattern of the other command files: one file per command and the shared exit codes. `scan.ts`, `revive`, `init`, `doctor`, `verify` and `mcp` are out of scope and stay as they are.

## Glossary

- **CLI**: the `lich-cli` program in `packages/cli`.
- **Record_Command**: the `record` command of the CLI.
- **Check_Command**: the `check` command of the CLI.
- **Project_Dir**: the folder given by `--cwd`, or the current folder when `--cwd` is absent.
- **Soul_File**: a soul stored as JSON, by default at `.lich/souls/<package>.soul.json` under the Project_Dir.
- **Report_File**: the proof report stored at `.lich/reports/<package>.json` under the Project_Dir.
- **New_Dir**: the folder holding the revival, given by `--new`.
- **Lockfile**: the `package-lock.json` in the Project_Dir.
- **Environment_Mismatch**: the result of `check()` when the live old version did not behave as the recording did, so there is no proof report.
- **Not_Provable_Entry**: a recorded call the recorder could not capture faithfully, labelled "not provable yet".
- **Exit_Code**: 0 for success, 1 for a failed check, 2 for a usage problem, 3 for a missing build.

## Requirements

### Requirement 1: Record a soul from a terminal

**User Story:** As a developer, I want to run `lich-cli record <package>`, so that my project's tests produce a soul for one dead package.

#### Acceptance Criteria

1. WHEN the user runs the Record_Command with a package name, THE Record_Command SHALL call `record()` with the Project_Dir as `projectDir` and the package name as `target`.
2. WHERE the user gives `--command <cmd>`, THE Record_Command SHALL pass that command to `record()` as `command`.
3. WHEN `record()` writes a Soul_File, THE Record_Command SHALL print the Soul_File path and the number of recorded calls.
4. WHEN `record()` returns one or more Not_Provable_Entries, THE Record_Command SHALL print their number and the words "not provable yet".
5. WHEN `record()` returns `mocked` as true, THE Record_Command SHALL print that the package was mocked and that the soul does not count.
6. WHEN a Soul_File is written, THE Record_Command SHALL exit with code 0, even when the test command itself exited non-zero.
7. WHEN the test command exits non-zero and a Soul_File is written, THE Record_Command SHALL print the test command's exit code on one line.

### Requirement 2: Record error handling

**User Story:** As a developer, I want a clear next step when recording fails, so that I can fix the cause without reading source code.

#### Acceptance Criteria

1. IF the package is not installed in the Project_Dir, THEN THE Record_Command SHALL print a message that names the package and the Project_Dir, tell the user to run `npm install`, and exit with code 2.
2. IF `record()` returns without a Soul_File, THEN THE Record_Command SHALL print the reason from `notWritten` and a next step, and exit with code 2.
3. IF `record()` throws an error, THEN THE Record_Command SHALL print the error message with a next step and exit with code 2.
4. IF the package name argument is missing, THEN THE Record_Command SHALL print the usage and exit with code 2.

### Requirement 3: Check a revival against a soul

**User Story:** As a developer, I want to run `lich-cli check <package> --new <dir>`, so that I can see whether a revival behaves as my project needs.

#### Acceptance Criteria

1. WHEN the user runs the Check_Command, THE Check_Command SHALL read the Soul_File at `.lich/souls/<package>.soul.json` under the Project_Dir.
2. WHERE the user gives one or more `--soul <file>` options, THE Check_Command SHALL read those files instead of the default Soul_File.
3. WHEN the Check_Command reads a Soul_File that does not match the soul format of `@lich/core`, THE Check_Command SHALL print the file path and the format error, and exit with code 2.
4. WHEN the Check_Command builds `oldPackage`, THE Check_Command SHALL take the version of the package and the name, version and integrity of every other dependency from the Lockfile.
5. WHEN `check()` returns a report, THE Check_Command SHALL print one summary line, "N of M calls match. Verdict: V", where N and M are the counts and V is the verdict from the proof report.
6. WHEN `check()` returns a report with a first difference, THE Check_Command SHALL print the soul checksum and the call position of the first differing call.
7. WHEN `check()` returns a report, THE Check_Command SHALL write the proof report to the Report_File, creating `.lich/reports/` when it is missing.
8. WHEN `check()` returns a report, THE Check_Command SHALL print the Report_File path and the AI credits used.
9. WHEN every replayed call matched, THE Check_Command SHALL exit with code 0, whatever the verdict is.
10. WHEN any replayed call differed, THE Check_Command SHALL exit with code 1.
11. WHEN every replayed call matched and the verdict is "fail", THE Check_Command SHALL end the summary line with " (safety checks not run yet)", for example "15 of 15 calls match. Verdict: fail (safety checks not run yet)".
12. THE Check_Command SHALL pass `aiCredits` to `check()` as 0, or as the value of `--ai-credits <n>` when the user gives it.
13. WHERE the user gives `--tarball-cache <dir>`, THE Check_Command SHALL pass that folder to `check()` as `oldPackage.tarballCache`, so that the old package is read from that folder and no network is used.

### Requirement 4: Check error handling

**User Story:** As a developer, I want clear messages when a check cannot run, so that I know whether my input or my machine is the cause.

#### Acceptance Criteria

1. IF the package name argument or the `--new` option is missing, THEN THE Check_Command SHALL print the usage and exit with code 2.
2. IF the New_Dir does not exist or is not a folder, THEN THE Check_Command SHALL print the path and exit with code 2.
3. IF the default Soul_File or a file given with `--soul` does not exist, THEN THE Check_Command SHALL print the path, tell the user to run `lich-cli record <package>`, and exit with code 2.
4. IF the Lockfile is missing, cannot be parsed, or has no entry for the package, THEN THE Check_Command SHALL print what is missing, tell the user to run `npm install`, and exit with code 2.
5. IF the value of `--ai-credits` is not a finite number of 0 or more, THEN THE Check_Command SHALL print the value and exit with code 2.
6. IF `check()` returns an Environment_Mismatch, THEN THE Check_Command SHALL print each differing field with its recorded and live value, tell the user to "record again on this machine", and exit with code 2.
7. IF `check()` throws an error, THEN THE Check_Command SHALL print the error message and exit with code 2.
8. THE Check_Command SHALL write no Report_File when `check()` returns an Environment_Mismatch.

### Requirement 5: Machine-readable output

**User Story:** As a developer writing scripts, I want JSON output, so that tools can read the result.

#### Acceptance Criteria

1. WHERE the user gives `--json`, THE Record_Command SHALL print the `RecordResult` object as one JSON object on the last line of standard output. The project's own test output may come before it.
2. WHERE the user gives `--json`, THE Check_Command SHALL print the `CheckResult` object as exactly one line of JSON on standard output and no other text there.
3. WHERE the user gives `--json`, THE CLI SHALL use the same Exit_Codes as without it.
4. WHERE the user gives `--verbose`, THE CLI SHALL print progress lines to standard error.

### Requirement 6: No package names in source

**User Story:** As a maintainer, I want the commands to work for any package, so that no dead package is special-cased.

#### Acceptance Criteria

1. THE CLI source under `packages/cli/src` SHALL contain no name of a specific npm package other than the `@lich` workspace packages and the CLI's own dependencies.
2. THE Record_Command and the Check_Command SHALL take the package name only from their argument.

### Requirement 7: End-to-end proof from the built CLI

**User Story:** As a maintainer, I want one end-to-end test per command, so that the proof is shown to work from a terminal.

#### Acceptance Criteria

1. WHEN the built CLI runs `record` as a child process on the recorder's CommonJS fixture project (`fixtures/recorder/cjs node-test é`), THE test SHALL find a valid Soul_File under `.lich/souls/` with the fixed call count of that fixture.
2. WHEN the built CLI runs `check` on a checker prototype revival from `fixtures/checker/`, THE test SHALL find the output "N of N calls match. Verdict: fail (safety checks not run yet)" with the fixed count of that fixture, a Report_File, and exit code 0.
3. WHEN the built CLI runs `check` on the planted wrong revival from `fixtures/checker/`, THE test SHALL find the first differing call in the output and exit code 1.
4. THE tests SHALL use the checker's tarball cache so that no network is used.
5. THE tests SHALL compare against plain fixed values and SHALL pass on Node 22 and Node 24.
6. THE project SHALL hold one test file per command, written and run only in the last task. Every earlier task SHALL end with typecheck, lint and build.

## Decisions

- Record exits 0 when a soul is written even if the tests failed: the recorder keeps the soul from failing tests, and the test exit code is printed instead.
- Check exits 0 when every replayed call matched, even when the verdict is "fail": the safety checks have not run yet, and core allows no pass before they do. The summary line says so in plain words.
- Check uses the Soul_File's own `checksum` and call position for the first difference: `check()` already returns exactly these, so no extra replay is needed.
- The version of the old package comes from the Lockfile entry for `node_modules/<package>`: the soul must be replayed against the exact version the project ran.
- `--soul` may repeat and, once given, replaces the default: this matches the pile idea of many souls for one package.
- The Report_File is overwritten on each run: it is a build output under the ignored `.lich/` folder, so there is no history to keep.
- `check` takes `--tarball-cache <dir>` and passes it on unchanged: the checker already accepts `tarballCache`, and Requirement 7.4 needs a run with no network.
- A mocked soul still exits 0 for record but prints a warning: the soul is written, and the pile rules reject it later.

## Needs a decision from others

None
