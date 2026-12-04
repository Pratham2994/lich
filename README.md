# Lich

Lich finds dead npm packages in your project and fixes them, with proof that your code still behaves the same.

Video: https://youtu.be/ (link added after upload)

![The Lich landing page: an X-ray of a project with url-regex 5.0.0 marked dead](docs/images/landing.png)

## The problem

Many projects depend on an npm package that nobody maintains. When a security advisory lands on one, `npm audit` says "No fix available". There is no new version to update to, and replacing the package means rewriting code with no way to know what broke.

## What Lich does

Lich scans a project, lists each dead package and says why it is dead (advisory, deprecated, archived, stale, or needs a Node version you do not use). For each one it recommends a fix:

| Fix | When | Result |
|---|---|---|
| Update | A fixed version exists | A pull request that bumps the package and runs your tests |
| Replace | A maintained package does the same job | Kiro rewrites the calls, your tests run on the result |
| Remove | The package can go | Kiro swaps it for plain code or another package |
| Revive | No fix upstream | A fixed copy, published as `@lich-afterlife/<name>`, checked against every call your code makes |

Lich never merges into your repo. Every fix is a pull request you review. The proof comes from plain code, not from an AI opinion.

Example: `url-regex` 5.0.0 has CVE-2020-7661 and no fix. The revival, `@lich-afterlife/url-regex` 1.0.1, passes 14 of 14 recorded calls. The attack input takes 0.1 ms instead of over 1,000 ms. The demo app `linkpeek` uses it and matched 16 of 16 of its own calls.

## Try it

**In 2 minutes, no sign-in.** Open https://lich-teal.vercel.app/how-it-works#try-it, paste a public GitHub repo URL and read the result. The site is at https://lich-teal.vercel.app.

**In 10 minutes, no Kiro needed.**

1. Create your own copy of the template repo https://github.com/Pratham2994/lich-test-patient (use "Use this template").
2. Sign in on the site with GitHub and install the Lich GitHub App on that copy.
3. Scan it, pick a dead package and open the fix as a pull request.
4. Watch the Lich check run on the pull request, then merge it.

**With Kiro (free plan is enough).** Follow the revive page on the site. In short: in Kiro, add the Lich Power from `https://github.com/Pratham2994/lich/tree/main/packages/lich-power` (Powers, Add Custom Power, Import power from a repository URL), open your project folder, and ask Kiro to revive a package.

![The revive page: install Kiro, add the Lich Power, paste one prompt](docs/images/revive-steps.png)

## CLI

Node.js 22.12 or later. No install needed:

```sh
npx lich-cli scan
```

| Command | What it does |
|---|---|
| `scan` | Finds dead packages and shows how alive each one is |
| `record <pkg>` | Runs your tests and records the calls your code makes to the package (its soul) |
| `check <pkg>` | Replays the soul on the old and new versions and writes a proof report |
| `revive <pkg>` | Fixes a dead package and checks the fix against its soul |
| `verify [pkg]` | Checks a revival's provenance and proof report |
| `doctor` | Checks that the machine and project can run Lich |
| `init` | Adds the Lich agents, hooks and workflow for Kiro |
| `mcp` | Starts the MCP server that the Kiro Power uses |

## How it works

1. **Soul.** Lich runs your own tests and records every call to the dead package: inputs, outputs, Node version, locale and time zone.
2. **Fix.** For a revival, Kiro writes the smallest change that closes the advisory.
3. **Plain-code proof.** A checker with no AI replays every recorded call against the fixed copy and compares the answers. It also replays the advisory's attack input and times it.
4. **Sabotage check.** The checker plants bugs in the fix and confirms the recorded calls catch them. If the calls cannot catch a bug, the proof is thin, and the report says so.
5. **Afterlife.** A passing revival goes to [lich-afterlife](https://github.com/VarnikaBajpai4/lich-afterlife). There every project's souls are replayed against it, it merges itself when all pass, and it is published to npm with provenance.
6. **Night Shift.** [Night Shift](https://github.com/Pratham2994/lich-crew-app) watches dependency update pull requests overnight and reports whether they change behavior.

Each package has a Pulse score from 0 to 100. It comes from a random forest of 60 trees on 13 release and npm features, trained on 19,145 packages and tested one year later on 3,836. ROC AUC is 0.845 (0.5 for the rule "no release for 2 years"). It predicts no release, deprecation or archival within 365 days.

### What is automatic

| Step | Who |
|---|---|
| Scan, result, recommended fix | Automatic |
| Update, replace, remove, revive pull requests (signed in) | Automatic after one click |
| Recording, writing the fix, checking, opening the pull request | Automatic (Kiro, with the Lich Power) |
| Replaying recorded calls on later pull requests (`lich.yml`) | Automatic |
| Afterlife check, merge and npm publish of a revival | Automatic |
| Merging in your own repo | You |
| Installing the GitHub App, adding `KIRO_API_KEY` for fixes that run Kiro in CI | You (the site explains each step) |

## How it was built with Kiro

The repo holds **20 specs** in `.kiro/specs` (requirements, design and tasks for the checker, recorder, scanner, CLI, web pages and more) and **8 steering files** in `.kiro/steering` (product, tech, structure, proof rules, token rules, UI, design tokens, testing). Work comes from spec tasks, one branch per spec.

- **Hooks** in `.kiro/hooks`: `dead-dependency-gate` blocks `npm install` of a dead package, `core-write-guard` guards the checker core, `css-token-check` keeps CSS on design tokens, `agent-stop-checks` runs the checks when Kiro stops.
- **The Lich Power** in `packages/lich-power`: an MCP server (`lich-cli mcp`), the `revive-package` skill and templates for the agents and hooks that `lich-cli init` installs. It is what lets Kiro do a revive end to end.
- **Custom agents:** `screen-builder` for web pages here, and `investigator` and `surgeon` in the Power templates.
- **Kiro in CI:** the Replace, Remove and Revive fixes run Kiro in the user's GitHub Actions on their own Kiro plan.
- **Kiro Crew:** [Night Shift](https://github.com/Pratham2994/lich-crew-app) is a Crew app with four agents and an MCP server.

![A Kiro hook blocks npm install request, a dead package with an advisory and no fix](docs/images/dead-dependency-gate.png)

![Three Kiro windows open at once, one per repo](docs/images/three-kiro-windows.png)

## Repo layout

| Path | What it holds |
|---|---|
| `apps/web` | The site and its API (https://lich-teal.vercel.app) |
| `packages/core` | Shared types, schemas and the afterlife file formats |
| `packages/soul-spec` | The soul format |
| `packages/recorder` | Records a soul from your tests |
| `packages/checker` | Replays souls, times attacks, runs the sabotage check |
| `packages/scanner` | Finds dead packages and the Pulse forecast |
| `packages/cli` | `lich-cli` on npm |
| `packages/lich-power` | The Kiro Power |
| `actions/lich-check` | The GitHub Action that replays souls on pull requests |
| `ml` | Forecast training and backtest |
| `.kiro` | Specs, steering, hooks, agents |

## Related repos

- [lich-afterlife](https://github.com/VarnikaBajpai4/lich-afterlife): the shared home of revived packages, published as `@lich-afterlife/<name>`.
- [lich-crew-app](https://github.com/Pratham2994/lich-crew-app): Night Shift, the Kiro Crew app.
- [lich-test-patient](https://github.com/Pratham2994/lich-test-patient): a template repo with dead packages to try Lich on.

## Develop

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

`AGENTS.md` and `.kiro/steering/structure.md` describe the rules and the layout.

## Licence

MIT. See `LICENSE`.
