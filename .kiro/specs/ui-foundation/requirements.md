# Requirements Document

## Introduction

This spec rebuilds the shared foundation and the first six screens of the Lich web app in `apps/web`, so that they match the design prototype X in look, motion and behaviour. The six screens are the landing, sign in with its callback, install, repos, scanning and the scan result (X_Plan screens 3.1 to 3.6). The foundation is what every later screen shares: design tokens, real routes, the film edge strip, the lift panel, the guide hand and its notes, toasts, dialogs, page transitions, the sample data stamp, reduced motion and one shared WebGL renderer. Pratham owns this spec.

X is a standalone Vite + React prototype outside this repo, kept under local Git. It is the reference only. The Team reads X and its screenshots, never edits X and never copies X's files into this repo. The Web_App gets its own code, written by the Team. That code may use X's shapes, shader maths, copy and timing values, because the 1% match needs them (D14).

All data in this spec is sample data. No screen calls a backend, signs in with GitHub or reads a real repo. Later specs wire the serverless functions in `apps/web/api/` and the GitHub App.

The spec builds on the merged `repo-skeleton` and `web-shell` specs and follows every file in `.kiro/steering/`, including the new `testing.md`.

### Sources of truth

When two sources disagree, the higher one in this list wins (the Source_Order):

1. X_Brief, section "Pratham's review, 28 Nov": every screen has one purpose, one large next action and a way back inside the page; the browser Back and Forward buttons and reload work on every route; no lag (a steady frame rate, no hitch on first load, on sign out or on a route change).
2. X_Plan sections 1, 2, 4 and 5, and screens 3.1 to 3.6 with every state listed there.
3. The X code in `src/` and its screenshots in `shots/`, for exact tokens, layout, copy, motion timings, easing and the 3D scenes.
4. Judging_Guide: the 30-second test, and "Scare me, then make it easy".

The steering files are project rules and apply on top of all four sources. Where a requirement below says "X" for a value, the value is the one in X's code for the same route and state.

One rule comes before the Source_Order (D18). Wherever this spec differs from X at the X_Commit, the Web_App follows X, unless X breaks an accessibility requirement or the real-facts rule of Requirement 8 criterion 15.

### What `apps/web` has now, and what this spec changes

`apps/web` today holds the `web-shell` frame: one placeholder page that shows "Lich", the Health_Function at `/api/health` with its Vitest test, `vercel.json` (the build settings and a rewrite that serves `index.html` for every path outside `/api/`), a split TypeScript config (DOM types for `src/`, Node types for `api/` and tests), and one Playwright test (`e2e/home.spec.ts`) that the root `test:e2e` script runs against `vite preview` on port 4173.

- **Kept:** the workspace setup, the TypeScript config split, the Vite build, the Health_Function and its test, `vercel.json` with its rewrite (real routes need it), the Playwright web server on port 4173, the root `test:e2e` script and the CI step order.
- **Replaced:** the placeholder `src/App.tsx`, the title "Lich" in `index.html`, and the test `e2e/home.spec.ts`.
- **Superseded `web-shell` criteria:** 1.3 and 1.4 (only the Web_Tools, no dependency on `@lich/core`), 2.1 to 2.5 (the placeholder page), 7.1 and 7.2 (exactly one browser test that looks for "Lich"), 10.1, 10.3 and 10.4 (one page, no design tokens or fonts or animation libraries, no `src/lib/api.ts`). The `web-shell` notes already allow a later UI spec to do this. The `web-shell` spec files stay as they are.

### Preconditions

P1 is a merge step in the code before the first task that imports `@lich/core`. P2 and P3 are manual steps outside the code.

- **P1. Core types on `main`.** Core pull request #3 is merged. `origin/main` has `@lich/core` at commit `0390d93`, and CI passes there. Core exports the types the Data_Module maps from: `ScanResult`, `DeadEntry`, `DeadReason`, `Advisory`, `Heartbeat`, `Forecast`, `FixKind`, `CatalogueEntry` and `CatalogueSummary`. Before the first task that imports `@lich/core`, the developer merges the latest `origin/main` into `p1/ui-foundation`. The Data_Module then maps the core types to the View_Types. The screens read only View_Types (D6).
- **P2. X frozen at a named commit.** X is under local Git. Pratham has named the X_Commit: `68b2ec8` ("X final for the Kiro port"). An earlier pause, at `c2e5286`, had no Way_Back and no Step_Line. At `68b2ec8` X has both, and Pratham has looked at them there and approves them. Every X_Comparison runs against the X_Commit, and the X_Comparison or its run instructions record which commit that is.
- **P3. X served for the comparison.** The developer who runs the X_Comparison checks out the X_Commit in X's folder and starts X with `npm run dev`, which serves X at `http://localhost:5200`.

### Decisions

The sources leave these points open or in conflict. A decision marked **Agreed** has been settled with Pratham. The others are still open for review.

- **D1. Conflicts follow the Source_Order.** Where the Web_App differs from X on purpose, the difference is a Recorded_Difference with its reason and its screen region. Only if the difference is still open at the X_Commit does the X_Comparison hide that one region, and the Web_PR lists each region hidden. D18 sets when X wins over a higher source, and D9 is one case of it.
- **D2. Screen states come from the address, as in X.** A Screen_State is chosen by the same `?state=` query value X uses (for example `/repos?state=empty`). X's "Screen states" picker is a prototype control and is not built. The X_Comparison hides it in X.
- **D3. How the X_Comparison runs (source silent). Agreed.** CI cannot reach X, because X lives outside the repo. The X_Comparison is a separate root script that a developer runs locally with X served on port 5200 at the X_Commit (P2, P3). It loads X and the Web_App live in the same browser in the same run. It saves X's live screenshot as the expected image in Playwright's test output folder, which Git ignores, and compares the Web_App's screenshot with it. Nothing from X is stored in the repo. A comparison passes when at most 1% of the pixels differ, using Playwright's default per-pixel colour threshold. CI runs only the three Flow_Tests (scan, revive and Back).
- **D4. Motion is compared frame by frame (source silent). Agreed.** Pixel comparison of moving scenes needs fixed times. The X_Comparison controls the page clock (timers, `requestAnimationFrame` and `performance.now`) and compares frames at fixed times that the Design_Document lists.
- **D5. Tokens and the 1:1 match. Agreed.** `ui.md` asks that all colours, type, spacing and motion come from tokens with no one-off values. X's CSS uses many single values. To meet both rules, every distinct value in X's CSS becomes a named Design_Token. Design_Steering groups the tokens by Room and by role (colour, type, space, motion), so the long list stays readable. Every duration and easing, in CSS or in script, is a Design_Token in the motion group. Offsets and staggers inside one timeline may instead be named constants in that timeline's own file. No raw timing number is written inline.
- **D6. Data through `src/lib/api.ts`, with view types. Agreed.** `ui.md` says pages call the backend only through `src/lib/api.ts`. In this spec the Data_Module returns Sample_Data with no network call. The Data_Module holds the Sample_Data as `@lich/core` values and maps them to the View_Types (P1). The screens read only View_Types, defined in `apps/web`, which also carry the values X shows that `@lich/core` has no field for. A later spec swaps the data source in the same file. The Data_Module stays synchronous in this spec.
- **D7. Sign in and install skip GitHub, as in X.** "Sign in with GitHub" goes straight to the callback, and "Continue to GitHub" comes straight back installed. The copy stays word for word, including X's line "In this prototype GitHub is skipped and you come straight back." The GitHub App spec replaces both.
- **D8. Install count. Agreed.** X_Plan 3.3 says "Installed on 3 repos.", but X_Plan 3.4 lists four sample repos. The exact-numbers rule in `ui.md` wins: the screen says "Installed on 4 repos.", as X does.
- **D9. Lift panel labels. Agreed.** X_Plan section 2 labels the lift buttons by room ("Radiology", "Archive", "How it works"). X labels them by action ("How it works", "Scan", "Revivals"), a change made in X's phase 7 after a first-time-visitor test, because a newcomer reads them more easily. Pratham chose X's labels, so on this point X wins over X_Plan and the Source_Order does not apply. The Web_App matches X, and there is no recorded difference for the labels. D18 now makes this the general rule.
- **D10. New packages.** This spec is the UI spec that `tech.md` names, so it chooses the animation libraries: GSAP for motion and three.js for the 3D scenes, as X does, plus the four `@fontsource` font packages. GSAP is not under the MIT licence. The design step reads GSAP's current licence text and records what it says. The expected outcome, still to be checked and not yet a confirmed fact: GSAP is free for all use under its own standard licence, and that licence allows GSAP as a dependency of an MIT project.
- **D11. "No lag" is measured against X (source silent on numbers).** The Perf_Check measures X and the Web_App on the same machine in the same run, and the Web_App passes when each number is no worse than X's by more than 10%.
- **D12. Routes outside this spec.** The routes for X_Plan screens 3.7 to 3.15 show the Being_Built_Screen from X's phase 1, so every link on the six screens leads somewhere. The X_Comparison skips them, because X now shows the finished rooms there.
- **D13. Out of scope. Agreed.** Phone landscape (844x390) is not a Viewport in this spec. X_Plan 3.17 (the 404, 500, offline and session-expired screens) is not built here. Until a later spec builds it, an unknown path shows the Being_Built_Screen (Requirement 5).
- **D14. Values from X. Agreed.** The Team writes all Web_App code. Using X's shapes, shader maths, copy and timing values is allowed and needed for the 1% match. Copying X's files is not allowed.
- **D15. Software WebGL warnings in CI. Agreed.** Chromium in CI may draw WebGL in software and log warnings about it. This is decided only if CI shows them. Then the Flow_Tests filter out those exact messages and never all warnings.
- **D16. Scan flow reading. Agreed.** The scan flow test opens the Result_Screen from the `acme/linkboard` jacket, chooses "Scan again" and waits for the scan to land back on `/repo/acme/linkboard` with the history length unchanged. This also checks RD5. The Back order of Requirement 29 follows from that history.
- **D17. Missed tokens. Agreed.** If the foundation misses a Design_Token that a screen needs, the token is added in a Foundation_Fix. The work for each screen then changes only files in that screen's own folder. Screen work never edits the Token_Stylesheet or Design_Steering.
- **D18. X at the X_Commit wins. Agreed.** Wherever this spec differs from X at the X_Commit `68b2ec8`, the Web_App follows X. There are two exceptions: X breaks an accessibility requirement, or X breaks the real-facts rule (Requirement 8 criterion 15). In those two cases the spec wins and the difference is a Recorded_Difference. Where the Web_App follows X over a higher source, the difference is not a Recorded_Difference. The requirements below already follow X for the Way_Back labels and places, the Step_Line, sign out, the blank film under Reduced_Motion, the focus ring, the film pixel ratio, the large-monitor root zoom and the stacking order.

