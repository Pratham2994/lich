# Design Document

## Overview

Five screens move from X into four new Screen_Folders. Each folder ports X's screen file and the X folder that feeds it. The shell, router, film engine, `ui/` parts and landing stay as they are. Three kinds of shared file change, each in one task: the data files, the token files and a new Room_Stage.

| Route | Export | Screen_Folder | X source |
| --- | --- | --- | --- |
| `/repo/:owner/:name/:pkg` | `Package` | `screens/package/` | `screens/Morgue.tsx`, `morgue/*` |
| `.../revive`, `.../live` | `Revive`, `Live` | `screens/revive/` | `screens/Slab.tsx`, `darkroom/*` (the parts Slab uses) |
| `.../soul` | `Soul` | `screens/soul/` | `screens/Seance.tsx`, `seance/*` |
| `.../proof` | `Proof` | `screens/proof/` | `screens/Proof.tsx`, `darkroom/*` |

X's `darkroom/data.ts` holds the proof report and `darkroom/parts.tsx` holds the proof plate, so they belong to the proof folder. Slab imports only from `morgue/*`, not the darkroom.

## Build order

1. **Shared files (task 1).** `lib/view.ts`, `lib/extras.ts`, `lib/api.ts`, the Room_Stage, `styles/tokens.css` and `.kiro/steering/design.md`. Screen tasks cannot write these, because the screen-builder agent writes only under `screens/`.
2. **Package and soul (tasks 2 and 4).** They share no file and can run together.
3. **Revive and proof (tasks 3 and 5).** Both import parts from the package folder (`Diff`, `CopyBox`, `Board`, `useSampleLink`, `queryWith`, `doorsFor`), so they start after task 2. They only read that folder.
4. **Registry and flow test (task 6).**

## Room_Stage

X's `xray/stage.ts` and `xray/useStage.ts` draw a lit 3D room into a canvas through the app's one renderer. The web app's `film/` folder has no copy. Task 1 adds `film/room/stage.ts` and `film/room/useStage.ts`, new files only. They port X's code onto the web Engine's public methods (`add`, `remove`, `ensureBuffer`, `composite`) and the `device.ts` helpers `filmPixelRatio` and `shadowMapSize`, which X calls `filmDpr` and `shadowSize`. X's `rootZoom` is read from the same place the foundation reads the root zoom. The three scenes (`scene.ts` in the package, soul and proof folders) import the stage from `film/room/`.

If the Engine lacks a method the stage needs, task 1 stops and lists it. It does not edit the Engine.

## Data

New View_Types in `view.ts`, shaped for what the screens show:

- `PackageSheet`: per package, the drawer number, cause, short cause, year died, what was found, the call sites (`file`, `line`, `code`) and one sheet per fix kind. A sheet is a `plan` (title, line, pull request number, branch and title, change diffs, what differs, what it contains, full diff, patch name), a `redirect` (why, the fix to use instead) or `choose`.
- `DiffFile` and `DiffLine`, as in X's `morgue/data.ts`.
- `LiveStep` and the Kiro prompt text for the revive and live screens.
- `SoulCall` and `SoulView`: the ledger lines (name, call or read, count, spell, example, result, answer, note) and the totals, from X's `seance/data.ts`.
- `ProofView`: from X's `PROOF`: package, versions, replayed calls, projects, pile calls, run time, date, attack, slow-case rule and rows, allowed-difference rule, the failing call, credits and the spec excerpt.

`extras.ts` holds the values, taken from X. `api.ts` adds synchronous functions that return only View_Types: `packageSheet(id)`, `liveSteps()`, `kiroPrompt(pkg)`, `soulFor(pkg)` and `proofFor(pkg)`. Each returns `null` for a package the Sample_Data does not hold. The soul totals add up to 12,408, the same number `proofFor("url-regex")` reports as replayed.

## Tokens

Task 1 reads X's `morgue.css`, `seance.css` and `darkroom.css` (and `system.css` where those screens use it) and adds one custom property per distinct value that `tokens.css` does not already hold. The room colours (`--room-morgue`, `--veil-seance` and so on) already exist and are reused. New blocks are named Morgue, Seance and Darkroom, appended inside the Colour, Space and Motion groups after the Radiology blocks, in the file's existing order and naming (`--morgue-*`, `--seance-*`, `--darkroom-*`). `design.md` in steering gets the same lines. Screen CSS uses `var(--...)` only. Task 1 writes every token the five screens need. A screen task that finds a missing token lists it instead of adding it.

## Screen shape

Each folder follows the result screen: `index.ts` with named exports, one component per file, one `<name>.css`, a `timeline.ts` where X has a GSAP timeline, and the scene file where X has one. A screen takes `{ route }: ScreenProps`, reads its params, gets its data from `api.ts`, and returns `null` when the data is `null`. It uses `useGuide`, `useScreenHeading`, `useReducedMotion`, `useWait`, `StepLine`, `WayBack` and `Dialog` from the shell. X's `FlowSteps` maps to `StepLine` (step 2 package, step 3 fix, step 4 check, step 5 proof), and `FlowNav` maps to `WayBack` plus the screen's own large next button. X's `NotFound` is not ported.

`useMorgue`, the lit scenes and the plate hooks mount through `useStage`, so each is disposed on unmount. Motion durations and eases are read through `motion/tokens.ts`. Under reduced motion each timeline jumps to its end state.

Query state (`?pick=`, `?path=`, `?via=`, `?state=`) is read with the router's query and changed with `navigate(..., { replace: true })` where X replaces, so Back skips it.

## Registry and router

`registry.ts` adds `package`, `revive`, `live`, `soul` and `proof` as `lazyScreen` imports and adds them to `LAZY`. Task 6 also sets `built: true` for these five routes in `router.ts`, so the route table matches what ships.

## Testing

One Flow_Test, `e2e/flows/revive.spec.ts`, replaces the current file. It uses `console.ts`, so any console error or warning fails it. Steps: open `/repo/acme/linkboard`, follow the Revive link of `url-regex` to the package screen, press Revive, open the pull request from the plan popup, reach live, follow the link to the proof screen, check its URL and heading, then go Back and Forward. Expected values are fixed strings and numbers (for example "12,408"). Reduced motion is already on in `playwright.config.ts`.

## Decisions

- **One folder per route group, two exports for revive and live.** The brief says so, and both show one package's run.
- **`darkroom/*` goes to the proof folder, not the revive folder.** The brief pairs it with Slab, but Slab imports nothing from it and `Proof.tsx` imports its data and parts.
- **Room_Stage in `film/room/`, not in a screen folder.** Three screens use it, and a screen folder cannot be imported by a sibling without a cycle risk.
- **Revive and proof import from the package folder.** Copying `Diff` and `CopyBox` twice would let the copies drift. Task order keeps it safe.
- **All tokens in task 1.** The screen-builder cannot edit `tokens.css`, and one author avoids merge conflicts in a 700-line file.
- **Data in one task.** The screens depend on its types, so it goes first.
- **`StepLine` replaces X's `FlowSteps`.** The foundation already ported it, and the result screen uses it.
- **No `NotFound` port.** The router already sends unknown repos and packages to the unknown route, as the result screen relies on.
- **The existing revive Flow_Test is replaced, not added to.** It checks the Being Built heading, which no longer exists. One Flow_Test per feature keeps the suite small.
- **No screenshot or lag check.** `testing.md` puts those outside the spec.
- **Revive follows X.** A package with a revival opens the plan popup and goes on to live. A package without one gets the choose popup and the revive screen. The revive address of a package with a revival leads to the popup, so the screen never says No revival yet for it.
