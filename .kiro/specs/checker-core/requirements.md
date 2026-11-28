# Requirements Document

## Introduction

This spec builds the core of the checker in `packages/checker` (`@lich/checker`). The checker takes the old version of a dead package from npm and a new version from a folder. It runs each version in its own child process, replays every recorded call from one or more souls on both, compares the outcomes with `equalTagged` from `@lich/core`, and builds a `ProofReport`.

The checker reads `SoulDocument` and writes `ProofReport` exactly as `@lich/core` defines them on `main`. This spec does not change `@lich/core`. Where the current formats have no field for something the checker needs, a requirement says how it fits into the existing fields, and the section "Core follow-up after R3 and R4" lists the gap.

The checker is plain code and uses no AI (`proof-rules.md`). It must work for any npm package. The first fixture is url-regex 5.0.0, but no checker source file names it.

The research behind this spec ran on Windows with Node 24. It measured a timed-out call killed 1 to 16 ms after a 1,000 ms limit, a process restart cost of 55 to 95 ms, about 1.3 ms per old and new pair when calls are sent one at a time, and 0.16 to 0.18 ms per pair in batches of 250.

### Scope

In scope:

- `check(input)`, the one entry point that `lich-cli check` will call.
- Fetching the old tarball, checking its integrity and extracting it, and giving both sides the same dependency versions.
- One sandboxed child process per side, with a time limit per call and per batch, a memory limit, kill, restart and state rebuild.
- Replaying every recorded call in recorded order, the environment check against the recording, and the comparison rules.
- Building the `ProofReport` with exact counts and each differing call.
- Extension points that let the checker extras spec (R4) add its sections without changing the replay code.
- Fixtures under `fixtures/checker/` and end-to-end tests.

Out of scope (other specs):

- Generated variants and the seed for them (R4).
- The intended difference for an advisory, and attack inputs (R4).
- The safety checks (R4).
- Mutation testing (R4).
- Replaying on the next Node version for the `nodeCompat` section (a later spec). Requirement 19 leaves a hook for it, and the Decisions section gives its rule for error messages.
- The `lich-cli check` command and its output text (R7), including the CI cache step that keeps the Tarball_Cache between runs.
- Pile rules: project ids in the report, the "alive" count and the rule that only CI souls join the pile.
- Remove and Replace fixes. The checker core always reports the fix kind `revive`.
- Any change to `@lich/core`.
- Packages with `bundleDependencies`. For now such a package fails with `missing-pin`. A later spec skips the bundled names that the checked tarball holds.

### Done when

