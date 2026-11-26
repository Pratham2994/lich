---
inclusion: always
---

# Proof rules

These rules keep the proof honest. A fix that breaks one of them is not a fix.

## Recording

- The recorder never changes the package or the user's tests.
- Anything the recorder cannot capture faithfully is labelled "not provable yet".
- A soul from a package the tests mocked does not count.
- A soul counts for the shared pile only if it was recorded in that project's own CI.
- Souls from private repos never leave the user's machine or CI.

## Deciding

- Soul-to-spec, the checker and the report are plain code. No AI decides whether a fix passes.
- Never edit souls, recorded fixtures, the checker or its tests to make a check pass.

## Running the check

- The old version is installed from npm, and its integrity hash is checked.
- Old and new run in separate processes, each with time and memory limits.
- Compare like with like: the same Node version, locale and time zone as the recording.
- The seed for generated variants stays hidden until the run ends, so a fix cannot be tuned to it.
- Mutation testing marks a proof "weak" when broken versions of the package still pass.

## Allowed difference

The allowed difference depends on why the package is dead:

- **Security advisory**: the attack input must now be handled safely. Nothing else may change.
- **Breaks on the next Node version**: zero differences on the current Node, and the same calls must also pass on the next Node.
- **Deprecated, archived or stale only**: zero differences.

When a package is dead for more than one reason, every matching rule applies.

## Alive

- A revival counts as alive only while the souls of at least N independent projects pass. The soul pile spec sets N.

## Publishing

- Revivals are published only from GitHub Actions, with npm provenance.
- Every pull request shows the full diff.

## Reporting

- Never claim a proof that was not run.
- Reports use exact numbers, such as "12,408 of 12,408 recorded calls match".
