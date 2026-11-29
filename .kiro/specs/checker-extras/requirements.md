# Requirements Document

## Introduction

This spec adds the checker extras to `packages/checker` and the matching flags to `lich-cli check`. The checker core replays every recorded call on both versions and builds a `ProofReport`, but its verdict is always `fail` because no safety check runs.

This spec refuses forged replies on fd 3, adds the seven safety checks and attack inputs for advisories, adds pins from a file to `lich-cli check`, and lets the bundled CLI load `@lich/core` on its own. Each new step is an Extension from `packages/checker/src/protocol.ts`. The replay code does not change. All of it is plain code with no AI.

### Scope

Out of scope:

- Generated variants and their seed. `variantsRun` stays 0.
- Mutation testing. `mutation` stays `{ status: "not run", weakProof: false }`. Neither the Report_Builder's verdict rule nor `validateProofReport` blocks `pass` on this.
- Writing attack inputs. The Power's revive flow writes the Attack_File from the `badInputs` that `soul-spec` receives.
- Any change to `packages/core`, `apps/web`, `packages/recorder` or `packages/scanner`.
- Any new npm dependency.

### Done when

- The end-to-end tests in Requirement 15 pass in CI on Node 22 and Node 24.
- `lich-cli check url-regex` on the good revival prints the matched calls, the attack input timings and the verdict `pass`, for example "15 of 15 calls match, the attack input now returns in milliseconds, verdict pass".

## Glossary

Terms from the checker-core spec keep their meaning: Checker, Check_Function, Check_Input, Worker, Side_Process, Side_Controller, Old_Side, New_Side, Replay_Engine, Report_Builder, Extension, Per_Call_Limit, Batch_Limit, Call_Outcome, Replayed_Call, Matched_Call, Network_Guard, Dependency_Pin and Tarball_Cache. So do these from core-contracts: Soul_Call, Tagged_Value, Growth_Class, Slow_Case and Timing_Tolerance.

- **CLI**: the `lich-cli` package in `packages/cli`.
- **Check_Command**: the `lich-cli check` command.
- **Reply_Channel**: fd 3 of a Side_Process, on which the Worker sends replies to the Side_Controller.
- **Reply_Token**: 32 random bytes in lower-case hex, made fresh for each Side_Process start.
- **E2E_Tests**: the end-to-end tests of the Checker and of the Check_Command.
- **Extension_Replay**: the `replay` function that the Checker gives each Extension. It runs a soul on fresh Side_Processes for both sides, on another Node when given a `nodePath`.
- **Safety_Check**: one Extension that writes one entry of the `safety` list of the `ProofReport`.
- **Safety_Set**: the seven Safety_Checks `redos`, `no-eval`, `no-network`, `no-new-deps`, `licence`, `speed` and `node-versions`.
- **Own_Files**: the `.js`, `.cjs` and `.mjs` files of a package folder, leaving out every `node_modules` folder.
- **Static_Scan**: a Safety_Check step that reads Own_Files as text and does not run them.
- **Attack_File**: a JSON file that maps each advisory id to a list of attack input strings, the same shape as the `badInputs` of `soul-spec`.
- **Attack_Input**: one string from the Attack_File.
- **Attack_Call**: a Soul_Call of the soul with its first string argument replaced by a string built from an Attack_Input.
- **Pump_Lengths**: three strings built from one Attack_Input that hold n, n + d and n + 2d repeats of its pumped segment, where n is the number of repeats in the Attack_Input and d is max(1, round(n / 10)). The Attack_Input itself is the smallest.
- **Step_Ratio**: the duration at one Pump_Length divided by the duration at the Pump_Length before it. Each side has two.
- **Noise_Floor**: 5 ms. A duration under it counts as flat.
- **Speed_Floor**: 50 ms.
- **Advisory_Extension**: the Extension that runs Attack_Inputs and writes the `advisories` list.
- **Next_Node**: a Node binary, given by path, whose major version differs from the Node that runs the check.
- **Licence_File**: a file at the top of a package folder whose name, in any case, is `LICENSE` or `LICENCE` with or without an extension, such as `LICENSE.md` or `licence.txt`.
- **Pins_File**: a JSON file that holds a list of Dependency_Pins, each with `name`, `version` and `integrity`, the shape of the files in `fixtures/checker/pins/`.
- **Core_Bundle**: the file `core.cjs` in the CLI's `dist` folder. It holds `@lich/core` and the TypeBox code it needs.

## Requirements

### Requirement 1: Reply token on the Reply_Channel

**User Story:** As a user, I want forged replies refused, so that a revival cannot fake a matched call.

#### Acceptance Criteria