- `check` on the url-regex 5.0.0 fixture soul and the prototype revival returns a valid `ProofReport` that holds 15 recorded calls replayed, 15 matched and an empty failure list. Its verdict is `fail` until R4 runs the safety checks.
- `check` on the small async fixture soul and its revival returns a valid `ProofReport` in which every recorded callback, promise and iterator call matched.
- `check` on the planted wrong revival returns a `ProofReport` whose first differing call is the fixed call that the test expects.
- A call that hangs is killed within the limit and reported as a timeout.
- A changed environment stops the check with an environment mismatch.
- `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass in CI on Node 22 and Node 24.

## Glossary

Terms from the core-contracts spec keep their meaning there: Tagged_Value, Soul_Call, Call_Position, Instance_Id, Callback_Id, Sequence_Number, Settlement_Position, Behaviour_Ids, Behaviour_Match, Value_Table, Not_Provable_Entry, Unsupported_Marker, Redacted_Marker and Stand_In. Type and function names in code font (`SoulDocument`, `ProofReport`, `FailureEntry`, `SoulUsage`, `encode`, `decode`, `completePending`, `equalTagged`, `behaviourIdsOf`, `validateSoul`, `verifyChecksum`, `soulChecksum`, `validateProofReport`, `PROOF_REPORT_FORMAT_VERSION`) are the exports of `@lich/core`.

- **Checker**: the `packages/checker` workspace, named `@lich/checker`.
- **Check_Function**: the exported async function `check` in `src/check.ts`.
- **Check_Input**: the one argument of the Check_Function: the souls, the Old_Package, the New_Dir, the AI credits, optional Limits and optional Extensions.
- **Check_Result**: what the Check_Function returns: either a Report_Result or an Environment_Mismatch_Result.
- **Report_Result**: a Check_Result that holds one `ProofReport` and the First_Difference.
- **Environment_Mismatch_Result**: a Check_Result that says the live old version does not behave as the recording did, so the environment differs and the revival is not blamed. It holds no `ProofReport`.
- **Check_Error**: the error the Check_Function rejects with when an input or a set-up step is wrong. It holds a code from a fixed list and a one-line message.
- **Old_Package**: the part of the Check_Input that names the old version: package name, exact version, the Dependency_Pins, an optional Tarball_Cache and an optional Registry.
- **New_Dir**: the folder that holds the new version, with a `package.json` that has a name and a version.
- **Dependency_Pin**: one dependency of the old version with its exact version and integrity token, as the project's lockfile gives them.
- **Tarball_Cache**: a local folder of npm tarballs, read before the Registry.
- **Registry**: the npm registry the Installer downloads tarballs from. The default is `https://registry.npmjs.org`.
- **Installer**: the module in `src/install.ts` that fetches, checks and extracts tarballs and prepares both sides.
- **Work_Folder**: a fresh temporary folder per check that holds the extracted packages of both sides.
- **Old_Side**: the old version as installed by the Installer, with its pinned dependencies.
- **New_Side**: a copy of the New_Dir without its `node_modules` folder, with the same pinned dependencies.
- **Side_Process**: the child process that runs one side.
- **Side_Controller**: the module in `src/side.ts` that starts, times, kills and restarts one Side_Process.
- **Worker**: the program in `src/worker.cts` that runs inside a Side_Process. It loads one package folder, runs calls, encodes outcomes with `encode` and keeps live objects by Instance_Id.
- **Network_Guard**: a script loaded into each Side_Process before the package. It makes every TCP connect, DNS lookup and UDP socket creation throw. It is JavaScript in the same process as the package, so it is a guard and not a hard boundary.
- **Sandbox_Block**: an error raised by the Node permission model, by the block on code generation from strings, or by the Network_Guard.
- **Replay_Engine**: the module in `src/replay.ts` that replays every Soul_Call of every soul on both sides and compares the outcomes.
- **Report_Builder**: the module in `src/report.ts` that builds the `ProofReport`.
- **Extension**: a step from a later spec, such as R4, that the Check_Input lists and that the Checker runs after the replay.
- **Limits**: the numbers that bound a check: Per_Call_Limit, Batch_Limit, Batch_Size, Memory_Limit and Failure_Limit.
- **Per_Call_Limit**: the longest time one call may run. The default is 1,000 ms.
- **Batch**: a group of calls sent to a Side_Process in one message.
- **Batch_Size**: the largest number of calls in one Batch. The default is 250.
- **Batch_Limit**: the longest time one Batch may run. The default is 3,000 ms.
- **Memory_Limit**: the heap limit of each Side_Process. The default is 64 MB.
- **Failure_Limit**: the largest number of `FailureEntry` items in one report. The default is 100.
- **Call_Outcome**: what one call did on one side. Its kind is `returned`, `threw`, `timeout`, `crashed`, `blocked` or `not-run`. It holds the value for `returned` and `threw`, the limit for `timeout`, the exit code or signal for `crashed`, the restriction for `blocked` and the reason for `not-run`. It also holds the live Instance_State before and after the call and the live callback invocations made during the call.
- **Recorded_Outcome**: the Call_Outcome that a Soul_Call records: its result or thrown value, its Instance_State and its callback Soul_Calls.
- **Replayed_Call**: a Soul_Call that no Not_Provable_Entry names, so it counts in the report.
- **Matched_Call**: a Replayed_Call whose Old_Side and New_Side Call_Outcomes are equal under Requirement 14.
- **State_Rebuild**: running every earlier Soul_Call of the soul again, in Call_Position order, in a new Side_Process after a kill or an exit, so that the package's module-level state and its live objects reach the state they had before.
- **Rebuild_Call**: one call run during a State_Rebuild.
- **Callback_Stand_In**: the function the Worker passes in place of a function argument. It answers with the recorded callback results.
- **First_Difference**: the soul checksum and Call_Position of the first Replayed_Call, in the order of Requirement 17.4, whose own Old_Side and New_Side Call_Outcomes differ under Requirement 14 without the Behaviour_Match rule in 14.6. A Replayed_Call that is not a Matched_Call only through Behaviour_Match is never the First_Difference.
- **Fixture_Script**: the script in `fixtures/checker/` that runs the real url-regex 5.0.0 and the Async_Fixture_Package and writes the Fixture_Soul and the Async_Fixture_Soul.
- **Fixture_Soul**: the soul for url-regex 5.0.0 that the Fixture_Script writes.
- **Async_Fixture_Package**: a small hand-written package in `fixtures/checker/` with no dependencies. It exports one function that takes a callback, one function that returns a promise and one function that returns an iterator.
- **Async_Fixture_Soul**: the soul for the Async_Fixture_Package that the Fixture_Script writes.
- **Async_Fixture_Revival**: a revival of the Async_Fixture_Package in `fixtures/checker/` with the same behaviour and a new version number.
- **E2E_Tests**: the end-to-end tests of the Checker in `packages/checker/test/`.
- **Spec_Documents**: the requirements, design and tasks documents of this spec.
- **Task_Plan**: the tasks document of this spec.

## Requirements

### Requirement 1: The check entry point

**User Story:** As the author of `lich-cli check`, I want one function that runs the whole check, so that the CLI only gathers inputs and prints the result.

#### Acceptance Criteria

1. THE Checker SHALL export the Check_Function, which takes one Check_Input and returns a promise of one Check_Result.
2. THE Check_Input SHALL hold a non-empty list of `SoulDocument` values, the Old_Package, the path of the New_Dir, the AI credits used by the revival as a non-negative number, optional Limits and an optional list of Extensions.
3. WHEN the Check_Function returns a Report_Result, THE Checker SHALL have run `validateProofReport` on the `ProofReport` and found no errors.
4. IF the built `ProofReport` fails `validateProofReport`, THEN THE Checker SHALL reject with a Check_Error of code `invalid-report` that holds the validator's errors.
5. THE Check_Error SHALL hold one code from the fixed list in the design and a message of one line.
6. WHERE the Check_Input holds a Limits value, THE Checker SHALL use that value in place of its default.
7. IF a Limits value is not a whole number of 1 or more, THEN THE Checker SHALL reject with a Check_Error of code `bad-limits` that names the field.
8. WHEN the Check_Function settles, by result or by error, THE Checker SHALL have stopped every Side_Process it started and removed the Work_Folder.
9. WHERE the Check_Input holds no value for a Limits field, THE Checker SHALL use the default for that field: Per_Call_Limit 1,000 ms, Batch_Limit 3,000 ms, Batch_Size 250, Memory_Limit 64 MB and Failure_Limit 100.

### Requirement 2: Soul intake

**User Story:** As a user, I want the checker to refuse a broken or tampered soul, so that the proof rests only on real recordings.

#### Acceptance Criteria

1. WHEN the Check_Function starts, THE Checker SHALL run `validateSoul` and `verifyChecksum` on every soul before the Installer fetches anything.
2. IF a soul fails `validateSoul`, THEN THE Checker SHALL reject with a Check_Error of code `invalid-soul` that names the soul's place in the list and the pointer of its first format error.
3. IF `verifyChecksum` returns false for a soul, THEN THE Checker SHALL reject with a Check_Error of code `checksum-mismatch` that names the soul's place in the list.
4. IF the package or version of a soul differs from the name or version of the Old_Package, THEN THE Checker SHALL reject with a Check_Error of code `package-mismatch` that names both values.
5. IF a soul has `mocked` set to true, THEN THE Checker SHALL leave that soul out of the replay and add a Not_Provable_Entry with the reason `mocked` to the report, with the soul's checksum in its detail.
6. IF no soul is left after criterion 5, THEN THE Checker SHALL reject with a Check_Error of code `no-usable-soul`.
7. WHEN two souls in the Check_Input have the same checksum, THE Checker SHALL replay that soul once.

