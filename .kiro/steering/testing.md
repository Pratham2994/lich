---
inclusion: always
---

# Testing

These rules apply to every spec and every task. The team decided them on 28 Nov 2026.

## Kinds of test

- No unit tests.
- No "Correctness Properties" section in a spec and no property-based test tasks.
- One exception: the checker's old-versus-new comparison and the recorder's value capture. There, property-based tests run 100 cases in CI.
- Tests are end-to-end only: run the real command, flow or page on a small fixture and check the result.
- One end-to-end test per feature, not per function.

## When to write them

- Write the end-to-end tests at a milestone, when a group of features works end to end. This is usually the last task or two of the spec.
- Do not write tests after every task.

## Expected values

- Expected values are plain fixed values.
- Never use Node's own comparison functions, such as `util.isDeepStrictEqual`, as the oracle. The tests must pass on Node 22 and Node 24 alike.

## UI specs

- The end-to-end tests are the Playwright screenshot comparison against X, the chosen UI prototype, plus a few flows: scan, revive and the browser Back button.

## Speed

- Keep the tasks small and the code direct.
- Speed matters: the deadline is 4 Dec 2026.