1. WHEN the Side_Controller starts a Side_Process, THE Side_Controller SHALL make a new Reply_Token and pass it to the Side_Process in the environment variable `LICH_REPLY_TOKEN`.
2. WHEN the Worker starts, THE Worker SHALL read the Reply_Token and delete `LICH_REPLY_TOKEN` from its environment before any package code loads.
3. THE Worker SHALL put the Reply_Token in a field named `t` on every reply it sends.
4. IF a reply on the Reply_Channel has no `t` field or a `t` field that differs from the Reply_Token, THEN THE Side_Controller SHALL drop the reply and treat the Side_Process as broken through the existing crash path.
5. WHEN a Side_Process is treated as broken under criterion 4, THE Replay_Engine SHALL count no call in flight on that Side_Process as a Matched_Call.

### Requirement 2: The Safety_Set

**User Story:** As a user, I want every safety check in the report, so that `pass` means each one ran.

#### Acceptance Criteria

1. THE Checker SHALL export a function that returns the Safety_Set and the Advisory_Extension as Extensions for the Check_Input.
2. THE Checker SHALL keep each Safety_Check in its own file in `packages/checker/src/safety/`.
3. WHEN a check runs with the Safety_Set, THE Report_Builder SHALL hold exactly one `safety` entry for each of the seven names.
4. THE Safety_Check SHALL give each entry a one-line detail that states what was checked and the result, and the reason for a status of `not applicable`.
5. THE Safety_Check SHALL bind each call or process it starts by the Per_Call_Limit or the Batch_Limit.
6. IF a Safety_Check throws or exceeds its time limit, THEN THE Checker SHALL write that entry with status `fail` and a detail that names the cause.
7. THE Report_Builder SHALL keep its verdict rule unchanged.

### Requirement 3: redos

**User Story:** As a user, I want a revival with a hanging regular expression to fail.

#### Acceptance Criteria

1. THE `redos` check SHALL collect the regular expression literals and the string arguments of `RegExp` calls from the Own_Files of the New_Side.
2. THE `redos` check SHALL collect the regular expressions that the New_Side builds at run time, by wrapping `RegExp` in the Worker during one dedicated replay of the soul.
3. IF the dedicated replay in criterion 2 cannot run, THEN THE `redos` check SHALL rebuild the expressions from the source strings in criterion 1.
4. THE `redos` check SHALL flag an expression whose shape holds a repeat nested inside another repeat.
5. WHEN an expression is flagged, THE `redos` check SHALL time a pumped input against the expression in a separate process bound by the Per_Call_Limit.
6. WHEN at least one pumped input times out, THE `redos` check SHALL set status `fail` and name the expression.
7. WHEN no pumped input times out, THE `redos` check SHALL set status `pass` and state the count of expressions checked and flagged.
8. IF the New_Side holds no regular expression, THEN THE `redos` check SHALL set status `not applicable`.

### Requirement 4: no-eval

**User Story:** As a user, I want a revival that runs code from strings to fail.

#### Acceptance Criteria

1. THE `no-eval` check SHALL run a Static_Scan of the New_Side for calls to `eval`, `new Function` and `Function(...)`, imports and requires of `vm` or `node:vm`, and calls to `setTimeout` or `setInterval` with a string as the first argument.
2. WHEN the Static_Scan finds at least one occurrence, THE `no-eval` check SHALL set status `fail` and name the file and line of the first occurrence.
3. WHEN the Static_Scan finds no occurrence, THE `no-eval` check SHALL set status `pass`.
4. IF an Own_File of the New_Side cannot be read, THEN THE `no-eval` check SHALL set status `fail` and name the file.

### Requirement 5: no-network

**User Story:** As a user, I want a revival that tries the network during replay to fail.

#### Acceptance Criteria

1. THE `no-network` check SHALL read the `networkAttempts` of every New_Side Call_Outcome from the replays that already ran.
2. WHEN the New_Side has at least one network attempt, THE `no-network` check SHALL set status `fail` and name the first API and target.
3. WHEN the New_Side has no network attempt, THE `no-network` check SHALL set status `pass` with a detail that says only that the in-process Network_Guard saw no attempt during replay.

### Requirement 6: no-new-deps

**User Story:** As a user, I want a revival that adds a dependency or an install script to fail.

#### Acceptance Criteria

