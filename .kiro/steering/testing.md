---
inclusion: always
---

# Testing

These rules apply to every spec and every change.

## End-to-end tests

Tests are end to end. Each one runs a real command, flow or page against a small fixture and checks what comes out. Write one end-to-end test per feature, not one per function.

Write these tests at a milestone, when a group of features works end to end. That is usually the last task or two of a spec. Do not add a test after every task.

## No unit tests

Do not write unit tests. A spec has no "Correctness Properties" section and no property-based test tasks.

There are two exceptions: the checker's old-versus-new comparison and the recorder's value capture. Specs for those two may use fast-check property tests, and each property runs 100 cases in CI.

## Expected values

An expected value in a test is a plain fixed value written in the test or fixture. Never use one of Node's own comparison functions, such as `util.isDeepStrictEqual`, to decide the expected result. Their behaviour changes between Node versions, and the tests must pass on Node 22 and Node 24 alike.

## Core

`packages/core` was built before these rules and keeps its property tests. Each runs 100 cases, with two deliberate exceptions:

- Property 12 (values at or beyond the depth limit) runs 5 cases, because each case builds a value nested 1,000 levels deep.
- The coverage check in `format-arbitrary.test.ts` draws a fixed sample of 1,000 proof reports with `fc.sample`, so that every rule the generator can break shows up at least once.

## Size and speed

Keep tasks small and code direct. The deadline is 4 December 2026.

## Own words

Write specs, steering, code and commit messages in your own words. The repo is public, so never copy local file paths, tool names or private working notes into it.
