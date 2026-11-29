# Implementation Plan: Afterlife screens

## Overview

Branch `p1/afterlife-screens`. Five top-level tasks. Task 1 writes the shared data and tokens. Tasks 2 to 4 build the screens, each in its own folder with the `screen-builder` agent, so they can run in parallel. Task 5 wires the registry and router, writes the one flow test and runs every check. Each top-level task ends with a commit and a push. The spec has one pull request, and each task is ticked in this file in that pull request.

**Checks.** From the repo root: `npm run typecheck`, `npm run lint` and `npm run build`, each exiting 0. Tasks 1 to 4 run only these three. Task 5 also runs `npm test` and `npm run test:e2e`, as `.kiro/steering/testing.md` says.

**Rules for the screen tasks.** Follow design.md "Approach". Write only inside the named folder. Import nothing from another screen folder, except the not-found import in 3. Do not edit `tokens.css`, `design.md` (steering), the shell, the landing, `api.ts`, `registry.ts` or `router.ts`. List any missing token or needed shared change in the reply. Work from X's source and CSS in the read-only `x-lich` folder (`src/screens/`, `src/styles/`). Do not write any test.

## Tasks

- [ ] 1. Add the sample data and every token
  - [ ] 1.1 Data in `src/lib/view.ts`, `src/lib/extras.ts` and `src/lib/api.ts`
    - Add `DiffFile` and `RevivalDetail` to `view.ts`
    - Widen the six sample revivals to full `CatalogueEntry` values and add `revivalFor`, `aliveAt` and `howFacts`, as design.md "Data" says. Take the text, numbers and diffs from X's `src/darkroom/data.ts` and `src/data.ts`. The six revivals and their order stay as they are
    - Check each cause, advisory id and release date of a real package against npm or the advisory. Leave out what cannot be checked
    - `revivalFor("url-regex")` gives 61,240 calls and 14 projects. An unknown name gives `null`. `aliveAt()` gives 2
    - Import `@lich/core` with `import type` in `api.ts` only. Landing and the other screens must be unchanged
    - End with the checks
    - _Requirements: 5.7, 2.1, 2.2, 2.3, 3.1_
  - [ ] 1.2 Tokens in `src/styles/tokens.css` and `.kiro/steering/design.md`
    - Read X's `archive.css`, `how.css`, the revival and not-found rules (they sit in `darkroom.css`, `shell.css` and `scan.css`; search for `ar-`, `rv-`, `hw-` and `nf-`) and the rules of the `dr-*` classes the revival screen uses
    - Add every distinct value as a custom property, in a new "Archive" group (afterlife and revival), a "Lobby" block (how it works) and a "Radiology" block (not found), each with a comment heading. Reuse an existing token where the value already exists
    - Every duration, wait and ease the four timelines use becomes a `--dur-*`, `--ease-*` or `--ease-js-*` token, with a Reduced_Motion value where X has one. Add the breakpoint uses as `--bp-*` tokens already there
    - Add the same tokens by name and value to `design.md`, each in exactly one group
    - End with the checks
    - _Requirements: 5.1_
  - Commit and push.

- [ ] 2. Build the afterlife and not-found screens
  - [ ] 2.1 `src/screens/afterlife/`
    - Port `Archive.tsx` as `Afterlife`. Files: `index.ts`, `Afterlife.tsx`, `timeline.ts`, `afterlife.css`
    - Data from `revivals()` and `afterlifeTotals()`. The lede reads "{n} revivals protect {p} projects, checked against {souls} recorded calls", with the number formatted by `formatNumber`
    - States `loading` (six blank films, longer message after `useWait` gives "long") and `nomatch` (search "leftpad-ng"). The search is a real `type="search"` input. The status filter is a `radiogroup` of buttons
    - The intake card shows while the filter is "all" and the search is empty
    - Use `ui/TinyFilm`, `ui/Film` (`BlankFilm`), `SampleStamp` and `SearchIcon`
    - End with the checks
    - _Requirements: 1.1 to 1.5, 5.1 to 5.6_
  - [ ] 2.2 `src/screens/not-found/`
    - Port `NotFound.tsx` as `NotFound`. Files: `index.ts`, `NotFound.tsx`, `timeline.ts`, `not-found.css`
    - The button goes to `/repos` when `session.signedIn` is true, otherwise `/`. Guide note "Nobody by that name. Check the chart."
    - The torch path, positions and timings are X's, with every duration and ease from tokens. WHILE Reduced_Motion is on, set the found state at once
    - End with the checks
    - _Requirements: 4.1 to 4.3, 5.1 to 5.6_
  - Commit and push.