### Recorded differences

| Id | Where | Difference from X | Reason | Status |
|---|---|---|---|---|
| RD2 | Sign in, install (default), scanning, result | An in-page way back, where X at `c2e5286` has none | X_Brief review item 2: Pratham's review wins over X | Closing: expected closed at `68b2ec8`; the X_Comparison confirms it |
| RD3 | Sign in, install (default), repos, scanning, result | A Step_Line naming the current step and the next one | X_Brief review item 4: Pratham's review wins over X | Closing: expected closed at `68b2ec8`; the X_Comparison confirms it |
| RD4 | Result for `acme/old-admin` | Guide note "903 bones. One broken. Start with B." (X at `c2e5286` says "Start with A", but the only fracture there is B) | Correct copy | Closing: expected closed at `68b2ec8`; the X_Comparison confirms it |
| RD5 | History after "Scan again" | None at `68b2ec8`. "Scan again" replaces the result's history entry with the scan, and the finished scan replaces its entry with the result, so the history length does not grow. X does the same | X_Brief review item 3 (Back must not seem to do nothing) | Closed: X at `68b2ec8` does the same; the Back flow test covers it |

RD1 (lift panel labels) was dropped: the Web_App uses X's labels (D9). The ids of the other rows are unchanged.

The Repos_Screen is not in RD2. X at the X_Commit has no in-page way back there, so under D18 the Web_App has none either. The Way_Back labels and the Step_Line words follow X at the X_Commit (D18) and are not Recorded_Differences.

RD2, RD3 and RD4 are closing differences, expected closed at the X_Commit `68b2ec8`. The X_Comparison confirms this when it runs. The Web_App builds the Way_Back and the Step_Line as X shows them at `68b2ec8`, and uses the RD4 copy. Pratham has approved the Way_Back and the Step_Line in X at that commit, so there is no separate approval step (P2). The X_Comparison compares their regions like any other part, with nothing hidden. Hiding a region is only a fallback for a Recorded_Difference that is still open at the X_Commit, and the Web_PR lists each region hidden.

## Glossary

- **Web_App**: the Workspace at `apps/web`, named `@lich/web`.
- **X**: the design prototype, opened as a second folder in the Team's workspace, under local Git, and served at `http://localhost:5200`.
- **X_Commit**: the commit of X that Pratham named as final, `68b2ec8` (P2).
- **X_Plan**: the Team's screen plan for the web app, with its sections and its screens 3.1 to 3.17.
- **X_Brief**: the build brief for X, with Pratham's review of 28 Nov.
- **Judging_Guide**: the Team's guide to how the project is judged.
- **Source_Order**: the order of the four sources of truth in the introduction.
- **Recorded_Difference**: a listed, deliberate difference between the Web_App and X, with its reason, screen region and status. A closing difference is open until the X_Commit has the same thing, and then it is closed.
- **Team**: Pratham (Pratham2994) and Varnika (VarnikaBajpai4), and any AI tool working for them.
- **Design_Document**: the `design.md` file of this spec.
- **Design_Steering**: the steering file `.kiro/steering/design.md` that this spec writes during implementation.
- **Design_Token**: one named value in Design_Steering, defined as a CSS custom property.
- **Token_Stylesheet**: the one shared stylesheet of the Web_App that defines every Design_Token.
- **Screen_Work**: a task, in this spec or a later one, that builds or changes one screen.
- **Foundation_Fix**: a small change, separate from any Screen_Work, that adds a missed Design_Token to the Token_Stylesheet and Design_Steering.
- **Router**: the Web_App code that maps the browser address to a screen and a Screen_State.
- **In_Scope_Route**: one of the routes of X_Plan screens 3.1 to 3.6 listed in Requirement 5.
- **Screen_State**: one state of one screen, chosen by the route and its `?state=` value.
- **State_List**: the list of every In_Scope_Route and Screen_State in Requirement 28.
- **Room**: one part of the hospital basement: lobby, radiology, morgue, séance, darkroom or archive.
- **Floor**: the lift floor of a Room: lobby G, radiology B1, morgue B2, séance B3, darkroom B4, archive B5.
- **Session**: the visitor's sample session: signed in or not, and the GitHub App installed or not.
- **Data_Module**: `apps/web/src/lib/api.ts`.
- **Sample_Data**: the synthetic data the Data_Module returns.
- **View_Type**: a Web_App type in `apps/web` that a screen reads, shaped for what the screen shows.
- **Reason_Word**: one of the four words a screen shows for why a package is dead: "advisory", "deprecated", "archived" and "stale".
- **Edge_Strip**: the film edge print along the top of every screen, which is also the breadcrumb.
- **Lift_Panel**: the lift buttons along the left edge (the bottom row on a phone).
- **Account_Menu**: the popup from the Lift_Panel's account button.
- **Guide**: the radiologist's skeleton hand with its red pencil, in a fixed corner of the screen.
- **Guide_Note**: the one short note the Guide writes for the current screen.
- **Toast**: a short note on a strip of film tape that reports an event.
- **Toast_Stack**: the Toasts on screen at one time.
- **Dialog**: a modal popup drawn as paper (a report sheet, a consent form or a clipboard).
- **Page_Stage**: the Web_App code that plays the transition between two screens.
- **Veil**: the full-screen layer that plays a Room's light change.
- **Sample_Stamp**: the red rubber stamp "Sample data".
- **Film_Engine**: the Web_App code that owns the one WebGL renderer and draws every 3D film.
- **Film_View**: one 3D film drawn by the Film_Engine into its own canvas.
- **Skeleton**: the 3D skeleton built from the Sample_Data dependency tree: the skull is the project, the spine is its direct dependencies, the ribs are their children.
- **Landing**: the screen at `/` (X_Plan 3.1).
- **Sign_In_Screen**: the screen at `/sign-in` (X_Plan 3.2).
- **Callback_Screen**: the screen at `/auth/callback` (X_Plan 3.2).
- **Install_Screen**: the screen at `/install` (X_Plan 3.3).
- **Repos_Screen**: the screen at `/repos` (X_Plan 3.4).
- **Scanning_Screen**: the screen at `/repo/:owner/:name/scanning` (X_Plan 3.5).
- **Result_Screen**: the screen at `/repo/:owner/:name` (X_Plan 3.6).
- **Being_Built_Screen**: the "being built" film that X showed for unbuilt routes in its phase 1.
- **Primary_Action**: the one large plain button that is a screen's obvious next step.
- **Way_Back**: the in-page button that returns the visitor to where they came from.
- **Step_Line**: the in-page line that names the current step of the main flow and the next one.
- **Viewport**: one of three browser sizes: Desktop 1440x900, Tablet 768x1024, Phone 390x844 with touch.
- **Reduced_Motion**: the browser setting `prefers-reduced-motion: reduce`.
- **X_Comparison**: the Playwright test that compares screenshots of the Web_App and X.
- **Flow_Tests**: the Playwright tests of the scan flow, the revive flow and the browser Back button.
- **Perf_Check**: the Playwright measurement of first load and transitions on X and the Web_App.
- **Health_Function**: the serverless function in `apps/web/api/health.ts`.
- **Typecheck**, **Lint**, **Test_Run**, **Build**, **E2E_Run**: the root commands `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e`.
- **CI_Workflow**: `.github/workflows/ci.yml`.
- **Web_PR**: the pull request that adds this spec's work to `main`.
- **Preview_Deployment**: the Vercel deployment of the Web_PR branch.

## Requirements

### Requirement 1: X is the reference, and the code is our own

**User Story:** As Pratham, I want the web app to match X exactly while owning its code, so that the product looks as designed and the repo holds only code we wrote.

#### Acceptance Criteria

1. THE Web_App SHALL contain only files the Team wrote for the Web_App, with no file copied from X.
2. THE Team SHALL leave every file in X unchanged in the tasks of this spec.
3. WHEN two sources disagree, THE Web_App SHALL follow the higher source in the Source_Order, except where criterion 9 makes X win (D1, D9, D18).
4. WHEN the Web_App differs from X on purpose, THE Design_Document SHALL list the difference as a Recorded_Difference with its reason and its screen region.
5. THE Web_App SHALL show, for every In_Scope_Route and Screen_State, the same visible text as X for the same path and state, word for word, except where a Recorded_Difference says otherwise.
6. THE Web_App SHALL match X's layout, colours, type, motion timings, easing and 3D scenes for every In_Scope_Route and Screen_State at every Viewport, as the X_Comparison checks.
7. WHERE every source is silent on a point, THE Design_Document SHALL name the point and the choice made.
8. THE Team SHALL write all Web_App code itself, using X's shapes, shader maths, copy and timing values where the match of criterion 6 needs them (D14).
9. IF this spec differs from X at the X_Commit, THEN THE Web_App SHALL follow X, unless X breaks an accessibility requirement or Requirement 8 criterion 15 (D18).
10. WHEN the Web_App follows X over a higher source under criterion 9, THE Design_Document SHALL leave the difference out of the Recorded_Differences (D18).

