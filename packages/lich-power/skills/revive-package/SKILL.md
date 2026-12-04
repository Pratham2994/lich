---
name: revive-package
description: Revive a dead npm package with Lich. Use when a project depends on a dead npm package (a security advisory with no fixed version, deprecated, archived, stale, or broken on the next Node version) and the user wants a fixed copy with proof that the app still behaves the same.
---

# Revive a dead package

Lich keeps the dead package and fixes a copy of it, called the revival. The soul is the recording of every call the project's own tests make into the package. A plain-code check replays the soul against the old and the new version and decides whether the fix passes. No AI decides that.

Follow these steps in order.

1. **Set up.** If `.kiro/agents/surgeon.json` is missing, run `lich-cli init` in the project. It copies the Lich agents, hooks and workflow into `.kiro/`.
2. **Record (if needed).** If `.lich/souls/<seg>.soul.json` is missing, call the `record` tool. It runs the project's tests and records every call into the package. If the tests fail, stop and tell the user: the soul comes from passing tests.
3. **Investigate.** Have the `investigator` agent read the soul in `.lich/souls/<seg>.soul.json` and the advisory it names. It proposes inputs that trigger the advisory and calls the `open_case` tool with `package` and `attackInputs`, keyed by advisory ID. `open_case` unpacks the old package into `.lich/cases/<seg>/revival/` and writes the case spec in `.kiro/specs/revive-<seg>/`.
4. **Fix.** Hand the fix to the `revive` workflow with the package name and its segment. Where workflows are not available, run the `investigator` agent and then the `surgeon` agent yourself. The surgeon edits only `.lich/cases/<seg>/revival/` and makes the smallest change.
5. **Check.** Call the `check` tool after each fix. Stop when the verdict is `pass`. Try at most 3 times, then stop and show the user the shortest failing example.
6. **Report.** Call the `report` tool and show the user the result: the summary line, the diff against the old version, the attack inputs and the AI credits used.
7. **Install.** Call the `install` tool. It puts the checked revival in the project (`.lich/revivals/<seg>/`, the proof in `.lich/proof/<seg>.json`) and points `package.json` at it. Run `npm install`, then the project's tests.
8. **Pull request.** Make a branch `lich/revive-<seg>`, commit `package.json`, `package-lock.json`, `.lich/.gitignore`, `.lich/revivals/<seg>/`, `.lich/proof/<seg>.json` and the soul `.lich/souls/<seg>.soul.json` (when this pull request is merged in a public repo, Lich sends the soul to the afterlife), and push it. If the GitHub CLI (`gh`) is signed in, open the pull request with it; otherwise give the user the link GitHub prints after the push. Say in one line that nothing changes in their main branch until they merge it.

## Rules

- Never edit souls, tests, the checker or the case files in `.lich/cases/<seg>/` outside `revival/`. While a case is open, the Lich guard hook blocks these writes.
- Make the smallest change that fixes the reason the package is dead.
- The check decides whether the fix passes. Do not claim a pass that the check did not report.
