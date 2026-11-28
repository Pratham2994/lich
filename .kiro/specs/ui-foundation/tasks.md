# Implementation Plan: UI Foundation

## Overview

This plan rebuilds `apps/web` in the three stages of the design's "Build order and shared files". Stage 1 (tasks 1 to 10) writes every shared file in full: the packages, the Data_Module and its types, every Design_Token and Design_Steering, the shared CSS and `ui/` parts, the app state, the whole route table, the screen registry with a stub per screen folder, every shell part, the Film_Engine with every Film_View option, and the wiring in `App.tsx` and `main.tsx`. Stage 2 (tasks 11 to 17) builds the six screens. Each screen task changes only files in its own folder under `src/screens/`, so screen tasks in one wave share no files. Stage 3 (tasks 18 to 21) writes the end-to-end tests, runs the X_Comparison and the Perf_Check, and runs the done check.

The implementation language is TypeScript with React, as the design sets. All work is on the branch `p1/ui-foundation`. Each top-level task ends with a commit and a push to that branch. The spec has one Web_PR, and each task is ticked in this file in that pull request.

Testing follows `.kiro/steering/testing.md`. There are no unit tests, no Correctness Properties and no property-based test tasks. The only tests are the three Flow_Tests in CI (scan, revive and Back) and the local X_Comparison, written in the last tasks once the screens work end to end. The Perf_Check is a local measurement. No test task is optional.

