# Requirements Document

## Introduction

Soul-spec turns a soul and the reasons a package is dead into a Kiro bugfix spec for its revival. The function `soulToSpec` in `packages/soul-spec` takes the souls, the Dead_Reasons and a few optional details, and returns the text of four files for the folder `revive-<package>`: `.config.kiro`, `bugfix.md`, `design.md` and `tasks.md`. It is plain code. It uses no AI, makes no network call, writes no file and never runs package code. The caller writes the files.

The generated `design.md` keeps two properties, Property 1: Bug Condition and Property 2: Preservation, because `lich-cli check` checks them. This spec's own documents have no Correctness Properties section, as `testing.md` requires.

Out of scope: the CLI command that calls `soulToSpec`, writing the files to disk, and running the check.

## Glossary

- **Soul_Spec**: the internal package `@lich/soul-spec` and its `soulToSpec` function.
- **Soul**, **Soul_Call**, **Tagged_Value**, **Value_Table**, **Dead_Reason**, **Advisory**: the formats defined in the core contracts spec (`SoulDocument`, `SoulCall`, `TaggedValue`, the soul's `valueTable`, `DeadReason`, `Advisory`).
- **Soul_Input**: one Soul together with the file name the caller gives for that Soul.
- **Spec_Output**: the value `soulToSpec` returns: the Folder_Name and the text of the four Generated_Files.
- **Generated_Files**: `.config.kiro`, `bugfix.md`, `design.md` and `tasks.md`.
- **Folder_Name**: `revive-` followed by the Package_Part.
- **Package_Part**: the package name in lower case, with each character outside `[a-z0-9-]` replaced by `-`, each run of `-` collapsed to one `-`, and leading and trailing `-` removed.
- **Call_Group**: all Soul_Calls that share one Group_Key.
- **Group_Key**: the call kind plus the export path. For a `method`, `get` or `set` call, the Group_Key uses the export path of the call that created the instance, found through the call's `instanceId`, plus the member name.
- **Bad_Inputs**: an optional map from Advisory id to a list of attack input descriptions.
- **Advisory_Details**: an optional map from Advisory id to an object with an optional `summary` string and an optional `cwes` list of strings.
- **Slow_Input_Advisory**: an Advisory whose Advisory_Details `cwes` include `CWE-1333`, or include `CWE-400` while some Soul_Call in the Souls has an argument or a result that is a `regexp` Tagged_Value.
- **Clause_Cap**: 30.
- **Pointer_Clause**: the last Unchanged Behavior clause when Call_Groups exceed the Clause_Cap. It names every Soul_Input file name and the number of Soul_Calls in the Call_Groups past the cap.
- **revivalDir**: the revival folder string the caller passes, for example `revivals/url-regex/`, written as given.
- **Call_Text**: the text that shows a Soul_Call in a clause, for example `urlRegex()` or `.test("https://example.com") on the object returned by urlRegex()`, where the export name is the camel-cased package name without its scope.
- **Bug_Details**: the `## Bug Details` section of the generated `design.md`.
- **Fixture_Soul**: a Soul of `url-regex@5.0.0`, committed under `packages/soul-spec/test/fixtures/`.
- **Fixture_Advisory**: the Advisory `GHSA-v4rh-8p82-6h5w`, alias `CVE-2020-7661`, severity `HIGH`, range `>=0`, fixed `none`, with Advisory_Details `cwes` `CWE-400` and `CWE-1333` and the OSV summary "Regular Expression Denial of Service in url-regex".

## Requirements

### Requirement 1: Package and entry point

**User Story:** As a developer of the CLI and the Power, I want one function with no side effects that builds the revival spec, so that both can call it the same way.

#### Acceptance Criteria

1. THE Soul_Spec SHALL be an npm workspace package named `@lich/soul-spec`, laid out like `packages/scanner`, that depends only on `@lich/core` among the internal packages.
2. THE Soul_Spec SHALL keep its source in `group.ts`, `render.ts`, `ears.ts`, `reason.ts`, `write.ts` and `index.ts` under `packages/soul-spec/src/`, and `index.ts` SHALL export `soulToSpec` and its input and output types.
3. THE Soul_Spec SHALL accept a package name, a revivalDir, a list of one or more Soul_Inputs, a list of Dead_Reasons, optional Bad_Inputs, optional Advisory_Details and an optional spec id.
4. THE Soul_Spec SHALL return a Spec_Output.
5. THE Soul_Spec source SHALL import no `node:` built-in module, and the root `eslint.config.js` SHALL report an error for any `node:` import under `packages/soul-spec/src/`.
6. THE Soul_Spec SHALL make no network request, write no file, call no AI model and run no package code.
7. THE Soul_Spec source SHALL contain no text `url-regex`.
8. THE root `tsconfig.json` and `package-lock.json` SHALL list the Soul_Spec workspace, added without changing other entries.

### Requirement 2: Folder name and config file

**User Story:** As a developer, I want a safe, predictable folder name and a config file Kiro reads as a bugfix spec, so that the revival spec opens in Kiro.

#### Acceptance Criteria

1. THE Soul_Spec SHALL set the Spec_Output folder name to the Folder_Name.
2. THE Soul_Spec SHALL produce `.config.kiro` with exactly the text `{"specId": "<id>", "workflowType": "requirements-first", "specType": "bugfix"}`, where `<id>` is the spec id.
3. WHERE the caller passes no spec id, THE Soul_Spec SHALL use `globalThis.crypto.randomUUID()` as the spec id.
4. THE Soul_Spec SHALL produce no `tasks.meta.json`.

### Requirement 3: Grouping calls

**User Story:** As a reviewer, I want calls of the same kind to the same export grouped into one clause, so that the spec stays short for a large soul.

#### Acceptance Criteria

1. THE Soul_Spec SHALL place every Soul_Call of every Soul_Input in exactly one Call_Group.
2. THE Soul_Spec SHALL order Call_Groups by the first appearance of each Group_Key, reading the Soul_Inputs in the given order and the Soul_Calls in recorded order.
3. THE Soul_Spec SHALL build the `instanceId` index in one pass over the Soul_Calls and group the Soul_Calls in one more pass.
4. WHEN a Soul_Call has an `instanceId` that no creating call in the Souls holds, THE Soul_Spec SHALL use the member name alone, after the call kind, as the Group_Key.

### Requirement 4: Rendering values

**User Story:** As a reviewer, I want recorded inputs and results shown as short readable text, so that each clause says what the project relies on.

#### Acceptance Criteria

1. THE Soul_Spec SHALL render each Tagged_Value from its fields directly, without decoding the Tagged_Value into a JavaScript value.
2. WHEN a Tagged_Value is a `tableRef`, THE Soul_Spec SHALL render the entry the `tableRef` points to in the Soul's Value_Table.
3. THE Soul_Spec SHALL render a `string` as a JSON string, a `regexp` by its flags only, as `regular expression with flags <flags>`, never its source, an `array` as its rendered items in square brackets, and every other kind as a fixed short form per kind.
4. WHEN the same Tagged_Value is rendered twice, THE Soul_Spec SHALL produce the same text both times.

### Requirement 5: Generated bugfix.md

**User Story:** As a Kiro user, I want a `bugfix.md` in the standard Kiro bugfix format, so that Kiro can design and fix the revival from it.

#### Acceptance Criteria

1. THE Soul_Spec SHALL produce a `bugfix.md` with the title `# Bugfix Requirements Document` and the sections `## Introduction` and `## Bug Analysis`, and inside Bug Analysis the sections `### Current Behavior (Defect)`, `### Expected Behavior (Correct)` and `### Unchanged Behavior (Regression Prevention)`, in that order.
2. THE Soul_Spec SHALL number the clauses of the three sections `1.n`, `2.n` and `3.n`, starting at 1 in each section.
3. THE Soul_Spec SHALL write each Current Behavior clause as `WHEN <condition> THEN the system <defect>`, each Expected Behavior clause as `WHEN <condition> THEN the system SHALL <behaviour>`, and each Unchanged Behavior clause as `WHEN <condition> THEN the system SHALL CONTINUE TO <behaviour>`.
4. THE Soul_Spec SHALL write one Unchanged Behavior clause per Call_Group, naming the Call_Text and the rendered result or thrown error of the group's first Soul_Call, and the number of Soul_Calls in the group.
5. WHEN there are more Call_Groups than the Clause_Cap, THE Soul_Spec SHALL write Unchanged Behavior clauses for the first 30 Call_Groups followed by one Pointer_Clause.
6. THE Soul_Spec SHALL state in the Introduction the package name, the package version from the Souls, and each Dead_Reason kind.

### Requirement 6: Reason rules

**User Story:** As a reviewer, I want the Current and Expected Behavior clauses to follow from why the package is dead, so that the fix matches the allowed difference in `proof-rules.md`.

#### Acceptance Criteria

1. WHEN the Dead_Reasons include an `advisory`, THE Soul_Spec SHALL write one Current Behavior clause and one Expected Behavior clause per Advisory, naming the Advisory id and its aliases, and saying that the attack input must be handled safely and nothing else may change.
2. THE Soul_Spec SHALL describe the attack input of an Advisory with the Bad_Inputs for that Advisory id, or the Advisory_Details summary when Bad_Inputs has no entry for that id, or the Advisory id when neither exists.
3. WHEN an Advisory is a Slow_Input_Advisory, THE Soul_Spec SHALL write the Current Behavior clause as taking time that grows faster than linear in the input length, and the Expected Behavior clause as returning within the check's time limit.
4. WHEN the Dead_Reasons include a `node-incompatible` reason, THE Soul_Spec SHALL write one Current Behavior clause naming the Node version and the detail, and one Expected Behavior clause saying the same calls give zero differences on the current Node and also pass on that Node version.
5. WHEN the Dead_Reasons include a `deprecated`, `archived` or `stale` reason, THE Soul_Spec SHALL write one Current Behavior clause per such reason saying the package is unmaintained for that reason, and one Expected Behavior clause per such reason requiring zero differences.
6. WHEN the Dead_Reasons include a `replaceable` reason, THE Soul_Spec SHALL add no clause for that reason.
7. WHEN the Dead_Reasons hold more than one reason, THE Soul_Spec SHALL apply every matching rule, in the order of the Dead_Reasons list.

### Requirement 7: Generated design.md and tasks.md

**User Story:** As a Kiro user, I want a design and a task list that point at `lich-cli check`, so that the fix is proved by plain code.

#### Acceptance Criteria

1. THE Soul_Spec SHALL produce a `design.md` titled `# <package> Bugfix Design` with the sections `## Overview`, `## Glossary`, `## Bug Details`, `## Expected Behavior`, `## Hypothesized Root Cause`, `## Fix Implementation`, `## Correctness Properties` and `## Testing Strategy`, in that order.
2. THE Soul_Spec SHALL put `### Property 1: Bug Condition` and `### Property 2: Preservation` under Correctness Properties, each followed by a `**Validates: Requirements ...**` line listing the 2.x clauses for Property 1 and the 3.x clauses for Property 2.
3. THE Soul_Spec SHALL state in Property 1 that every input in Current Behavior now gets the Expected Behavior, and in Property 2 that every recorded call in the Souls gives the recorded result.
4. THE Soul_Spec SHALL name `lich-cli check` as the check for both properties.
5. THE Soul_Spec SHALL list in Bug_Details, per Advisory, the Advisory id, aliases, severity, range and fixed version, plus the CWE ids and summary from Advisory_Details when known, and, per `node-incompatible` reason, the Node version and the detail.
6. THE Soul_Spec SHALL state in Fix Implementation the allowed difference from `proof-rules.md` for each Dead_Reason, and that the change stays inside the revivalDir.
7. THE Soul_Spec SHALL produce a `tasks.md` titled `# Implementation Plan` with the sections `## Overview`, `## Tasks` and `## Notes`, and no `## Task Dependency Graph` section.
8. THE Soul_Spec SHALL write under Tasks the `- [ ]` tasks: 1 shows the bug on the unfixed code with `lich-cli check`; 2 confirms the Souls pass on the unfixed code with `lich-cli check`; 3 fixes the package, with 3.1 making the smallest change inside the revivalDir, 3.2 re-running step 1 and 3.3 re-running step 2; and 4 is a checkpoint.
9. THE Soul_Spec SHALL give tasks 1, 2 and 3.1 in `tasks.md` an `_Requirements:` line naming the 1.x, 3.x and 2.x clauses respectively.

### Requirement 8: Same output every time

**User Story:** As a team member, I want the same input to give the same files, so that the generated spec can be compared to committed text.

#### Acceptance Criteria

1. WHEN `soulToSpec` is called twice with the same input and the same spec id, THE Soul_Spec SHALL return byte-identical Spec_Outputs.
2. THE Soul_Spec SHALL end every line of the Generated_Files with `\n` and end each Generated_File with one `\n`.

### Requirement 9: Fixture soul

**User Story:** As a team member, I want a real soul of a known dead package, so that the test runs on real recorded calls.

#### Acceptance Criteria

1. THE Soul_Spec SHALL include a script `packages/soul-spec/scripts/make-url-regex-soul.ts` that loads `url-regex` from `fixtures/capture/node_modules` with `createRequire` and writes the Fixture_Soul.
2. THE script SHALL take the package integrity from `fixtures/capture/package-lock.json` and set the Fixture_Soul checksum with `soulChecksum`.
3. THE Fixture_Soul SHALL be accepted by `validateSoul`.
4. THE Fixture_Soul SHALL be committed, and the test SHALL read the committed file without running the script.

### Requirement 10: End-to-end test

**User Story:** As a team member, I want one end-to-end test against committed expected files, so that any change in the generated spec shows up in review.

#### Acceptance Criteria

1. THE Soul_Spec tests SHALL be one file, `packages/soul-spec/test/soul-spec.e2e.test.ts`, run by the root test script.
2. WHEN the test calls `soulToSpec` with the Fixture_Soul, the Fixture_Advisory and a fixed spec id, THE test SHALL compare each of the four Generated_Files to the committed text under `packages/soul-spec/test/fixtures/expected/` by plain string equality.
3. THE test SHALL check that the Folder_Name is `revive-url-regex`.
4. THE test SHALL check that `bugfix.md` holds the three Bug Analysis sections in order, that every clause matches its section's clause form, and that Unchanged Behavior holds at most 31 clauses.
5. THE test SHALL check that `design.md` holds Property 1: Bug Condition and Property 2: Preservation, and that `.config.kiro` parses as JSON with the three expected fields.
6. THE test SHALL pass on Node 22 and Node 24 and SHALL make no network call.