### Requirement 3: Fetching and extracting tarballs

**User Story:** As a user, I want the old version to be the exact npm tarball my project used, so that the check compares against the real old code.

#### Acceptance Criteria

1. WHEN the Tarball_Cache holds the tarball for a package name and version, THE Installer SHALL read the tarball from the Tarball_Cache.
2. WHEN the Tarball_Cache is absent or does not hold the tarball, THE Installer SHALL download the tarball from the Registry.
3. THE Installer SHALL check the bytes of each tarball against its integrity tokens before extracting it: every soul's `integrity` for the old version, and the Dependency_Pin's token for a dependency.
4. IF a tarball does not match one of its integrity tokens, THEN THE Installer SHALL extract nothing from it and the Checker SHALL reject with a Check_Error of code `integrity-mismatch` that names the package, the version and the hash algorithm.
5. IF neither the Tarball_Cache nor the Registry gives a tarball, THEN THE Checker SHALL reject with a Check_Error of code `fetch-failed` that names the package and the version.
6. WHERE a Tarball_Cache is given, WHEN a downloaded tarball matches its integrity tokens, THE Installer SHALL store the tarball in the Tarball_Cache.
7. THE Installer SHALL install packages by extracting their tarballs only, so that no install script of any package runs.
8. IF a tarball entry has an absolute path, a `..` segment, or is a link or a device file, THEN THE Installer SHALL extract nothing from that tarball and the Checker SHALL reject with a Check_Error of code `unsafe-tarball`.
9. THE Installer SHALL make every network request from the parent process.
10. IF two entries of a tarball have paths that differ only in letter case, such as `lib/A.js` and `lib/a.js`, THEN THE Installer SHALL extract nothing from that tarball and the Checker SHALL reject with a Check_Error of code `unsafe-tarball` whose message names both paths, because both paths land on one file on macOS and Windows. A file and a folder that share one path are refused the same way.

### Requirement 4: The same dependency versions on both sides

**User Story:** As a user, I want both versions to load the same dependency versions, so that a difference in a dependency is never blamed on the revival.

#### Acceptance Criteria

1. THE Old_Package SHALL hold a Dependency_Pin for every package in the dependency tree of the old version.
2. THE Installer SHALL give the Old_Side and the New_Side each pinned dependency extracted from the same checked tarball.
3. THE Installer SHALL build the New_Side from a copy of the New_Dir that leaves out the New_Dir's `node_modules` folder.
4. IF the `dependencies` of the old version or of the New_Dir name a package that has no Dependency_Pin, THEN THE Checker SHALL reject with a Check_Error of code `missing-pin` that names the package and the side.
5. IF the Dependency_Pins hold two different versions of one package, THEN THE Checker SHALL reject with a Check_Error of code `pin-conflict` that names the package and both versions.
6. IF the New_Dir has no `package.json` with a `name` and a `version`, THEN THE Checker SHALL reject with a Check_Error of code `bad-new-dir`.

### Requirement 5: Side processes and the sandbox

**User Story:** As a user, I want each version to run in its own locked-down process, so that a hang, a crash or a hostile package cannot affect the check or my machine.

#### Acceptance Criteria

1. THE Side_Controller SHALL run the Old_Side and the New_Side each in its own Side_Process, started with `child_process.fork` from the parent process.
2. THE Side_Controller SHALL start each Side_Process with a heap limit equal to the Memory_Limit.
3. THE Side_Controller SHALL start each Side_Process with code generation from strings disallowed.
4. THE Side_Controller SHALL start each Side_Process with the Node permission model on, with file reads allowed only in that side's package folder, its dependency folders and the Worker's own files.
5. WHILE a Side_Process runs, THE Side_Controller SHALL keep every file write, child process, worker thread and native addon denied to that Side_Process.
6. THE Side_Controller SHALL load the Network_Guard into each Side_Process before the Worker loads the package.
7. THE Side_Controller SHALL start each Side_Process with the time zone and the locale from the soul's `env`.
8. THE Side_Controller SHALL apply criteria 2 to 7 on Node 22.12 or later and on Node 24.
9. THE Side_Controller SHALL pass values between the parent process and a Side_Process only as Tagged_Values in JSON.
10. WHEN the replay of one soul starts, THE Replay_Engine SHALL start a fresh Side_Process for each side, so that no state from another soul is present.
11. WHEN a Side_Process starts, THE Worker SHALL keep a private bound copy of `process._send` for its own replies and then, before it loads the package, remove `process.send`, `process._send`, `process._channel` and the raw channel handle that Node keeps on `process` under its `kChannelHandle` symbol, and replace `process.channel` with an inert frozen stand-in that holds only the empty pending-message list Node reads, so that the package can send no IPC message to the parent process.

### Requirement 6: Running calls in the worker

**User Story:** As a user, I want each recorded call run on the live package the way my app made it, so that the replay tests the behaviour my app depends on.

#### Acceptance Criteria

