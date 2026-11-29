# Implementation Plan: Revive Screens

## Overview

Six top-level tasks on branch `p1/revive-screens`. Task 1 writes every shared file. Tasks 2 to 5 each build one Screen_Folder with the screen-builder agent. Task 6 edits the registry and writes the one Flow_Test. Tasks 2 and 4 can run together. Tasks 3 and 5 start after task 2.

Each top-level task ends with a commit and a push to this branch. One pull request, with each task ticked in this file.

**Rules for every task**

- X means the read-only prototype folder `x-lich` in the workspace. Port from X 1:1 in look, motion and copy. Copy the visible text exactly, except that X's em dashes become commas, colons or full stops.
- Colour, type, space and motion come from `var(--...)` tokens in `src/styles/tokens.css`. The css-token-check hook blocks a raw colour or duration. A missing token is listed, not added, except in task 1.
- Sample data comes from `src/lib/api.ts` only. No inline sample data in a screen.
- Every action is a native `a`, `button` or form control. Focus shows the shared outline. Reduced motion stops CSS animation and runs each timeline to its end.
- A screen task writes only inside its Screen_Folder. A needed change anywhere else is listed in the reply.
- Follow the result screen's shape: `index.ts` with named exports, `{ route }: ScreenProps`, `null` when the data is `null`, `useScreenHeading`, `useGuide`, `StepLine`, `WayBack`.
- The stylesheets for tasks 2 to 5 already exist in the screen folders, converted from X with every value a token. The screen-builder keeps them, fixes class names to match the TSX, and lists any missing rule. Every `duration`, `delay`, `stagger` or `ease` in a script, and every `setTimeout` or `setInterval` wait, reads a token from `tokens.css` through `src/motion/tokens.ts`. Positions inside one timeline are named constants.
- Every task ends with `npm run typecheck`, `npm run lint` and `npm run build` from the repo root, each exiting 0. No tests until task 6.
- The screen-builder agent has only read and write tools. In tasks 2 to 5 it writes the screen files. The main agent then runs the three root checks, fixes what fails, commits and pushes.

## Tasks

- [x] 1. Shared files: data, Room_Stage and tokens
  - Owns: `apps/web/src/lib/view.ts`, `lib/extras.ts`, `lib/api.ts`, `apps/web/src/film/room/stage.ts`, `film/room/useStage.ts`, `apps/web/src/styles/tokens.css`, `.kiro/steering/design.md`. Do not use the screen-builder agent.
  - [x] 1.1 Add the View_Types and values
    - In `view.ts` add the types from the design's Data section: `PackageSheet`, `DiffFile`, `DiffLine`, `LiveStep`, `SoulCall`, `SoulView`, `ProofView`. Import nothing from `@lich/core`
    - In `extras.ts` add the values from X's `morgue/data.ts` (`MORGUE`, `LIVE_STEPS`, `KIRO_PROMPT`), `seance/data.ts` (`SOUL`, `SOUL_CALLS`, `IDLE_HELLO_MS`) and `darkroom/data.ts` (`PROOF`). Keep every number and string exactly
    - In `api.ts` add `packageSheet(id)`, `liveSteps()`, `kiroPrompt(pkg)`, `soulFor(pkg)` and `proofFor(pkg)`, all synchronous, each returning `null` for a package without data. Return View_Types only
    - Check that the `SOUL_CALLS` counts add up to 12,408 and that `proofFor("url-regex")` reports 12,408 replayed calls
    - _Requirements: 5.1, 5.2, 5.3_
  - [x] 1.2 Add the Room_Stage
    - Port X's `xray/stage.ts` to `film/room/stage.ts` and `xray/useStage.ts` to `film/room/useStage.ts`, on the web Engine's `add`, `remove`, `ensureBuffer` and `composite`, and `device.ts` `filmPixelRatio` and `shadowMapSize`
    - New files only. If the Engine lacks a needed method, stop and list it
    - _Requirements: 6.3_
  - [x] 1.3 Add the tokens
    - Read X's `styles/morgue.css`, `seance.css`, `darkroom.css` and the `system.css` rules these screens use. Add one custom property per distinct value that `tokens.css` lacks, in new Morgue, Seance and Darkroom blocks after the Radiology blocks of the Colour, Space and Motion groups. Reuse the existing room colours and `--dur-*`, `--ease-*` and `--ease-js-*` tokens where a value matches
    - Name them `--morgue-*`, `--seance-*`, `--darkroom-*`. Make every duration, wait and ease from X's three screens and their GSAP timelines a token
    - Add the same lines to `.kiro/steering/design.md`, each token in exactly one group
    - Run `node ~/.kiro/skills/plain-writing/scripts/slop.js .kiro/steering/design.md` and fix what it flags
    - Done as follows: a converter turned X's three stylesheets into token-only CSS, now in the screen folders as package/package.css, evive/revive.css, soul/soul.css and proof/proof.css. The script timings (GSAP durations, delays, eases and waits) are tokens too: --dur-package-*, --dur-revive-*, --dur-soul-*, --dur-proof-* and the matching --ease-js-*\n    - _Requirements: 6.1_
  - [x] 1.4 Run the root checks, commit and push
    - _Requirements: 9.1_