**Root checks.** Every task ends with the root scripts from the root `package.json`, run from the repo root, each exiting 0: `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Tasks 1 to 8 also run `npm run test:e2e`, because the old `e2e/home.spec.ts` still passes until the placeholder page goes. Task 9 removes that test, and Playwright fails when it finds no tests, so tasks 9 to 17 skip `npm run test:e2e`. From task 18.1 on, every task runs it again.

## Tasks

- [x] 1. Add the UI packages
  - Add to `apps/web/package.json` the dependencies `three` `^0.187.0`, `gsap` `^3.15.1`, `@fontsource/big-shoulders-display`, `@fontsource/atkinson-hyperlegible`, `@fontsource/martian-mono` and `@fontsource/caveat-brush`, each `^5.3.0`, and the dev dependency `@types/three` `^0.187.0`, as in the design's package table
  - Add no other package: no router library, no state library, no other animation library and no image diff library
  - Run `npm install` from the repo root, then `npm ls --workspace @lich/web --depth=0`, and confirm three.js 0 (release 187), GSAP 3 and each `@fontsource` package 5
  - End with the root checks, including `npm run test:e2e`
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.6_

- [x] 2. Add the Data_Module and the View_Types
  - [x] 2.1 Write `src/lib/view.ts`, `src/lib/extras.ts` and `src/lib/format.ts`
    - `view.ts`: every View_Type in the design's Data Models section, with no import from `@lich/core`
    - `extras.ts`: the values X shows that core has no field for, taken from X's `src/data.ts`: the letters, pencil notes, reason texts, call sites, Forecast sentences, last release dates, the three fix lines per package, the four repos (visibility, last scan date, package count with no result, the failure), the user `acme-dev` named Sam Okafor, the "retired" status, the souls counts, the Skeleton tree and the replay rows
    - `format.ts`: numbers through `Intl.NumberFormat("en-GB")`, nothing else
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.11_

  - [x] 2.2 Merge `main`, then write `src/lib/api.ts`
    - **First:** before writing any import, run `git fetch origin` and merge `origin/main` into `p1/ui-foundation`, so the branch has `@lich/core` at commit `0390d93` or later. Confirm that `packages/core/src/index.ts` exports `ScanResult`, `DeadEntry`, `DeadReason`, `Advisory`, `Heartbeat`, `Forecast`, `FixKind`, `CatalogueEntry` and `CatalogueSummary`
    - Add `"@lich/core": "0.0.0"` to the `apps/web` dependencies and run `npm install`. Add no project reference
    - Hold the Sample_Data as core values, as the design's "Sample_Data held as core values" lists, and map them to the View_Types with the design's mapping table. Import from `@lich/core` with `import type` only, in `api.ts` only
    - Export the design's functions (`today`, `currentUser`, `listRepos`, `findRepo`, `scanFor`, `deadPackages`, `skeletonTree`, `revivals`, `afterlifeTotals`, `replaySample`), all synchronous, with no network call, and return only View_Types
    - `today()` returns "27 Nov 2026". Each Heartbeat has X's 52 quarterly points from 2014 Q1 to 2026 Q4. `afterlifeTotals()` gives 6 and 38
    - Compute the scan steps as X does: OSV counts advisories, npm counts deprecated, GitHub shows `round(packages / 6)` source repos and the archived count, e18e counts Replace and Remove. A count of 0 archived shows as "None archived.". For `acme/linkboard` this gives 1 advisory, 2 deprecated, 214 source repos, "None archived." and 2 replacements
    - `url-regex` holds core's `stale` reason (last release 5.0.0 on 21 Apr 2019, last commit 21 Apr 2019) and is not archived. It keeps its advisory GHSA-v4rh-8p82-6h5w (severity high, affecting `<=5.0.0`, no fixed version). Its entry shows the Reason_Words "advisory" and "stale"
    - Map core's reason kinds `advisory`, `deprecated`, `archived` and `stale` to the four Reason_Words of the same name. A reason of kind `node-incompatible` or `replaceable` gets no Reason_Word
    - Each value for a real npm package is a real fact checked against npm or GitHub, or is left out. Only the Forecast probabilities and the `acme/old-admin` scan date are sample values
    - End with the root checks, including `npm run test:e2e`. The Typecheck confirms that core's source builds under the browser project
    - _Requirements: 3.5, 8.1, 8.2, 8.3, 8.4, 8.5, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 8.13, 8.14, 8.15, 24.2_

- [x] 3. Write every Design_Token, Design_Steering and the motion reader
  - Write `src/styles/tokens.css`: every distinct value in X's `src/styles/tokens.css`, `film.css`, `shell.css`, `landing.css`, `admissions.css`, `repos.css` and `scan.css` becomes one custom property on `:root`. The file holds nothing else
  - Order the file by role, then by group (Shared, Lobby, Radiology), then by screen block inside each Room group, with a comment heading each block. The screen blocks are: Lobby (sign in with its callback, install) and Radiology (landing, repos, scanning, result). Shell tokens sit in Shared
  - Write every screen's block in full now, with its lines in Design_Steering. Screen tasks never edit `tokens.css` or Design_Steering
  - Keep X's names for the shared core tokens and use the design's naming: `--<room>-<what>`, the shared scales (`--space-14`, `--text-10-5`, `--dur-160`), the breakpoint tokens `--bp-narrow` 1023px, `--bp-phone` 640px and `--bp-short` 800px, and the `--z-<layer>` stacking tokens
  - Make every duration and wait a `--dur-*` token, including the callback's 2.6 s, the install's 900 ms, the scan's 4.8 s, the scan-done wait of 1,100 ms, the Toast's 5 s, the waits of 400 ms and 4 s and each reduced-motion value. Make every CSS easing an `--ease-*` token and every GSAP ease an `--ease-js-*` token
  - Write `.kiro/steering/design.md` with the front matter `inclusion: fileMatch` and `fileMatchPattern: "apps/web/**"`. List every token by name and value under Colour, Type, Space and Motion, each with Shared, Lobby and Radiology groups, every token in exactly one group. Say which token or named constant each motion uses
  - Write `src/motion/tokens.ts`: read the `--dur-*` and `--ease-js-*` values from the `:root` rule once at start and export `ms(name)`, `sec(name)` and `ease(name)`. An unknown name throws
  - End with the root checks, including `npm run test:e2e`
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.8, 4.9, 4.10_

- [x] 4. Write the shared CSS and the `ui/` parts
  - Write `src/styles/base.css`, `shell.css` and `film.css` with the rules that two or more screens share: the large plain button, the ghost button (`btn btn-ghost`), the paper form, the stamp ink, the lightbox and the film base. A rule only one screen uses waits for that screen's task
  - Show focus as a 3 px `--pencil` outline 3 px from the element. Make every control at least 44 px tall at widths up to 1023 px. Under Reduced_Motion, stop every CSS animation
  - Draw every action in the shared parts as a native `a`, `button` or form control, never a click handler on a `div` or `span`, so Tab reaches it and Enter or Space uses it. The shell and screen tasks follow the same rule
  - Use only `var(--...)` for colour, type, space and motion values. Give each `@media` rule a comment naming its breakpoint token
  - Write the `ui/` parts: the shared SVG pencil and stamp filter definitions, `Hand`, the pencil marks (circle, arrow, tick, strike), the icons, `Clips`, `FilmEdges`, `BlankFilm` with its moving scan line, and `TinyFilm`
  - End with the root checks, including `npm run test:e2e`
  - _Requirements: 4.5, 15.1, 16.2, 16.3, 16.4, 16.5, 18.1_

- [x] 5. Write the app state and the shared hooks
  - Write `src/shell/app-state.tsx` as the design's App state section sets: the Session in `sessionStorage["lich-session"]`, starting signed out and not installed, with an in-memory fallback that starts signed out; `signIn()`, `setInstalled(true)` and `signOut()`; `useGuide(note, mood, corner)` that keeps the same key for the same note, mood and corner; `toast()` with at most three Toasts, oldest dropped first, and a Toast without an action removed after the 5 s token; `toastLater(ms, t)` with its timer in the context; and `floor`
  - Write `src/shell/hooks.ts`: `useReducedMotion`, `useMedia` built from the three breakpoint numbers, `useWait` returning `"none"`, `"blank"` after 400 ms and `"long"` after 4 s from the motion tokens, and `useScreenHeading` that focuses the `h1` with `preventScroll`
  - End with the root checks, including `npm run test:e2e`
  - _Requirements: 5.10, 7.1, 7.2, 7.3, 7.4, 7.5, 11.4, 12.3, 12.4, 12.5, 18.1, 18.2, 24.7_

- [x] 6. Write the Router and the screen registry
  - [x] 6.1 Write `src/router.ts`
    - Write the whole route table from the design: all 16 rows with path, name, Room, floor, title, `built` flag and the Being_Built_Screen name. No screen task edits this file
    - `parse()`: patterns in X's order, a trailing slash treated as no slash, path parts decoded with `decodeURIComponent`, a malformed part or an `owner/name` missing from the Sample_Data giving `unknown` in the radiology Room, and `key` as name plus path
    - `navigate()` with push and replace, `idx` in `history.state` (0 for an entry with no state), `EntryState` with `idx` only, a push to the exact current path and query doing nothing, plus `back()`, `withState()` and `useRoute()`
    - One `click` listener on `document` that captures a link only for button 0, no modifier key, no `target`, no `download`, the same origin and a path outside `/api/`
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.11, 6.1, 6.2, 6.5, 26.2_

  - [x] 6.2 Write `src/shell/lazy.tsx`, `src/screens/registry.ts` and the six stubs
    - `lazyScreen(load)` with `preload()`, rendering at once once loaded, suspending on the one fetch before that, and clearing its cached promise and rethrowing on failure. Do not use `React.lazy`
    - `registry.ts`: one loader per route name. The Landing is imported directly so it is in the main chunk. The other five screen folders are `lazyScreen` loaders. The Being_Built_Screen routes map to `src/shell/BeingBuilt.tsx` in the main chunk
    - One stub `index.ts` in each of `landing/`, `sign-in/`, `install/`, `repos/`, `scanning/` and `result/` under `src/screens/`. Each stub renders `<main id="main" tabindex="-1">`, its `h1` with X's copy and its Guide_Note, and calls `useScreenHeading`
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 5.10, 18.3, 18.5, 26.2_

- [x] 7. Write the shell parts
  - [x] 7.1 Write the Edge_Strip `src/shell/EdgeStrip.tsx`
    - A `header` with a `nav` labelled "Where you are" and an ordered list. `items(route, session)` returns X's items for every route in the table, including the scanning failure label "Exposure stopped", "Lockfile pending" and the Being_Built_Screen routes
    - "Lich radiology" links to `/repos` signed in and `/` signed out. "Film cabinet" shows only signed in. The current item is a `span` with `aria-current="page"`
    - 36 px tall on a desktop and 44 px on a phone, where it scrolls sideways, with X's narrow-screen behaviour for items after the third
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_

  - [x] 7.2 Write the Lift_Panel and the Account_Menu
    - `src/shell/LiftPanel.tsx`: a `nav` labelled "Rooms", the floor display with `role="status"` and "Floor `<floor>`", and the three buttons with X's labels and lit rules, 92 px wide on a desktop and a bottom row on a phone
    - The floor tick steps through G, B1, B2, B3, B4, B5 one floor at a time, each step the shorter of 150 ms and 520 ms divided by the number of steps, the arrow lit until 260 ms after the last step, all from motion tokens. Under Reduced_Motion the display jumps at once
    - Signed out: the "Sign in" link. Signed in: the "Account" button with "SO" and `aria-expanded`
    - `src/shell/AccountMenu.tsx`: "Signed in as" `acme-dev`, "Manage repos on GitHub" in a new tab with `rel="noreferrer"`, and "Sign out", which closes the menu, signs out, pushes `/` and raises "Discharged.". Esc closes it and focuses "Account". A `pointerdown` outside closes it. A route change closes it
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 12.9_

  - [x] 7.3 Write the Guide and the Toast_Stack
    - `src/shell/Guide.tsx`: an `aside` labelled "Guide" in the corner the screen asks for, a polite live region for the note and the always-present live region for Toasts
    - The writing timeline as X does it: the hand rises 26 px and fades in over 0.22 s, the note opens over `min(1.1, 0.25 + 0.024 × characters)` seconds in `max(8, round(0.9 × characters))` steps, and the hand bobs while it writes. The step rule is named constants in this file. Then the mood mark: the strike for error, the tick for success, the tap loop for loading. The timeline runs in a `gsap.context` that is reverted on the next note and on unmount
    - Tuck the note while scrolled more than 40 px. At widths up to 1023 px use the film tape, tuck after 5 s, and pin under the Edge_Strip when the tape would cover a visible `[data-guide-avoid]` element. Under Reduced_Motion show the note whole
    - While a Toast is up, write the newest Toast in the note's place
    - `src/shell/Toasts.tsx`: an ordered list of film tapes in red pencil with X's peek and fan on hover or focus, each with its text, its action (which also dismisses) and a dismiss button "Dismiss: `<text>`". It supports every note of 12.1 and 12.2
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 12.1, 12.2, 12.3, 12.6, 12.7, 12.8_

  - [x] 7.4 Write the Dialog `src/shell/Dialog.tsx`
    - A native `dialog` opened with `showModal()`, with the design's props and X's five paper variants
    - On open, remember the opener and focus the title with no focus ring. Tab order: content, actions, then "Close" last in the markup and drawn top right
    - Esc, "Close" and a backdrop click close it. On close, focus the opener only if it is still in the page and not inside an `inert` page
    - Up to 640 px wide, open as a bottom sheet with the actions fixed at the bottom
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7_

  - [x] 7.5 Write the Sample_Stamp, Step_Line, Way_Back and Being_Built_Screen
    - `src/shell/SampleStamp.tsx`: "Sample data" with "Synthetic repo. Not a real patient.", red, with the shared ink filter, a tilt prop and `role="note"`
    - Build the Way_Back and the Step_Line as X shows them at the X_Commit `68b2ec8`, which Pratham approved (19.9)
    - `src/shell/WayBack.tsx`: the in-page way back with a label and a link, carrying `data-rd="RD2"`. Where X lacks one on a screen, draw it from X's ghost button (`btn btn-ghost`) in that screen's action row (19.12)
    - `src/shell/StepLine.tsx`: an ordered list labelled "Steps" with the five steps of 19.10, `aria-current="step"` on the current one and the next step named, carrying `data-rd="RD3"`. Where X lacks one on a screen, draw it from X's mono labels and pencil marks: the steps as mono labels, a pencil tick on done steps, a pencil circle on the current one, and "Next: `<next step>`" in the pencil hand (19.12)
    - `src/shell/BeingBuilt.tsx`: X's phase 1 screen with the unexposed film, the Room's floor, "`<screen name>`: being built.", the Room's pencil line, X's detail text, "Unexposed film · `<path>`", the Primary_Action "Back to the `<owner>`/`<name>` film" on a repo route (with a ghost "Back to radiology" beside it) or "Back to radiology" otherwise, and the Guide_Note "Wrong floor. Try radiology." (mood empty)
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 11.11, 15.1, 15.2, 19.9, 19.10, 19.12, 26.1, 26.2, 26.3, 26.4, 26.5_

  - [x] 7.6 Write the Page_Stage and the Veil
    - `src/shell/PageStage.tsx`: on a route `key` change, measure the current page once, close any open `dialog` in it, render the old page as `out` (fixed at its box, `inert`, `aria-hidden="true"`, `pointer-events: none`, on top) and the new page as `in`, taking input at once. Scroll the window to the top
    - The three kinds of motion in the design's table (same Room, morgue drawers, Room change), with every duration and ease from motion tokens and the distances and delays as named constants in this file. Every transition ends within 700 ms
    - A route change during a transition kills its tweens, drops every leaving page and shows the new route at rest. A Screen_State change on the same path updates in place with no transition. Under Reduced_Motion there is no motion and no Veil
    - `Suspense` fallback `null`. A small error boundary around each page leaves the screen area empty and raises "That did not work. Nothing changed. Try again."
    - `src/shell/veil.ts`: X's light for each Room (lightbox blink, tube strike with two false starts, match and amber candles, red safelight), with `pointer-events: none`
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 5.9, 6.8, 6.9, 6.10, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9_

- [x] 8. Write the Film_Engine
  - [x] 8.1 Write the scene code in `src/film/`
    - `device.ts`: pixel ratio `min(devicePixelRatio, 2)`, or 1.5 on `(max-width: 1023px), (pointer: coarse)`; shadow size 1,024 px, or 512 px on that query
    - `shaders.ts`: the bone and film composite shaders, using X's shader maths
    - `skeleton.ts`: the Skeleton from `skeletonTree()` as X builds it: 5 neck bones, 8 chest vertebrae with one rib per child package, 5 lower-back bones, meshes tagged with package names and fractures at the three dead packages
    - `skin.ts`: the Landing skin as one closed surface from `three/addons/objects/MarchingCubes.js`, on a grid of 76, or 58 on the narrow or coarse query
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 17.3, 17.4, 17.12, 17.13_

  - [x] 8.2 Write the engine, the Film_View and their loading
    - `engine.ts`: `Engine.get()` makes one `WebGLRenderer` on a canvas never in the page, or returns `null` with no console message when WebGL is missing. It compiles the two film programs before building the Skeleton and the skin, and keeps one Skeleton scene, one skin scene and one quad for its life
    - `view.ts`: a Film_View with its own camera, half-float multisampled targets, composite material and 2D canvas, supporting every `FilmOptions` field in the design (full and close-up modes, framing, skin, second exposure, close-up target, pose, turn, auto scan and `onFrame` with projected points)
    - One `requestAnimationFrame` loop while a view is registered and the tab is visible. A view draws only while its canvas is in the viewport. Under Reduced_Motion a view draws only when dirty
    - `dispose()` stops the view's observers and frees its targets and material. The shared scenes stay
    - `load.ts`: starts `import("./engine")` at app start in its own chunk and clears its cached promise on failure. `useFilm.ts`: creates the view after mount and disposes it on unmount or on a change of `deps`
    - Set the read-only test handle `window.__lichFilm` with `views`, `geometries`, `textures` and `openingScanAt`
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 17.1, 17.2, 17.5, 17.6, 17.7, 17.8, 17.9, 17.10, 17.11_

- [x] 9. Wire the app together
  - Replace `src/App.tsx` with the shell layout: the "Skip to the screen" link first in the tab order, the shared SVG definitions, the Edge_Strip, the Lift_Panel, the stage with the Page_Stage, and the Guide. Set `document.title`, `html[data-room]` and `html[data-screen]` per route
  - Replace `src/main.tsx`: import the eight `@fontsource` weight files and the stylesheets, start the engine load, set `gsap.config({ nullTargetWarn: false })`, set `history.scrollRestoration = "manual"`, wait for the four first faces or 1,500 ms at most, then mount
  - Preload every other screen's chunk in idle time 1.2 s after the engine loads, or 4 s after start if the engine has not loaded by then
  - `index.html`: X's title and theme colour, keeping `lang="en-GB"`
  - `vite.config.ts`: add the build-only plugin that puts a `<link rel="preload" as="font" type="font/woff2" crossorigin>` in the head for each of the four first faces (Latin subset), and set `build.chunkSizeWarningLimit` to 800 kB. Keep the React plugin and the preview port 4173
  - Delete `e2e/home.spec.ts`, because its "Lich" check no longer holds. Task 18.1 replaces it with the Flow_Tests
  - After `npm run build`, confirm `dist/index.html` has the four preload links and that the built chunk holding GSAP still has GSAP's notice comment
  - End with the root checks. Skip `npm run test:e2e` until task 18.1
  - _Requirements: 2.1, 2.2, 2.3, 2.6, 3.4, 5.9, 5.11, 5.12, 16.1, 16.6, 16.7, 17.9, 17.10, 18.4_

- [x] 10. Checkpoint: the foundation works
  - Before this checkpoint closes, make these foundation fixes in the shared files. Each one follows X at the X_Commit (1.9, 1.10)
  - Token greps: the CSS grep skips each `@media` and `@container` line that carries a comment naming its breakpoint token, and the script grep matches timing keys and timer calls as whole words only. Both greps in the design's Design tokens section return nothing (4.13, 4.14, 4.15)
  - Engine start-up: remove the pixel readback and keep the warm-up draw, so Chromium logs no "GPU stall due to ReadPixels" warning (16.8, 17.11)
  - Sign out: replace the current history entry with `/` instead of pushing it (6.11, 10.10)
  - Blank film: under Reduced_Motion, show its scan line still at the top of the film (16.10, 18.1)
  - Focus ring: a 3 px `--pencil` outline 2 px from the element (16.2)
  - Root zoom: add X's large-monitor root zoom as Design_Tokens with the values and limits of 4.17, and apply it to the whole page. The film pixel ratio is the device pixel ratio times that zoom, capped at 2, or at 1.5 on the narrow or coarse query (4.17, 17.3)
  - Stacking: set the stacking tokens to X's values: the leaving page 30, the Veil 35, the Guide 45, the Account_Menu 60 and the Guide during a Toast 70, with every Dialog in the top layer through `showModal` (4.16)
  - Edge_Strip: between 641 px and 1023 px, give each link a tap area at least 44 px tall through invisible padding or a pseudo-element. The drawn strip stays 36 px tall (9.1, 9.9, 16.5)
  - Missing files: the built Landing requests no file that is not there, so the browser logs no 404, for example for the favicon (16.8)
  - Add each new or changed token to both `tokens.css` and Design_Steering
  - Run the root checks. Skip `npm run test:e2e` until task 18.1
  - By hand, in `npm run preview` run in your own terminal: every route shows its stub or the Being_Built_Screen with the right title, Edge_Strip and lit lift button; Back and Forward move through the visited routes; a reload keeps the screen and the Session
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.9, 1.10, 4.13, 4.14, 4.15, 4.16, 4.17, 6.11, 9.1, 9.9, 10.10, 16.2, 16.5, 16.8, 16.10, 17.3, 17.11, 18.1_

- [x] 11. Build the Landing
  - [x] 11.1 Build the Landing hero
    - Changes only files in `src/screens/landing/`, replacing its stub. Never edits `tokens.css`, Design_Steering or any other shared file. A gap goes through the Foundation_Fix route in the Notes
    - The first viewport, with no engine needed: the headline with "with proof." in the pencil hand, the line, "Scan a repo with GitHub" (to `/repos` signed in, `/sign-in` signed out), "Try the sample" and the note
    - The hero Film_View with `skin: true`, `autoScan`, the slow turn and X's framing rules. The opening in `timeline.ts` with its times as named constants: lit at 0.1 s, dimmed at 0.17 s, lit at 0.26 s, snaps at 0.36 s, 0.48 s and 0.6 s, the stamp at 0.7 s, the scan at 0.75 s, the jaw drop and the skin closing from the head down
    - Idle: the skull turns to the copy from 2.6 s to 6.2 s, blinks after 4.3 s, and a faint pass runs every 7.5 s. Fine pointer: the lens under the native cursor, the three fracture notes inside it, the skull turning and blinking on rest, and "Look closer." until the lens is used. Touch: the lens tour every 2.6 s from 0.9 s and a tap holding it for 4.2 s
    - The Sample_Stamp on the hero film, the Guide_Note "Hold still. This won’t hurt.", and no Way_Back
    - End with the root checks. Skip `npm run test:e2e` until task 18.1
    - _Requirements: 1.5, 4.11, 4.12, 7.6, 7.7, 15.3, 19.1, 19.2, 19.13, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.10_

  - [x] 11.2 Build the Landing below the fold
    - Same file ownership as 11.1
    - The treatments section with its Film_View and the three treatments in pencil, played once at 72% of the viewport with ScrollTrigger `once`
    - The proof preview with its ghost second exposure, the count to "12,408 of 12,408 calls match", the attack bars "over 10 s" and "2 ms", "Read the full sample proof" and "Run the replay again", played once at 70% of the viewport
    - The afterlife section with six small films linking to `/afterlife/<package>`, "6 revivals. 38 projects protected." and "See every revival"; the closing call with both buttons; and the footer links and line
    - The Sample_Stamp on the treatments film and the proof preview. `?to=proof` scrolls to the proof section after mount
    - End with the root checks. Skip `npm run test:e2e` until task 18.1
    - _Requirements: 1.5, 4.11, 4.12, 15.3, 19.13, 20.11, 20.12, 20.13, 20.14_

- [x] 12. Build the Sign_In_Screen and the Callback_Screen
  - Changes only files in `src/screens/sign-in/`, replacing its stub. Never edits `tokens.css`, Design_Steering or any other shared file. A gap goes through the Foundation_Fix route in the Notes
  - The three Sign_In_Screen states of the design's table, word for word from X, with "Sign in with GitHub" to `/auth/callback` ("Try again" in the error state)
  - In every state, the Way_Back "Back to the front page" to `/` and the Step_Line at step 1 with the next step named, as X has them at the X_Commit
  - The Callback_Screen: "Signing you in.", the wristband printer with `acme-dev` and "Sam Okafor · admitted 27 Nov 2026" (band in over 1.4 s in 28 steps, lines 0.18 s apart, the lamp blinking), and the "Next:" link. It signs the Session in on mount and, after 2.6 s (1.4 s under Reduced_Motion), replaces its entry with `/repos` if installed or `/install` otherwise. The timer clears on unmount
  - End with the root checks. Skip `npm run test:e2e` until task 18.1
  - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 6.2, 7.3, 7.8, 11.11, 19.1, 19.3, 19.4, 19.11, 19.13, 21.1, 21.2, 21.3, 21.4, 21.5_

- [x] 13. Build the Install_Screen
  - Changes only files in `src/screens/install/`, replacing its stub. Never edits `tokens.css`, Design_Steering or any other shared file. A gap goes through the Foundation_Fix route in the Notes
  - "What may Lich do?" with forms C-1 and C-2 as radio inputs in a fieldset, C-2 chosen first and marked "Recommended". The chosen form signs "Sam Okafor" over 0.55 s in 12 steps, and the other shows "Sign this one instead"
  - The Primary_Action "Continue to GitHub" with the Way_Back "Back to the front page" to `/` in the same row, whether or not the Session is installed. On click the button reads "Opening GitHub", is disabled, and after 900 ms (200 ms under Reduced_Motion) the entry is replaced with `?state=installed`
  - The Step_Line at step 1 with the next step named, in the default state only
  - `?state=installed`: "Installed on 4 repos.", the repo line, the stamp "Filed", the Primary_Action "Open the film cabinet" to `/repos`, the Way_Back "Change the access" to `/install`, the Session marked installed and the success Guide_Note
  - End with the root checks. Skip `npm run test:e2e` until task 18.1
  - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 6.2, 7.4, 7.8, 19.1, 19.5, 19.11, 19.13, 22.1, 22.2, 22.3, 22.4, 22.5, 22.6_

- [x] 14. Build the Repos_Screen
  - Changes only files in `src/screens/repos/`, replacing its stub. Never edits `tokens.css`, Design_Steering or any other shared file. A gap goes through the Foundation_Fix route in the Notes
  - The default state from the design's table: "Film cabinet.", the line, the search "Find a repo", "Install on more repos", the Step_Line at step 1 with the next step named, the drawer "ACME A to Z" with four jackets and the Sample_Stamp
  - No in-page Way_Back in any state, because X has none here at the X_Commit
  - Each jacket is one large link with X's small film and verdict, to its Scanning_Screen when never scanned or failed, else to its Result_Screen
  - The first visit of a page load shows the loading state for 900 ms unless Reduced_Motion. `?state=loading`, `?state=empty` (the Primary_Action "Install the GitHub App", no stamp, search disabled) and `?state=nomatch` (search text `acme/payroll`, the Primary_Action "Clear the search", "Install on that repo") as the design's table sets. Typed search filters on the lower-cased trimmed text
  - End with the root checks. Skip `npm run test:e2e` until task 18.1
  - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 11.11, 15.3, 19.1, 19.6, 19.11, 19.13, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.9_

- [x] 15. Build the Scanning_Screen
  - [x] 15.1 Build the scan and its finish
    - Changes only files in `src/screens/scanning/`, replacing its stub. Never edits `tokens.css`, Design_Steering or any other shared file. A gap goes through the Foundation_Fix route in the Notes
    - The machine "Lich Radiology unit 2" with its lamp, the Film_View (`mode: "full"`, fractures only for the repo's dead packages), the pencil marks, edge print and Sample_Stamp; the repo name as `h1`, the Step_Line at step 1 with the next step named, the counter, the step log from `scanFor()` and the found list
    - The Way_Back "Your repos" to `/repos` at the foot of the scan side, in every state, as X has it at the X_Commit
    - One 4.8 s timeline: bones in build order with the scan line under the newest, the counter to the package count in 60 steps, step `i` done at `i/5`, each fracture circled as its bone shows, and the jaw opening 0.42 rad over 0.16 s and closing once at the first fracture
    - Done: "Film ready. Open it now" and, after 1,100 ms (1,600 ms under Reduced_Motion), replace the entry with the Result_Screen. After "Scan again" this lands back on the same history slot, so the history length does not grow (RD5)
    - Leaving early calls `toastLater` for 2.4 s with "`<owner>/<name>`: 3 fractures found." (or "1 fracture found", or "clean film") and "See the film". Under Reduced_Motion show the finished state at once
    - End with the root checks. Skip `npm run test:e2e` until task 18.1
    - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 6.2, 6.6, 15.3, 19.1, 19.7, 19.11, 19.13, 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.13_

  - [x] 15.2 Build the failure states and the lockfile Dialog
    - Same file ownership as 15.1
    - `acme/legacy-cron`: the fogged blank film, X's title and text, "Show how to add one", "Back to repos" and step 1 failed with "No package-lock.json found."
    - `LockfileDialog.tsx`: the Dialog "Add a package-lock.json" with "Lich radiology · Note 4", X's steps, `npm install --package-lock-only`, "I added it. Scan again" and "Close"
    - `?state=access-lost`, `?state=rate-limited` (countdown from 2:00 and the disabled "Try again in `<m:ss>`" that becomes "Try again" at 0:00) and `?state=error`, each with X's film reveal, copy, buttons, failed step and Guide_Note from the design's table
    - Each failure state keeps the Way_Back "Your repos" at the foot of the scan side, and also shows its Primary_Action and its "Back to repos" button, as X has both
    - End with the root checks. Skip `npm run test:e2e` until task 18.1
    - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 11.11, 13.6, 19.7, 19.13, 24.8, 24.9, 24.10, 24.11, 24.12_

- [x] 16. Build the Result_Screen
  - [x] 16.1 Build the film and the report sheet
    - Changes only files in `src/screens/result/`, replacing its stub. Never edits `tokens.css`, Design_Steering or any other shared file. A gap goes through the Foundation_Fix route in the Notes
    - Left: the turning Film_View (`autoScan`, turn base −0.06, amplitude 0.38, speed 0.16), lettered pencil circles, the bone tip and the Sample_Stamp. Right: "Radiologist’s report · `<owner>/<name>`", the heading, "Scan again" (replacing the entry with the Scanning_Screen, RD5), "Last scanned `<date>`" and the Step_Line at step 2 with the next step named
    - The sticky row at the foot of the report sheet, as X has it at the X_Commit: the Way_Back "Your repos" to `/repos` and the Primary_Action "Open `<first dead package>`" to that package's route
    - The arrival timeline as the design sets it, with the 22-step scan line
    - Fine pointer picking with a 6 px tolerance and X's tip text; a click on a dead bone pushes its package route. Touch shows the name for 2.6 s and opens a dead package
    - Each entry shows the package's Reason_Words from the Data_Module, out of the four: "advisory", "deprecated", "archived" and "stale". `url-regex` shows "advisory" and "stale"
    - Each entry in `Entry.tsx`, with `Heartbeat.tsx` (the ECG strip from the 52 points, ending in a flatline, with "Last release `<date>`") and `StepWedge.tsx` (Pulse with ten steps). Fix buttons to `?pick=<fix>`, the recommended one primary, "Replace with undici" for `request`
    - Headings "Three fractures." and "One fracture.", and the Guide_Notes in the bottom left, including "903 bones. One broken. Start with B." for `acme/old-admin` (RD4)
    - End with the root checks. Skip `npm run test:e2e` until task 18.1
    - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 6.1, 6.6, 8.10, 15.3, 19.1, 19.8, 19.11, 19.13, 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.9_

  - [x] 16.2 Build the clean, loading and failed-scan states
    - Same file ownership as 16.1
    - `acme/billing-api`: "Clean film.", X's line, "Nothing to set.", the checks list, the clean actions with the Primary_Action "Scan another repo" to `/repos` beside "Browse the afterlife", and the success Guide_Note. The sticky row holds only the Way_Back "Your repos", as X does at the X_Commit
    - `?state=loading`: "Developing.", three blank entries "Developing film `<i>` of 3", a dark film, and the Guide_Note "Developing the film." that changes to "Reading `<packages>` packages." after 4 s. The sticky row is hidden while loading
    - `acme/legacy-cron`: replace the entry with its Scanning_Screen
    - End with the root checks. Skip `npm run test:e2e` until task 18.1
    - _Requirements: 1.5, 1.9, 1.10, 4.11, 4.12, 6.2, 19.8, 19.13, 19.14, 25.10, 25.11, 25.12_

- [x] 17. Checkpoint: the six screens work end to end
  - Run the root checks. Skip `npm run test:e2e` until task 18.1
  - Run the two token greps in the design's Design tokens section and expect no output from either
  - By hand, in `npm run preview` run in your own terminal: walk Landing, sign in, callback, install, repos, the `acme/linkboard` result, "Scan again" and "Revive", and compare each screen with X side by side
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 18. Write the Flow_Tests
  - [ ] 18.1 Point Playwright at the flows and write the scan flow
    - In `playwright.config.ts`, set `testDir` to `e2e/flows`. Keep the web server on port 4173 and the rest of the config
    - Add a shared console check in `e2e/flows/` that fails a test on any console error or warning from the page. It has no filter list yet
    - Write `e2e/flows/scan.spec.ts`: from `/` through "Scan a repo with GitHub", "Sign in with GitHub", the Callback_Screen, "Continue to GitHub", "Open the film cabinet" and the `acme/linkboard` jacket, then note `history.length`, choose "Scan again" and wait for the scan to land back on `/repo/acme/linkboard`. Pass only when the path is `/repo/acme/linkboard`, `history.length` equals the noted value and the page shows "Three fractures." and "1,284 packages read."
    - Expected values are plain fixed values, with no Node comparison function
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 2.2, 2.3, 16.8, 29.1, 29.2, 29.7, 29.8, 29.9_

  - [ ] 18.2 Write the revive flow
    - Write `e2e/flows/revive.spec.ts`: from `/repo/acme/linkboard`, choose "Revive" on the `url-regex` entry. Pass only when the path is `/repo/acme/linkboard/url-regex`, the query has `pick=revive`, the page shows "Package detail: being built.", and "Back to the acme/linkboard film" returns to `/repo/acme/linkboard`
    - Use the shared console check and plain fixed values
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 29.3, 29.7, 29.8_

  - [ ] 18.3 Write the Back flow
    - Write `e2e/flows/back.spec.ts` with the three parts of the design's Back flow: walk the scan flow, press Back four times and check `/repos`, `/install?state=installed`, `/sign-in` and `/` in that order, press Forward once and check `/sign-in`, then load `/repo/acme/linkboard` and check "Three fractures."
    - Open the lockfile Dialog on `/repo/acme/legacy-cron/scanning`, press Back and Forward, and pass only when no `dialog[open]` exists
    - Follow links through the In_Scope_Routes in a fixed loop ten times, and pass only when the `canvas` count and the `window.__lichFilm` counts after the last loop equal those after the first
    - Use the shared console check and plain fixed values
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 17.8, 29.4, 29.5, 29.6, 29.7, 29.8_

- [ ] 19. Write and run the X_Comparison
  - [ ] 19.1 Write the still screenshot comparison
    - `playwright.x.config.ts`: the Desktop 1440x900, Tablet 768x1024 and Phone 390x844 (with `isMobile` and `hasTouch`) projects in Chromium at pixel ratio 1 with `reducedMotion: "reduce"`; `snapshotPathTemplate` inside `test-results/x/`; the constant `X_COMMIT` set to `68b2ec8` and `OPEN_DIFFERENCES` empty until task 19.3 checks X, both printed at the start of the run; and a global setup that fetches `http://localhost:5200` and fails with the design's message naming the URL and `npm run dev` in X's folder
    - `e2e/x/states.ts`: the 31 State_List entries with their actions
    - `e2e/x/compare.spec.ts`: the seven steps of the design (both pages live, the same `sessionStorage` session, X's `.states` control hidden, the same actions, fonts and canvases ready, the fallback only for differences in `OPEN_DIFFERENCES`, X's screenshot saved as the expected image, `toHaveScreenshot` with `maxDiffPixelRatio: 0.01` and Playwright's default threshold, and the console check)
    - Add the workspace script `test:x` (`vite build && playwright test -c playwright.x.config.ts`), the root script `"test:x": "npm run test:x --workspace @lich/web"` and the config file to `apps/web/tsconfig.json` `include`. Leave the CI_Workflow unchanged
    - Do not count a run of the comparison yet. The first real run is task 19.3
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 16.8, 28.1, 28.2, 28.3, 28.5, 28.6, 28.7, 28.8, 28.9, 28.10, 28.11, 28.13, 29.9_

  - [ ] 19.2 Write the motion frame comparison
    - `e2e/x/frames.ts`: the seven motions of the design's frame table, with their start points and frame times
    - At Desktop without Reduced_Motion, install and pause the page clock in both pages before load, wait for the start point, advance with `page.clock.runFor()` to each frame time, and pause every `document.getAnimations()` entry at the frame time before each screenshot. The Lift_Panel tick screenshot is clipped to the Lift_Panel
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 28.4, 28.5_

  - [ ] 19.3 Run the X_Comparison against the X_Commit
    - Check out the X_Commit `68b2ec8` in X's folder and start X with `npm run dev` in your own terminal, so it serves `http://localhost:5200`
    - Set `X_COMMIT` in `playwright.x.config.ts` to `68b2ec8`, if task 19.1 has not already
    - Look at X at `68b2ec8` and set `OPEN_DIFFERENCES` to the Recorded_Differences X still lacks there, as the design's "Recorded Differences and their regions" table says. RD2, RD3 and RD4 are expected closed, so the list is expected to be empty
    - Where X's Way_Back or Step_Line at the X_Commit differs from the Web_App, match X through a small foundation change (19.9)
    - Run `npm run test:x` until every comparison passes. Fix only the Web_App. Never edit X, never loosen the 1% limit or the per-pixel threshold, and never hide a region outside `OPEN_DIFFERENCES`
    - Record "`<n>` of `<n>` screenshots match", the X_Commit, and each hidden element with its Recorded_Difference or "The X_Comparison hid nothing.", for the Web_PR
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 1.5, 1.6, 19.9, 28.5, 28.8, 28.12, 28.13, 30.2, 30.8_

- [ ] 20. Write and run the Perf_Check
  - [ ] 20.1 Write the Perf_Check
    - `playwright.perf.config.ts` and `e2e/perf/perf.spec.ts`: the Desktop profile with no throttling and the Phone profile with touch, a 4x CPU slowdown, 1.6 Mbps download and 150 ms latency through a Chromium DevTools session; a fresh browser context per run and the median of 5 runs
    - The same init script in both apps records every number in the design's Perf_Check table, and the test counts frames over 50 ms in the five moves of 27.4
    - The test prints one table with both apps' numbers and fails when any Web_App number is worse than X's by more than 10%
    - Add the workspace script `test:perf` (`vite build && playwright test -c playwright.perf.config.ts`), the root script `"test:perf": "npm run test:perf --workspace @lich/web"` and the config file to `apps/web/tsconfig.json` `include`
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5_

  - [ ] 20.2 Run the Perf_Check against X at the X_Commit
    - Runs after task 19.3, with X still at the X_Commit
    - In X's folder, run `npm run build`, then `npm run preview` in your own terminal, which serves X's production build on port 5200
    - Run `npm run test:perf`. If a number is worse than X's by more than 10%, fix the Web_App and run it again. The design's next step for a hitch on sign out or remount is a small render target pool in the engine
    - Record the table for the Web_PR
    - End with the root checks, including `npm run test:e2e`
    - _Requirements: 27.5, 27.6, 30.3_

- [ ] 21. Run the done check
  - [ ] 21.1 Run the final checks
    - From the repo root on Windows, run `npm ci`, then `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e`, and record `node --version` and each exit code. Each must exit 0
    - Run the two token greps and expect no output. Confirm the built chunk holding GSAP still has GSAP's notice comment
    - Confirm `git diff origin/main -- .github/workflows/ci.yml apps/web/vercel.json apps/web/api apps/web/test` shows no change
    - Run `git diff --name-only origin/main` and confirm the diff holds only the design's file tree, `.kiro/steering/design.md`, the root `package.json`, `package-lock.json` and this spec's files, and that no file was copied from X
    - Run `git status --porcelain` in X's folder and confirm X has no change beyond its git-ignored build output
    - Check the diff for secrets and `.env` files
    - Confirm that every place where the Web_App differs from X is a Recorded_Difference in the design, with its reason and region, and that the design names each point the sources leave silent with the choice made
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.7, 1.8, 2.3, 2.4, 2.5, 3.4, 4.5, 29.10, 30.5_

  - [ ] 21.2 Prepare the Web_PR text, tick the tasks and commit
    - Write the Web_PR text in the task report, not as a file. Title: a short imperative sentence such as `Add the UI foundation and first six screens`, with no AI credit line, co-author trailer or emojis
    - State the X_Comparison result as "`<n>` of `<n>` screenshots match" with the X_Commit, the Perf_Check table for both apps, each Recorded_Difference with its reason and whether it is open or closed at the X_Commit, and each element the X_Comparison hid or "The X_Comparison hid nothing."
    - State the Windows results from task 21.1. Add empty result lines for `npm run dev` in `apps/web` on Windows and macOS and for the root commands on macOS, which a team member fills in by hand, and for the Preview_Deployment checks of task 21.3
    - Tick the finished tasks in this file. Stage files by name and commit with a short imperative subject and no AI credit line or co-author trailer
    - Merge the latest `origin/main` into `p1/ui-foundation`, run the root checks again, then push. Do not open the pull request or merge it
    - _Requirements: 30.2, 30.3, 30.5, 30.6, 30.7, 30.8_

  - [ ] 21.3 Checkpoint: CI and the Preview_Deployment on the Web_PR
    - Runs after the user opens the Web_PR from `p1/ui-foundation`
    - CI passes on every job on Node 22 and Node 24, including the E2E_Run with the Flow_Tests
    - If CI shows Chromium warnings about drawing WebGL in software, add those exact message texts to the shared console check's list, and nothing else. The check still fails on every other console error or warning
    - The Preview_Deployment serves the Landing at `/`, serves `/repos` and `/repo/acme/linkboard` on a direct load, and answers `/api/health` with status 200 and `{"ok":true}`
    - Add the results to the Web_PR text and tick this task in a follow-up commit on the same branch
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 16.9, 30.1, 30.4_

## Notes

- No task is optional. The spec has no unit tests, no Correctness Properties and no property-based tests, as `.kiro/steering/testing.md` requires (Requirement 29.10).
- Screen tasks 11 to 16 can run in parallel. Each changes only files in its own folder under `src/screens/`, so screen tasks in one wave share no files. Task 3 writes every screen's token block, and no screen task edits `tokens.css` or Design_Steering (Requirement 4.12).
- **Foundation_Fix.** If a screen task finds a Design_Token the foundation missed, the token goes into a Foundation_Fix: a small change that touches only `tokens.css` and `.kiro/steering/design.md`. It merges to `main` first, and the screen branch then merges `main` (Requirement 4.11). Any other gap in a shared file goes into its own small foundation change in the same way.
- Task 19.3 runs against the X_Commit `68b2ec8`, and task 20.2 runs after it.
- Requirements 1.3, 1.4 and 1.7 are met by the design document itself, and task 21.1 checks them. Requirement 1.8 holds because every task writes its own code from X's values, and task 21.1 checks that no file was copied.
- Where a task follows X at the X_Commit over a higher source, it cites 1.9 and 1.10. Tasks 1 to 9 are done as first written. Task 10 brings the shared files in line with the later criteria 4.13 to 4.17, 6.11, 9.9, 16.2 and 16.10.
- `npm run dev` is a long-running process, so it is run by hand in a developer's own terminal and never by a task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3"] },
    { "id": 2, "tasks": ["2.2", "4", "5"] },
    { "id": 3, "tasks": ["6.1", "8.1"] },
    { "id": 4, "tasks": ["7.1", "7.2", "7.3", "7.4", "7.5", "8.2"] },
    { "id": 5, "tasks": ["6.2"] },
    { "id": 6, "tasks": ["7.6"] },
    { "id": 7, "tasks": ["9"] },
    { "id": 8, "tasks": ["10"] },
    { "id": 9, "tasks": ["11.1", "12", "13", "14", "15.1", "16.1"] },
    { "id": 10, "tasks": ["11.2", "15.2", "16.2"] },
    { "id": 11, "tasks": ["17"] },
    { "id": 12, "tasks": ["18.1"] },
    { "id": 13, "tasks": ["18.2", "18.3", "19.1"] },
    { "id": 14, "tasks": ["19.2", "20.1"] },
    { "id": 15, "tasks": ["19.3"] },
    { "id": 16, "tasks": ["20.2"] },
    { "id": 17, "tasks": ["21.1"] },
    { "id": 18, "tasks": ["21.2"] },
    { "id": 19, "tasks": ["21.3"] }
  ]
}
```