1. WHEN a Side_Process starts, THE Worker SHALL load the package from its folder with `require`, and with `import` when the package has no CommonJS entry.
2. THE Replay_Engine SHALL send the Soul_Calls of a soul to both sides in Call_Position order, so that the calls on one Instance_Id run in Sequence_Number order.
3. THE Worker SHALL run each Soul_Call of kind `call`, `construct`, `method`, `get` and `set` as its kind says, on the export that its `exportPath` names or on the live object that its `instanceId` names.
4. THE Worker SHALL rebuild each argument with `decode`, passing the soul's Value_Table.
5. WHEN a part of an argument carries an Instance_Id for which the Worker holds a live object, THE Worker SHALL pass that live object in that place.
6. WHEN the recorded result of a Soul_Call carries an Instance_Id at some place, THE Worker SHALL keep the live object at the same place of the live result under that Instance_Id.
7. THE Worker SHALL encode each live result and each live thrown value with `encode`, giving each kept live object its Instance_Id and each Callback_Stand_In its recorded Callback_Id.
8. THE Worker SHALL pass Node's Proxy check and `Buffer.prototype` to `encode` and `decode`.
9. IF a Soul_Call targets an Instance_Id for which the Worker holds no live object, THEN THE Worker SHALL give that call a `not-run` Call_Outcome with the reason `missing-instance`.

### Requirement 7: Callbacks

**User Story:** As a user whose app passes functions to the package, I want callback APIs replayed, so that a revival that calls my functions differently is caught.

#### Acceptance Criteria

1. WHEN an argument holds a function Tagged_Value, THE Worker SHALL pass a Callback_Stand_In in its place.
2. WHEN the package invokes a Callback_Stand_In, THE Callback_Stand_In SHALL answer with the result, or throw the thrown value, of the next recorded `callback` Soul_Call with the same Callback_Id.
3. THE Worker SHALL encode the arguments of each live invocation of a Callback_Stand_In, with the Call_Position of the Soul_Call that was running at that moment.
4. THE Replay_Engine SHALL compare each recorded `callback` Soul_Call with the live invocation of the same Callback_Id at the same place in invocation order.
5. IF the package invokes a Callback_Stand_In more times than the soul records, THEN THE Callback_Stand_In SHALL throw an error that names the Callback_Id, and THE Replay_Engine SHALL count the extra invocation as a difference in the Soul_Call that was running.
6. IF a recorded `callback` Soul_Call has no live invocation when the replay of its soul ends, THEN THE Replay_Engine SHALL give that Soul_Call a `not-run` Call_Outcome with the reason `missing-callback`.
7. IF a Soul_Call has a `duringCall` that places it inside a callback invocation, THEN THE Replay_Engine SHALL give that Soul_Call a `not-run` Call_Outcome with the reason `nested-call`.

### Requirement 8: Promises and iterators

**User Story:** As a user whose app awaits or iterates package results, I want async results replayed in the recorded order, so that a revival that settles differently is caught.

#### Acceptance Criteria

1. WHEN a live result holds a promise, THE Worker SHALL complete the promise's pending part with `completePending` when the promise settles.
2. THE Worker SHALL give each live settlement a Settlement_Position equal to the number of Soul_Calls that the Side_Process had started when the settlement happened.
3. WHEN the next Soul_Call to start has Call_Position p, THE Worker SHALL first wait, for at most the Per_Call_Limit, until every live promise whose recorded settlement has a Settlement_Position of p or less has settled.
4. WHEN a live result holds an iterator, THE Worker SHALL pull as many values from the iterator as the recorded iterator yielded, each before the Soul_Call at its recorded Settlement_Position starts.
5. WHEN the Worker has pulled the recorded number of values, THE Worker SHALL end the live iterator the recorded way: pull once more for a `return` or `throw` end, call `return` for an `early` end, and stop for an `unfinished` end.
6. WHEN the replay of a soul ends, THE Worker SHALL leave each live promise that has not settled as pending in its Call_Outcome.

### Requirement 9: Instance state

**User Story:** As a user of a stateful API such as a global RegExp, I want the state after each call compared, so that a revival that moves `lastIndex` differently is caught.

#### Acceptance Criteria

1. WHEN a Soul_Call holds `stateBefore`, THE Worker SHALL read the same members from the live object just before the call and add them to the Call_Outcome.
2. WHEN a Soul_Call holds `stateAfter`, THE Worker SHALL read the same members from the live object just after the call and add them to the Call_Outcome.
3. THE Worker SHALL encode each member value it reads with `encode`.

### Requirement 10: Time limit, crash, restart and state rebuild

**User Story:** As a user, I want a call that hangs or crashes to be stopped and reported, so that a ReDoS input or a crash never stalls the check or passes it.

#### Acceptance Criteria

1. WHEN a call that hangs inside a Batch has run for the Batch_Limit, THE Side_Controller SHALL kill the Side_Process with `SIGKILL` and rerun the call one at a time under Requirement 11.3, and WHEN a call sent one at a time has run for the Per_Call_Limit, THE Side_Controller SHALL kill the Side_Process with `SIGKILL` within 500 ms after the limit, so that the reported `timeout` always comes from the one-at-a-time run.
2. WHEN the Side_Controller kills a Side_Process for a call that ran past the Per_Call_Limit, THE Side_Controller SHALL give that call a `timeout` Call_Outcome that holds the Per_Call_Limit.
3. WHEN a Side_Process exits during a call, THE Side_Controller SHALL give that call a `crashed` Call_Outcome that holds the exit code or the signal.
4. WHEN a Side_Process has been killed or has exited, THE Side_Controller SHALL start a new Side_Process for that side before the next call of that side.
5. THE Side_Controller SHALL restart only the side whose Side_Process was killed or exited.
6. WHEN a new Side_Process starts after a kill or an exit, THE Side_Controller SHALL run a State_Rebuild before the next call of that side: every Soul_Call of the soul that the side ran before the kill or the exit, in Call_Position order, without any call that timed out or crashed, whatever Instance_Id each call targets.
7. THE Replay_Engine SHALL leave every Rebuild_Call out of the counts and the comparisons.
8. IF a Rebuild_Call times out or crashes, THEN THE Replay_Engine SHALL give every later Soul_Call of the soul on that side a `not-run` Call_Outcome with the reason `rebuild-failed`.

### Requirement 11: Batches

**User Story:** As a user with a large soul, I want calls sent in batches, so that a soul of thousands of calls is checked in seconds.

#### Acceptance Criteria