- [x] 2. Package screen
  - Owns: `apps/web/src/screens/package/` only. Use the screen-builder agent
  - Port X's `screens/Morgue.tsx` (export `Package`) with `morgue/scene.ts`, `parts.tsx`, `useMorgue.ts` and the `morgue.css` rules. Drop `morgue/data.ts`: its values are in `api.ts` now (`packageSheet`)
  - Files: `index.ts` (exports `Package`), `Package.tsx`, `parts.tsx`, `scene.ts`, `useMorgue.ts`, `doors.ts` (`doorsFor`, `queryWith`), `package.css`, `timeline.ts` where X has one
  - Mount the scene through `film/room/useStage`. Read the package from `route.params.pkg` and the repo from `scanFor`. Return `null` when the repo or package is missing
  - Show Remove, Replace and Revive as X does. Revive opens X's plan popup (`?fix=revive`) when the package has a revival, and its button leads on to live. A package with no revival gets X's choose popup, which leads to `/repo/:owner/:name/:pkg/revive`. `?pick=revive` opens with Revive chosen. A plan or redirect sheet opens in the shell `Dialog`
  - Export from `parts.tsx` what the revive and proof folders import: `Board`, `CopyBox`, `Diff`, `FixRows`, `ToeTag`, `KIND_LABEL`, `useSampleLink`, `useCopy`
  - Way back: to the repo's result screen. Step line: step 3 (as X)
  - The screen-builder writes the files. The main agent then runs typecheck, lint and build, fixes what fails, commits and pushes
  - _Requirements: 1.1 to 1.6, 7.1 to 7.5_

- [x] 3. Revive and live screens
  - Owns: `apps/web/src/screens/revive/` only. Use the screen-builder agent. Starts after task 2
  - Port X's `screens/Slab.tsx` (exports `Revive` and `Live`). Files: `index.ts` (exports both), `Revive.tsx`, `Live.tsx`, `revive.css`, `timeline.ts` where X has one
  - Import `Board`, `CopyBox`, `useSampleLink` from `../package/parts` and `doorsFor`, `queryWith` from `../package/doors`. Do not edit the package folder
  - Data: `packageSheet`, `liveSteps`, `kiroPrompt`, `scanFor`. The path choice (`?path=`) and `?via=` are kept in the address as X does, and `replace` is used where X replaces
  - Revive: step 3. Live: step 4, ending with links to the soul and to the proof report
  - The screen-builder writes the files. The main agent then runs typecheck, lint and build, fixes what fails, commits and pushes
  - _Requirements: 2.1 to 2.4, 7.1 to 7.5_

