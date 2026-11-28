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

## UI specs

- The end-to-end tests are the Playwright screenshot comparison against X, the chosen UI prototype, plus a few flows: scan, revive and the browser Back button.
- Check each listed screen size once per milestone. Do not loop on one size: if a size still differs after one fix, write it in the pull request and move on. Size polish happens at the end.

## Speed

- Keep the tasks small and the code direct.
- Speed matters: the deadline is 4 Dec 2026.
