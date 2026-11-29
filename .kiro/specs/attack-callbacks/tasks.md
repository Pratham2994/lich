# Implementation Plan

- [ ] 1. Skip unsafe calls in `buildAttackSoul`
  - Files owned: `packages/checker/src/attack.ts` only. Do not touch `replay.ts`, `report.ts`, `growthOf`, `durationOf`, `sideResult` or `packages/core`.
  - Add a helper `isReplayableWithPumpedInput` that returns false when the call is a `callback` call, has `duringCall`, has a function argument, or has a recorded `callback` call during it.
  - Function argument: `arg.t === "function"`, or a `tableRef` whose `valueTable` entry has `t === "function"`. Use the same `Object.hasOwn` guard as `firstStringArg`.
  - During-call lookup: build one `Set` of the `duringCall` values of all `callback` calls per soul. Test each call's index in `original.calls` against it.
  - In `buildAttackSoul`, skip a call when the helper returns false, before the copy is made. `count` and `firstAttack` keep coming from the filtered `copies`, so the rule "no Attack_Call means no pass" in `runInput` stays as it is.
  - A plain `test(string)` call is still copied with the pumped input and measured on both sides. A new side that hangs or grows exponentially on a copy still fails the advisory.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Bug_Condition: isBugCondition(call, soul) from design_
  - _Expected_Behavior: no call that satisfies isBugCondition is copied; the advisory reflects only calls that ran_
  - _Preservation: plain string calls, the verdict rule, growth classes and replay of real soul calls unchanged_
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4_

- [ ] 2. Milestone: end-to-end test for the attack callbacks fix
  - Files owned: `packages/cli/test/check.test.ts` (extend the existing end-to-end test, in the style of that file). Reuse `packages/cli/test/prepare.ts` and `packages/cli/test/build-cli.ts` as they are; do not edit them. Do not edit souls, fixtures, the checker or its tests to make this pass.
  - Record: run the built `lich-cli record url-regex` on a temporary copy of `fixtures/recorder/cjs node-test é`, as `prepare.ts` does. Expect a soul of 10 calls. Call 7 is `Symbol.replace(string, function)` and calls 8 and 9 are `callback` records with `duringCall: 7`.
  - Check, run twice: `lich-cli check url-regex` with that soul, the pins, the attack file and a Next_Node of the other major version (22 or 24, whichever is not the current one).
  - Case 1, `--new fixtures/checker/revivals/url-regex-good`: assert the advisory passes, the verdict is pass, the output contains "10 of 10 calls match", and the slowest new-side attack time is under 100 ms (recorded value 0.03 ms).
  - Case 2, `--new fixtures/checker/revivals/url-regex-old`: assert only that no attack timing line shows 1000 ms on either side (no "old 1000 ms" and no "new 1000 ms"). Do not assert that the advisory fails: with this soul the old pattern takes 17.7 ms and is polynomial on the calls that remain. The team must confirm this before the test is written.
  - Expected values are fixed values. Do not use Node's own comparison functions as the oracle. The test must pass on Node 22 and Node 24.
  - No unit tests and no property-based tests. Keep it to the one extended end-to-end test.
  - Run the checker's existing end-to-end cases with `npm test` and confirm they give the same results, including "15 of 15" calls for the good revival on the checker's own soul. Then run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.5_