1. THE `no-new-deps` check SHALL compare the names in `dependencies`, `optionalDependencies` and `peerDependencies` of the New_Side's `package.json` with the same fields of the Old_Side's `package.json`.
2. WHEN the New_Side names a dependency that the Old_Side does not, THE `no-new-deps` check SHALL set status `fail` and name the dependency.
3. WHEN the New_Side's `package.json` has a `preinstall`, `install` or `postinstall` script in `scripts`, whatever the Old_Side has, THE `no-new-deps` check SHALL set status `fail` and name the script, for example "postinstall script present".
4. WHEN the New_Side names no dependency that the Old_Side does not and has none of the three scripts, THE `no-new-deps` check SHALL set status `pass`.

### Requirement 7: licence

**User Story:** As a user, I want the revival to keep the old licence.

#### Acceptance Criteria

1. THE `licence` check SHALL compare the `license` field of the New_Side's `package.json` with the same field of the Old_Side.
2. WHEN the `license` fields are equal and the New_Side has at least one Licence_File, THE `licence` check SHALL set status `pass`.
3. IF the `license` fields differ or the New_Side has no Licence_File, THEN THE `licence` check SHALL set status `fail` and name the cause.

### Requirement 8: speed

**User Story:** As a user, I want a much slower revival to fail.

#### Acceptance Criteria

1. THE `speed` check SHALL sum the measured run times of each side over the Replayed_Calls of the main replay, leaving out every Replayed_Call that timed out on the Old_Side.
2. WHEN the New_Side total is at most 1.5 times the Old_Side total, or under the Speed_Floor, THE `speed` check SHALL set status `pass` and state both totals in milliseconds.
3. IF neither condition in criterion 2 holds, THEN THE `speed` check SHALL set status `fail`.

### Requirement 9: node-versions

**User Story:** As a user, I want the revival proved on the next Node version too.

#### Acceptance Criteria

1. WHERE a Next_Node is given, THE `node-versions` check SHALL replay the soul on both the Old_Side and the New_Side under the Next_Node through the Extension_Replay and compare the two outcomes of each call there.
2. WHERE a Next_Node is given, THE `node-versions` check SHALL fill the `nodeCompat` section with both Node versions and the replayed and matched counts on each.
3. WHEN every Replayed_Call matches on the Next_Node, THE `node-versions` check SHALL set status `pass`.
4. IF a Replayed_Call differs on the Next_Node, THEN THE `node-versions` check SHALL set status `fail` and name the first differing call.
5. IF no Next_Node is given, THEN THE `node-versions` check SHALL set status `not run` with a detail that names `--next-node`.

### Requirement 10: Attack inputs for advisories

**User Story:** As a user with an advisory, I want the attack input proved safe on the revival.

#### Acceptance Criteria

1. THE Advisory_Extension SHALL write one `advisories` entry for each advisory id in the Attack_File.
2. THE Advisory_Extension SHALL build the Attack_Calls for each Attack_Input from the Soul_Calls that take a string argument, and run them on both sides through the Extension_Replay.
3. THE Advisory_Extension SHALL time each Attack_Call at the three Pump_Lengths on each side, each run bound by the Per_Call_Limit.
4. WHEN criterion 5 does not hold and both Step_Ratios of a side are at least 1.8, THE Advisory_Extension SHALL give that side the Growth_Class `exponential`.
5. WHEN all three durations of a side are under the Noise_Floor, or no duration is longer than the one before it, THE Advisory_Extension SHALL give that side the Growth_Class `none`.
6. WHEN at least one duration of a side is at or above the Noise_Floor, at least one duration is longer than the one before it, and at least one Step_Ratio is under 1.8, THE Advisory_Extension SHALL give that side the Growth_Class `polynomial`.
7. IF an Attack_Call times out on the New_Side, THEN THE Advisory_Extension SHALL give the New_Side the Growth_Class `exponential` for that Attack_Input and count the Attack_Input as unsafe.
8. WHEN every Attack_Call of an Attack_Input returns or throws on the New_Side within the Per_Call_Limit and the New_Side Growth_Class is not `exponential`, THE Advisory_Extension SHALL count the Attack_Input as safe.
9. IF an Attack_Call times out on the Old_Side, THEN THE Advisory_Extension SHALL record its duration as the Per_Call_Limit and give the Old_Side the Growth_Class `exponential`.
10. THE Advisory_Extension SHALL write `slowInput: true`, `timingTolerance: 1.5`, `attackInputsRun`, `attackInputsSafe` and one `attackTimings` entry per Attack_Input with the input, both durations at the largest length and both Growth_Classes.
11. WHEN `attackInputsRun` is above 0 and equals `attackInputsSafe`, THE Advisory_Extension SHALL set the advisory status `pass`.
12. IF at least one Attack_Input is unsafe, THEN THE Advisory_Extension SHALL set the advisory status `fail` and ask for the verdict `fail`.
13. IF an advisory id has no Attack_Input, THEN THE Advisory_Extension SHALL set the advisory status `not run`.