- [x] 4. Soul screen
  - Owns: `apps/web/src/screens/soul/` only. Use the screen-builder agent
  - Port X's `screens/Seance.tsx` (export `Soul`) with `seance/scene.ts` and the `seance.css` rules. Drop `seance/data.ts`: use `soulFor`
  - Files: `index.ts`, `Soul.tsx`, `scene.ts`, `soul.css`, `timeline.ts` where X has one. Mount through `film/room/useStage`
  - Every ledger line is a native button. Enter or Space gives the same result as a click. The idle hello waits `--dur-soul-idle-hello` and follows X under reduced motion
  - Step line: step 5. Return `null` when `soulFor` is `null`
  - The screen-builder writes the files. The main agent then runs typecheck, lint and build, fixes what fails, commits and pushes
  - _Requirements: 3.1 to 3.4, 7.1 to 7.5_

- [x] 5. Proof screen
  - Owns: `apps/web/src/screens/proof/` only. Use the screen-builder agent. Starts after task 2
  - Port X's `screens/Proof.tsx` (export `Proof`) with `darkroom/scene.ts`, `darkroom/parts.tsx` (plate, counts, attack bars, sheet, spec excerpt) and the `darkroom.css` rules. Drop `darkroom/data.ts`: use `proofFor`
  - Files: `index.ts`, `Proof.tsx`, `parts.tsx`, `scene.ts`, `proof.css`, `NoProof.tsx` for X's no-proof state, `timeline.ts` where X has one
  - Import `Diff` and `useSampleLink` from `../package/parts`. Do not edit the package folder
  - Write numbers with `formatNumber`. Show "not provable yet" as X does. Step line: step 5. Return `null` when the package is not in the repo's scan
  - The screen-builder writes the files. The main agent then runs typecheck, lint and build, fixes what fails, commits and pushes
  - _Requirements: 4.1 to 4.4, 7.1 to 7.5_

- [x] 6. Registry, flow test and done check
  - Owns: `apps/web/src/screens/registry.ts`, `apps/web/src/router.ts` (the five `built` flags only), `apps/web/e2e/flows/revive.spec.ts`, and this file's tick boxes. Do not use the screen-builder agent
  - In `registry.ts` add `lazyScreen` imports for `package`, `revive`, `live`, `soul` and `proof` (the two revive-folder exports come from one import, as sign-in does), add them to `LAZY`, and put them in `SCREENS` in place of `BeingBuilt`. Leave `afterlife`, `revival`, `how` and `unknown` on `BeingBuilt`. In `router.ts` set `built: true` for `package`, `revive`, `live`, `soul` and `proof` (and drop their `beingBuilt` text if the type needs it), so the route table matches what ships Remove the `BeingBuilt` import only if nothing else uses it
  - Replace `e2e/flows/revive.spec.ts` with one test, using `./console.js`: open `/repo/acme/linkboard`, follow the `url-regex` Revive link to the package screen (`?pick=revive`), press Revive to open the plan popup, press Open the pull request to reach `/live`, follow Read the proof report to `/proof`, check the heading and the number 12,408, then `page.goBack()` and `page.goForward()` and check each URL. The revive address of a package that has a revival must lead to the popup and never say No revival yet. Use fixed strings and URLs, found in the ported screens
  - Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e` from the repo root, each exiting 0. The scan and Back flow tests must still pass
  - Walk the five screens by keyboard once and note it in the pull request. Merge `origin/main` into the branch, then open the pull request
  - _Requirements: 8.1 to 8.3, 9.1 to 9.3_

## Decided at review

- `api.ts`, `view.ts` and `extras.ts`: new exports only. Whichever branch merges second resolves any conflict.
- `tokens.css` and steering `design.md`: append in own blocks, same rule.
- `film/room/`: new files are fine.
- `router.ts`: the five `built` flags are flipped in task 6.