### Requirement 2: Changes to the existing web app

**User Story:** As a Lich developer, I want this spec to replace only the placeholder parts of `apps/web`, so that the backend frame and the checks keep working.

#### Acceptance Criteria

1. THE Web_App SHALL serve the Landing at `/` in place of the placeholder page.
2. THE Web_App SHALL replace `e2e/home.spec.ts` with the Flow_Tests.
3. THE Web_App SHALL keep the Health_Function, its Vitest test, the `vercel.json` rewrite, the TypeScript config split and the Playwright web server on port 4173 with the same behaviour as before.
4. WHEN a developer runs the Typecheck, Lint, Test_Run, Build and E2E_Run from the repo root on Node 22 or Node 24, THE root commands SHALL each exit with code 0.
5. THE CI_Workflow SHALL keep the step order, Node versions, triggers and permissions set by the `web-shell` spec.
6. THE `index.html` of the Web_App SHALL keep `lang="en-GB"`.

### Requirement 3: Packages and fonts

**User Story:** As a Lich developer, I want the web app to use the same libraries and fonts as X, so that motion, 3D and type can match exactly.

#### Acceptance Criteria

1. THE Web_App SHALL depend on three.js for the 3D scenes and GSAP for motion (D10).
2. THE Web_App SHALL load its fonts from the `@fontsource` packages for Big Shoulders Display (weights 600 and 800), Atkinson Hyperlegible (400 and 700), Martian Mono (400 and 500) and Caveat Brush (400).
3. THE Design_Document SHALL name the major version of three.js, GSAP and each `@fontsource` package, checked against each package's current docs at design time, and SHALL state that each version works on Node 22.12 and Node 24.
4. THE Design_Document SHALL state the licence of each added package, record what GSAP's current licence text says, and state for each licence whether the licence allows use as a dependency of an MIT project (D10).
5. THE Data_Module SHALL import from `@lich/core` with type-only imports (P1, D6).
6. THE Web_App SHALL add a package beyond those in criteria 1, 2 and 5 only when the Design_Document gives the reason.

### Requirement 4: Design tokens

**User Story:** As the owner of the web pages, I want every look value written down once as a token, so that later screens reuse the same palette, type and motion.

#### Acceptance Criteria

1. THE Team SHALL write Design_Steering during implementation, with the front matter `inclusion: fileMatch` and `fileMatchPattern: "apps/web/**"`.
2. THE Design_Steering SHALL list every Design_Token by name and value: colours, font families, font weights and sizes, line heights, letter spacing, spacing, radii, shadows, easing curves, durations, breakpoints and stacking order.
3. THE Design_Steering SHALL take each Design_Token value from X's `src/styles/tokens.css` and X's other CSS files (D5).
4. THE Web_App SHALL define every Design_Token as a CSS custom property in the Token_Stylesheet, with the name and value listed in Design_Steering.
5. THE Web_App SHALL take every colour, type, spacing and motion value in its CSS from a Design_Token, as `ui.md` requires.
6. THE Design_Tokens SHALL include X's core values: `--wall` `#15191c`, `--film` `#0c141a`, `--bone` `#e2e9ec`, `--pencil` `#f24c39`, `--paper` `#dfe6e9`, `--ink` `#0c141a`, the room lights (radiology and lobby and archive `#e4ebee`, morgue `#b7c6b2`, séance `#e5a456`, darkroom `#c8321e`), `--ease-out` `cubic-bezier(0.16, 1, 0.3, 1)`, `--ease-snap` `cubic-bezier(0.2, 1.8, 0.4, 1)`, an edge strip height of 36 px and a lift panel width of 92 px.
7. THE Design_Tokens SHALL include X's breakpoints: phone and tablet at widths up to 1023 px, phone at widths up to 640 px, and the short-screen rules at heights up to 800 px.
8. THE Design_Steering SHALL group the Design_Tokens by role (colour, type, space, motion) and, within each role, by Room, with the tokens that every Room uses in a shared group and every Design_Token in exactly one group (D5).
9. THE Web_App SHALL take every duration and every easing, in its CSS and in its scripts, from a Design_Token in the motion group (D5).
10. THE Web_App SHALL write each offset and stagger inside one timeline either as a Design_Token or as a named constant in that timeline's own file, with no raw timing number inline (D5).
11. IF a screen needs a value that no Design_Token holds, THEN THE Team SHALL add the Design_Token in a Foundation_Fix that changes only the Token_Stylesheet and Design_Steering (D17).
12. THE Screen_Work SHALL change only files in that screen's own folder, with the Token_Stylesheet and Design_Steering unchanged (D17).
13. THE Design_Document SHALL name one check for one-off values in the Web_App's CSS and one for one-off timing values in its scripts, each passing when the check finds nothing.
14. THE CSS check of criterion 13 SHALL skip each `@media` and `@container` line that carries a comment naming its breakpoint Design_Token, because a media query cannot read a CSS custom property.
15. THE script check of criterion 13 SHALL match timing keys and timer calls as whole words only, so that a longer name that contains one of those words does not match.
16. THE Design_Tokens SHALL include X's stacking order: the leaving screen of the Page_Stage at 30, the Veil at 35, the Guide at 45, the Account_Menu at 60 and the Guide while a Toast shows at 70, with every Dialog above all of these in the browser's top layer through `showModal` (D18).
17. THE Web_App SHALL apply X's large-monitor root zoom to the whole page: 1.125 at widths of 1800 px or more and heights of 1000 px or more, 1.2 at widths of 1800 px or more and heights of 1150 px or more, 1.333 at widths of 2200 px or more and heights of 1250 px or more, and 1 elsewhere, each as a Design_Token (D18).

### Requirement 5: Real routes

**User Story:** As a visitor, I want every screen to have its own real address, so that I can share it, reload it and use the browser's buttons.

#### Acceptance Criteria

1. THE Router SHALL use real paths through the browser History API, with the same paths as X's hash routes.
2. THE Router SHALL map these In_Scope_Routes to screens and Rooms: `/` to the Landing (radiology), `/sign-in` to the Sign_In_Screen (lobby), `/auth/callback` to the Callback_Screen (lobby), `/install` to the Install_Screen (lobby), `/repos` to the Repos_Screen (radiology), `/repo/:owner/:name/scanning` to the Scanning_Screen (radiology) and `/repo/:owner/:name` to the Result_Screen (radiology).
3. THE Router SHALL map `/repo/:owner/:name/:package`, `/repo/:owner/:name/:package/revive` and `/repo/:owner/:name/:package/live` (morgue), `/repo/:owner/:name/:package/soul` (séance), `/repo/:owner/:name/:package/proof` (darkroom), `/afterlife` and `/afterlife/:package` (archive) and `/how-it-works` (lobby) to the Being_Built_Screen (D12).
4. IF a path matches no route, or names a repo that is not in the Sample_Data, THEN THE Router SHALL show the Being_Built_Screen for the radiology Room.
5. THE Router SHALL read the Screen_State from the `?state=` query value and show the default state for a missing or unknown value (D2).
6. THE Router SHALL treat a path with a trailing slash as the same path without the slash.
7. WHEN the visitor follows a link to a path inside the Web_App, THE Router SHALL show the new screen without a full page load.
8. WHEN the visitor opens a link with a modifier key or the middle button, THE Web_App SHALL let the browser open the link in a new tab.
9. WHEN the screen changes, THE Router SHALL scroll the window to the top, with the browser's own scroll restoration switched off.
10. WHEN a screen appears, THE Web_App SHALL move focus to the screen's main heading without scrolling.
11. THE Web_App SHALL set the document title per screen as X does: "Lich: dead npm packages, revived with proof" (Landing), "Sign in · Lich", "Signing in · Lich", "Install the GitHub App · Lich", "Your repos · Lich", "Scanning <owner>/<name> · Lich" and "<owner>/<name> · Lich".
12. THE Web_App SHALL set `data-room` and `data-screen` on the `html` element to the current Room and screen.

### Requirement 6: Back, Forward and reload

**User Story:** As a visitor, I want the browser Back and Forward buttons and reload to work on every screen, so that I never get lost or thrown out of the app.

#### Acceptance Criteria

1. WHEN the visitor follows a link, THE Router SHALL add one history entry, except for "Scan again" on a Result_Screen, which replaces the entry (criterion 6).
2. WHEN the Web_App moves on by itself, THE Router SHALL replace the current history entry: from the Callback_Screen to the Install_Screen or the Repos_Screen, from the Install_Screen to its installed state, from the Scanning_Screen to the Result_Screen when the scan is done, and from the Result_Screen of a repo whose last scan failed to its Scanning_Screen.
3. WHEN the visitor presses Back, THE Router SHALL show the previous screen and Screen_State in the order the visitor came, without skipping a step or repeating one.
4. WHEN the visitor presses Forward after Back, THE Router SHALL show the next screen and Screen_State in the same order.
5. THE Router SHALL keep the visitor inside the Web_App on Back, except from the first history entry of the visit.
6. WHEN the visitor chooses "Scan again" on a Result_Screen, THE Router SHALL replace that Result_Screen's history entry with its Scanning_Screen, and WHEN that scan finishes, THE Router SHALL replace the entry with the Result_Screen again, so that the history length does not grow, as X does (RD5).
7. WHEN the visitor reloads any route, THE Web_App SHALL show the same screen and Screen_State with the same Session.
8. IF the visitor presses Back while a Dialog or the Account_Menu is open, THEN THE Web_App SHALL show the previous screen with no Dialog or menu open.
9. WHEN the visitor presses Forward to a screen whose Dialog was open before, THE Web_App SHALL show that screen with the Dialog closed.
10. WHEN the visitor presses Back during a page transition, THE Page_Stage SHALL end the transition and show only the previous screen.
11. WHEN the visitor signs out, THE Router SHALL replace the current history entry with the Landing, as X does (D18).