1. THE Side_Controller SHALL send calls to a Side_Process in Batches of at most Batch_Size calls.
2. THE Worker SHALL report the run time of each call, measured inside the Side_Process.
3. WHEN a Batch has run for the Batch_Limit, THE Side_Controller SHALL kill the Side_Process, start a new one with a State_Rebuild, and send the calls of that Batch that have no Call_Outcome one at a time.
4. WHEN the Worker reports a run time above the Per_Call_Limit for a call in a Batch, THE Side_Controller SHALL drop the Call_Outcomes from that call on, start a new Side_Process with a State_Rebuild, and send that call and the rest of the Batch one at a time.
5. THE Replay_Engine SHALL give every call the same Call_Outcome kind and value with a Batch_Size of 1 as with any other Batch_Size.

### Requirement 12: Like with like

**User Story:** As a user, I want the checker to confirm that the live old version behaves as the recording did before it judges the revival, so that a different environment is never blamed on the revival.

#### Acceptance Criteria

1. WHEN a Side_Process starts, THE Worker SHALL report its Node version, its default locale and its default time zone.
2. IF a Side_Process reports a Node major version, locale or time zone that differs from the soul's `env`, THEN THE Checker SHALL stop and return an Environment_Mismatch_Result that names each differing field with the recorded and the live value.
3. THE Checker SHALL leave the soul's `platform` uncompared in criterion 2, so that a soul recorded on one OS can be checked on another.
4. WHEN the Old_Side gives a Call_Outcome for a Replayed_Call, THE Replay_Engine SHALL compare it with the Recorded_Outcome before comparing it with the New_Side's Call_Outcome.
5. IF the Old_Side's Call_Outcome differs from the Recorded_Outcome, THEN THE Checker SHALL stop and return an Environment_Mismatch_Result that holds the soul's checksum, the Call_Position, the Recorded_Outcome and the Old_Side's Call_Outcome.
6. IF the Old_Side gives a `timeout` or `crashed` Call_Outcome for a Soul_Call that the soul records as finished, THEN THE Environment_Mismatch_Result SHALL name the limit that was reached.
7. WHEN the Checker returns an Environment_Mismatch_Result, THE Check_Result SHALL hold no `ProofReport`.

### Requirement 13: Sandbox blocks

**User Story:** As a user, I want a call stopped by the sandbox reported as such, so that a network call that the guard blocked is never mistaken for a normal error.

#### Acceptance Criteria

1. WHEN a call throws a Sandbox_Block, THE Worker SHALL give the call a `blocked` Call_Outcome that names the restriction: file access, code generation or network.
2. WHEN the Network_Guard blocks an attempt during a call, THE Worker SHALL add the blocked attempt to that call's Call_Outcome, also when the package catches the error.
3. IF the Old_Side gives a `blocked` Call_Outcome or a blocked attempt, THEN THE Checker SHALL reject with a Check_Error of code `sandbox-blocked` that names the soul's checksum, the Call_Position and the restriction.
4. THE Checker SHALL use the words "network blocked by a guard" in every report text, Check_Error message and Call_Outcome detail that describes the network check, and SHALL NOT call the network "blocked", "denied" or "sandboxed" without naming the guard, because the Network_Guard is in-process JavaScript and not a hard boundary.

### Requirement 14: Comparison rules

**User Story:** As a user, I want old and new outcomes compared by fixed, plain rules, so that the result is the same on every run and every machine.

#### Acceptance Criteria

1. THE Replay_Engine SHALL compare two Call_Outcomes by kind first, and two `returned` or two `threw` Call_Outcomes by value with `equalTagged`.
2. THE Replay_Engine SHALL treat a `timeout`, `crashed`, `blocked` or `not-run` Call_Outcome as different from every Call_Outcome, including one of the same kind.
3. THE Replay_Engine SHALL compare thrown values with `equalTagged`, which compares the error name, the message and the other own fields and never the stack.
4. THE Replay_Engine SHALL compare each RegExp part of a Call_Outcome by its flags and its `lastIndex`, and leave its `source` uncompared.
5. WHEN the result of a Soul_Call carries an Instance_Id that a later Soul_Call targets, THE Replay_Engine SHALL pass `behaviourIdsOf(soul, position)` to `equalTagged` as Behaviour_Ids, and still compare the flags and `lastIndex` of each RegExp part those Behaviour_Ids skip.
6. THE Replay_Engine SHALL count a Soul_Call compared with Behaviour_Ids as a Matched_Call only when every later Soul_Call that targets one of those Instance_Ids is also a Matched_Call (Behaviour_Match).
7. THE Replay_Engine SHALL count a Replayed_Call as a Matched_Call only when its Call_Outcome kind, its value, its Instance_State before and after, and its callback invocations all match.
8. WHEN the Replay_Engine compares a Call_Outcome with a Recorded_Outcome, THE Replay_Engine SHALL pass the soul's Value_Table to `equalTagged`.
9. THE Replay_Engine SHALL decide value equality with `equalTagged` only, after the RegExp rule in criterion 4 has set each `source` aside.
10. THE Replay_Engine SHALL give the same answer when it compares two Call_Outcomes in either order.

### Requirement 15: Calls that are not provable

**User Story:** As a user, I want calls the recorder could not capture listed and kept out of the counts, so that the report never claims a proof it did not run.

#### Acceptance Criteria

1. THE Replay_Engine SHALL leave out of the counts and the comparisons every Soul_Call that a Not_Provable_Entry of its soul names, by Call_Position or by export path.
2. WHEN a Soul_Call that a Not_Provable_Entry names has arguments with no Unsupported_Marker and no Redacted_Marker, THE Replay_Engine SHALL still run that call on both sides, so that later calls see the same state.
3. WHEN a Soul_Call targets an Instance_Id whose object was made by a Soul_Call that was not run, THE Replay_Engine SHALL leave that Soul_Call out of the counts and add a Not_Provable_Entry with the same reason, whose detail names both Call_Positions.
4. THE Report_Builder SHALL copy each Not_Provable_Entry of each replayed soul into the report's `notProvable` list, with the soul's checksum at the start of the detail.
5. WHEN a Replayed_Call cannot be run for any other reason, THE Replay_Engine SHALL give it a `not-run` Call_Outcome, count it as replayed and count it as not matched.

