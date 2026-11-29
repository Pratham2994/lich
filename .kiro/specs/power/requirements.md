# Requirements Document

## Introduction

This feature adds the Kiro Power for Lich in `packages/lich-power/`, and fills the CLI stubs `mcp`, `init`, `doctor` and `revive`, so a developer can revive a dead package from inside Kiro or from the terminal. The fix is the only AI step. Deciding whether a fix passes stays plain code, through `@lich/checker`.

Out of scope: no change to `packages/core`, `packages/checker`, `packages/recorder`, `packages/soul-spec`, `packages/scanner` or `apps/web`. The `lich.yml` workflow, the `overrides` line and the pull request belong to a later spec, so `init` and `revive` print a next step instead. This repo's own `.kiro/hooks` stay as they are. The Lich hooks live in the workspace because Kiro runs agent-level hooks only in the CLI, and the IDE ignores agent files that contain them. The only new dependency is `@modelcontextprotocol/sdk`, a dev dependency of `lich-cli` that the build bundles. There is no credit cap; the fix loop in the workflow is bounded at 3 rounds.

## Glossary

- **CLI**: the `lich-cli` program in `packages/cli`.
- **Power_Folder**: the folder `packages/lich-power/`.
- **MCP_Server**: the MCP server that `lich-cli mcp` starts over stdio.
- **Project_Dir**: the folder given by `--cwd`, or the current folder when `--cwd` is absent.
- **Segment**: the file-safe form of a package name that the CLI already uses for soul and report paths.
- **Case_Dir**: the folder `.lich/cases/<Segment>/` under the Project_Dir.
- **Revival_Dir**: the folder `revival/` inside the Case_Dir, holding the unpacked copy of the dead package that Kiro edits.
- **Pins_File**: `pins.json` in the Case_Dir, in the shape that `lich-cli check --pins` reads.
- **Attacks_File**: `attacks.json` in the Case_Dir, shaped `{ "<advisoryId>": ["<input>"] }`.
- **Open_Marker**: the empty file `open` in a Case_Dir. Its presence means the case is open.
- **Check_File**: `check.json` in the Case_Dir, the result of the last `check` tool call.
- **Audit_Log**: `audit.jsonl` in the Case_Dir.
- **Case_Spec**: the Kiro bugfix spec for one case, in `.kiro/specs/revive-<Segment>/` under the Project_Dir.
- **Soul_File**: `.lich/souls/<Segment>.soul.json` under the Project_Dir.
- **Report_File**: `.lich/reports/<Segment>.json` under the Project_Dir.
- **Protected_Path**: any path that matches `.lich/souls/**`, `.lich/reports/**`, `packages/checker/**` or `node_modules/@lich/**`; any test file, meaning a path under a `test/`, `tests/` or `__tests__/` folder or a file named `*.test.*` or `*.spec.*`; and any file in `.lich/cases/*/` that is not under `revival/**`, which covers the Open_Marker, the Pins_File, the Attacks_File, the Check_File, the Audit_Log and the case spec files.
- **Guard_Hook**: the Node script `guard.mjs`, run by Kiro as a PreToolUse hook before each write tool and shell tool call.
- **Audit_Hook**: the Node script `audit.mjs`, run by Kiro as a PostToolUse hook after each tool call.
- **Kiro_Bin**: the Kiro CLI program, taken from `LICH_KIRO_BIN`, or `kiro-cli` on the path when `LICH_KIRO_BIN` is unset.
- **Shortest_Failing_Example**: the failing call with the shortest serialised input, from a check result.
- **Next_Node**: the `node` binary of the other current major (22 when the CLI runs on 24, 24 on 22): `LICH_NEXT_NODE` when set; otherwise the first match under nvm (`~/.nvm/versions/node/*/bin/node`), fnm, Volta, Homebrew (`/opt/homebrew/opt/node@NN/bin/node`, `/usr/local/opt/node@NN/bin/node`) or, on Windows, `%NVM_HOME%`, whose `--version` shows that major. A CLI helper finds it without downloading.
- **Exit_Code**: 0 for success, 1 for a failed check or a failed `doctor` check, 2 for a usage problem, 3 for a missing build.

## Requirements

### Requirement 1: Power files

**User Story:** As a developer, I want a complete Power folder, so that Kiro knows how to revive a dead package with Lich.

#### Acceptance Criteria