### Requirement 7: Sample session

**User Story:** As a visitor trying the app, I want sign in and install to work with sample data, so that I can walk the whole flow before the GitHub App exists.

#### Acceptance Criteria

1. THE Web_App SHALL keep the Session in `sessionStorage` under the key `lich-session`, starting signed out and not installed.
2. IF `sessionStorage` cannot be read or written, THEN THE Web_App SHALL keep the Session in memory and start signed out.
3. WHEN the Callback_Screen appears, THE Web_App SHALL mark the Session as signed in.
4. WHEN the Install_Screen shows its installed state, THE Web_App SHALL mark the Session as installed.
5. WHEN the visitor signs out, THE Web_App SHALL mark the Session as signed out and not installed.
6. WHILE the Session is signed in, THE Web_App SHALL point every "Scan a repo with GitHub" button at `/repos`.
7. WHILE the Session is signed out, THE Web_App SHALL point every "Scan a repo with GitHub" button at `/sign-in`.
8. THE Web_App SHALL skip GitHub on sign in and on install, as X does (D7).

### Requirement 8: Sample data

**User Story:** As a Lich developer, I want the sample data typed with the shared core types and read through one module, so that the real backend can replace it in one place.

#### Acceptance Criteria

1. THE Web_App screens SHALL read data only through the Data_Module (D6).
2. THE Data_Module SHALL return the Sample_Data without any network call.
3. THE Sample_Data SHALL hold the same values as X's `src/data.ts`: the patient `acme/linkboard`, the date 27 Nov 2026, 1,284 packages, 12,408 recorded calls, the user `acme-dev` named Sam Okafor, the dependency tree of the Skeleton, the four repos, the six revivals and the three dead packages.
4. THE Sample_Data SHALL describe the three dead packages as X does: `url-regex` 5.0.0 (letter A, Pulse 91, advisory GHSA-v4rh-8p82-6h5w with alias CVE-2020-7661, severity high, affecting versions <=5.0.0 and no fixed version, stale, not archived, not deprecated, last release 5.0.0 on 21 Apr 2019, last commit 21 Apr 2019, the Reason_Words "advisory" and "stale", 6 call sites, indirect through `get-urls`, Revive recommended, revival `@lich-afterlife/url-regex` 1.0.0 protecting 14 projects); `request` 2.88.2 (letter B, Pulse 74, deprecated, last release Feb 2020, 11 call sites, direct, Replace recommended, no revival); `left-pad` 1.3.0 (letter C, Pulse 38, deprecated, last release Apr 2018, 1 call site, indirect through `table-print`, Remove recommended, no revival).
5. THE Sample_Data SHALL describe the four repos as X does: `acme/linkboard` (private, scanned 27 Nov 2026, 1,284 packages, 3 dead), `acme/billing-api` (private, scanned 24 Nov 2026, 412 packages, 0 dead), `acme/old-admin` (public, never scanned, 903 packages, `request` dead) and `acme/legacy-cron` (private, scanned 19 Nov 2026, last scan failed with no lockfile).
6. THE Web_App SHALL define in `apps/web` a View_Type for each kind of value the screens show, including the Reason_Words and the values X shows that `@lich/core` has no field for: the letter, the pencil note, the call sites, the Forecast sentence, the one-line text of each fix, the repo list, the user, the "retired" status and the souls count (D6).
7. THE Data_Module SHALL hold each scan result as `ScanResult`, each dead package as `DeadEntry`, each reason as `DeadReason`, each advisory as `Advisory`, each activity series as `Heartbeat`, each Forecast as `Forecast`, each recommended fix as `FixKind` and each revival on the Landing with the `@lich/core` catalogue fields it uses (`original`, `revival`, `latestVersion`, `alive`, `passingProjects`), all as `@lich/core` defines them (P1).
8. THE Data_Module SHALL map the `@lich/core` values and the extra values of criterion 6 to the View_Types, and return only View_Types to the screens.
9. THE Web_App SHALL refer to `@lich/core` types only inside the Data_Module, so that a change to the core types needs a change only in the Data_Module.
10. THE Web_App SHALL show the Heartbeat drawn from the points of the Sample_Data activity series with the same trace as X's quarterly series from 2014 Q1 to 2026 Q4.
11. THE Web_App SHALL use 27 Nov 2026 as today's date on every screen, independent of the device clock.
12. WHEN the first task that imports `@lich/core` starts, THE Team SHALL first merge the latest `origin/main` into the branch `p1/ui-foundation` (P1).
13. THE Data_Module SHALL map each `DeadReason` kind `advisory`, `deprecated`, `archived` and `stale` to the Reason_Word of the same name.
14. IF a `DeadReason` has the kind `node-incompatible` or `replaceable`, THEN THE Data_Module SHALL give the reason no Reason_Word, because the Sample_Data holds no reason of either kind.
15. THE Sample_Data SHALL hold, for each real npm package, only values that are real facts checked against npm or GitHub, and SHALL leave out any value that cannot be checked, except that the Heartbeat points (which follow X's trace, criterion 10), the Forecast probabilities and the `acme/old-admin` scan date are sample values.

### Requirement 9: Film edge strip

**User Story:** As a visitor, I want a strip along the top that says where I am and links back up, so that I always know my place without a navbar.

#### Acceptance Criteria

1. THE Edge_Strip SHALL show on every screen, 36 px tall at widths of 641 px or more and 44 px tall at widths of 640 px or less, where the strip scrolls sideways.
2. THE Edge_Strip SHALL be a `nav` landmark labelled "Where you are" with its items in an ordered list.
3. THE Edge_Strip SHALL show these items, as X does: Landing "Lich radiology" (current), "Patient acme/linkboard" (link to `/repo/acme/linkboard`), "View AP", "27 Nov 2026", "1,284 packages"; Sign_In_Screen "Lich admissions" (current), "Desk 1", "27 Nov 2026", "Visitors sign in here"; Callback_Screen "Lich admissions" (link to `/sign-in`), "Printing your wristband", "27 Nov 2026"; Install_Screen "Lich admissions" (link), "Consent" (current), "Two forms, sign one"; Install_Screen installed "Lich admissions" (link), "Consent filed" (current), "27 Nov 2026"; Repos_Screen "Lich radiology" (link), "Film cabinet" (current), "4 patients", "27 Nov 2026".
4. THE Edge_Strip SHALL show on the Scanning_Screen "Lich radiology" (link), "Film cabinet" (link, signed in only), "Patient <owner>/<name>" (link to the Result_Screen), "Exposure in progress" or, on a failure state, "Exposure stopped" (current), and "<packages> packages" or "Lockfile pending" when the repo has no package count.
5. THE Edge_Strip SHALL show on the Result_Screen "Lich radiology" (link), "Film cabinet" (link, signed in only), "Patient <owner>/<name>" (current), "View AP", the last scan date and "<packages> packages".
6. THE Edge_Strip SHALL show X's items for the routes of the Being_Built_Screen.
7. THE Edge_Strip SHALL link "Lich radiology" to `/repos` while the Session is signed in and to `/` while the Session is signed out.
8. THE Edge_Strip SHALL mark the current item with `aria-current="page"`.
9. WHERE the Viewport is 641 px to 1023 px wide, THE Edge_Strip SHALL give each of its controls a tap area at least 44 px tall through invisible padding or a pseudo-element, placed from 0 px to 44 px below the top of the window so that the whole area is inside the window and can be tapped, while the drawn strip stays 36 px tall and no pixel changes, as in X (D18).

### Requirement 10: Lift panel and account menu

**User Story:** As a visitor, I want plain navigation dressed as a lift panel, so that the basement feels real and I can still move between rooms.

#### Acceptance Criteria

1. THE Lift_Panel SHALL show along the left edge, 92 px wide on a desktop, and as a row along the bottom edge on a phone.
2. THE Lift_Panel SHALL be a `nav` landmark labelled "Rooms", with a floor display that has `role="status"` and the label "Floor <floor>".
3. THE Lift_Panel SHALL show three lift buttons, top to bottom, with X's labels (D9): "How it works" (G, to `/how-it-works`), "Scan" (B1, to `/repos` signed in or `/` signed out) and "Revivals" (B5, to `/afterlife`).
4. THE Lift_Panel SHALL light the current button and mark the button with `aria-current="page"`, as X does: "Scan" in the radiology Room, "Revivals" in the archive Room and "How it works" on `/how-it-works` only.
5. WHEN the Room changes, THE Lift_Panel SHALL tick the floor display one floor at a time through the order G, B1, B2, B3, B4, B5, each step taking the shorter of 150 ms and 520 ms divided by the number of steps, with the up or down arrow lit until 260 ms after the last step.
6. WHILE Reduced_Motion is set, THE Lift_Panel SHALL show the new floor at once.
7. WHILE the Session is signed out, THE Lift_Panel SHALL show a "Sign in" link to `/sign-in`.
8. WHILE the Session is signed in, THE Lift_Panel SHALL show an "Account" button with the initials "SO" that opens the Account_Menu.
9. THE Account_Menu SHALL show "Signed in as" `acme-dev`, a "Manage repos on GitHub" link to `https://github.com/settings/installations` that opens in a new tab, and a "Sign out" button.
10. WHEN the visitor chooses "Sign out", THE Account_Menu SHALL close, sign the Session out, show the Landing in place of the current history entry (Requirement 6 criterion 11) and show the Toast "Discharged.".
11. WHEN the visitor presses Esc in the Account_Menu, THE Account_Menu SHALL close and return focus to the "Account" button.
12. WHEN the visitor presses a pointer outside the Account_Menu and its button, THE Account_Menu SHALL close.

### Requirement 11: The guide

**User Story:** As a visitor, I want a dry, short note from the radiologist on each screen, so that I get a little mischief and always know what to do next.

#### Acceptance Criteria

1. THE Guide SHALL show one Guide_Note at a time, in the bottom right corner or, where a screen asks, the bottom left corner.
2. WHEN a Guide_Note appears, THE Guide SHALL write the note with the hand and pencil as X does: the hand rises 26 px and fades in over 0.22 s, then writes the note over the shorter of 1.1 s and 0.25 s plus 0.024 s per character, in stepped moves (the larger of 8 and 0.9 steps per character), with the pencil bobbing as it writes.
3. THE Guide SHALL show the mood of the note: idle, loading (the hand taps in a loop), empty, error (a red pencil strike under the note) or success (a pencil tick).
4. WHEN a screen sets the same note, mood and corner again, THE Guide SHALL keep the note without writing it again.
5. THE Guide SHALL announce each Guide_Note in a polite live region.
6. WHILE the page is scrolled more than 40 px, THE Guide SHALL tuck the Guide_Note out of view and bring the note back at the top.
7. WHERE the Viewport is 1023 px wide or less, THE Guide SHALL write the Guide_Note on a strip of film tape and tuck the note 5 s after writing it.
8. IF a Guide_Note on a screen 1023 px wide or less would cover an element marked `data-guide-avoid`, THEN THE Guide SHALL pin the note under the Edge_Strip.
9. WHILE Reduced_Motion is set, THE Guide SHALL show each Guide_Note whole at once.
10. WHILE a Toast is on screen, THE Guide SHALL write the newest Toast in the note's place and bring the Guide_Note back when the Toast goes.
11. THE Guide SHALL name the next action in every Guide_Note that reports a problem, as X_Plan section 2 requires.

### Requirement 12: Toasts

**User Story:** As a visitor, I want short notes when something happens, so that I see events without losing my place.

#### Acceptance Criteria

1. THE Toast_Stack SHALL support the notes of X_Plan section 4: "Copied.", "Pull request #12 is open." with "Open on GitHub", "<patient>: 3 fractures found." with "See the film", "12,408 of 12,408 match. Merge when ready.", "One call disagrees." with "See the proof", and "That did not work. Nothing changed. Try again.".
2. THE Toast_Stack SHALL also support "Discharged." from X_Plan 3.16.
3. THE Toast_Stack SHALL show at most three Toasts and remove the oldest first.
4. WHEN a Toast without an action has been on screen for 5 s, THE Toast_Stack SHALL remove the Toast.
5. THE Toast_Stack SHALL keep a Toast with an action until the visitor dismisses the Toast or uses its action.
6. THE Toast_Stack SHALL give each Toast a dismiss button labelled "Dismiss: <text>".
7. THE Toast_Stack SHALL announce each new Toast in an always-present polite live region, with its action label.
8. THE Toast_Stack SHALL draw each Toast as red pencil on film tape in the Guide's corner, with older Toasts peeking out behind the newest and fanning out on hover or focus, as X does.
9. THE Web_App SHALL raise, within this spec, the scan-finished Toast (Requirement 24) and "Discharged." (Requirement 10); later specs raise the other notes.

### Requirement 13: Dialogs

**User Story:** As a visitor, I want popups that look like paper but behave like proper dialogs, so that they fit the room and work with the keyboard.

#### Acceptance Criteria

1. THE Dialog SHALL open as a native modal dialog and dim the page behind it.
2. WHEN a Dialog opens, THE Dialog SHALL move focus to its title without a focus ring.
3. THE Dialog SHALL keep focus inside itself, with its content first, then its actions, then its "Close" button last in the tab order.
4. WHEN the visitor presses Esc, chooses "Close" or clicks the backdrop, THE Dialog SHALL close.
5. WHEN a Dialog closes, THE Dialog SHALL return focus to the element that opened the Dialog, if that element is still on the page.
6. THE Dialog SHALL support X's paper variants: sheet, clipboard, form, order and badge.
7. WHERE the Viewport is 640 px wide or less, THE Dialog SHALL open as a bottom sheet with its actions fixed at the bottom.

### Requirement 14: Page transitions

**User Story:** As a visitor, I want each move between screens to feel like moving films and rooms, so that the basement feels real without slowing me down.

#### Acceptance Criteria

1. WHEN the screen changes, THE Page_Stage SHALL show the new screen and let the new screen take input at once, while the old screen stays frozen on top, hidden from assistive tech, unable to take input, and leaves.
2. WHEN the new screen is in the same Room as the old one, THE Page_Stage SHALL move the old screen down 14 px over 0.07 s and then off by 90% of the window height with its opacity to 0 over 0.3 s, and bring the new screen up from the smaller of 220 px and 24% of the window height with its opacity from 0 over 0.46 s after a 0.16 s delay, with X's easing.
3. WHEN the new screen is in a different Room, THE Page_Stage SHALL fade the old screen out over 0.16 s, fade the new screen in over 0.3 s after a 0.2 s delay, and play the new Room's light on the Veil.
4. THE Veil SHALL play X's light for each Room: the lightbox panels blinking on (radiology, lobby, archive), a fluorescent tube striking with two false starts (morgue), a match catching amber candles (séance) and the red safelight coming up (darkroom).
5. WHILE both screens are morgue screens, THE Page_Stage SHALL slide the screens sideways like drawers, as X does.
6. THE Page_Stage SHALL finish every transition within 700 ms.
7. THE Veil SHALL let every click pass through to the screen.
8. WHEN only the Screen_State changes on the same path, THE Page_Stage SHALL update the screen without a transition.
9. WHILE Reduced_Motion is set, THE Page_Stage SHALL swap screens with no motion and no Veil.

### Requirement 15: Sample data stamp

**User Story:** As a visitor, I want every sample screen clearly stamped, so that nobody mistakes the synthetic repo for a real one.

#### Acceptance Criteria

1. THE Sample_Stamp SHALL read "Sample data" with the small line "Synthetic repo. Not a real patient.", drawn in red with X's ink texture and tilt.
2. THE Sample_Stamp SHALL have `role="note"`.
3. THE Web_App SHALL show the Sample_Stamp on the Landing film, the Landing treatments film, the Landing proof preview, the Repos_Screen (except its empty state), the Scanning_Screen film and the Result_Screen film.

### Requirement 16: Access, keyboard and reduced motion

**User Story:** As a visitor who uses a keyboard or turns motion off, I want every screen complete and usable, so that the scares never stand in my way.

#### Acceptance Criteria

1. THE Web_App SHALL put a "Skip to the screen" link first in the tab order that moves focus to the main region.
2. THE Web_App SHALL show focus with a 3 px outline in `--pencil`, 3 px from the element, and 2 px from the element on a form field that holds focus (`.field:focus-within`), as X does at the X_Commit (D18).
3. THE Web_App SHALL let the visitor reach every action with Tab and use every action with Enter or Space.
4. WHILE Reduced_Motion is set, THE Web_App SHALL show every screen in its still, complete final state, with no lens, no moving scan line, no scares, no transitions and no CSS animations.
5. WHERE the Viewport is 1023 px wide or less, THE Web_App SHALL give every control a tap area at least 44 px tall, which on the Edge_Strip between 641 px and 1023 px reaches past the drawn 36 px strip (Requirement 9 criteria 1 and 9).
6. THE Web_App SHALL wait up to 1,500 ms for the four first faces (Big Shoulders Display 800, Caveat Brush 400, Atkinson Hyperlegible 400, Martian Mono 500) before the first render, so that headings never move when fonts load.
7. THE Build SHALL add a preload link for each of those four faces to the page head.
8. THE Web_App SHALL log zero console errors and zero console warnings on every In_Scope_Route and Screen_State.
9. IF Chromium in the CI_Workflow logs warnings about drawing WebGL in software, THEN THE Flow_Tests SHALL filter out only those exact messages and fail on every other console error or warning (D15).
10. WHILE Reduced_Motion is set, THE Web_App SHALL show the scan line of each blank film still at the top of the film, as X does (D18).

### Requirement 17: One shared WebGL renderer

**User Story:** As a visitor, I want the 3D films to run smoothly and never pile up, so that moving between rooms stays fast.

#### Acceptance Criteria

1. THE Film_Engine SHALL own exactly one WebGL renderer for the whole Web_App.
2. THE Film_Engine SHALL draw each Film_View with its own camera and film settings and copy the result into the Film_View's own canvas.
3. THE Film_Engine SHALL set the pixel ratio to the device pixel ratio times the large-monitor root zoom (Requirement 4 criterion 17), then cap the result at 2, and at 1.5 where the Viewport is 1023 px wide or less or the pointer is coarse, as X does (D18).
4. THE Film_Engine SHALL use 1,024 px shadow maps on a desktop and 512 px shadow maps where the Viewport is 1023 px wide or less or the pointer is coarse.
5. WHILE the tab is hidden or a Film_View's canvas is off screen, THE Film_Engine SHALL stop drawing that Film_View.
6. WHILE Reduced_Motion is set, THE Film_Engine SHALL draw a Film_View only when its content changes.
7. WHEN a screen unmounts, THE Web_App SHALL dispose of the screen's Film_Views, geometries, materials, textures and GSAP timelines.
8. WHEN the visitor moves between the In_Scope_Routes ten times, THE Film_Engine SHALL return to the same number of canvases, Film_Views, geometries and textures as after the first visit to the same screen.
9. THE Film_Engine SHALL load as its own code chunk, starting at app start, while the screen's text and buttons render without waiting for the Film_Engine.
10. WHILE the Film_Engine is loading, THE Web_App SHALL show each film's dark base under the copy.
11. THE Film_Engine SHALL send its film shaders to the GPU for compiling before it builds the Skeleton and the skin.
12. THE Skeleton SHALL be built from the Sample_Data tree as X builds it: 5 neck bones, 8 chest vertebrae with one rib per child package, 5 lower-back bones, bones tagged with package names for hover and picking, and fractures at the three dead packages.
13. THE Film_Engine SHALL build the Landing's skin as one closed surface, on a grid of 76 on a desktop and 58 where the Viewport is 1023 px wide or less or the pointer is coarse.

### Requirement 18: Loading states and first load

**User Story:** As a visitor, I want waits to look like part of the room, so that a slow load never shows grey boxes.

#### Acceptance Criteria

1. WHEN a wait passes 400 ms, THE Web_App SHALL show blank films with a scan line passing over them in place of the content (X_Plan section 5), with the scan line still under Reduced_Motion (Requirement 16 criterion 10).
2. WHEN a wait passes 4 s, THE Web_App SHALL change the Guide_Note to say what is happening.
3. THE Web_App SHALL load every screen except the Landing as its own code chunk.
4. WHEN the Film_Engine has loaded, THE Web_App SHALL fetch every other screen's chunk 1.2 s later in idle time, or 4 s after app start if the Film_Engine has not loaded by then.
5. WHEN the visitor opens a deep link, THE Web_App SHALL wait only for that screen's chunk, showing nothing in the screen area until the chunk arrives.

### Requirement 19: One purpose, one next action, one way back

**User Story:** As a first-time visitor, I want every screen to show one obvious next button and a way back, so that I always know where I am and what to click.

#### Acceptance Criteria

1. THE Web_App SHALL give each In_Scope_Route screen one Primary_Action, shown as a large plain button, and one Way_Back inside the page wherever criteria 2 to 9 list one.
2. THE Landing SHALL have the Primary_Action "Scan a repo with GitHub" and no Way_Back, because the Landing is the first screen.
3. THE Sign_In_Screen SHALL have the Primary_Action "Sign in with GitHub" ("Try again" in its error state) and the Way_Back "Back to the front page" to `/` in every state (RD2, D18).
4. THE Callback_Screen SHALL move on by itself and show the link "Next: choose what Lich may do" or "Next: your repos".
5. THE Install_Screen SHALL have the Primary_Action "Continue to GitHub" and the Way_Back "Back to the front page" to `/`, whether or not the Session is installed (RD2, D18); in its installed state, the Primary_Action "Open the film cabinet" and the Way_Back "Change the access".
6. THE Repos_Screen SHALL make each repo jacket a large link, with no in-page Way_Back, because X has none there at the X_Commit (D18); in its empty state, the Primary_Action "Install the GitHub App"; in its no-match state, the Primary_Action "Clear the search".
7. THE Scanning_Screen SHALL have the Way_Back "Your repos" to `/repos` in every state (RD2, D18), the link "Open it now" when the film is ready, and in each failure state also the Primary_Action and the "Back to repos" button of Requirement 24, as X has both.
8. THE Result_Screen SHALL have, in a sticky row at the foot of the report sheet, the Way_Back "Your repos" to `/repos` and the Primary_Action "Open <first dead package>" to that package's route, as X does (RD2, D18); in its clean state, only the Way_Back "Your repos" in that row, and the Primary_Action "Scan another repo" beside "Browse the afterlife" in the clean actions, as X does at the X_Commit (D18).
9. THE Web_App SHALL build each Way_Back and the Step_Line as X shows them at the X_Commit (RD2, RD3).
10. THE Step_Line SHALL show the five steps of the main flow with X's visible words 1 "Scan", 2 "Package", 3 "Fix", 4 "Check" and 5 "Proof" (D18), and give screen readers the step names 1 "Scan a repo", 2 "Pick a package", 3 "Pick a fix", 4 "Watch the check" and 5 "See the soul and the proof".
11. THE Web_App SHALL show the Step_Line with step 1 current on the Sign_In_Screen in every state, the Install_Screen in its default state, the Repos_Screen and the Scanning_Screen, and with step 2 current on the Result_Screen, each with the next step shown (RD3, D18).
12. IF the X_Commit has no Way_Back or no Step_Line on a screen where criteria 2 to 11 list one, THEN THE Design_Document SHALL draw the missing Way_Back from X's ghost button in the screen's action row, and the missing Step_Line from X's mono labels and pencil marks.
13. THE Web_App SHALL make every button and link work or show a Toast that says the action is a sample action.
14. WHILE the Result_Screen is loading, THE Result_Screen SHALL hide the sticky row of criterion 8 (D18).

### Requirement 20: Landing

**User Story:** As a stranger opening the site, I want to understand what Lich does, who it is for and why it matters within 30 seconds, so that I want to try it.

#### Acceptance Criteria

1. THE Landing SHALL show in its first viewport, with no scroll, hover or animation needed: the headline "Dead packages get a second life, with proof." (with "with proof." in the pencil hand), the line "For Node.js teams with a dead npm package: no maintainer, no fix coming, and sometimes an open security advisory. Lich finds each one and fixes it.", the buttons "Scan a repo with GitHub" and "Try the sample" (to `/repo/acme/linkboard`), and the note "Nothing in your repo changes until you merge the pull request.".
2. THE Landing SHALL show the X-ray film of `acme/linkboard` on the lightbox, with the project as a plain outline of a body (the skin) at rest.
3. WHILE a fine pointer is over the film and off the copy, THE Landing SHALL show an X-ray lens under the cursor, inside which the Skeleton shows with the three fractures circled in red pencil and their notes ("Snaps on one long URL.", "Old break. Never set.", "Hairline. One call.").
4. THE Landing SHALL keep the native cursor visible and in control, with the lens following the cursor and never moving the cursor.
5. WHEN the Landing opens, THE Landing SHALL play X's opening: the lightbox flickers on (lit at 0.1 s, dims at 0.17 s, lit at 0.26 s), the film exposes in three snaps (at 0.36 s, 0.48 s and 0.6 s), the stamp lands at 0.7 s, the scan line starts at 0.75 s and shows the Skeleton and the pencil circles in its wake, the jaw drops once as the line passes the skull, and the skin closes back over the bones from the head down.
6. WHILE the cursor has not touched the film, THE Landing SHALL turn the skull to look at the copy from 2.6 s to 6.2 s after the scan line starts and blink once after 4.3 s, and then send a faint scan pass through the skin every 7.5 s.
7. WHILE the cursor is over the film, THE Landing SHALL turn the skull slowly towards the cursor, and WHEN the cursor rests on the skull, THE Landing SHALL make the skull blink once.
8. WHILE the lens has not been used on a fine-pointer device, THE Landing SHALL show the pencil hint "Look closer." with an arrow.
9. WHERE the device has no fine pointer, THE Landing SHALL move the lens on its own between the three fractures and the skull, one stop every 2.6 s starting 0.9 s after load, and WHEN the visitor taps the film, THE Landing SHALL move the lens to the tap for 4.2 s.
10. THE Landing SHALL show the Guide_Note "Hold still. This won’t hurt.".
11. THE Landing SHALL show below the fold, as X does: the treatments section "Three fractures. Three treatments." with Remove (`left-pad`), Replace (`request`) and Revive (`url-regex`) written in pencil by their fractures; the proof section "Same answers. Except the bug." whose old and fixed films lock into line as the count runs to "12,408 of 12,408 calls match", with the attack input bars "over 10 s" and "2 ms", "Read the full sample proof" and "Run the replay again"; and the afterlife section "The afterlife." with one film per sample revival linking to `/afterlife/<package>`, "6 revivals. 38 projects protected." and "See every revival".
12. WHEN the treatments film or the proof film scrolls into view, THE Landing SHALL play that section's animation once, as X does.
13. WHEN the Landing is opened with `?to=proof`, THE Landing SHALL scroll to the proof section.
14. THE Landing SHALL end with the call "Bring the patient in. We’ll read the film." with both buttons, and the footer links "Source on GitHub", "lich-cli on npm", "The Lich Power for Kiro" and the line "Built with Kiro for Kiroween 2026".

### Requirement 21: Sign in and callback

**User Story:** As a visitor, I want a clear admissions desk that says what Lich reads, so that I sign in knowing nothing of mine is stored.

#### Acceptance Criteria

1. THE Sign_In_Screen SHALL show, in its default state, the form "Lich admissions · Form A-1" with the title "Sign in to scan a repo.", the facts "Lich reads", "Lich stores" and "Lich changes" with X's text, the button "Sign in with GitHub" to `/auth/callback`, the small line "GitHub asks you to confirm. Lich sees your GitHub name, nothing else from your account.", the pencil note "Only the lockfile." and the Guide_Note "Name, repo, lockfile. In that order.".
2. WHEN the Sign_In_Screen has `?state=cancelled`, THE Sign_In_Screen SHALL show the stamp "Walked out", the title "Sign in again when you are ready.", the text "You walked out of admissions. GitHub says you cancelled, so nothing was shared.", the button "Sign in with GitHub", "Back to the front page" and the Guide_Note "The door is still open. Sign in when ready." (mood empty).
3. WHEN the Sign_In_Screen has `?state=error`, THE Sign_In_Screen SHALL show the stamp "No answer", the title "GitHub did not answer.", the text "Try again in a minute. Nothing was shared and nothing was stored.", the button "Try again", "Back to the front page" and the Guide_Note "GitHub is on its lunch break. Try again." (mood error).
4. WHEN the Callback_Screen appears, THE Callback_Screen SHALL show "Signing you in.", "GitHub sent you back. Your wristband is printing.", a wristband printing `acme-dev` and "Sam Okafor · admitted 27 Nov 2026", and the Guide_Note "Printing your wristband." (mood loading).
5. WHEN the Callback_Screen has been shown for 2.6 s (1.4 s under Reduced_Motion), THE Callback_Screen SHALL move on to `/repos` if the Session is installed, or to `/install` otherwise, replacing its history entry.

### Requirement 22: Install and access

**User Story:** As a visitor, I want to choose what Lich may do in my repos, so that I give only the access I want.

#### Acceptance Criteria

1. THE Install_Screen SHALL show the heading "What may Lich do?" and two consent forms side by side: "Read only" (Form C-1) and "Read and pull requests" (Form C-2), each with X's line and its "Lich may" list.
2. THE Install_Screen SHALL mark "Read and pull requests" as "Recommended" in pencil and choose the form at first.
3. WHEN the visitor chooses a form, THE Install_Screen SHALL sign the chosen form with "Sam Okafor" written in over 0.55 s, and show "Sign this one instead" on the other form's signature line.
4. THE Install_Screen SHALL show the Guide_Note "Sign one. GitHub keeps the carbon copy.".
5. WHEN the visitor chooses "Continue to GitHub", THE Install_Screen SHALL change the button to "Opening GitHub", disable the button, and after 900 ms (200 ms under Reduced_Motion) show `/install?state=installed`, replacing its history entry (D7).
6. WHEN the Install_Screen has `?state=installed`, THE Install_Screen SHALL show "Installed on 4 repos." (D8), the line naming `linkboard, billing-api, old-admin, legacy-cron`, the stamp "Filed", "Open the film cabinet" to `/repos`, "Change the access" to `/install` and the Guide_Note "Consent filed. The cabinet is open." (mood success).

### Requirement 23: Repos

**User Story:** As a signed-in visitor, I want to see my repos as film jackets, so that I can pick one to scan or open.

#### Acceptance Criteria

1. THE Repos_Screen SHALL show the heading "Film cabinet.", the line "4 repos where the GitHub App is installed. Pick one to scan or open.", a search field "Find a repo", the button "Install on more repos" to `/install` and one jacket per repo in a cabinet drawer labelled "ACME A to Z".
2. THE Repos_Screen SHALL show on each jacket its name, last scan date ("Never" when not scanned), "Private repo" or "Public repo", a small film, and X's verdict: "3 dead" with "1,284 packages. 3 dead."; "Clean film" with "412 packages. Nothing dead."; "Not scanned yet" with "903 packages waiting." and "Start the scan"; "No lockfile" with "Last scan failed: no package-lock.json." and "See why it failed".
3. WHEN the visitor opens a jacket, THE Repos_Screen SHALL show the repo's Scanning_Screen if the repo was never scanned or its last scan failed, or the repo's Result_Screen otherwise.
4. WHEN the visitor types in the search field, THE Repos_Screen SHALL show only the jackets whose `owner/name` contains the lower-case search text.
5. THE Repos_Screen SHALL show the Guide_Note "Four patients. One needs surgery.".
6. WHEN the Repos_Screen first appears in a page load without Reduced_Motion, THE Repos_Screen SHALL show the loading state for 900 ms.
7. WHILE the Repos_Screen is loading (also with `?state=loading`), THE Repos_Screen SHALL show four blank jackets with a scan line and the Guide_Note "Pulling the files." (mood loading).
8. WHEN the Repos_Screen has `?state=empty`, THE Repos_Screen SHALL show "The GitHub App is not installed on any repo yet.", "No patients yet.", the button "Install the GitHub App" to `/install`, a disabled search field, no Sample_Stamp and the Guide_Note "No patients yet. Install the app on a repo." (mood empty).
9. WHEN no jacket matches the search (shown with `?state=nomatch` and the search text `acme/payroll`), THE Repos_Screen SHALL show "No file by that name.", "Nothing in the cabinet matches <search>. Check the spelling, or install the app on that repo.", "Clear the search", "Install on that repo" and the Guide_Note "No file by that name. Check the spelling." (mood empty).

### Requirement 24: Scanning

**User Story:** As a visitor, I want to watch the X-ray machine read my lockfile step by step, so that I see what Lich checks and trust the result.

#### Acceptance Criteria

1. THE Scanning_Screen SHALL show the X-ray machine "Lich Radiology unit 2" with its "X-ray on" lamp lit while exposing, the repo name as the main heading, the counter "<n> of <packages> packages read" and the step log.
2. THE Scanning_Screen SHALL list the five steps X lists, with the details for the repo: "Lockfile read" ("package-lock.json, 1,284 packages"), "OSV" ("One batched query. 1 advisory."), "npm registry" ("1,284 manifests. 2 deprecated."), "GitHub" ("214 source repos. None archived.") and "e18e lists" ("2 replacements known.") for `acme/linkboard`, each computed from the Sample_Data as X computes the details, with a count of 0 archived shown as "None archived.".
3. WHEN the scan runs, THE Scanning_Screen SHALL draw the Skeleton bone by bone over 4.8 s with the scan line under the newest bone, run the counter to the package count in 60 steps, mark each step done at its fifth of the 4.8 s, and circle each fracture in pencil the moment its bone shows.
4. WHEN the first fracture shows, THE Scanning_Screen SHALL drop the jaw open and close it once.
5. WHILE the scan runs, THE Scanning_Screen SHALL show the Guide_Note "Breathe in. Hold it." (mood loading).
6. WHEN the scan is done, THE Scanning_Screen SHALL show "Film ready. Open it now", the Guide_Note "Film ready. Bringing it to the lightbox." (mood success), and after 1,100 ms (1,600 ms under Reduced_Motion) show the Result_Screen (Requirement 6 criteria 2 and 6).
7. IF the visitor leaves the Scanning_Screen before the scan is done, THEN THE Web_App SHALL show, 2.4 s later, the Toast "<owner>/<name>: 3 fractures found." (or "1 fracture found", or "clean film") with the action "See the film" to the Result_Screen, kept until dismissed.
8. WHEN the repo's last scan failed with no lockfile (`acme/legacy-cron`), THE Scanning_Screen SHALL show a fogged blank film, "The film came out blank.", "This repo has no package-lock.json, so there was nothing to read. Nothing in the repo changed.", "Show how to add one", "Back to repos", the first step failed with "No package-lock.json found." and the Guide_Note "Blank film. Add a lockfile, then scan again." (mood error).
9. WHEN the visitor chooses "Show how to add one", THE Scanning_Screen SHALL open the Dialog "Add a package-lock.json" (form reference "Lich radiology · Note 4") with X's steps, the command `npm install --package-lock-only`, "I added it. Scan again" and "Close".
10. WHEN the Scanning_Screen has `?state=access-lost`, THE Scanning_Screen SHALL show "We lost the patient.", X's text, "Install again" to `/install`, "Back to repos", the third step failed with "App removed. 403 from GitHub." and the Guide_Note "The patient left. Install the app again." (mood error).
11. WHEN the Scanning_Screen has `?state=rate-limited`, THE Scanning_Screen SHALL show "GitHub needs a rest.", X's text, a countdown from 2:00 under "GitHub opens again in", a disabled "Try again in <m:ss>" button that becomes "Try again" at 0:00, "Back to repos", the fourth step failed with "Rate limit reached. 429 from GitHub." and the Guide_Note "Even GitHub needs a lie-down. Two minutes." (mood empty).
12. WHEN the Scanning_Screen has `?state=error`, THE Scanning_Screen SHALL show "Something went wrong in the machine room.", "Your repo is fine. Lich read nothing and changed nothing. Scanning again usually works.", "Scan again", "Back to repos", the second step failed with "Stopped. 500 from the scanner." and the Guide_Note "Not your fault. Probably. Scan again." (mood error).
13. WHILE Reduced_Motion is set, THE Scanning_Screen SHALL show the finished film, every step done and every fracture circled at once.

Note on criterion 2: at the X_Commit, X's Scanning_Screen computes the GitHub figure as the package count divided by 6, rounded, so 1,284 packages give 214. The figure "211" sits in a step list in X's sample data that nothing reads, so it is not a source.

### Requirement 25: Scan result

**User Story:** As a visitor, I want the scan result as a film and a radiologist's report, so that I see each dead package, why it is dead and the fix Lich suggests.

#### Acceptance Criteria

1. THE Result_Screen SHALL show on the left the 3D film of the repo's Skeleton, slowly turning, with each fracture circled and lettered, and on the right the report sheet "Radiologist’s report · <owner>/<name>".
2. WHEN the Result_Screen appears, THE Result_Screen SHALL slide the film onto the lightbox, pass a scan line over the film in 22 steps, draw the pencil circles and letters, and bring in the report sheet and its entries one by one, as X does.
3. WHILE a fine pointer is over a bone, THE Result_Screen SHALL show the bone's package name and "the project", "direct dependency" or "child of <parent>", adding "· dead, click to open" for a dead package.
4. WHEN the visitor clicks a fractured bone, THE Result_Screen SHALL show that package's route `/repo/<owner>/<name>/<package>`.
5. WHERE the device has no fine pointer, THE Result_Screen SHALL show a tapped bone's name for 2.6 s, with "· dead, opening" for a dead package, and open a tapped dead package.
6. THE Result_Screen SHALL show the heading "Three fractures." for `acme/linkboard` and "One fracture." for `acme/old-admin`, "Scan again" to the repo's Scanning_Screen in place of the current history entry (Requirement 6 criterion 6), "Last scanned <date>" and the line "<packages> packages read. <n> are dead. Each fix goes into its own pull request with a proof report. Pulse is how dead a package is for this app, from 0 to 100." (with "1 is dead" for one dead package).
7. THE Result_Screen SHALL show for each dead package: a close-up film with its letter, the name as a link to the package route, the version, "Revival exists" or "No revival yet", the package's Reason_Words (Requirement 8 criteria 13 and 14; "advisory" and "stale" for `url-regex`), "direct" or "via <parent>", "<n> call sites", the reason text, Pulse as a number with a ten-step wedge, the Heartbeat as an ECG strip from 2014 to 2026 ending in a flatline with "Last release <date>", the Forecast sentence, the three fixes and "Recommended: <fix>." with the fix's line.
8. THE Result_Screen SHALL show the recommended fix as the primary button and the other two as ghost buttons, each linking to `/repo/<owner>/<name>/<package>?pick=<fix>`, with the label "Replace with undici" for `request`.
9. THE Result_Screen SHALL show the Guide_Note in the bottom left corner: "1,284 bones. Three broken. Start with A." for `acme/linkboard` and "903 bones. One broken. Start with B." for `acme/old-admin` (RD4).
10. WHEN the repo has no dead packages (`acme/billing-api`), THE Result_Screen SHALL show "Clean film.", "412 packages read. None is dead: no open advisories without a fix, nothing deprecated, nothing archived.", the pencil note "Nothing to set.", the list of checks, the clean actions "Scan another repo" to `/repos` and "Browse the afterlife" to `/afterlife` side by side, the sticky row with only "Your repos" (Requirement 19 criterion 8) and the Guide_Note "Clean film. Nothing to set." (mood success).
11. WHEN the Result_Screen has `?state=loading`, THE Result_Screen SHALL show "Developing.", three blank entries "Developing film <i> of 3" with a scan line, a dark film and the Guide_Note "Developing the film." (mood loading), changing to "Reading <packages> packages." after 4 s.
12. WHEN the visitor opens the Result_Screen of a repo whose last scan failed, THE Router SHALL show that repo's Scanning_Screen, replacing the history entry.

### Requirement 26: Being built screen

**User Story:** As a visitor, I want links to unbuilt rooms to land on a clear screen with a way back, so that nothing on the first six screens is a dead click.

#### Acceptance Criteria

1. THE Being_Built_Screen SHALL show, as X's phase 1 did, an unexposed film with the Room's floor, the heading "<screen name>: being built.", the Room's pencil line, X's detail text and the edge print "Unexposed film · <path>".
2. THE Being_Built_Screen SHALL use X's screen names: "Package detail", "No revival yet", "Revive in progress", "The soul", "Proof report", "Afterlife catalogue", "Revival page" and "How it works".
3. THE Being_Built_Screen SHALL show the Primary_Action "Back to the <owner>/<name> film" on routes with a repo, and "Back to radiology" to `/` otherwise.
4. THE Being_Built_Screen SHALL show the Guide_Note "Wrong floor. Try radiology." (mood empty).
5. WHILE the route names a repo, THE Being_Built_Screen SHALL also show a ghost "Back to radiology" button to `/`, as X does (D18).

### Requirement 27: No lag

**User Story:** As Pratham, I want the web app to load and move as smoothly as X or better, so that no visitor sees a stutter.

#### Acceptance Criteria

1. THE Perf_Check SHALL measure the production builds of the Web_App and X in the same browser on the same machine in the same run, with a fresh browser context per run and the median of 5 runs per number (D11).
2. THE Perf_Check SHALL measure at Desktop with no throttling and at Phone with a 4x CPU slowdown, 1.6 Mbps download and 150 ms latency.
3. THE Perf_Check SHALL record for the Landing: time until the headline and buttons are in the page, first contentful paint, time until the first Film_View mounts, time until the opening scan starts, the two longest main-thread tasks during the opening, and the gzip size of the script loaded before the headline.
4. THE Perf_Check SHALL record the number of frames longer than 50 ms during each of these moves: Landing to Sign_In_Screen, Repos_Screen to Scanning_Screen, Scanning_Screen to Result_Screen, Result_Screen to Repos_Screen and sign out from the Repos_Screen to the Landing.
5. THE Web_App SHALL score no worse than X by more than 10% on each number of criteria 3 and 4 (D11).
6. THE Web_PR SHALL list every number of criteria 3 and 4 for both apps.

### Requirement 28: Screenshot comparison against X

**User Story:** As Pratham, I want a test that compares every screen and state with X, so that "matches X" is checked, not claimed.

#### Acceptance Criteria

1. THE X_Comparison SHALL load the same path and state in X (as a hash route) and in the Web_App (as a real route), both live in the same Chromium browser in the same run, save X's screenshot as the expected image and compare the Web_App's screenshot with it (D3).
2. THE X_Comparison SHALL run every entry of the State_List at Desktop, Tablet and Phone, with touch emulation at Phone, under Reduced_Motion, after fonts have loaded and every Film_View has drawn.
3. THE State_List SHALL contain: Landing at `/` (full page) and `/?to=proof`; Sign_In_Screen default, `?state=cancelled` and `?state=error`; Callback_Screen; Install_Screen with "Read and pull requests" chosen, with "Read only" chosen, and `?state=installed`; Repos_Screen default, `?state=loading`, `?state=empty`, `?state=nomatch` and with the search text `billing`; Repos_Screen signed in with the Account_Menu open; Repos_Screen with the scan-finished Toast showing; Scanning_Screen for `acme/linkboard` with the scan done, for `acme/legacy-cron`, for `acme/legacy-cron` with the lockfile Dialog open, and for `acme/linkboard` with `?state=access-lost`, `?state=rate-limited` at 2:00 and `?state=error`; Result_Screen for `acme/linkboard`, `acme/old-admin` and `acme/billing-api`, and for `acme/linkboard` with `?state=loading` before and after 4 s.
4. THE X_Comparison SHALL compare, with the page clock controlled and without Reduced_Motion, frames at fixed times listed in the Design_Document for: the Landing opening, the scan on the Scanning_Screen, the Result_Screen arrival, a same-Room transition (Repos_Screen to Scanning_Screen), a Room change (Landing to Sign_In_Screen), the Guide writing a note and the Lift_Panel floor tick (D4).
5. THE X_Comparison SHALL pass a comparison when at most 1% of the pixels differ, using Playwright's default per-pixel colour threshold (D3).
6. THE X_Comparison SHALL hide X's "Screen states" control in every screenshot of X (D2).
7. THE X_Comparison SHALL compare every region of every screenshot, with nothing hidden, except as criterion 13 allows.
8. IF a comparison fails, THEN THE X_Comparison SHALL print the route, Screen_State, Viewport and the path of the diff image, and exit with a non-zero code.
9. IF X does not answer at its URL, THEN THE X_Comparison SHALL fail with a message that names the URL and the command `npm run dev` in X's folder.
10. THE X_Comparison SHALL write X's expected images, the Web_App's screenshots and the diff images only to Playwright's test output folder, which Git ignores, and store nothing from X in the repo (D3).
11. THE X_Comparison SHALL run from a root script that the Design_Document names, outside the CI_Workflow (D3).
12. THE X_Comparison SHALL run against the X_Commit, and the X_Comparison or its run instructions SHALL record the X_Commit (P2).
13. IF a Recorded_Difference is still open at the X_Commit, THEN THE X_Comparison SHALL hide only that difference's element in the Web_App page and the same region in X's screenshot (D1).

### Requirement 29: Flow tests and testing rules

**User Story:** As a Lich developer, I want a few end-to-end flows in CI, so that the main path and the Back button cannot break unseen.

#### Acceptance Criteria

1. THE Flow_Tests SHALL contain three tests: the scan flow, the revive flow and the Back flow, following `.kiro/steering/testing.md`.
2. THE scan flow test SHALL go from the Landing through "Scan a repo with GitHub", "Sign in with GitHub", the Callback_Screen, "Continue to GitHub", "Open the film cabinet" and the `acme/linkboard` jacket, which opens the Result_Screen; then choose "Scan again" and wait for the scan to land back on `/repo/acme/linkboard` (RD5, D16); and pass only when the history length equals its value before "Scan again" and the Result_Screen shows "Three fractures." and "1,284 packages read.". The Back order of criterion 4 then checks that no second entry was added.
3. THE revive flow test SHALL choose "Revive" on the `url-regex` entry of the Result_Screen and pass only when the path is `/repo/acme/linkboard/url-regex` with `?pick=revive` and the screen shows "Package detail: being built.", and when "Back to the acme/linkboard film" returns to the Result_Screen.
4. THE Back flow test SHALL walk the scan flow, press Back once per step and pass only when the paths come back in this fixed order: `/repos`, `/install?state=installed`, `/sign-in`, `/`; then press Forward once and check `/sign-in`; then reload `/repo/acme/linkboard` and check "Three fractures.".
5. THE Back flow test SHALL open the lockfile Dialog on `/repo/acme/legacy-cron/scanning`, press Back and Forward, and pass only when no Dialog is open.
6. THE Back flow test SHALL move between the In_Scope_Routes ten times and pass only when the number of canvas elements equals the number after the first visit.
7. THE Flow_Tests SHALL compare against plain fixed values, with no Node comparison function as the oracle.
8. THE Flow_Tests SHALL run in Chromium at Desktop as part of the E2E_Run, in the CI_Workflow on Node 22 and Node 24.
9. THE Team SHALL write the Flow_Tests and the X_Comparison in the last tasks of this spec, after the screens work end to end.
10. THE spec SHALL contain no unit tests, no "Correctness Properties" section and no property-based test tasks.

### Requirement 30: Done check

**User Story:** As the team, I want a clear finish line for the UI foundation, so that the morgue, séance, darkroom and archive specs start from a known good state.

#### Acceptance Criteria

1. WHEN the Web_PR is opened, THE CI_Workflow SHALL pass on every job, including the E2E_Run with the Flow_Tests.
2. THE Web_PR SHALL state the X_Comparison result as exact numbers, in the form "<n> of <n> screenshots match", and the X_Commit it ran against (P2).
3. THE Web_PR SHALL state the Perf_Check numbers of Requirement 27.
4. WHEN the Web_PR is opened, THE Preview_Deployment SHALL serve the Landing at `/`, serve `/repos` and `/repo/acme/linkboard` on a direct load, and answer `/api/health` with status 200 and the body `{ "ok": true }`.
5. THE Web_PR SHALL contain Design_Steering.
6. THE Web_PR SHALL list every Recorded_Difference with its reason and whether the difference is open or closed at the X_Commit.
7. THE Web_PR SHALL state the results of `npm run dev` in `apps/web` and of the root commands on Windows and macOS, checked by hand.
8. THE Web_PR SHALL list each element the X_Comparison hid under Requirement 28 criterion 13, with its Recorded_Difference, or state that the X_Comparison hid nothing.