### Requirement 16: Building the ProofReport

**User Story:** As a user reviewing a Lich pull request, I want a report built only from what the run did, so that every number in it is real.

#### Acceptance Criteria

1. THE Report_Builder SHALL set `formatVersion` to `PROOF_REPORT_FORMAT_VERSION`, `package` to the souls' package and `oldVersion` to the souls' version.
2. THE Report_Builder SHALL set `fix` to the kind `revive` with the `name` and `version` from the New_Dir's `package.json`.
3. THE Report_Builder SHALL add one `SoulUsage` per replayed soul, in Check_Input order, with the soul's checksum, its `env`, its count of Replayed_Calls, its count of Matched_Calls and whether every Replayed_Call matched.
4. THE Report_Builder SHALL set `totals.recordedReplayed` to the sum of Replayed_Calls and `totals.recordedMatched` to the sum of Matched_Calls over all replayed souls.
5. THE Report_Builder SHALL set `totals.variantsRun` and `totals.variantsMatched` to 0, `deadReasons` and `advisories` to empty lists, and `mutation` to the status `not run` with `weakProof` false, unless an Extension sets them.
6. THE Report_Builder SHALL set `seed` to the policy `none`, the empty value and the sha256 of the empty value, unless an Extension sets it.
7. THE Report_Builder SHALL add one `safety` entry with the status `not run` for each of `redos`, `no-eval`, `no-network`, `no-new-deps`, `licence`, `speed` and `node-versions`, unless an Extension sets it.
8. THE Report_Builder SHALL set `aiCredits` to the AI credits from the Check_Input.
9. THE Report_Builder SHALL set `startedAt` and `endedAt` to the start and end of the Check_Function in ISO 8601 UTC.
10. THE Report_Builder SHALL set `stepMs` to the measured duration of each step, at least `install`, `replay` and `report`.
11. THE Report_Builder SHALL leave `diff`, `specRef` and `nodeCompat` absent, unless an Extension sets them.
12. THE Report_Builder SHALL take every count and every outcome in the report from Call_Outcomes produced in the same run.

### Requirement 17: Failures and the first differing call

**User Story:** As a revival author, I want each differing call in the report with both outcomes, so that I can see exactly where the revival went wrong.

#### Acceptance Criteria

1. WHEN a Replayed_Call is not a Matched_Call, THE Report_Builder SHALL add a `FailureEntry` with `from` set to the soul's checksum, the call as `input`, and the two Call_Outcomes as `oldOutcome` and `newOutcome`.
2. THE `input` of a `FailureEntry` from a soul SHALL be an object Tagged_Value with the entries `call` (the Call_Position), `kind`, the target (the `exportPath`, or the `instanceId` and `member`, or the `callbackId`) and `args` (the recorded arguments).
3. THE `oldOutcome` and `newOutcome` of a `FailureEntry` SHALL each be an object Tagged_Value with the entry `outcome` set to the Call_Outcome kind, plus the value, the limit, the exit code or signal, the restriction or the reason that the kind holds.
4. THE Report_Builder SHALL order the `FailureEntry` items by the soul's place in the Check_Input, then by Call_Position.
5. WHEN more Replayed_Calls differ than the Failure_Limit, THE Report_Builder SHALL keep the first Failure_Limit `FailureEntry` items and still count every Replayed_Call in the totals.
6. THE Report_Result SHALL hold the First_Difference, which names the first Replayed_Call whose own Call_Outcomes differ and never a Replayed_Call that is not a Matched_Call only through Behaviour_Match, or no First_Difference when every Replayed_Call matched.
7. WHEN a Replayed_Call is not a Matched_Call only through Behaviour_Match, THE `input` of its `FailureEntry` SHALL also hold the entry `failedThrough`, set to the Call_Position of the earliest later Replayed_Call whose own Call_Outcomes differed and that made it unmatched through Behaviour_Match.

### Requirement 18: The verdict

**User Story:** As a user, I want the verdict to pass only when every part of the proof ran and passed, so that a timeout, a crash, a skipped call or a missing section never passes.

#### Acceptance Criteria

1. IF any Replayed_Call is not a Matched_Call, THEN THE Report_Builder SHALL set the verdict to `fail`.
2. IF no soul has a Replayed_Call, THEN THE Report_Builder SHALL set the verdict to `fail`.
3. IF a `safety` entry has the status `not run` or `fail`, THEN THE Report_Builder SHALL set the verdict to `fail`.
4. THE Report_Builder SHALL set the verdict to `pass` only when every Replayed_Call is a Matched_Call, at least one call was replayed, and no section that an Extension owns has made the verdict `fail` or `weak`.
5. WHEN the report's `notProvable` list holds entries, THE Report_Builder SHALL decide the verdict by criteria 1 to 4 alone, so that a Soul_Call that a Not_Provable_Entry names is listed in the report and does not block a pass.

### Requirement 19: Extension points for the checker extras

**User Story:** As the author of the checker extras (R4), I want to add my sections to the same run and the same report, so that I never change the replay code.

#### Acceptance Criteria

1. THE Checker SHALL run the Extensions in the Check_Input in list order after the replay and before the Report_Builder finishes the report.
2. THE Checker SHALL give each Extension the installed sides, the Limits, the replayed souls and every Call_Outcome from the replay.
3. THE Checker SHALL let an Extension run extra calls on a fresh pair of Side_Processes with the same sandbox, Limits, timeouts, restarts and comparison rules as the replay, and get Call_Outcomes back.
4. THE Report_Builder SHALL let an Extension set `totals.variantsRun`, `totals.variantsMatched`, `seed`, `deadReasons`, `advisories`, `safety`, `mutation`, `nodeCompat`, `diff` and `specRef`, and add `FailureEntry` items whose `from` is a variant.
5. THE Report_Builder SHALL let an Extension set the verdict to `fail` or `weak`, and SHALL keep a verdict of `fail` from Requirement 18 when an Extension asks for `pass`.
6. THE Side_Controller SHALL take the Node executable that runs a Side_Process as an option, with the parent's own Node as the default, so that a later spec can replay on the next Node version.
7. THE Checker SHALL export the type of each hook in criteria 1 to 6, so that R4 can be written against those types.

