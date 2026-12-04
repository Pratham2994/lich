---
name: revive-package
description: Revive a dead npm package with Lich. Use when a project depends on a dead npm package (a security advisory with no fixed version, deprecated, archived, stale, or broken on the next Node version) and the user wants a fixed copy with proof that the app still behaves the same.
---

# Revive a dead package

Lich keeps the dead package and fixes a copy of it, called the revival. The soul is the recording of every call the project's own tests make into the package. A plain-code check replays the soul against the old and the new version and decides whether the fix passes. No AI decides that.

Follow these steps in order. Every Lich tool takes `project`: always pass the absolute path of the open project folder (the workspace root with `package.json`). The Lich server does not run in the project, so without it the tools cannot find the project.

1. **Set up.** Kiro runs the Lich hooks only in a trusted folder. If the status bar says Restricted Mode, stop and ask the user to trust the folder and reload the window first; until then the guard does not protect the case and every tool call asks for approval. Then call the `init` tool. It copies the Lich agents, hooks and workflow into `.kiro/` (no install needed) and says whether a second Node major (22 or 24) was found. Without one, the check cannot reach `pass`: tell the user before you open the case, and ask them to install the other major or give you the path of its `node` binary, which you pass to `check` as `nextNode`. Never download Node yourself.
2. **Record (if needed).** If `.lich/souls/<seg>.soul.json` is missing, call the `record` tool. It runs the project's tests and records every call into the package. If the tests fail, stop and tell the user: the soul comes from passing tests.
3. **Investigate.** Call the `advisories` tool with the package. It gives the real advisory IDs, summary, weakness, affected versions, details and links from OSV; never guess an advisory from memory. Then have the `investigator` agent read the soul in `.lich/souls/<seg>.soul.json` and those advisories. It proposes inputs that trigger each advisory and calls the `open_case` tool with `package` and `attackInputs`, keyed by the advisory IDs from `advisories`. `open_case` unpacks the old package into `.lich/cases/<seg>/revival/` and writes the case spec in `.kiro/specs/revive-<seg>/`.
4. **Fix.** Hand the fix to the `revive` workflow with the package name and its segment. Where workflows are not available, run the `investigator` agent and then the `surgeon` agent yourself. The surgeon edits only `.lich/cases/<seg>/revival/` and makes the smallest change.
5. **Check.** Call the `check` tool after each fix (with `nextNode` when step 1 needed it, and `aiCredits` when Kiro shows the credits this revive used). Stop when the verdict is `pass`. When it fails, the answer names each failing advisory and safety check with old and new times: fix that reason. Try at most 3 times, then stop and show the user the reasons and the shortest failing example. A verdict that fails only because the node-versions check could not run is not a broken fix: tell the user it needs the second Node major.
6. **Report.** Call the `report` tool and show the user the result: the summary line, the diff against the old version, the attack inputs and the AI credits (say "not measured" when the report does; never write 0 for credits you did not pass).
7. **Install.** Call the `install` tool. It puts the checked revival in the project (`.lich/revivals/<seg>/`, the proof in `.lich/proof/<seg>.json`, the attack inputs in `.lich/attacks/<seg>.json`), points `package.json` at it and adds `.github/workflows/lich.yml`, which runs the Lich check on the pull request. Run `npm install`, then the project's tests.
8. **Pull request.** Make a branch `lich/revive-<seg>`, commit `package.json`, `package-lock.json`, `.github/workflows/lich.yml`, `.lich/.gitignore`, `.lich/revivals/<seg>/`, `.lich/proof/<seg>.json`, `.lich/attacks/<seg>.json` (when it exists) and the soul `.lich/souls/<seg>.soul.json` (when this pull request is merged in a public repo, Lich sends the soul to the afterlife), and push it. If the GitHub CLI (`gh`) is signed in, open the pull request with it; otherwise give the user the link GitHub prints after the push. Say in one line that nothing changes in their main branch until they merge it.

## Rules

- Never edit souls, tests, the checker or the case files in `.lich/cases/<seg>/` outside `revival/`. While a case is open, the Lich guard hook blocks these writes.
- Make the smallest change that fixes the reason the package is dead.
- Never run an attack input directly in the terminal or a plain `node` script: a slow input can hang the terminal for minutes. Attack inputs run through `open_case` and `check`, which stop each call at a time limit. To try an input before opening the case, run it only in a child process with a limit, for example `spawnSync(process.execPath, ["-e", code], { timeout: 5000 })`.
- The check decides whether the fix passes. Do not claim a pass that the check did not report.