### Requirement 11: Check_Command flags

**User Story:** As a user, I want to pass pins, attack inputs and a next Node on the command line.

#### Acceptance Criteria

1. THE Check_Command SHALL accept `--pins <file>`, `--attack <file>` and `--next-node <path>`.
2. WHERE `--pins` is given, THE Check_Command SHALL read the Dependency_Pins from the Pins_File, take the old version from the soul's `version` and skip the lockfile.
3. IF the Pins_File is missing or is not a valid list of Dependency_Pins, THEN THE Check_Command SHALL exit with the usage error code and a message that names `--pins`.
4. IF the Attack_File is missing or is not a valid map of advisory ids to string lists, THEN THE Check_Command SHALL exit with the usage error code and a message that names `--attack`.
5. IF the `--next-node` path does not run a Node binary, or runs one with the same major version as the current Node, THEN THE Check_Command SHALL exit with the usage error code and a message that names `--next-node`.
6. THE Check_Command SHALL pass the Safety_Set and the Advisory_Extension to the Check_Function on every check.

### Requirement 12: Check_Command output

**User Story:** As a user, I want the output to say what was proved and what did not run.

#### Acceptance Criteria

1. THE Check_Command SHALL print the matched and replayed counts, such as "15 of 15 calls match".
2. WHERE an advisory has attack timings, THE Check_Command SHALL print the old and new duration of each Attack_Input in milliseconds.
3. WHEN at least one `safety` entry has status `not run`, THE Check_Command SHALL print the names of those entries in place of the text "safety checks not run yet", then the verdict.

### Requirement 13: Core_Bundle

**User Story:** As a user of `lich-cli` from npm, I want the checker to work outside the Lich repo.

#### Acceptance Criteria

1. WHEN the CLI builds, THE CLI SHALL write the Core_Bundle next to `worker.cjs` and `guard.cjs` in its `dist` folder.
2. WHEN the Core_Bundle is next to `worker.cjs`, THE Side_Controller SHALL pass the absolute path of the Core_Bundle to the Worker.
3. WHEN no Core_Bundle is next to `worker.cjs`, THE Side_Controller SHALL find `@lich/core` through the workspace lookup it uses today.

### Requirement 14: Fixtures

**User Story:** As a developer, I want small offline fixtures for each check.

#### Acceptance Criteria

1. THE Checker SHALL have these revival fixtures in `fixtures/checker/revivals/`, using the url-regex 5.0.0 pins: `url-regex-eval` that calls `eval`, `url-regex-new-dep` that adds a dependency, and `url-regex-old` that holds the url-regex 5.0.0 code unchanged with a new version number.
2. THE Checker SHALL have an Attack_File fixture for url-regex that holds at least one Attack_Input for its ReDoS advisory.
3. THE `url-regex-forge` fixture SHALL also write a forged reply to the Reply_Channel.

### Requirement 15: End-to-end tests

**User Story:** As a developer, I want a few end-to-end tests that CI runs on Node 22 and Node 24.

#### Acceptance Criteria

1. THE E2E_Tests SHALL run offline with the Tarball_Cache and a registry URL that does not resolve, and compare results with plain fixed expected values.
2. WHEN the good url-regex revival is checked against the url-regex soul with the Attack_File and a Next_Node that is the other CI Node major, THE E2E_Tests SHALL expect the verdict `pass`, every `safety` entry `pass` or `not applicable`, and an advisory with status `pass` and `attackInputsSafe` equal to `attackInputsRun`.
3. WHEN `url-regex-old` is checked with the Attack_File, THE E2E_Tests SHALL expect `redos` with status `fail` and the advisory with status `fail`.
4. WHEN `url-regex-forge` is checked, THE E2E_Tests SHALL expect no Matched_Call from the forged reply.
5. WHEN `url-regex-eval` is checked, THE E2E_Tests SHALL expect `no-eval` with status `fail`.
6. WHEN `url-regex-new-dep` is checked, THE E2E_Tests SHALL expect `no-new-deps` with status `fail`.
7. WHEN the good revival is checked with no Next_Node, THE E2E_Tests SHALL expect the verdict `fail` and `node-versions` with status `not run`.
8. THE E2E_Tests SHALL pack the CLI with `npm pack`, install the tarball in a temporary folder outside the repo, run `lich-cli check url-regex` with `--new`, `--soul`, `--pins`, `--attack`, `--tarball-cache` and `--next-node`, and expect exit code 0 and a written report with the verdict `pass`.
9. THE E2E_Tests SHALL expect every report to pass `validateProofReport`.