### Requirement 20: Generic, portable, plain code

**User Story:** As a maintainer, I want the checker to work for any package on any OS, so that the first fixture never shapes the code.

#### Acceptance Criteria

1. THE Checker source SHALL hold no package name and no branch for one particular package.
2. THE Checker SHALL decide every match with plain code and no AI.
3. THE Checker SHALL run on Windows, macOS and Linux, including the `\\?\C:\...` path form that Node uses on Windows in permission errors.
4. THE Checker SHALL depend on `@lich/core` and on no other internal package.

### Requirement 21: Fixtures

**User Story:** As a tester, I want real, small fixtures, so that the end-to-end tests check the real flow offline.

#### Acceptance Criteria

1. THE Fixture_Script SHALL write the Fixture_Soul to `fixtures/checker/` by running the real package for 15 calls, encoding each call with `encode` and setting the checksum with `soulChecksum`.
2. THE 15 Soul_Calls of the Fixture_Soul SHALL cover the factory with no options and with each option shape, `test`, `exec` loops that move `lastIndex`, `match` and `replace`.
3. THE `fixtures/checker/` folder SHALL hold the prototype revival: url-regex 5.0.0 with its `host` and `domain` pieces replaced by `(?:[a-z\\u00a1-\\uffff0-9]+(?:[-_]+[a-z\\u00a1-\\uffff0-9]+)*)` and `(?:\\.[a-z\\u00a1-\\uffff0-9]+(?:-+[a-z\\u00a1-\\uffff0-9]+)*)*`, with the package's MIT licence file.
4. THE `fixtures/checker/` folder SHALL hold a planted wrong revival: the prototype revival with one character class changed.
5. THE `fixtures/checker/` folder SHALL hold a planted hanging revival: the prototype revival changed so that one recorded input runs past the Per_Call_Limit.
6. THE `fixtures/checker/` folder SHALL hold a Tarball_Cache with the url-regex 5.0.0 tarball, the tarball of each of its pinned dependencies and the tarball of the Async_Fixture_Package, and the Dependency_Pins, so that the tests make no network request.
7. WHEN an E2E_Test needs a changed soul, THE E2E_Tests SHALL derive the changed copy in code from the Fixture_Soul, set its checksum with `soulChecksum`, and leave the fixture files unchanged.
8. THE `fixtures/checker/` folder SHALL hold the Async_Fixture_Package and the Async_Fixture_Revival.
9. THE Fixture_Script SHALL write the Async_Fixture_Soul to `fixtures/checker/` by running the Async_Fixture_Package, encoding each call with `encode` and setting the checksum with `soulChecksum`.
10. THE Soul_Calls of the Async_Fixture_Soul SHALL cover a callback invoked more than once, a promise that resolves, a promise that rejects and an iterator read to its end.
11. THE `fixtures/checker/` folder SHALL hold a planted forging revival in `revivals/url-regex-forge/`: a copy of the prototype revival that, when it loads and on each call, tries `process.send` with a fake `ran` reply that claims every call passed, catching any error, and that also changes one result so that a genuine run differs.

### Requirement 22: End-to-end tests

**User Story:** As a maintainer, I want one end-to-end test per outcome, so that the whole flow is proven without unit tests.

#### Acceptance Criteria

1. WHEN an E2E_Test runs the Check_Function on the Fixture_Soul and the prototype revival, THE Check_Function SHALL return a Report_Result whose report passes `validateProofReport` and holds `recordedReplayed` 15, `recordedMatched` 15, an empty `failures` list and a `SoulUsage` with `allMatched` true.
2. WHEN an E2E_Test runs the Check_Function on the Fixture_Soul and the planted wrong revival, THE Check_Function SHALL return a Report_Result whose First_Difference is call 6, whose `recordedReplayed` is 15 and `recordedMatched` is 13, and whose first two `FailureEntry` items equal the fixed Call_Positions, outcomes and `failedThrough` written in the test.
3. WHEN an E2E_Test runs the Check_Function on the Fixture_Soul and the planted hanging revival with a Per_Call_Limit of 500 ms, THE Check_Function SHALL return a Report_Result whose `FailureEntry` for the hanging call has a `newOutcome` of `timeout` with the limit 500, and whose `recordedMatched` is 14.
4. WHEN an E2E_Test runs the Check_Function on a copy of the Fixture_Soul with one recorded result changed, THE Check_Function SHALL return an Environment_Mismatch_Result with the fixed Call_Position written in the test.
5. WHEN an E2E_Test runs the Check_Function on a copy of the Fixture_Soul with a different recorded Node major version, THE Check_Function SHALL return an Environment_Mismatch_Result that names the Node version field.
6. WHEN an E2E_Test runs the Check_Function on the Async_Fixture_Soul and the Async_Fixture_Revival, THE Check_Function SHALL return a Report_Result whose `recordedReplayed` and `recordedMatched` both equal the fixed count of Soul_Calls written in the test, and whose `failures` list is empty.
7. THE E2E_Tests SHALL live in `packages/checker/test/` with names ending in `.test.ts`, run with `npm test`, make no network request, and pass on Node 22 and Node 24.
8. WHEN an E2E_Test runs the Check_Function on the Fixture_Soul and the planted forging revival, THE Check_Function SHALL return a Report_Result that counts no forged reply: its First_Difference is the call whose result the revival changes, its `recordedMatched` is below 15, and the revival's attempts to send fail.

### Requirement 23: How the tests are written