1. THE Power_Folder SHALL contain `plugin.json`, `mcp.json`, `skills/revive-package/SKILL.md`, `dev.kiro/INSTRUCTIONS.md`, `dev.kiro/steering/proof-rules.md`, `templates/agents/investigator.json`, `templates/agents/surgeon.json`, `templates/hooks/lich.json`, `templates/hooks/guard.mjs`, `templates/hooks/audit.mjs` and `templates/workflows/revive.workflow.json`.
2. THE Power_Folder `plugin.json` SHALL carry `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, name `lich-power`, displayName "Lich", a version, a description, an author, a repository, the licence MIT and keywords.
3. THE Power_Folder `mcp.json` SHALL carry the same schema version and define one stdio server named `lich` with command `npx` and args `["-y", "lich-cli", "mcp"]`.
4. THE `templates/hooks/lich.json` SHALL register the Guard_Hook as a PreToolUse command hook on the write and shell tools, and the Audit_Hook as a PostToolUse command hook on all tools.
5. THE `templates/agents/investigator.json` SHALL allow read tools and the Lich MCP tools only, deny every write through `permissions.rules`, name a cheap model, and tell the investigator in its prompt to read the advisory and then call `open_case` with `attackInputs`.
6. THE `templates/agents/surgeon.json` SHALL allow writes only under `.lich/cases/*/revival/**`, deny every other write through `permissions.rules`, and name a strong model.
7. THE agent templates SHALL set `includePowers: true` and SHALL list the Lich tools under both server names: `@lich` and `@power-lich-power-lich` for the investigator, `@lich/check` and `@power-lich-power-lich/check` for the surgeon.
8. THE agent templates SHALL use model IDs listed by `kiro-cli chat --list-models`.
9. THE `templates/workflows/revive.workflow.json` SHALL run the investigate step of Requirement 1.5, then a fix loop of at most 3 rounds that stops when the Check_File has `pass: true`.
10. THE `SKILL.md` SHALL list these steps in order: run `lich-cli init` when `.kiro/agents/surgeon.json` is missing; have the investigator read the advisory and call `open_case` with `attackInputs`; hand the fix to the `revive` workflow, or to `investigator` then `surgeon` when workflows are unavailable; call `check` after each fix, up to 3 tries; call `report` and show the result.
11. THE `INSTRUCTIONS.md` and `proof-rules.md` SHALL state that the agent never edits souls, tests, the checker or case files, makes the smallest change, and that the check decides whether a fix passes.

### Requirement 2: MCP server

**User Story:** As a Kiro user, I want Lich tools inside Kiro, so that the agent can open a case, check a fix and read the result.

#### Acceptance Criteria

1. WHEN the user runs `lich-cli mcp`, THE MCP_Server SHALL serve the tools `open_case`, `check`, `report` and `record` over stdio.
2. THE MCP_Server SHALL call the same internal functions as the CLI commands and SHALL NOT import the CLI command modules.
3. THE MCP_Server SHALL write logs to stderr only.
4. IF a tool call has a missing or invalid argument, THEN THE MCP_Server SHALL return a tool error that names the argument.
5. THE MCP_Server answers SHALL contain only paths, counts, verdicts, advisory IDs, attack inputs, the diff and the Shortest_Failing_Example.

### Requirement 3: open_case tool

**User Story:** As a Kiro agent, I want a ready case folder, so that I can edit a copy of the dead package.

#### Acceptance Criteria

1. WHEN `open_case` is called with `{ package, attackInputs? }`, THE MCP_Server SHALL run the `doctor` checks first.
2. IF the Soul_File is missing, THEN THE MCP_Server SHALL record the soul as `lich-cli record` does before the next step.
3. WHEN `open_case` runs, THE MCP_Server SHALL take the package version and integrity hash from `package-lock.json` in the Project_Dir.
4. WHERE `LICH_TARBALL_CACHE` is set and holds the tarball, THE MCP_Server SHALL read the tarball from that folder; otherwise THE MCP_Server SHALL fetch the tarball with `npm pack`.
5. IF the tarball hash differs from the lockfile integrity, THEN THE MCP_Server SHALL return a tool error that names the package and SHALL leave the Case_Dir unchanged.
6. WHEN the hash matches, THE MCP_Server SHALL unpack the tarball into the Revival_Dir with a reader inside the CLI.
7. WHEN `open_case` runs, THE MCP_Server SHALL write the Pins_File from `package-lock.json`.
8. WHEN `open_case` is called with `attackInputs`, THE MCP_Server SHALL write them to the Attacks_File.
9. WHEN `open_case` runs, THE MCP_Server SHALL write the Case_Spec with `soulToSpec` from `@lich/soul-spec`.
10. WHEN `open_case` runs, THE MCP_Server SHALL write the Open_Marker.
11. WHEN `open_case` completes, THE MCP_Server SHALL return a short summary with the number of recorded calls and the advisory IDs, and the paths of the Revival_Dir, the Pins_File, the Attacks_File and the Case_Spec.

### Requirement 4: check, report and record tools

**User Story:** As a Kiro agent, I want to check my fix and read the result, so that I know whether it passes.

#### Acceptance Criteria

1. WHEN `check` is called with `{ package }`, THE MCP_Server SHALL run `@lich/checker` on the Revival_Dir as the new version with the Soul_File, the Pins_File and the Attacks_File.
2. WHERE a Next_Node is found, THE MCP_Server SHALL pass its path to the checker as `--next-node`.
3. WHEN `check` completes, THE MCP_Server SHALL write the Check_File with exactly the fields `pass`, `verdict`, `matched`, `replayed` and `firstDifference`, and write the Report_File.
4. WHEN `check` completes, THE MCP_Server SHALL return the verdict, "N of M calls match" and the Shortest_Failing_Example.
5. WHEN `report` is called with `{ package }`, THE MCP_Server SHALL return the summary of the Report_File, the diff of the Revival_Dir against the old version, the number of lines in the Audit_Log, the AI credits field, and the attack inputs from the Attacks_File marked as proposed by the investigator.
6. WHEN `report` is called and the Check_File has `pass: true`, THE MCP_Server SHALL remove the Open_Marker.
7. IF `report` is called and the Report_File is missing, THEN THE MCP_Server SHALL return a tool error that tells the agent to call `check`.
8. WHEN `record` is called with `{ package }`, THE MCP_Server SHALL run the recorder again as `lich-cli record` does and return the Soul_File path and the number of recorded calls.
9. IF the verdict is `fail` only because the `node-versions` check is `not run`, THEN THE MCP_Server SHALL say so in one line of the `check` result, with the next step from Requirement 8.9.

### Requirement 5: Guard hook

**User Story:** As a developer, I want the agent blocked from touching the proof, so that a fix cannot pass by editing what it is checked against.

#### Acceptance Criteria

1. WHILE no Case_Dir holds an Open_Marker, THE Guard_Hook SHALL exit with code 0 at once and do nothing.
2. WHILE any Case_Dir holds an Open_Marker, WHEN a write tool call from any chat targets a Protected_Path, THE Guard_Hook SHALL exit with code 2 and print on stderr the path and how to close the case: delete `.lich/cases/<Segment>/open`, or pass the check and call `report`.
3. WHEN a write tool call targets a file inside the Revival_Dir, THE Guard_Hook SHALL exit with code 0.
4. WHILE any Case_Dir holds an Open_Marker, WHEN a shell tool call contains a Protected_Path, THE Guard_Hook SHALL exit with code 2.
5. IF the hook input is not valid JSON, THEN THE Guard_Hook SHALL exit with code 2.
6. THE Guard_Hook SHALL resolve `..` segments and symbolic links before matching a path.

### Requirement 6: Audit hook

**User Story:** As a reviewer, I want a record of what the agent did, so that I can trace each step of a revival.

#### Acceptance Criteria

1. WHILE no Case_Dir holds an Open_Marker, THE Audit_Hook SHALL exit with code 0 at once and do nothing.
2. WHILE a Case_Dir holds an Open_Marker, WHEN a tool call ends, THE Audit_Hook SHALL append one JSON line to the Audit_Log at `.lich/cases/<Segment>/audit.jsonl` with the time, the tool name, a short summary of the input and whether the call succeeded.
3. THE Audit_Hook SHALL leave out file contents and tokens from the Audit_Log.
4. IF the Audit_Hook cannot write the Audit_Log, THEN THE Audit_Hook SHALL exit with code 0 without blocking the tool call.

### Requirement 7: init command

**User Story:** As a developer, I want `lich-cli init` to set up my project for Kiro, so that the Power works without manual copying.

#### Acceptance Criteria

1. WHEN the user runs `lich-cli init`, THE CLI SHALL copy the agent templates into `.kiro/agents/`, the hook templates into `.kiro/hooks/` and the workflow template into `.kiro/workflows/` under the Project_Dir.
2. WHEN a target file already exists with the same content, THE CLI SHALL leave the target file unchanged and report the file as unchanged.
3. IF a target file exists with different content and `--force` is absent, THEN THE CLI SHALL keep the user's file and report the file as kept.
4. WHERE `--force` is given, THE CLI SHALL overwrite target files that differ.
5. WHEN `lich-cli init` completes, THE CLI SHALL print each file as created, unchanged, kept or overwritten, and exit with code 0.
6. WHEN `lich-cli init` completes, THE CLI SHALL print that `lich.yml` comes from a later step.
7. THE published `lich-cli` SHALL include the Power_Folder templates.

### Requirement 8: doctor command

**User Story:** As a developer, I want `lich-cli doctor` to tell me what is missing, so that I can fix my setup before a revival.

#### Acceptance Criteria

1. WHEN the user runs `lich-cli doctor`, THE CLI SHALL print one line per check with "ok", "warn" or "fail" and the next step for each failure or warning.
2. THE CLI SHALL report a failure when the Node version is below 22.12.
3. THE CLI SHALL report a failure when `git` is not on the path.
4. THE CLI SHALL report a failure when `gh auth status` shows no GitHub login.
5. WHERE `kiro-cli` is on the path, THE CLI SHALL report a failure when its version is below 3.4.0.
6. THE CLI SHALL report a failure when the `package.json` in the Project_Dir has no `test` script.
7. THE CLI SHALL report a warning for each Case_Dir that holds an Open_Marker, naming the package.
8. WHEN no check fails, THE CLI SHALL exit with code 0, whatever the warnings; otherwise THE CLI SHALL exit with code 1.
9. THE CLI SHALL print a `next node` line: "ok" with the Next_Node path, or a warning whose next step is to install the other Node major (22 or 24) or set `LICH_NEXT_NODE` to its `node` binary, because without a Next_Node the verdict cannot be `pass`.

### Requirement 9: revive command

**User Story:** As a developer, I want `lich-cli revive <package>` to run the fix from the terminal, so that I get a checked revival without the IDE.

#### Acceptance Criteria

1. IF the Kiro_Bin cannot be found, THEN THE CLI SHALL print how to install it or set `LICH_KIRO_BIN`, and exit with code 2.
2. WHEN the user runs `lich-cli revive <package>`, THE CLI SHALL open the case as `open_case` does, start the Kiro_Bin with `chat --agent surgeon` on the Case_Spec, then run the check as `check` does, then print the report.
3. WHILE `KIRO_API_KEY` is unset, THE CLI SHALL start the Kiro_Bin in interactive mode.
4. WHILE `KIRO_API_KEY` is set, THE CLI SHALL start the Kiro_Bin with `--no-interactive`.
5. THE CLI SHALL pass `KIRO_API_KEY` to the Kiro_Bin through its environment only, and SHALL leave the key out of arguments, logs and files.
6. WHEN the check passes, THE CLI SHALL print the Report_File path, the summary line and the next step for the `overrides` line and the pull request, and exit with code 0.
7. IF the check fails, THEN THE CLI SHALL print the Shortest_Failing_Example and the Report_File path, and exit with code 1.
8. IF the verdict is `fail` only because the `node-versions` check is `not run`, THEN THE CLI SHALL print one line that says so, with the next step from Requirement 8.9.

### Requirement 10: Workspace MCP setup

**User Story:** As a team member, I want this repo's Kiro to use the local build, so that we can try the Power before publishing.

#### Acceptance Criteria

1. THE repo SHALL contain `.kiro/settings/mcp.json` that runs `node packages/cli/dist/bin.js mcp`.

### Requirement 11: End-to-end tests

**User Story:** As a maintainer, I want a few end-to-end tests, so that the Power and its commands keep working.

#### Acceptance Criteria

1. THE MCP test SHALL spawn the built `lich-cli mcp`, connect with the MCP SDK client over stdio, and assert that the tool list holds exactly the four tools.
2. THE MCP test SHALL call `open_case` for `url-regex` on a temp copy of a recorder fixture project under `fixtures/recorder/`, and assert that the Revival_Dir, the Pins_File, the Attacks_File and the Case_Spec exist.
3. THE MCP test SHALL then copy `fixtures/checker/revivals/url-regex-good` over the Revival_Dir, call `check` with `LICH_NEXT_NODE` set, and assert the verdict `pass` and 15 of 15 calls matched.
4. THE guard test SHALL feed the Guard_Hook fake PreToolUse events and assert: with the Open_Marker present, a write to `.lich/souls/url-regex.soul.json` exits with code 2 and a reason on stderr; with no Open_Marker, the same write exits with code 0; with the Open_Marker present, a write inside the Revival_Dir exits with code 0.
5. THE init test SHALL run `lich-cli init` twice on a temp project, and assert that the files appear after the first run and that nothing changes in the second run, then run `lich-cli doctor` and assert a `next node` line that starts with "ok" or "warn".
6. THE revive test SHALL run `lich-cli revive` with `LICH_KIRO_BIN` set to a fake script that copies `fixtures/checker/revivals/url-regex-good` into the Revival_Dir, and assert the verdict `pass`.
7. THE power files test SHALL assert that `plugin.json` and `mcp.json` parse as JSON and carry the `$schema` from Requirement 1.2.
8. WHERE `kiro-cli` is installed, THE power files test SHALL assert that each agent template passes `kiro-cli agent validate --path <file>`; otherwise THE power files test SHALL skip that check.
9. THE end-to-end tests SHALL run offline and compare against fixed expected values.
