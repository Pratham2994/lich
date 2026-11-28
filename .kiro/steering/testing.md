---
inclusion: always
---

# Testing

These rules apply to every spec and every task. The team decided them on 28 Nov 2026.

## Kinds of test

- No unit tests and no property-based tests, in any spec, including the recorder and the checker.
- No "Correctness Properties" section in a spec.
- Tests are end-to-end only: run the real command, flow or page on a small fixture and check the result.
- One end-to-end test per feature, not per function. Keep the number of tests small.

## When to write and run them

- Write the end-to-end tests at a real milestone, when a group of features works end to end, or at the end of the spec. This is usually the last task or two.
- Do not write or run tests after every task. Between milestones, a task ends with typecheck, lint and build.

## Expected values

- Expected values are plain fixed values.
- Never use Node's own comparison functions, such as `util.isDeepStrictEqual`, as the oracle. The tests must pass on Node 22 and Node 24 alike.

## Core

`packages/core` was built before these rules and keeps its property tests. Each runs 100 cases, with two deliberate exceptions:

- Property 12 (values at or beyond the depth limit) runs 5 cases, because each case builds a value nested 1,000 levels deep.
- The coverage check in `format-arbitrary.test.ts` draws a fixed sample of 1,000 proof reports with `fc.sample`, so that every rule the generator can break shows up at least once.

## UI specs

- The end-to-end tests are the Playwright screenshot comparison against X, the chosen UI prototype, plus a few flows: scan, revive and the browser Back button.
- Check each listed screen size once per milestone. Do not loop on one size: if a size still differs after one fix, write it in the pull request and move on. Size polish happens at the end.

## Speed

- Keep the tasks small and the code direct.
- Speed matters: the deadline is 4 Dec 2026.
