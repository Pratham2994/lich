---
inclusion: always
---

# Product

Lich gives dead npm packages a second life.

## Dead packages

A package is dead when nobody maintains it and that causes a real problem in a project. Lich counts these problems:

- a security advisory with no fixed version
- the package is deprecated on npm
- its source repo is archived
- no release in years
- it breaks on the next Node.js version

## The three fixes

For each dead package in a project, Lich offers three fixes and recommends one:

- **Remove**: the code no longer needs the package, so take it out.
- **Replace**: switch to a maintained package.
- **Revive**: keep the package and use a fixed copy of it.

Remove and Replace are checked against the same soul as Revive.

## How a Revive works

1. **Record.** Lich runs the project's own tests with a recorder that wraps the dead package's exports. The recorder writes down every call: the inputs, the output or thrown error, and the environment (Node version, locale, time zone). This recording is the project's soul.
2. **Fix.** Plain code turns the soul and the reason the package is dead (for example the security advisory) into a Kiro bugfix spec. Kiro writes the smallest change to the package. This is the only AI step.
3. **Check.** Plain code, with no AI, runs the old and the new version side by side in separate processes. It replays every recorded call plus generated variants, and allows only the difference that matches why the package is dead. `proof-rules.md` lists the allowed difference for each reason.

## Publishing

The afterlife's CI checks every new revival against every soul in its pile. It publishes the revival automatically when all checks pass.

## What the user gets

A pull request in their own repo with:

- an `overrides` line in `package.json` that points the dead package at its revival
- a CI workflow, `lich.yml`, that runs the check on every change
- the proof report
- the full diff between the old package and the revival

The user reviews and merges the pull request. Lich never merges it.

## Watching

- A weekly job in each user's `lich.yml` re-records the soul when the lockfile or the tests change. It opens an update pull request only when a newer revival passes.
- A nightly job in the afterlife replays all souls and rechecks advisories. It marks a revival not alive when too few souls pass.

## Words

Use these words with exactly these meanings, in code, docs and UI text.

- **soul**: the recording of every call a project makes into one dead package while its own tests run, with inputs, output or thrown error, and environment.
- **revival**: a fixed package, published as `@lich-afterlife/<name>`.
- **afterlife**: the public `lich-afterlife` repo plus the `@lich-afterlife` npm scope. The repo holds the revivals, the public souls and all other public data.
- **pile**: all public souls for one package. Every new fix to that package must pass every soul in its pile, so each project that joins makes the check stricter.
- **proof report**: the result of the Check step, with exact numbers. It also lists what is "not provable yet" and the AI credits the revival used.
- **Pulse**: how dead a package is for this app.
- **Heartbeat**: a package's activity over time. Visual only.
- **Forecast**: a model that predicts which packages will die. It is kept only if a backtest shows it is very accurate. The Forecast spec sets the backtest pass mark.

## Entry points

- **Web app**: sign in with GitHub, scan a repo, click Revive.
- **`lich-cli`** on npm, with the commands `scan`, `record`, `check`, `revive`, `verify` and `doctor`.
- **Kiro Power**: fix a dead package from inside Kiro.

## Users

Developers and teams with a Node.js project that depends on a dead package, often deep in the tree, who cannot drop it quickly. They want the problem gone with proof that their app still behaves the same.

## What Lich is not

- Not a general vulnerability scanner or update bot. It deals only with dead packages.
- Not an AI judge. No AI decides whether a fix passes.
- Not a host for user code. User code runs only on the user's machine or in their CI, never on Lich servers.
- Not a source of unproven forks. Every revival ships with its proof report and full diff.

## Prior art

We may name Socket, Snyk, Renovate and e18e. Socket and Snyk find risky and vulnerable packages. Renovate keeps dependencies up to date. e18e keeps lists of modern replacements for old packages, and the scanner uses that data. Lich adds a proven fix for the case where no fixed version exists.