- [ ] 3. Build the revival screen
  - Port `Revival.tsx` as `Revival` in `src/screens/revival/`. Files: `index.ts`, `Revival.tsx`, `Plate.tsx`, `History.tsx`, `CopyBox.tsx`, `Diff.tsx`, `revival.css`
  - Data from `revivalFor(route.params.pkg)` and `aliveAt()`. When it returns `null`, render `NotFound` from `../not-found`. This is the only cross-screen import allowed. Task 2.2 must be done first
  - `Plate.tsx`: the hero. A Film_View through `useFilm` (`closeup` on the fracture named by `plate`, a `ghost` second film, the set pose), the "Healed." mark, the call count-up and the Sample stamp. Read `screens/result/` for how a screen mounts `useFilm`. WHILE WebGL is missing, show `BlankFilm`. The count-up ends at the full number at once under Reduced_Motion
  - `History.tsx`: the activity strip as in X, with the same grid, trace, flatline and revival trace, drawn from `beatFrom` and `beatRevival`
  - `CopyBox.tsx` and `Diff.tsx`: local ports of X's `morgue/parts` versions. Copy uses the clipboard API and shows a "Copied" state that a screen reader hears
  - Rename X's `dr-*` classes to `rv-*`. The override text, status lines, retired line and links are X's. The `url-regex` revival links to `/repo/acme/linkboard/url-regex/proof`. The in-page way back is a link to `/afterlife` ("All revivals")
  - Guide notes as in X by status
  - End with the checks, then commit and push
  - _Requirements: 2.1 to 2.5, 5.1 to 5.6_

- [ ] 4. Build the how it works screen
  - Port `How.tsx` as `How` in `src/screens/how/`. Files: `index.ts`, `How.tsx`, `Drawings.tsx` (the five SVG drawings), `CopyBox.tsx`, `timeline.ts`, `how.css`
  - The five stops, their lines and links are X's. Numbers come from `howFacts()`, `afterlifeTotals()`, `replaySample()` and the `acme/linkboard` scan total through `api.ts`. None is typed into the screen
  - Floor display through `setFloor` from `useApp`, set from an `IntersectionObserver` and cleared on unmount. The arrival lamp sequence and the draw-in are in `timeline.ts`. A directory link scrolls with `behavior: "auto"` under Reduced_Motion, else `"smooth"`, and keeps its real `#id` href
  - Links: `/sign-in`, `/repo/acme/linkboard`, `/repo/acme/linkboard/url-regex`, its `/soul` and `/proof`, `/afterlife`, and the Power link as an external link that opens a new tab with `rel="noreferrer"`
  - Guide note "Mind the gap. Five floors down."
  - End with the checks, then commit and push
  - _Requirements: 3.1 to 3.4, 5.1 to 5.6_

- [ ] 5. Wire the screens, test the flow and finish
  - [ ] 5.1 Registry and router
    - In `src/screens/registry.ts`, replace `BeingBuilt` for `afterlife`, `revival`, `how` and `unknown` with lazy screens, in the style of the existing ones, and add them to `LAZY`. Change only those lines and the matching import lines
    - In `src/router.ts`, set `built: true` on the same four rows and remove their `beingBuilt` text. Change nothing else
    - Run the app in the browser once for each of the four screens, with the keyboard, with Reduced_Motion on, and with Back and Forward
    - _Requirements: 5.2, 5.5_
  - [ ] 5.2 Flow test in `e2e/flows/afterlife.spec.ts`
    - One test, in the style of `back.spec.ts`, using the shared console check. From `/`, follow the landing's afterlife link, expect `/afterlife` and its heading "The afterlife.", open the `url-regex` film, expect `/afterlife/url-regex` and its heading, follow "All revivals", expect `/afterlife`, then `goBack` to `/afterlife/url-regex`. Then `goto` a path that no route matches and expect the heading "No such patient."
    - Expected values are plain strings and numbers
    - _Requirements: 6.1_
  - [ ] 5.3 Done check
    - Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e`, each exiting 0. Read the whole diff and remove anything the tasks did not need
    - Tick every task in this file. Merge `origin/main` into the branch before the pull request
    - Final reply lists the shared-file changes and the copies of `CopyBox` and `Diff` for a later move to `ui/`
    - Commit and push
    - _Requirements: 5, 6_
