# Requirements Document

## Introduction

This spec builds the shell of `lich-cli` in a new `packages/cli` workspace. The shell parses arguments, prints help and the version, and routes each command to its own file. Every command is a stub for now: it says it is not built yet and exits with code 3. Later specs fill in the command logic.

The shell has no command logic. It makes no network calls and writes no files. The package is named `lich-cli`, unscoped, and this spec does not publish it. The parser is commander, bundled into the build output. Command owners are Varnika for `scan` and `verify`, and Pratham for `record`, `check`, `revive`, `doctor`, `init` and `mcp`.

The spec fits the existing repo: npm workspaces, the root scripts `typecheck` (`tsc -b tsconfig.json`), `lint` (`eslint .`), `test` (`vitest run`) and `build` (each workspace's `build` script), and Node 22.12 or newer. `@lich/core` exposes its source through the `@lich/source` export condition. Tests are end-to-end only: they run the built CLI as a child process and compare against fixed expected values.

## Glossary

- **CLI**: the `lich-cli` package in `packages/cli`, and the program its bin file runs.
- **Bin_File**: the single runnable JavaScript file the build produces, named in the `bin` field of `packages/cli/package.json` under the key `lich-cli`.
- **User_Command**: one of `scan`, `record`, `check`, `revive`, `verify`, `doctor` and `init`.
- **Tool_Command**: the `mcp` command, which Kiro and other tools start, not people.
- **Command_Module**: one file in `packages/cli/src/commands/` that exports one command with the same shape: a name, a description, its options and a `run` function.
- **Stub**: a Command_Module whose `run` function only reports that the command is not built yet.
- **Exit_Codes**: the one module that defines every exit code of the CLI: 0 success, 1 check failed, 2 usage error, 3 not built yet.
- **Output_Helper**: the module that prints a result as plain text, or as JSON when `--json` is set.
- **Error_Helper**: the module that prints an error as a clear message plus a next step, with no raw stack trace.
- **Global_Options**: `--cwd <path>`, `--json` and `--verbose`, accepted before or after any command.
- **Root_Scripts**: the `typecheck`, `lint`, `test` and `build` scripts in the root `package.json`.
- **E2E_Test**: a Vitest test that runs the Bin_File with Node as a child process and checks its output and exit code.

## Requirements

### Requirement 1: Package and build

**User Story:** As a team member, I want `packages/cli` to build into one runnable file, so that `npx lich-cli` works without the internal packages being published.

#### Acceptance Criteria

1. THE CLI SHALL be an npm workspace at `packages/cli` with the package name `lich-cli` and a `bin` field that maps `lich-cli` to the Bin_File.
2. WHEN the root `build` script runs, THE CLI build SHALL use tsup to produce the Bin_File with commander and every imported `@lich/*` package bundled into the Bin_File.
3. THE Bin_File SHALL start with a `#!/usr/bin/env node` line so that npm can create a working launcher for the Bin_File on Windows, macOS and Linux.
4. THE root `tsconfig.json` SHALL reference `packages/cli`, so that the root `typecheck` script checks the CLI source.
5. THE CLI SHALL import `@lich/core` only in a Command_Module that needs a type from `@lich/core`.
6. THE CLI source SHALL build every file path with the Node `path` module and SHALL contain no shell-specific code.

### Requirement 2: Commands and help

**User Story:** As a user, I want `lich-cli --help` to list every command with a short description, so that I can see what the CLI does.

#### Acceptance Criteria

1. THE CLI SHALL load each User_Command and the Tool_Command from its own Command_Module in `packages/cli/src/commands/`.
2. WHEN the user runs `lich-cli --help`, THE CLI SHALL print every User_Command with its description, then a heading `For tools` followed by the Tool_Command with its description, and exit with code 0.
3. WHEN the user runs `lich-cli --help`, THE CLI SHALL list the Global_Options with their descriptions.
4. WHEN the user runs `lich-cli <command> --help` for a known command, THE CLI SHALL print the description and options of that command and exit with code 0.
5. WHEN the user runs `lich-cli --version`, THE CLI SHALL print the `version` field of `packages/cli/package.json` and exit with code 0.

### Requirement 3: Stubs

**User Story:** As a user, I want each unfinished command to say so plainly, so that I do not mistake a stub for a result.

#### Acceptance Criteria

1. WHEN the user runs a command whose Command_Module is a Stub, THE CLI SHALL print the line `<command> is not built yet`, with `<command>` replaced by the command name, and exit with code 3.
2. WHEN the user runs a Stub with `--json`, THE CLI SHALL print a JSON object that holds the same message through the Output_Helper and exit with code 3.
3. WHILE a command is a Stub, THE CLI SHALL make no network calls and write no files.

### Requirement 4: Exit codes, output and errors

**User Story:** As a CI author, I want fixed exit codes and clear errors, so that scripts can react to the CLI without parsing text.

#### Acceptance Criteria

1. THE CLI SHALL take every exit code from Exit_Codes.
2. THE CLI SHALL print every command result through the Output_Helper.
3. IF the user runs an unknown command, THEN THE CLI SHALL print a message that names the unknown command and points to `lich-cli --help`, and exit with code 2.
4. IF the user passes an unknown option or an option without its required value, THEN THE CLI SHALL print a message that names the option and points to `lich-cli --help`, and exit with code 2.
5. IF a command throws an error, THEN THE Error_Helper SHALL print the error message and a next step without a stack trace.
6. WHERE `--verbose` is set, THE Error_Helper SHALL also print the stack trace.

### Requirement 5: End-to-end tests

**User Story:** As a team member, I want tests that run the built CLI, so that we test what users run.

#### Acceptance Criteria

1. THE E2E_Tests SHALL run the Bin_File with the current Node executable through a child process, with no shell.
2. THE E2E_Tests SHALL check that `--help` output contains every User_Command and the Tool_Command with its description, and the `For tools` heading after the last User_Command.
3. THE E2E_Tests SHALL check that `--version` prints the version from `packages/cli/package.json`.
4. THE E2E_Tests SHALL check, for each of the eight commands, that the command prints `<command> is not built yet` and exits with code 3.
5. THE E2E_Tests SHALL check that an unknown command prints a message naming the command and exits with code 2.
6. THE E2E_Tests SHALL compare output against plain fixed expected values.
7. WHEN the Root_Scripts run after the CLI is added, THE Root_Scripts SHALL each exit with code 0.
