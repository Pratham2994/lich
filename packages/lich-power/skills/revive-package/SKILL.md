---
name: revive-package
description: Revive a dead npm package with Lich. Use when a project depends on a dead npm package (a security advisory with no fixed version, deprecated, archived, stale, or broken on the next Node version) and the user wants a fixed copy with proof that the app still behaves the same.
---

# Revive a dead package

Lich keeps the dead package and fixes a copy of it, called the revival. The soul is the recording of every call the project's own tests make into the package. A plain-code check replays the soul against the old and the new version and decides whether the fix passes. No AI decides that.

Follow these steps in order.

1. **Set up.** If `.kiro/agents/surgeon.json` is missing, run `lich-cli init` in the project. It copies the Lich agents, hooks and workflow into `.kiro/`.
2. **Investigate.** Have the `investigator` agent read the soul in `.lich/souls/<seg>.soul.json` and the advisory it names. It proposes inputs that trigger the advisory and calls the `open_case` tool with `package` and `attackInputs`, keyed by advisory ID. `open_case` unpacks the old package into `.lich/cases/<seg>/revival/` and writes the case spec in `.kiro/specs/revive-<seg>/`.
3. **Fix.** Hand the fix to the `revive` workflow with the package name and its segment. Where workflows are not available, run the `investigator` agent and then the `surgeon` agent yourself. The surgeon edits only `.lich/cases/<seg>/revival/` and makes the smallest change.
4. **Check.** Call the `check` tool after each fix. Stop when the verdict is `pass`. Try at most 3 times, then stop and show the user the shortest failing example.
5. **Report.** Call the `report` tool and show the user the result: the summary line, the diff against the old version, the attack inputs and the AI credits used.

## Rules

- Never edit souls, tests, the checker or the case files in `.lich/cases/<seg>/` outside `revival/`. While a case is open, the Lich guard hook blocks these writes.
- Make the smallest change that fixes the reason the package is dead.
- The check decides whether the fix passes. Do not claim a pass that the check did not report.
