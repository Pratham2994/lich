# Bugfix Requirements Document

## Introduction

The advisory attack step (`packages/checker/src/attack.ts`) fails a good revival when the soul holds calls that take a callback. `buildAttackSoul` copies every soul call that has a string argument and swaps in the pumped input. That includes a call with a function argument (`Symbol.replace` with a callback) and the `callback` records that belong to it.

**Reproduction.** A soul recorded with the built `lich-cli record url-regex` from a copy of `fixtures/recorder/cjs node-test é` holds 10 calls. Call 7 is `Symbol.replace(string, function)`. Calls 8 and 9 are `callback` records with `duringCall: 7`. Running `lich-cli check url-regex --new fixtures/checker/revivals/url-regex-good` with that soul, the pins, the attack file and a Next_Node of the other major version gives "10 of 10 calls match. Verdict: fail" and "attack input 1 (1808 chars): old 1000 ms, new 1000 ms".

**Root cause.** The calls are not slow. They never run. In `replay.ts`, `buildPlan` sends neither a `callback` call nor a call that has `duringCall`. It plans both as `nested` and reports them as `not-run`. The copies of calls 8 and 9 keep their `callback` kind and their `duringCall: 7`, so they are never sent. The copy of call 7 is sent, but its function argument is a stand-in that only knows the two recorded answers, so a pumped string cannot be replayed faithfully against it. `durationOf` in `attack.ts` turns every `not-run` outcome into the full limit (1,000 ms) with `timedOut: true`, so those copies read as a time-out on both sides. `growthOf` then returns "exponential" and the advisory fails. A recorded callback call does not fit a different input, and the checker has no path that runs it.

**Evidence.** After removing the callback copies (the fix applied locally), the same run gives "10 of 10 calls match. Verdict: pass", with the new side at 0.03 ms. The checker's own soul `url-regex@5.0.0.node<NN>.json` has no `function` argument and no `callback` record, which is why the earlier tests missed this.

**Open finding for the test.** With the recorded soul, `url-regex-old` also passes the advisory: its slowest Attack_Call takes 17.7 ms and grows only polynomially. The recorded soul has no `exec` call, and the old pattern does not hang on the `test` and `Symbol.match` calls that remain. With the checker's own soul, `url-regex-old` hangs at 1,000 ms. See Decisions.

**Decisions**

- Copy a call only if it is not a `callback` call, has no `duringCall`, has no function in its arguments and has no recorded `callback` call during it. Why: its outcome then depends on the pumped string alone, which is what the advisory measures.
- Change `packages/checker` only. Why: the replay is right to refuse callback calls, and `core` formats stay as they are.
- Keep the rule that with no Attack_Call left the advisory does not pass. Why: nothing was shown safe.
- The end-to-end case asserts that the good revival passes with a new-side time under 100 ms. For `url-regex-old` it asserts that the advisory does not report a time-out of the callback copies, not that it fails. Why: on this soul the old code is not exponential on the remaining calls, so "fails" would be false. This needs the team's confirmation before the test is written.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the soul holds a call with a function argument and its pumped copy is sent THEN the system counts the copy's outcome as a time-out at the call limit on both sides.

1.2 WHEN the soul holds `callback` records, or any call with `duringCall`, THEN the system copies them as Attack_Calls, never sends them, and counts each as a time-out at the call limit on both sides.

1.3 WHEN any copy counts as a time-out on the new side THEN the system classifies the growth as exponential and fails the advisory for a revival that handles the attack input safely.

### Expected Behavior (Correct)

2.1 WHEN the soul holds a call with a function argument THEN the system SHALL NOT copy it as an Attack_Call.

2.2 WHEN the soul holds a `callback` call, a call with `duringCall`, or a call that has recorded `callback` calls during it THEN the system SHALL NOT copy it as an Attack_Call.

2.3 WHEN the only calls that time out are copies the replay never ran THEN the system SHALL NOT fail the advisory because of them, so a good revival passes with the time of the remaining Attack_Calls.

2.4 WHEN no Attack_Call is left after the filter THEN the system SHALL NOT pass the advisory, because nothing was shown to be safe.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a soul call has a string argument and no callback THEN the system SHALL CONTINUE TO copy it as an Attack_Call with the pumped input and measure it on both sides.

3.2 WHEN the new side hangs or grows exponentially on an Attack_Call THEN the system SHALL CONTINUE TO fail the advisory.

3.3 WHEN the checker replays the real soul calls, including calls with callbacks THEN the system SHALL CONTINUE TO replay them exactly as before.

3.4 WHEN the report is built THEN the system SHALL CONTINUE TO apply the verdict rule in `report.ts`, the other safety checks and the growth classes unchanged.

3.5 WHEN the checker's own fixture souls are checked THEN the system SHALL CONTINUE TO give the same results as before, including 15 of 15 calls for the good revival.
