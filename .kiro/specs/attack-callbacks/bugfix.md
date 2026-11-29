# Bugfix Requirements Document

## Introduction

The advisory attack step (`packages/checker/src/attack.ts`) fails a good revival when the soul holds calls that take a callback. `buildAttackSoul` copies every soul call that has a string argument and swaps in the pumped input. That includes a call with a function argument (`Symbol.replace` with a callback) and the `callback` records that belong to it.

**Reproduction.** A soul recorded with the built `lich-cli record url-regex` from a copy of `fixtures/recorder/cjs node-test é` holds 10 calls. Call 7 is `Symbol.replace(string, function)`. Calls 8 and 9 are `callback` records with `duringCall: 7`. Running `lich-cli check url-regex --new fixtures/checker/revivals/url-regex-good` with that soul, the pins, the attack file and a Next_Node of the other major version gives "10 of 10 calls match. Verdict: fail" and "attack input 1 (1808 chars): old 1000 ms, new 1000 ms".

**Root cause.** The calls are not slow. They never run. In `replay.ts`, `buildPlan` sends neither a `callback` call nor a call that has `duringCall`. It plans both as `nested` and reports them as `not-run`. The copies of calls 8 and 9 keep their `callback` kind and their `duringCall: 7`, so they are never sent. The copy of call 7 is sent, but its function argument is a stand-in that only knows the two recorded answers, so a pumped string cannot be replayed faithfully against it. `durationOf` in `attack.ts` turns every `not-run` outcome into the full limit (1,000 ms) with `timedOut: true`, so those copies read as a time-out on both sides. `growthOf` then returns "exponential" and the advisory fails.

**Evidence.** After removing the callback copies (task 1, applied locally), the same run gives "10 of 10 calls match. Verdict: pass", with the new side at 0.03 ms. The checker's own soul `url-regex@5.0.0.node<NN>.json` has no `function` argument and no `callback` record, which is why the earlier tests missed this.

**Finding from task 2 (stop rule hit).** With task 1 in place, the end-to-end run on the recorded soul gives verdict `pass` for `url-regex-old` too. The advisory's old side takes 21.5 ms and grows only polynomially. The `redos` entry reads "6 expressions checked, 2 flagged, none hung". The recorded soul has no `exec` call that drives the old pattern into its slow case, and the old pattern does not hang on the `test` and `Symbol.match` calls that remain. So the unchanged dead code would pass a user's CI. With the checker's own soul, `url-regex-old` still hangs at 1,000 ms. A second gap: task 1 looks for a function only in a top-level argument, so a callback inside an object or array argument is still copied.

**Finding after tasks 2 to 4 (stop rule hit again).** With the direct regex runs in place, `url-regex-old` still passes on the recorded soul: the old side takes 18.8 ms and grows polynomially. The team ran old `url-regex` 5.0.0 by hand on the attack input. `urlRegex()` takes 13 ms, `urlRegex({exact: true})` 3 ms and `urlRegex({strict: false})` 2,364 ms. Only the non-strict pattern is slow, and the recorded project never builds it. So no check that uses only the soul's calls and the regexes they build can show the old code unsafe. The attack file must be able to say how to build the vulnerable value.

**Decisions**

- Copy a call only if it is not a `callback` call, has no `duringCall`, has no function anywhere in its arguments and has no recorded `callback` call during it. "Anywhere" covers objects, arrays and chained tableRefs, with a guard against cycles. Why: the copy's outcome then depends on the pumped string alone.
- Task 1 stays ticked, because it did what it said (top-level function arguments). The nested search is a new task. Why: the completed task stays honest.
- The advisory also attacks regexes directly. It takes the regexes each side built during the replay, collected separately for old and new by the same RegExp collector `redos` uses. It runs each one on the pumped attack input at the same three lengths and time limit, on both sides. The run is the most demanding call: a full `exec` loop over every match for a `g` or `y` regex, one `exec` otherwise, with `lastIndex` reset to 0 before each run. Why: a soul may never call the pattern the way an attacker would.
- Tasks 2 to 4 stay ticked. They did what they said, and the finding above needs a new input, not a change to them.
- The attack file gains a second form for an advisory, beside the current list of input strings: `{ "inputs": [ ... ], "entries": [ { "args": [ ... ] } ] }`. Each `args` holds plain JSON values. An entry means: call the package's main export with these arguments on that side, then attack the value it returns. A RegExp gets the same `exec` run as a direct regex run. A function is called with the pumped input. The list form keeps working exactly as now. Why: only the attack file's author knows which option builds the vulnerable value, and the change stays backward compatible.
- `AttackMap` is a checker type (`packages/checker/src/safety/types.ts`) and `readAttacks` is in `packages/cli/src/check-inputs.ts`, so the new form needs no `@lich/core` change. `readAttacks` checks the shape of the object form at the trust boundary.
- Each entry runs on each side in its own child process with that side's package, at the same three lengths, the same time limit and a 64 MB memory cap. Entry runs count as Attack_Calls under the same growth and safety rules as soul copies and direct regex runs.
- The advisory passes only when the new side is safe on every Attack_Call of every kind. The report's attack timing gives each side's slowest time over all kinds, so the "old ... ms, new ... ms" line shows the slowest of all.
- With no Attack_Call left, of any kind, the advisory does not pass. Why: nothing was shown safe.
- `fixtures/checker/attacks/url-regex@5.0.0.json` changes to the object form, with the same input and one entry `{ "args": [ { "strict": false } ] }`. This is an explicit team instruction. It is an attack input file, not a soul or a recording, and every test that reads it must still pass unchanged.
- Changes go in `packages/checker`, `packages/cli/src/check-inputs.ts` and that fixture. No `@lich/core` format change. If one turns out to be needed, the implementer stops and reports back.
- The end-to-end case on the recorded soul uses the new attack file. It asserts that the good revival passes with a new-side time under 100 ms, verdict `pass` and "10 of 10 calls match", and that `url-regex-old` ends with verdict `fail` with the advisory failing on the entry (old side timed out or exponential). If `url-regex-old` still ends with `pass`, the implementer stops and reports back.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the soul holds a call with a function argument and its pumped copy is sent THEN the system counts the copy's outcome as a time-out at the call limit on both sides.

