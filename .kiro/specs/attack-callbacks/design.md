# Attack Callbacks Bugfix Design

## Overview

The advisory attack step copies soul calls that take a callback, and the replay never runs those copies. Each unrun copy is read as a time-out on both sides, so a good revival fails the advisory. The fix is to copy only calls whose outcome depends on the pumped string alone. It changes `buildAttackSoul` in `packages/checker/src/attack.ts` and nothing else.

## Glossary

- **Bug_Condition (C)**: a soul call that `buildAttackSoul` copies even though the replay cannot run its copy.
- **Property (P)**: no such call is copied, and the advisory result reflects only the calls that ran.
- **Preservation**: copies of plain string calls, the verdict rule, the growth classes and the replay of real soul calls stay as they are.
- **Attack_Call**: a copy of a soul call with its first string argument replaced by the pumped input.
- **buildAttackSoul**: the function in `packages/checker/src/attack.ts` that appends the Attack_Calls to a soul.
- **buildPlan**: the function in `packages/checker/src/replay.ts` that plans each call. It marks `callback` calls and calls with `duringCall` as `nested` and reports them `not-run`.
- **durationOf**: the function in `attack.ts` that turns a `not-run` outcome into the full limit (1,000 ms) with `timedOut: true`.

## Bug Details

### Bug Condition

`buildAttackSoul` copies every call that has a string argument. A call is unsafe to copy if it is a `callback` call, has `duringCall`, has a function in its arguments, or has a recorded `callback` call during it. Copies of the first two kinds are never sent. A copy of the other two is sent against a stand-in function that knows only the two recorded answers.

**Formal Specification:**
```
FUNCTION isBugCondition(call, soul)
  INPUT: call of type SoulCall, soul of type SoulDocument
  OUTPUT: boolean

  RETURN firstStringArg(soul, call) IS DEFINED
         AND ( call.kind = "callback"
               OR call.duringCall IS DEFINED
               OR hasFunctionArg(soul, call)
               OR EXISTS other IN soul.calls
                    WHERE other.kind = "callback" AND other.duringCall = positionOf(call) )
END FUNCTION
```

### Examples

- Soul of `url-regex` recorded from `fixtures/recorder/cjs node-test é` (10 calls). Call 7 is `Symbol.replace(string, function)` and calls 8 and 9 are `callback` records with `duringCall: 7`. Actual: "10 of 10 calls match. Verdict: fail" and "attack input 1 (1808 chars): old 1000 ms, new 1000 ms". Expected: verdict pass, new side 0.03 ms.
- A `callback` record with `duringCall: 7` and a string argument. Actual: copied, never sent, counted as a 1,000 ms time-out. Expected: not copied.
- A plain `test(string)` call. Actual and expected: copied and measured on both sides.
- A soul whose only string calls take callbacks. Expected: no Attack_Call, so the advisory does not pass.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- A call with a string argument and no callback is copied with the pumped input and measured on both sides.
- A new side that hangs or grows exponentially on an Attack_Call still fails the advisory.
- The real soul calls, including those with callbacks, replay exactly as before.
- The verdict rule in `report.ts`, the other safety checks and the growth classes do not change.
- The checker's own fixture souls give the same results, including 15 of 15 calls for the good revival.

**Scope:**
Only the choice of which calls are copied changes. `replay.ts`, `report.ts`, `growthOf`, `durationOf`, `sideResult` and `packages/core` are not touched.

## Hypothesized Root Cause

Confirmed by the reproduction in `bugfix.md`, not just hypothesised:

1. **Copy filter too wide**: `buildAttackSoul` tests only `firstStringArg`, so callback calls and their `callback` records pass.
2. **Not-run read as slow**: `durationOf` maps `not-run` to the call limit, so a call that never ran looks like a hang, and `growthOf` returns "exponential".
3. **Test gap**: the checker's own soul `url-regex@5.0.0.node<NN>.json` has no `function` argument and no `callback` record, so no earlier test reached this path.

## Fix Implementation

### Changes Required

**File**: `packages/checker/src/attack.ts`

**Function**: `buildAttackSoul`

**Specific Changes**:
1. **Skip unsafe calls**: before copying, skip a call when `isReplayableWithPumpedInput` is false. The helper returns false for a `callback` call, a call with `duringCall`, a call with a function argument, or a call that has a `callback` call during it.
2. **Function argument test**: an argument is a function when `arg.t === "function"`, or when it is a `tableRef` whose `valueTable` entry has `t === "function"`. Use the same `Object.hasOwn` guard as `firstStringArg`.
3. **During-call lookup**: build a `Set` of the `duringCall` values of all `callback` calls once per soul, then test each call's position against it. The position of a call is its index in `original.calls`.
4. **No other change**: `count` and `firstAttack` already come from the filtered `copies`, so the "no Attack_Call means no pass" rule in `runInput` keeps working.

## Testing Strategy

No unit tests and no property tests. One end-to-end test, written at the end of the spec.

### End-to-end test

Run the built `lich-cli record url-regex` on a copy of `fixtures/recorder/cjs node-test é`, then `lich-cli check url-regex` with that soul, the pins, the attack file and a Next_Node of the other major version. Run it twice.

1. **Good revival**: `--new fixtures/checker/revivals/url-regex-good`. Assert the advisory passes, the verdict is pass, "10 of 10 calls match", and the slowest new-side time is under 100 ms.
2. **Old package**: `--new fixtures/checker/revivals/url-regex-old`. With this soul the old pattern does not hang on the calls that remain (17.7 ms, polynomial), so assert only that no attack timing shows 1,000 ms on either side. Do not assert that the advisory fails.

The test uses fixed expected values and does not use Node's comparison functions as the oracle. It must pass on Node 22 and Node 24.

### Existing checks

The checker's existing end-to-end cases use their own souls and must give the same results (preservation 3.5). Between those, a task ends with typecheck, lint and build.