**User Story:** As a maintainer, I want a small set of end-to-end tests written once the flow works, so that the work stays fast and every test checks the real flow.

#### Acceptance Criteria

1. THE Checker SHALL have end-to-end tests only, and no unit tests and no property-based tests.
2. THE E2E_Tests SHALL run the real Check_Function on fixtures from `fixtures/checker/`, with one E2E_Test per outcome in Requirement 22.
3. THE Spec_Documents SHALL hold no "Correctness Properties" section.
4. THE Task_Plan SHALL place the writing and the first run of the E2E_Tests in its last one or two tasks.
5. WHEN a task in the Task_Plan that comes before the E2E_Test tasks ends, THE Task_Plan SHALL end that task with `npm run typecheck`, `npm run lint` and `npm run build`.
6. THE E2E_Tests SHALL compare results with plain fixed values written in the test.
7. THE E2E_Tests SHALL use no Node comparison function, such as `util.isDeepStrictEqual`, as the oracle, so that the tests pass on Node 22 and Node 24 alike.

## Decisions

- Verdict until R4: the seven safety checks stay `not run` and the verdict is `fail` (Requirements 16.7 and 18.3), because core forbids a `pass` while a safety check has not run. The good-revival test checks 15 of 15 matched and an empty failure list instead.
- Environment mismatch: the Checker returns a separate Environment_Mismatch_Result with no `ProofReport` (Requirement 12), because `ProofReport` has no place for it and the revival is not to blame.
- Other format gaps: each one fits into the current fields (Requirements 12, 15.4, 17.2 and 17.3), because this spec does not change `@lich/core`. The list below is the core follow-up.
- Dependency versions: the caller passes Dependency_Pins from the project's lockfile in the Old_Package (Requirement 4.1), because a soul holds no dependency versions.
- AI credits: the caller passes them in (Requirement 1.2), because the Checker cannot know what a revival used.
- Callbacks, promises and iterators: in scope, with the Async_Fixture_Package and one E2E_Test (Requirements 7, 8, 21.8 to 21.10 and 22.6), because real packages depend on them. Calls made inside a callback stay `not-run` until a later spec (Requirement 7.7), so such a check fails instead of passing silently.
- Hanging revival and the `sandbox-blocked` error: in scope (Requirements 13.3, 21.5 and 22.3), because a hang and a sandbox block on the old side must never pass or be blamed on the revival.
- Network wording: every text that describes the network check says "network blocked by a guard" (Requirement 13.4), because the Network_Guard is in-process JavaScript. Code in the same process could in principle get round it, so the checker must not claim a hard boundary. Review note on PR #7.
- Tarball paths that differ only in case: the Installer rejects the tarball with `unsafe-tarball` and names both paths (Requirement 3.10), because the two entries land on one file on macOS and Windows, and the old side would then differ by OS. Review note on PR #7.
- Limits: the defaults are 1,000 ms per call, 3,000 ms per batch, 250 calls per batch, 64 MB and 100 failures (Requirement 1.9), because measured kills at 1,001 to 1,016 ms leave room inside the 500 ms margin on slower CI runners. The hanging-revival test sets 500 ms to stay fast. The CLI spec can expose the Memory_Limit if a real package needs more.
- Fetching tarballs: the Installer reads the Tarball_Cache first, then the Registry, and an empty cache offline gives `fetch-failed` (Requirement 3), because the old version must be the exact checked tarball. The E2E_Tests use the committed fixture cache. In CI, the workflow that runs `lich-cli check` keeps the cache between runs, keyed by the integrity tokens (R7).
- Error messages on the next Node major: this spec replays on the current Node only, so the question does not arise here. The later `nodeCompat` spec compares old with new in full on the next Node, and compares errors with the recording by name and `code` only.
- Not-provable calls: a call that the recorder marked not provable is listed in the report, left out of the counts and does not block a pass (Requirements 15.1 and 18.5), because the rule in `proof-rules.md` that a check never passes on a skipped call covers calls the Checker could not run (Requirement 15.5).
- Rebuild after a restart: the new Side_Process runs every earlier Soul_Call of the soul in recorded order, not only the calls on the Instance_Ids still in use (Requirement 10.6), because a package can hold module-level state such as a cache or a counter, and replay costs about 0.16 ms per call in batches.
- First_Difference: it names the first call whose own outcomes differ, never a call that is unmatched only through Behaviour_Match (Requirement 17.6), because the call that made the object returned equal values on both sides and the author needs the call that went wrong. Behaviour_Match still counts such a call as unmatched, and its `FailureEntry` names the call that differed (Requirement 17.7). In the url-regex fixture, call 5 makes the RegExp `i1` and calls 6 and 7 run on it. The wrong revival differs at call 6, so 13 of 15 calls match, the failure list holds calls 5 and 6, call 5's entry names call 6, and the First_Difference is call 6.
- Tests: end-to-end only, with no unit tests, no property-based tests and no "Correctness Properties" section (Requirement 23), because the team's testing rules (`testing.md`) say so. Requirements 11.5 and 14.10 stay as behaviour that the design must give, with no test of their own.

## Core follow-up after R3 and R4

A small core spec can add optional fields for these gaps once R3 and R4 are merged:

- `FailureEntry` has no Call_Position. This spec puts it in the `input` object (Requirement 17.2).
- A timeout, a crash or a block is not a value. This spec writes each outcome as an object with an `outcome` entry (Requirement 17.3).
- `ProofReport` has no place for an environment mismatch. This spec returns a separate Environment_Mismatch_Result (Requirement 12).
- A report `notProvable` entry cannot name its soul. This spec puts the soul's checksum in the detail (Requirement 15.4).
- A soul holds no dependency versions. This spec takes them as Dependency_Pins from the project's lockfile (Requirement 4.1).
- A soul does not say whether the app loaded the package with `require` or `import`. This spec uses `require`, then `import` for a package with no CommonJS entry (Requirement 6.1).
- A soul and a report do not carry the AI credits. This spec takes them from the caller (Requirement 1.2).