1.2 WHEN the soul holds `callback` records, or any call with `duringCall`, THEN the system copies them as Attack_Calls, never sends them, and counts each as a time-out at the call limit on both sides.

1.3 WHEN any copy counts as a time-out on the new side THEN the system classifies the growth as exponential and fails the advisory for a revival that handles the attack input safely.

1.4 WHEN a function sits inside an object or array argument, directly or through one or more tableRefs, THEN the system still copies the call as an Attack_Call.

1.5 WHEN no soul call drives the old pattern into its slow case THEN the system passes the advisory for the unchanged dead package, because it only attacks through soul copies.

1.6 WHEN the vulnerable value is built only by an option the project never passes, such as `urlRegex({strict: false})` THEN the system passes the advisory for the unchanged dead package, because neither the soul copies nor the regexes the replay builds reach that value.

### Expected Behavior (Correct)

2.1 WHEN the soul holds a call with a function anywhere in its arguments, including inside objects and arrays and through chained tableRefs, THEN the system SHALL NOT copy it as an Attack_Call.

2.2 WHEN the soul holds a `callback` call, a call with `duringCall`, or a call that has recorded `callback` calls during it THEN the system SHALL NOT copy it as an Attack_Call.

2.3 WHEN the only calls that time out are copies the replay never ran THEN the system SHALL NOT fail the advisory because of them.

2.4 WHEN no Attack_Call is left, from soul copies, direct regex runs or entry runs, THEN the system SHALL NOT pass the advisory.

2.5 WHEN the advisory runs THEN the system SHALL run every regex each side built during the replay on the pumped attack input at the same three lengths and the same time limit, using the full `exec` loop for a `g` or `y` regex and one `exec` otherwise, with `lastIndex` reset before each run.

2.6 WHEN a direct regex run or an entry run on the new side times out, fails to finish or grows exponentially THEN the system SHALL fail the advisory, as it does for a soul copy.

2.7 WHEN the advisory reports its attack timing THEN the system SHALL give each side's slowest time over the soul copies, the direct regex runs and the entry runs.

2.8 WHEN an advisory in the attack file has the object form with entries THEN the system SHALL, for each entry and each side, call that side's main export with the entry's arguments in a child process and attack the returned value on the pumped input at the three lengths: a RegExp with the same `exec` run as 2.5, a function by calling it with the pumped input.

2.9 WHEN the attack file has an advisory value that is neither a list of strings nor an object with an `inputs` list of strings and an `entries` list of `{ args: [...] }` objects THEN the system SHALL reject the file as a usage error before the check starts.

2.10 WHEN an entry's call throws, or returns something that is neither a RegExp nor a function, on a side THEN the system SHALL count that side's entry run as not finished at all three lengths.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a soul call has a string argument and no function anywhere in its arguments THEN the system SHALL CONTINUE TO copy it as an Attack_Call with the pumped input and measure it on both sides.

3.2 WHEN the new side hangs or grows exponentially on an Attack_Call THEN the system SHALL CONTINUE TO fail the advisory.

3.3 WHEN the checker replays the real soul calls, including calls with callbacks THEN the system SHALL CONTINUE TO replay them exactly as before.

3.4 WHEN the report is built THEN the system SHALL CONTINUE TO apply the verdict rule in `report.ts`, the other safety checks, the `redos` check and the growth classes unchanged.

3.5 WHEN the checker's own fixture souls are checked with the changed attack file THEN the system SHALL CONTINUE TO give the same results as before, including 15 of 15 calls for the good revival and a failing verdict for `url-regex-old`.

3.6 WHEN an advisory in the attack file is a list of input strings THEN the system SHALL CONTINUE TO read it and run it exactly as now, with no entry runs.
