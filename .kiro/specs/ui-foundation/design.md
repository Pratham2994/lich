# Design Document

## Overview

This design rebuilds `apps/web` as the Lich website foundation plus its first six screens: the Landing, sign in with its callback, install, repos, scanning and the scan result. The screens must match X in look, motion and behaviour. All data is Sample_Data from `src/lib/api.ts`. Nothing calls a backend.

The work has three parts:

1. **The shell.** Real routes on the History API, the Edge_Strip, the Lift_Panel with its Account_Menu, the Guide, Toasts, Dialogs, the Page_Stage with its Veil, the Sample_Stamp, and reduced motion everywhere.
2. **The Film_Engine.** One WebGL renderer for the whole app. Every 3D film on every screen is a Film_View that the engine draws and copies into the view's own canvas.
3. **The screens.** Six screens and every Screen_State in the State_List, plus the Being_Built_Screen for the routes of later specs.

The design follows X closely because the X_Comparison checks it pixel by pixel. Our code is written fresh for this repo. No file is copied from X. Values that the screenshots depend on (tokens, copy, timings, easing names, SVG shapes, shader maths and the skeleton's build rules) are taken from X as reference data and typed into our own modules. This is how Requirement 1.1 (our own code) and Requirement 1.6 (match X) hold together.

**X at the X_Commit wins (D18, 1.9, 1.10).** Wherever this design differs from X at the X_Commit `68b2ec8`, the Web_App follows X. There are two exceptions: X breaks an accessibility requirement, or X breaks the real-facts rule (Requirement 8.15). In those two cases this design wins and the difference is a Recorded_Difference. A place where the Web_App follows X over a higher source is not a Recorded_Difference. The sections below already follow X for the Way_Back and the Step_Line, sign out, the still scan line under Reduced_Motion, the focus ring, the film pixel ratio, the large-monitor root zoom, the stacking order and the edge strip's tap areas.

The Data_Module maps the `@lich/core` types to the View_Types. Core is on `main` at commit `0390d93` (P1). The section "Core types (P1)" under Data_Module says how the branch picks it up.

### Where every source is silent (Requirement 1.7)

| Point | Choice |
|---|---|
| Router library | None. A small router of our own on the History API (see Router). |
| Title of an unknown path | "Lich". The routes of D12 use X's titles for them. |
| How a Recorded_Difference still open at the X_Commit is hidden | Listed in the X_Comparison config, then hidden as the section "Recorded Differences and their regions" says. |
| Pixel ratio in the X_Comparison | 1 at every Viewport. |
| Frame times for motion comparison | Listed in the Testing Strategy. |
| How scripts read motion tokens | `src/motion/tokens.ts` reads them once at start (see Design tokens). |
| Scene numbers (camera framing, lens radius, shader constants, geometry) | Scene data in the film code, not Design_Tokens. They are not colour, type, spacing or motion. |
| How six screens are built in parallel | Foundation work writes every shared file first; each screen then edits only its own folder (see Build order and shared files). |

## Architecture

### Files

```
apps/web/
├─ index.html                 lang en-GB, X's title and theme colour, the icon link
├─ public/favicon.svg         the app's own icon (see Favicon)
├─ vite.config.ts             React plugin, first-faces preload plugin, preview port 4173
├─ playwright.config.ts       Flow_Tests (CI): testDir e2e/flows
├─ playwright.x.config.ts     X_Comparison (local)
├─ playwright.perf.config.ts  Perf_Check (local)
├─ api/health.ts              unchanged
├─ test/health.test.ts        unchanged
├─ e2e/
│  ├─ flows/                  scan.spec.ts, revive.spec.ts, back.spec.ts
│  ├─ x/                      compare.spec.ts, states.ts, frames.ts
│  └─ perf/                   perf.spec.ts
└─ src/
   ├─ main.tsx                fonts, font wait, engine preload, mount
   ├─ App.tsx                 shell layout and screen switch
   ├─ router.ts               route table, parse, navigate, link capture
   ├─ lib/
   │  ├─ api.ts               Data_Module: Sample_Data and the mapping
   │  ├─ view.ts              View_Types
   │  ├─ extras.ts            sample values core has no field for
   │  └─ format.ts            en-GB numbers and dates
   ├─ shell/
   │  ├─ app-state.tsx        Session, Guide_Note, Toasts, floor
   │  ├─ EdgeStrip.tsx  LiftPanel.tsx  AccountMenu.tsx
   │  ├─ Guide.tsx  Toasts.tsx  Dialog.tsx
   │  ├─ PageStage.tsx  veil.ts
   │  ├─ SampleStamp.tsx  StepLine.tsx  WayBack.tsx  BeingBuilt.tsx
   │  ├─ lazy.tsx             lazyScreen with preload
   │  └─ hooks.ts             useReducedMotion, useMedia, useWait, useScreenHeading
   ├─ ui/                     parts that two or more screens use: Hand, Pencil
   │                          (circle, arrow, tick, strike), icons, Clips,
   │                          FilmEdges, BlankFilm, TinyFilm
   ├─ film/
   │  ├─ load.ts              loads the engine chunk once
   │  ├─ engine.ts            Film_Engine: the one renderer and the loop
   │  ├─ view.ts              Film_View: camera, targets, composite
   │  ├─ shaders.ts           bone and film composite shaders
   │  ├─ skeleton.ts  skin.ts the Skeleton and the Landing skin
   │  ├─ device.ts            pixel ratio and shadow size per device
   │  └─ useFilm.ts           mounts and releases a Film_View
   ├─ motion/tokens.ts        reads the motion tokens once at start
   ├─ screens/
   │  ├─ registry.ts          route name to screen loader, for all routes
   │  ├─ landing/             Landing.tsx, its parts, timeline.ts, landing.css
   │  ├─ sign-in/             SignIn.tsx, Callback.tsx, timeline.ts, sign-in.css
   │  ├─ install/             Install.tsx, timeline.ts, install.css
   │  ├─ repos/               Repos.tsx, Jacket.tsx, timeline.ts, repos.css
   │  ├─ scanning/            Scanning.tsx, LockfileDialog.tsx, timeline.ts, scanning.css
   │  └─ result/              Result.tsx, Entry.tsx, Heartbeat.tsx, StepWedge.tsx,
   │                          timeline.ts, result.css
   └─ styles/
      ├─ tokens.css           every Design_Token, nothing else
      └─ base.css shell.css film.css   rules for the shell and for parts
                                       that two or more screens share
```

Each screen folder holds one X_Plan screen: 3.1 Landing, 3.2 sign in and its callback, 3.3 install, 3.4 repos, 3.5 scanning and 3.6 the result. Each folder has an `index.ts` that the registry imports. A part used by only one screen lives in that screen's folder.

### Build order and shared files

The screens are built in parallel, so no two screen tasks may edit the same file. The work runs in three stages.

**Stage 1: foundation.** These tasks write every shared file in full before any screen task starts:

- `router.ts` with the whole route table of the Router section: every path, name, Room, floor and title, including the routes of the Being_Built_Screen.
- `screens/registry.ts` with one loader per screen folder, and a stub `index.ts` in each of the six folders. A stub renders the screen's `main`, its `h1` and its Guide_Note, so every route, title and link works from the start.
- `lib/api.ts`, `lib/view.ts`, `lib/extras.ts` and `lib/format.ts` with all the Sample_Data and every function the six screens call, including the scan steps.
- `styles/tokens.css` with every Design_Token for the shell and the six screens, and Design_Steering with the same list.
- `styles/base.css`, `shell.css` and `film.css`, which hold the rules two or more screens share: buttons, the paper form, the stamp ink, the lightbox and the film base. A rule in X's stylesheets that only one screen uses goes to that screen's own CSS file in stage 2.
- Every file under `shell/`, `ui/`, `film/` and `motion/`, including the Edge_Strip items for every route, the Step_Line, the Way_Back, the Being_Built_Screen and every Film_View option the six screens use.

**Stage 2: screens.** One task per screen folder. A screen task replaces its stub and adds files only inside its folder under `src/screens/`. It reads the shared files and does not change them.

A screen task changes only files in its own folder under `src/screens/`. It never edits `tokens.css` or `.kiro/steering/design.md` (4.12, D17).

If a screen task finds that a shared file lacks something, the gap is fixed outside the screen task. A missing Design_Token goes into a Foundation_Fix, a small change that touches only `tokens.css` and Design_Steering (4.11). Any other gap in a shared file goes into its own small foundation change. Either change merges to `main` first, and the screen branch then merges `main`.

**Stage 3: tests.** The Flow_Tests, the X_Comparison and the Perf_Check, once the six screens work end to end (29.9).

Root files that change: `package.json` (two scripts, see Testing Strategy). `.kiro/steering/design.md` is new (Design_Steering). `vercel.json`, the CI_Workflow, the TypeScript config split and the Health_Function stay as they are (Requirements 2.3, 2.5). `apps/web/tsconfig.json` adds the two new Playwright config files to its `include`.

### How the parts fit

```mermaid
flowchart TD
  main["main.tsx\nfonts, font wait, engine preload"] --> app["App.tsx"]
  app --> router["router.ts\nHistory API"]
  app --> state["app-state.tsx\nSession, Guide_Note, Toasts"]
  app --> shell["EdgeStrip, LiftPanel, Guide, Toasts"]
  app --> stage["PageStage + Veil"]
  stage --> screens["screens/*\n(Landing in main chunk, others lazy)"]
  screens --> api["lib/api.ts\nData_Module"]
  api -- "import type" --> core["@lich/core"]
  screens --> usefilm["film/useFilm.ts"]
  usefilm --> load["film/load.ts"]
  load --> engine["film/engine.ts\none WebGL renderer\n(own chunk with three.js)"]
  engine --> api
```

### Packages

| Package | Version range | Licence | Why |
|---|---|---|---|
| `three` | `^0.187.0` | MIT | The 3D films, as in X. Version 0.187 is what X uses, so shading and marching cubes behave the same. |
| `@types/three` (dev) | `^0.187.0` | MIT | Types for three.js, matched to its version. |
| `gsap` | `^3.15.1` | GSAP Standard Licence | Motion and the ScrollTrigger plugin on the Landing, as in X. Same easing curves means the frames match. |
| `@fontsource/big-shoulders-display` | `^5.3.0` | OFL-1.1 | Display face, weights 600 and 800. |
| `@fontsource/atkinson-hyperlegible` | `^5.3.0` | OFL-1.1 | Body face, weights 400 and 700. |
| `@fontsource/martian-mono` | `^5.3.0` | OFL-1.1 | Mono face, weights 400 and 500. |
| `@fontsource/caveat-brush` | `^5.3.0` | OFL-1.1 | Pencil hand, weight 400. |
| `@lich/core` (workspace) | `0.0.0` | MIT | Types only, in `src/lib/api.ts` (see Core types (P1)). |

Major versions: three.js 0 (release 187), GSAP 3, each `@fontsource` package 5. Each was checked on the npm registry and in its current docs at design time. None declares a Node `engines` range. All run in the browser bundle only, and Node runs only Vite, which supports Node 22.12 and Node 24. So each works on both Node versions (Requirement 3.3).

Packages we do not add, with reasons (Requirement 3.6):

- **No router library.** The app has a fixed route table and needs exact control of push, replace, scroll and transition keys. A router library adds weight and its own history rules. Our router is about 150 lines.
- **No state library.** One React context holds the Session, the Guide_Note, the Toasts and the lift floor, as in X.
- **No animation library besides GSAP.** CSS covers the rest.
- **No image diff library.** The X_Comparison uses Playwright's own screenshot comparison (see Testing Strategy).
- X lints with oxlint and uses TypeScript 7. The Web_App keeps the root ESLint and the root TypeScript 6.

### Licences (Requirement 3.4)

**GSAP.** The npm package's licence field reads "Standard 'no charge' license" and points to the [GSAP Standard License](https://gsap.com/standard-license/) (effective 30 April 2025, last modified 30 May 2025, copyright Webflow). What the text says, in summary:

- Webflow grants a non-exclusive, worldwide licence to use, reproduce, display and implement GSAP products for Permitted Uses. A Permitted Use is using GSAP on any website, web application or digital interface.
- A Prohibited Use is using GSAP in a tool that lets people build visual animations without code and that competes with Webflow's visual animation builder.
- You may not reverse engineer GSAP to build such a competing product, and you may not remove or change GSAP's proprietary notices or branding.
- Webflow keeps all ownership. It may end the licence if the terms are broken, and it may change the terms. A changed licence applies only to GSAP versions released after the change.
- The page's FAQ says commercial use is covered at no charge, including the plugins.

Content was rephrased for compliance with licensing restrictions.

Lich is a website, so its use of GSAP is a Permitted Use. Lich is not a visual animation builder. The licence lets an MIT project depend on GSAP: our MIT licence covers our code, and GSAP is installed from npm under its own terms, not relicensed. GSAP is not open source, and anyone who forks Lich gets GSAP under GSAP's terms. The build must keep GSAP's notice comment in the bundled chunk. A build check in the tasks confirms the notice is in the built file.

**three.js and @types/three.** MIT. MIT allows use as a dependency of an MIT project.

**The four fonts.** SIL Open Font Licence 1.1. OFL allows the fonts to be bundled with and served by any software, including an MIT project. The fonts themselves stay under OFL.

## Components and Interfaces

### Router (`src/router.ts`)

The Router maps `location.pathname` and `location.search` to a `Route`:

```ts
type Room = "lobby" | "radiology" | "morgue" | "seance" | "darkroom" | "archive";
type RouteName =
  | "landing" | "sign-in" | "callback" | "install" | "repos" | "scanning" | "result"
  | "package" | "revive" | "live" | "soul" | "proof" | "afterlife" | "revival" | "how"
  | "unknown";
type Route = {
  name: RouteName;
  path: string;                     // no trailing slash, except "/"
  params: { owner?: string; name?: string; pkg?: string };
  state: string | null;             // the ?state= value
  query: URLSearchParams;           // ?pick=, ?to= and the rest
  room: Room;
  key: string;                      // name + ":" + path; changes only when the screen changes
  built: boolean;                   // false for the Being_Built_Screen
};
```

Route table (Requirements 5.2 to 5.4, 5.11, 26.2):

| Path | Name | Room | Floor | Screen | Title |
|---|---|---|---|---|---|
| `/` | landing | radiology | B1 | Landing | Lich: dead npm packages, revived with proof |
| `/sign-in` | sign-in | lobby | G | Sign_In_Screen | Sign in · Lich |
| `/auth/callback` | callback | lobby | G | Callback_Screen | Signing in · Lich |
| `/install` | install | lobby | G | Install_Screen | Install the GitHub App · Lich |
| `/repos` | repos | radiology | B1 | Repos_Screen | Your repos · Lich |
| `/repo/:owner/:name/scanning` | scanning | radiology | B1 | Scanning_Screen | Scanning `<owner>/<name>` · Lich |
| `/repo/:owner/:name` | result | radiology | B1 | Result_Screen | `<owner>/<name>` · Lich |
| `/repo/:owner/:name/:pkg` | package | morgue | B2 | Being built: "Package detail" | `<pkg>` · `<owner>/<name>` · Lich |
| `/repo/:owner/:name/:pkg/revive` | revive | morgue | B2 | Being built: "No revival yet" | Revive `<pkg>` · Lich |
| `/repo/:owner/:name/:pkg/live` | live | morgue | B2 | Being built: "Revive in progress" | Reviving `<pkg>` · Lich |
| `/repo/:owner/:name/:pkg/soul` | soul | seance | B3 | Being built: "The soul" | The soul of `<pkg>` · Lich |
| `/repo/:owner/:name/:pkg/proof` | proof | darkroom | B4 | Being built: "Proof report" | Proof report: `<pkg>` · Lich |
| `/afterlife` | afterlife | archive | B5 | Being built: "Afterlife catalogue" | The afterlife · Lich |
| `/afterlife/:pkg` | revival | archive | B5 | Being built: "Revival page" | @lich-afterlife/`<pkg>` · Lich |
| `/how-it-works` | how | lobby | G | Being built: "How it works" | How Lich works |
| anything else | unknown | radiology | B1 | Being built: "Radiology" | Lich |

Foundation work writes this whole table, so no screen task edits `router.ts`. Each row names its screen loader in `screens/registry.ts`.

Patterns are tried in X's order, so `/scanning` wins over `/:pkg`. A path with a trailing slash is the same path without it (5.6). Path parts are decoded with `decodeURIComponent`; a malformed part makes the route `unknown`. A repo route whose `owner/name` is not in the Sample_Data becomes `unknown` in the radiology Room (5.4). A `?state=` value that the screen does not know shows the default state (5.5).

Interface:

```ts
function parse(location: { pathname: string; search: string }): Route;
function useRoute(): Route;                        // re-renders on every history change
function navigate(href: string, opts?: { replace?: boolean; entry?: EntryState }): void;
function back(): void;                             // history.back(); no screen in this spec calls it
function withState(route: Route, state: string | null): string;
type EntryState = { idx: number };
```

How it works:

- `main.tsx` sets `history.scrollRestoration = "manual"` (5.9).
- Every history entry carries `history.state = { idx, ... }`. `idx` counts up from the first entry of the visit. On load, an entry with no state gets `idx: 0`.
- `navigate` calls `pushState` or `replaceState`, then notifies `useRoute` listeners. `popstate` notifies them too. A push to the exact current path and query does nothing, so a double click never adds a duplicate entry.
- **Link capture.** One `click` listener on `document` handles every `<a>` inside the app. It calls `navigate(href)` and `preventDefault()` only when all of these hold: button 0, no Ctrl, Meta, Shift or Alt key, no `target`, no `download`, and the URL has the same origin and is not under `/api/`. Every other click goes to the browser, so a modifier key or the middle button opens a new tab (5.7, 5.8). Screens write plain `<a href="/repos">`.
- On a screen change (`route.key` changes), the Page_Stage scrolls to the top and the new screen focuses its `h1` with `preventScroll` (5.9, 5.10). `App.tsx` sets `document.title`, `html[data-room]` and `html[data-screen]` (5.11, 5.12).

### Back, Forward and reload (Requirement 6)

Rules:

| Move | History call | Requirement |
|---|---|---|
| Visitor follows a link | push | 6.1 |
| "Scan again" on a Result_Screen to its Scanning_Screen | replace | 6.1, 6.6 |
| Callback_Screen to `/install` or `/repos` after 2.6 s | replace | 6.2 |
| "Continue to GitHub" to `/install?state=installed` after 900 ms | replace | 6.2 |
| Scanning_Screen to Result_Screen when the scan is done | replace | 6.2, 6.6 |
| Result_Screen of a repo whose last scan failed to its Scanning_Screen | replace | 6.2, 25.12 |
| Sign out from the Account_Menu | replace with `/`, as X does | 6.11, 10.10 |
| Screen_State changes on the same path (search text, chosen form) | none | |

**"Scan again" (RD5).** The "Scan again" link on a Result_Screen calls `navigate(href, { replace: true })`, so the Scanning_Screen takes the Result_Screen's history entry, as X does. When that scan is done, the Scanning_Screen replaces its own entry with the Result_Screen, as after any scan. The visitor lands back on `/repo/<owner>/<name>` in the same history slot, and the history length does not grow. No entry state beyond `idx` is needed, so `EntryState` carries only `idx`.

**Timers that move on by themselves** (callback 2.6 s, install 900 ms, scan done 1,100 ms, leaving a failed result) are cleared when their screen unmounts. A visitor who presses Back during the wait is never pulled forward again (6.3).

**Dialogs and the Account_Menu.** Neither is in history. On a screen change the Page_Stage closes every open `dialog` inside the leaving page before it freezes the page, and the Lift_Panel closes the Account_Menu. So Back shows the previous screen with nothing open (6.8), and Forward shows the screen with its Dialog closed, because the open flag is local state that starts closed (6.9).

**Back during a transition.** If the route changes while a transition runs, the Page_Stage kills every running tween, drops every leaving page and shows the new route at rest with no transition (6.10).

**Reload.** The screen and Screen_State live in the address. The Session lives in `sessionStorage`. So a reload shows the same screen, state and Session (6.7). Vercel and `vite preview` both serve `index.html` for any path outside `/api/`, so a deep link works.

The walk the Back flow test checks:

```mermaid
sequenceDiagram
  participant V as Visitor
  participant H as History
  V->>H: load / (idx 0)
  V->>H: push /sign-in (idx 1)
  V->>H: push /auth/callback (idx 2)
  H-->>H: replace with /install (idx 2)
  V->>H: Continue to GitHub, replace /install?state=installed (idx 2)
  V->>H: push /repos (idx 3)
  V->>H: push /repo/acme/linkboard (idx 4)
  V->>H: Scan again, replace with .../scanning (idx 4)
  H-->>H: scan done, replace with /repo/acme/linkboard (idx 4)
  V->>H: Back: /repos, then /install?state=installed, then /sign-in, then /
```

### App state (`src/shell/app-state.tsx`)

One React context, as in X's `src/shell/context.tsx`:

```ts
type Session = { signedIn: boolean; installed: boolean };
type Mood = "idle" | "loading" | "empty" | "error" | "success";
type Corner = "br" | "bl";
type GuideNote = { note: string; mood: Mood; corner: Corner; key: number };
type ToastAction = { label: string; href?: string; onClick?: () => void };
type Toast = { id: number; text: string; action?: ToastAction };
```

- **Session.** Read from `sessionStorage["lich-session"]` at start and written on every change. If either call throws, the Session lives in memory and starts signed out (7.1, 7.2). `signIn()` on the Callback_Screen (7.3), `setInstalled(true)` on the installed state (7.4), `signOut()` sets both false (7.5).
- **Guide_Note.** `useGuide(note, mood, corner)` sets the one note for the screen. Setting the same note, mood and corner keeps the same `key`, so the Guide does not write it again (11.4).
- **Toasts.** `toast(t)` adds a Toast, keeps at most three by dropping the oldest, and removes a Toast without an action after 5 s (12.3 to 12.5). A Toast with an action stays until dismissed or used.
- **Delayed toast.** `toastLater(ms, t)` keeps its timer in the context, not in the screen, so the scan-finished Toast still appears 2.4 s after the visitor leaves the Scanning_Screen (24.7).
- **Floor.** `floor` lets a screen drive the lift display. No screen in this spec uses it, but the Lift_Panel reads it as X does.

### Design tokens and Design_Steering (Requirement 4)

`src/styles/tokens.css` defines every Design_Token as a custom property on `:root` and holds nothing else. Every other stylesheet uses `var(--...)` for every colour, font, size, length, radius, shadow, easing, duration, breakpoint value and z-index (4.4, 4.5).

Values come from X's `src/styles/tokens.css` and from the other X stylesheets that the six screens and the shell use: `film.css`, `shell.css`, `landing.css`, `admissions.css`, `repos.css` and `scan.css` (4.3). Across those files X has about 77 distinct hex colours, 78 distinct `rgba()` colours, 180 distinct pixel lengths, 16 durations, 2 cubic-bezier curves and 16 z-index values. Each distinct value becomes one named token (D5).

Naming:

- **Shared core tokens keep X's names**: `--wall`, `--wall-2`, `--bezel`, `--bezel-hi`, `--bezel-lo`, `--light`, `--light-off`, `--film`, `--bone`, `--bone-2`, `--bone-3`, `--pencil`, `--pencil-deep`, `--pencil-ink`, `--ink`, `--ink-2`, `--paper`, `--paper-2`, `--steel`, `--room-radiology`, `--room-lobby`, `--room-morgue`, `--room-seance`, `--room-darkroom`, `--room-archive`, `--f-display`, `--f-body`, `--f-mono`, `--f-hand`, `--edge-strip-h`, `--lift-w`, `--ease-out`, `--ease-snap` (4.6).
- **Room tokens** are named `--<room>-<what>`, for example `--lobby-band-paper` or `--radiology-jacket-tab`. Lobby covers sign in, callback and install. Radiology covers the Landing, repos, scanning and the result.
- **Scales.** Lengths and type sizes repeat across rooms, so they form shared scales named by value: `--space-14` is `14px`, `--text-10-5` is `10.5px`. Durations follow the same idea, `--dur-160` is `160ms`.
- **Breakpoints.** CSS custom properties cannot sit inside a media query, so the breakpoint tokens (`--bp-narrow: 1023px`, `--bp-phone: 640px`, `--bp-short: 800px`) are listed in Design_Steering and the tokens file, and each `@media` or `@container` rule that writes a number carries a comment naming its token, on the line above or on the same line. `src/shell/hooks.ts` builds its `matchMedia` queries from the same three numbers (4.7).
- **Stacking order (4.16).** `--z-<layer>` tokens with X's values: the parts inside one page or film 1 to 8, the leaving page of the Page_Stage 30, the Veil 35, the edge strip 40, the lift 41, the Guide 45, the Account_Menu 60, the Guide while it holds Toasts 70 and the skip link 100. A Dialog has no z-index. `showModal()` puts it in the browser's top layer, above all of these.
- **Large-monitor root zoom (4.17).** `--zoom-large` 1.125 at widths of 1800 px or more and heights of 1000 px or more, `--zoom-larger` 1.2 at 1800 px or more and 1150 px or more, `--zoom-largest` 1.333 at 2200 px or more and 1250 px or more, and 1 elsewhere. Each rule sets `--z` and `zoom` on `:root`, as X does. Viewport units are divided by `--z`, and the Film_Engine reads the same factor (see Film_Engine).

**File order.** `tokens.css` is ordered by role, then by group (Shared, Lobby, Radiology), then, inside a Room group, by screen, with a comment heading each block. Foundation work writes every block, including each screen's block, before any screen task starts. Screen tasks never edit `tokens.css` or Design_Steering. If a screen task needs a token that was missed, a Foundation_Fix adds it to that screen's block in `tokens.css` and to the same group in Design_Steering. The Foundation_Fix merges to `main`, and the screen branch then merges `main` (4.11, 4.12, D17).

**Motion tokens (D5).** Every duration and every easing is a Design_Token in the motion group, in CSS and in scripts (4.9):

- Durations are `--dur-<name>` tokens in milliseconds, for example `--dur-guide-rise: 220ms` and `--dur-callback-move-on: 2600ms`. This covers GSAP tween durations and every timer that waits: the callback's 2.6 s, the install's 900 ms, the scan's 4.8 s, the scan-done wait of 1,100 ms, the Toast's 5 s, the wait thresholds of 400 ms and 4 s, and the reduced-motion values of each.
- CSS easings are `--ease-<name>` tokens holding a curve, such as `--ease-out` and `--ease-snap`.
- GSAP easings are `--ease-js-<name>` tokens holding a GSAP ease name, such as `--ease-js-page-leave: power3.in` and `--ease-js-page-enter: expo.out`. A stepped ease with a fixed count is a token too, such as `--ease-js-result-scan: steps(22)`. The Guide's step count depends on the note length, so the Guide's timeline file holds that rule as named constants and builds `steps(n)` from them.

`src/motion/tokens.ts` reads the motion tokens once at start. It walks the `:root` rule of the token stylesheet, keeps every `--dur-*` and `--ease-js-*` value in a map, and exports `ms(name)`, `sec(name)` and `ease(name)`. An unknown name throws, so a typo fails on the first run and never falls back to a raw number. Because the reader takes any name, screen tasks never edit `tokens.ts`.

**Offsets and staggers (4.10).** A position or stagger inside one timeline, such as the Landing opening's 0.1 s, 0.17 s and 0.26 s, may be a named constant at the top of that timeline's own file (`screens/landing/timeline.ts`), for example `const LIT_AGAIN_AT = 0.26`. It may also be a token. No timing number is written inline in a tween, a timer or a CSS rule.

Design_Steering lists which token or named constant each motion uses.

**Check (4.13 to 4.15).** A task review runs two checks from the repo root and expects no output from either. Both are Node one-liners, so they run the same on Windows, macOS and Linux, in PowerShell or a POSIX shell. They hold no `"`, `$`, `!` or backtick inside the quoted script, so neither shell rewrites them. They need Node 20 or later for `readdirSync` with `recursive`, which Node 22 and Node 24 have.

The CSS check prints every line in a stylesheet under `apps/web/src`, except `tokens.css`, that holds a hex colour, an `rgb()` or `rgba()` colour, or a number with `px`, `ms` or `s`. It skips an `@media` or `@container` line when the line itself, or the comment that ends on the line just above it, names a breakpoint token (`--bp-`). A media query cannot read a custom property, so those lines must write the number (4.14).

```
node -e "const fs=require('fs'),p=require('path'),d='apps/web/src',v=/#[0-9a-fA-F]{3,8}\b|[0-9.]+(px|ms|s)\b|rgba?\(/,m=/^\s*@(media|container)\b/;for(const f of fs.readdirSync(d,{recursive:true})){if(f.endsWith('.css')===false||p.basename(f)==='tokens.css')continue;const L=fs.readFileSync(p.join(d,f),'utf8').split(/\r?\n/);L.forEach((l,i)=>{if(v.test(l)===false)return;if(m.test(l)){let c=l,j=i-1;if(j>=0&&L[j].trim().endsWith('*/')){while(j>=0){c+=L[j];if(L[j].includes('/*'))break;j--}}if(c.includes('--bp-'))return}console.log(p.join(d,f)+':'+(i+1)+': '+l.trim())})}"
```

The script check prints every line in a `.ts` or `.tsx` file under `apps/web/src` where a timing key (`duration`, `ease`, `delay`, `stagger`, `repeatDelay`) is followed by a colon and a quote or a digit, or where `setTimeout` or `setInterval` gets a raw number. Each key and each timer name must start at a word boundary (`\b`), so a longer name such as `lastRelease` does not match `ease` (4.15). `\x22` in the pattern is the double quote.

```
node -e "const fs=require('fs'),p=require('path'),d='apps/web/src',r=/\b(duration|ease|delay|stagger|repeatDelay)\s*:\s*['\x220-9.]|\b(setTimeout|setInterval)\([^,]+,\s*[0-9]/;for(const f of fs.readdirSync(d,{recursive:true})){if((f.endsWith('.ts')||f.endsWith('.tsx'))===false)continue;fs.readFileSync(p.join(d,f),'utf8').split(/\r?\n/).forEach((l,i)=>{if(r.test(l))console.log(p.join(d,f)+':'+(i+1)+': '+l.trim())})}"
```

On the code at design time, both checks print nothing. Every `@media` and `@container` rule in `base.css` and `shell.css` that writes a number has a comment on the line above that names its token, and the two `prefers-reduced-motion` rules hold no number. The only lines the old script grep found were the `lastRelease` fields in `src/lib/api.ts` and `src/lib/extras.ts`, which the word boundary now skips.

**Design_Steering** (`.kiro/steering/design.md`, front matter `inclusion: fileMatch` and `fileMatchPattern: "apps/web/**"`) lists every token by name and value (4.1, 4.2). Its sections, each token in exactly one (4.8):

- Colour: Shared, Lobby, Radiology
- Type: Shared (families, weights, the size scale, line heights, letter spacing), Lobby, Radiology
- Space: Shared (the length scale, radii, shadows, the edge strip and lift sizes, breakpoints, stacking order), Lobby, Radiology
- Motion: Shared (easings, durations, page transitions, Veil, Guide, Toasts, lift tick), Lobby, Radiology

The morgue, séance, darkroom and archive groups are added by their own specs.

### Shell layout (`App.tsx`)

```
<a class="skip">Skip to the screen</a>        first in tab order (16.1)
<PencilDefs/> <StampDefs/>                    shared SVG filters, defined once
<EdgeStrip/>                                  top
<LiftPanel/>                                  left, or bottom row on a phone
<div class="stage"><PageStage/></div>         the screens; each screen is <main id="main" tabindex="-1">
<Guide/>                                      fixed corner, holds the Toasts
```

Focus shows a 3 px `--pencil` outline with a 3 px offset from the element, as X does at the X_Commit (16.2). A form field that holds focus (`.field:focus-within`) uses a 2 px offset, as X does. At widths up to 1023 px every control has a tap area at least 44 px tall (16.5). On the Edge_Strip that tap area reaches past the drawn strip (see Edge_Strip).

### Edge_Strip (`src/shell/EdgeStrip.tsx`)

A `header` with a `nav` labelled "Where you are" and an ordered list (9.2). `items(route, session)` returns the list for the route, with X's labels from X's `src/shell/EdgeStrip.tsx` (9.3 to 9.6). Items with an `href` are links; the current item is a `span` with `aria-current="page"` (9.8). "Lich radiology" links to `/repos` while signed in and to `/` while signed out (9.7). The strip is 36 px tall at widths of 641 px or more, which includes the tablet range from 641 px to 1023 px, as X has it. At 640 px or less it is 44 px tall and scrolls sideways (9.1). Items after the third carry X's `es-extra` behaviour on narrow screens.

**Tap areas from 641 px to 1023 px (9.9, 16.5).** Each control in the strip gets a tap area at least 44 px tall while the drawn strip stays 36 px tall. The whole area must be tappable. The strip sits at the top of the window, so an area centred on a link would start about 4.5 px above the window, where no tap can reach. So the area runs from the top of the window to 44 px below it. A transparent `::before` on the link, with its top at the top of the window and 44 px tall, takes the pointer. It is absolutely placed, so it changes neither the layout nor any pixel, and the X_Comparison still sees X's strip. Where a pseudo-element is already in use on a link, invisible padding with an equal negative margin covers the same 0 to 44 px band. The strip's own overflow must not clip the larger area.

### Lift_Panel and Account_Menu (`src/shell/LiftPanel.tsx`, `AccountMenu.tsx`)

- A `nav` labelled "Rooms" with a floor display (`role="status"`, label "Floor `<floor>`") (10.2).
- Three buttons, top to bottom: "How it works" (G, `/how-it-works`, lit only on that route), "Scan" (B1, `/repos` signed in or `/` signed out, lit in radiology) and "Revivals" (B5, `/afterlife`, lit in archive). A lit button has `aria-current="page"` (10.3, 10.4).
- **Floor tick.** When the target floor changes, an interval steps the display through G, B1, B2, B3, B4, B5, one floor per step, each step lasting the shorter of 150 ms and 520 ms divided by the number of steps. The up or down arrow stays lit until 260 ms after the last step. Under Reduced_Motion the display jumps at once (10.5, 10.6).
- Signed out: a "Sign in" link to `/sign-in` (10.7). Signed in: an "Account" button with the initials "SO", `aria-expanded`, opening the Account_Menu (10.8).
- The Account_Menu shows "Signed in as" `acme-dev`, "Manage repos on GitHub" (new tab, `rel="noreferrer"`) and "Sign out" (10.9). Sign out closes the menu, signs out, replaces the current history entry with `/` and raises "Discharged." (6.11, 10.10). So Back from that Landing does not return to the screen the visitor signed out from. Esc closes it and focuses the "Account" button. A `pointerdown` outside the menu and its button closes it (10.11, 10.12). A route change closes it.

### Guide (`src/shell/Guide.tsx`)

An `aside` labelled "Guide" in the corner the screen asks for (11.1). It holds a polite live region with the note text (11.5) and the always-present Toast live region (12.7).

Writing a note, as X does (11.2): the hand rises 26 px and fades in over 0.22 s; from 0.18 s the note's clip path opens and the hand moves to its rest point over `min(1.1, 0.25 + 0.024 × characters)` seconds in `max(8, round(0.9 × characters))` steps; the hand bobs 3 px every 0.14 s while it writes. Then the mood mark draws: a double pencil strike for error, a tick for success (11.3). For loading, the hand taps in a loop. The timeline runs in a `gsap.context` and is reverted on the next note or on unmount.

Other rules:

- While `scrollY` is over 40 px, the note tucks away, and it comes back at the top (11.6).
- At widths up to 1023 px the note sits on a strip of film tape and tucks 5 s after writing (11.7). Before writing, the Guide checks whether the tape box overlaps any visible `[data-guide-avoid]` element and, if so, pins the note under the Edge_Strip (11.8).
- Under Reduced_Motion the note shows whole at once (11.9).
- While a Toast is up, the Guide writes the newest Toast in the note's place, and the note returns when the Toasts go (11.10).
- Every note that reports a problem names the next action, as the copy in the screen sections shows (11.11).

### Toasts (`src/shell/Toasts.tsx`)

The Guide renders the Toast_Stack as an ordered list of film tapes in red pencil. Older tapes peek out behind the newest with X's tilt and depth, and fan out on hover or focus (12.8). Each tape has its text, its action (a link or a button, which also dismisses it) and a dismiss button labelled "Dismiss: `<text>`" (12.6). The stack supports every note of 12.1 and 12.2. This spec raises only the scan-finished Toast and "Discharged." (12.9).

### Dialog (`src/shell/Dialog.tsx`)

```ts
type DialogProps = {
  open: boolean; onClose: () => void; labelId: string;
  title: ReactNode; formRef?: ReactNode; children: ReactNode; actions?: ReactNode;
  variant?: "sheet" | "clipboard" | "form" | "order" | "badge";
};
```

A native `dialog` opened with `showModal()`, so the page dims and focus stays inside (13.1). On open it remembers the active element and focuses the title (`tabindex="-1"`, no focus ring) (13.2). Tab order: content, actions, then the "Close" button, which is last in the markup and drawn top right (13.3). Esc, "Close" and a backdrop click all close it (13.4). On close it focuses the opener if the opener is still in the page and not inside an `inert` page (13.5). That last check stops a dialog closed by Back from pulling focus into the leaving page. Up to 640 px wide it opens as a bottom sheet with its actions fixed at the bottom (13.7).

### Page_Stage and Veil (`src/shell/PageStage.tsx`, `veil.ts`)

The Page_Stage holds a list of page entries. On a route `key` change:

1. If a transition is running, kill its tweens and drop every leaving page (6.10). The new route shows at rest.
2. Otherwise measure the current page's box once, close any open `dialog` in it, then render two entries: the old page as `out` and the new page as `in` (14.1).
3. The `out` page gets `position: fixed` at its measured box, the z-index `--z-page-leaving` (30, under the Veil at 35), `inert`, `aria-hidden="true"` and `pointer-events: none`, and leaves on top. The `in` page renders at once and takes input at once (14.1).

Motion per kind (14.2, 14.3, 14.5). Each duration and each ease below is a motion token. The distances and the delays are named constants in `PageStage.tsx`.

| Kind | Old page | New page |
|---|---|---|
| Same Room | down 14 px over 0.07 s (`power1.out`), then down 90% of the window height with opacity to 0 over 0.3 s (`power3.in`) | up from `min(220 px, 24% of window height)`, opacity from 0, 0.46 s after 0.16 s (`expo.out`) |
| Same Room, morgue | left 35% of the window width, opacity to 0, 0.3 s (`power3.in`) | in from `min(140 px, 10% of window width)`, opacity from 0, 0.5 s after 0.12 s (`expo.out`) |
| Different Room | opacity to 0 over 0.16 s (`power1.in`) | opacity from 0, 0.3 s after 0.2 s (`power2.out`); into the morgue, the drawer slide after 0.16 s |

On a Room change the Veil plays the new Room's light (14.4): the lightbox blink for radiology, lobby and archive; the tube strike with two false starts for the morgue; the match and amber candles for the séance; the red safelight for the darkroom. The keyframes are X's, from X's `src/shell/PageStage.tsx`. The Veil has `pointer-events: none` (14.7). Every transition ends within 700 ms (14.6). A Screen_State change on the same path updates the page in place with no transition (14.8). Under Reduced_Motion there is no motion and no Veil (14.9).

### Lazy screens (`src/shell/lazy.tsx`)

`lazyScreen(load)` returns a component with a `preload()` method. Once the chunk has loaded, the component renders the screen straight away. Before that, it suspends on the one fetch, and the Page_Stage's `Suspense` fallback is `null`, so a deep link shows nothing in the screen area until its chunk arrives (18.5). We do not use `React.lazy`, because it suspends for a tick even when the chunk is already loaded, which would flash an empty frame during a transition.

`screens/registry.ts` maps each route name to its loader. The Landing is imported directly, so it is in the main chunk. Every other screen is a `lazyScreen` over its folder's `index.ts` (18.3). The Being_Built_Screen is in the main chunk with the shell. After the Film_Engine has loaded, `App.tsx` waits 1.2 s and then preloads every screen in idle time; if the engine has not loaded within 4 s of start, the preload starts then (18.4).

### Waits (`useWait` in `src/shell/hooks.ts`)

`useWait(active)` returns `"none"`, `"blank"` after 400 ms, and `"long"` after 4 s. A screen shows `BlankFilm` (a blank film with a moving scan line) for `"blank"` and changes its Guide_Note for `"long"` (18.1, 18.2). Explicit loading states (`/repos?state=loading`, `/repo/.../?state=loading`) show their blank films at once, as X does.

Under Reduced_Motion the scan line of every blank film shows still at the top of the film, as X does (16.10, 18.1). The `scanbar` animation is off, and the line rests at its start position with its glow. The film still reads as loading, with no motion.

### Sample_Stamp, Step_Line and Way_Back

- **Sample_Stamp** (`src/shell/SampleStamp.tsx`): "Sample data" with "Synthetic repo. Not a real patient.", red, with the shared ink filter and a tilt prop, `role="note"` (15.1, 15.2). It appears where 15.3 lists.
- **Way_Back** (`src/shell/WayBack.tsx`, RD2): a plain back button inside the page, built as X shows it at the X_Commit `68b2ec8`, with X's copy, placement and look on each screen (19.9). It sits in a row with the screen's Primary_Action where the screen has one there, and the row can stick to the foot of its sheet. Each Way_Back carries `data-rd="RD2"`, which the X_Comparison uses only if RD2 is still open at the X_Commit.
- **Step_Line** (`src/shell/StepLine.tsx`, RD3): built as X shows it at the X_Commit `68b2ec8` (19.9). It is an ordered list labelled "Steps" at the top of the screen's sheet or panel. Its visible words are X's: 1 "Scan", 2 "Package", 3 "Fix", 4 "Check" and 5 "Proof". Each step also carries its full name for screen readers: 1 "Scan a repo", 2 "Pick a package", 3 "Pick a fix", 4 "Watch the check" and 5 "See the soul and the proof" (19.10). The current step is filled in ink and marked `aria-current="step"`. Done steps link back, and the steps after the current one are grey, so the next step is always in view. In a narrow sheet or on a phone only the current step keeps its word and the others show their numbers, by the `--bp-sheet` container query. An `on-dark` variant serves the repos wall and the scanner. It carries `data-rd="RD3"`, used in the same way as the Way_Back's.

Per screen, as X has them at the X_Commit (19.1 to 19.8, 19.11, 19.14):

| Screen and state | Way_Back | Primary_Action in the same place | Step_Line |
|---|---|---|---|
| Landing | none | "Scan a repo with GitHub" in the hero | none |
| Sign_In_Screen, every state | "Back to the front page" to `/` | "Sign in with GitHub" ("Try again" on error) | step 1 |
| Callback_Screen | none; it moves on by itself | the link "Next: choose what Lich may do" or "Next: your repos" | none |
| Install_Screen default, installed or not | "Back to the front page" to `/` | "Continue to GitHub" | step 1 |
| Install_Screen `?state=installed` | "Change the access" to `/install` | "Open the film cabinet" | none |
| Repos_Screen, every state | none, because X has none | each jacket is a large link; "Install the GitHub App" (empty); "Clear the search" (no match) | step 1 |
| Scanning_Screen, every state | "Your repos" to `/repos`, at the foot of the scan side | "Open it now" when the film is ready; on a failure, the failure's button and "Back to repos" as well | step 1 |
| Result_Screen with dead packages | "Your repos" to `/repos`, in a sticky row at the foot of the report sheet | "Open `<first dead package>`" to that package's route, in the same row | step 2, at the top of the sheet |
| Result_Screen clean | "Your repos", alone in the sticky row | "Scan another repo", beside "Browse the afterlife" in the clean actions | step 2, at the top of the sheet |
| Result_Screen `?state=loading` | the sticky row is hidden (19.14) | hidden with it | step 2, at the top of the sheet |

X at the X_Commit has a Way_Back and a Step_Line on every screen where the table lists one, so the fallback of 19.12 is not used.

- **No separate approval step.** X has both parts at `68b2ec8`, and Pratham has looked at them there and approves them (P2). The X_Comparison compares them like any other part.

### Being_Built_Screen (`src/shell/BeingBuilt.tsx`)

As X's phase 1 screen: an unexposed film with the Room's floor, the heading "`<screen name>`: being built.", the Room's pencil line, X's detail text and the edge print "Unexposed film · `<path>`" (26.1). Screen names per route are in the route table (26.2). The Primary_Action is "Back to the `<owner>`/`<name>` film" on a repo route and "Back to radiology" to `/` otherwise (26.3). On a repo route a ghost "Back to radiology" to `/` sits beside the first, as X does (26.5). Guide_Note "Wrong floor. Try radiology." (mood empty) (26.4).

### Film_Engine (`src/film/*`)

**Loading.** `film/load.ts` starts `import("./engine")` at app start, in its own chunk with three.js (17.9). Screens render their text and buttons without waiting. Until a Film_View mounts, each film shows its dark base under the copy (17.10).

**One renderer** (17.1). `Engine.get()` creates, once, a `WebGLRenderer` on a canvas that is never in the page (`antialias: false`, `alpha: false`, pixel ratio 1). If WebGL is not available, `get()` returns `null`, logs nothing, and every film stays on its still base.

**Start-up order** (17.11). Before it builds any geometry, the engine hands its two film programs to the GPU with one tiny warm-up draw: a one-mesh scene with the bone material into a small half-float target, and the composite quad. The GPU compiles both programs while the CPU builds the Skeleton and the skin. X found that compiling on the first frame held the page for close to a second.

The warm-up never reads pixels back and never waits for the GPU to finish. A `readPixels` call after the warm-up makes Chromium log "GPU stall due to ReadPixels", which breaks the zero-warnings rule (16.8), and it blocks the main thread. The draw alone is enough to start the compile. The Perf_Check (Requirement 27, task 20) measures the time until the first Film_View mounts and the longest main-thread tasks during the opening, so a first frame that still waits on shader compiling shows up there.

**Shared scene.** The engine owns one Skeleton scene, one skin scene, one full-screen quad and its composite material, built once and kept for the engine's life. The Skeleton comes from the Data_Module's skeleton tree (17.12): 5 neck bones, 8 chest vertebrae with one rib per child package, 5 lower-back bones, meshes tagged with their package name for hover and picking, and fractures at the three dead packages. The skin is one closed surface from marching cubes (`three/addons/objects/MarchingCubes.js`) on a grid of 76, or 58 where the Viewport is 1023 px wide or less or the pointer is coarse (17.13).

**Film_View** (17.2):

```ts
type FilmOptions = {
  mode: "full" | "closeup";
  frame: (w: number, h: number) => { cx: number; cy: number; h: number; wMax?: number };
  reduced: boolean;
  skin?: boolean;                       // Landing hero only
  second?: { mode: "follow" | "ghost"; pose: Partial<Pose> };   // Landing proof preview
  closeupTarget?: string; closeupSpan?: number;
  pose?: Partial<Pose>;
  turn?: { base: number; amp: number; speed: number };
  autoScan?: boolean;
  onFrame?: (points: Record<string, { x: number; y: number }>, w: number, h: number) => void;
};
interface Drawable { tick(now: number): boolean; draw(now: number): void; invalidate(frames?: number): void }
```

Each Film_View has its own camera, its own half-float multisampled targets (bones, and the skin or second exposure when asked), its own composite material and its own 2D canvas. Per frame the engine applies the view's pose to the shared Skeleton, renders into the view's targets, runs the composite into the corner of its canvas and copies that corner into the view's canvas with `drawImage`. `onFrame` hands the screen the projected points of the fractures and the skull, and the screen moves its pencil marks with `transform` only, so a frame never reads layout.

**Budget per device** (17.3, 17.4). The pixel ratio is `min(devicePixelRatio × zoom, cap)`, as X does. `zoom` is the large-monitor root zoom of 4.17: 1.125, 1.2 or 1.333 on the large-monitor rules, and 1 elsewhere. `device.ts` reads it from `--z` on `:root`. The film canvas is sized in CSS pixels under the zoom, so the zoom factor keeps the film sharp on a large monitor. `cap` is 2, or 1.5 where `(max-width: 1023px), (pointer: coarse)` matches. Shadow maps are 1,024 px, or 512 px on that query. The Film_Views in this spec cast no shadows; `device.ts` provides the size for the lit rooms of later specs.

**When it draws** (17.5, 17.6). One `requestAnimationFrame` loop runs while at least one view is registered and the tab is visible. A view draws only while its canvas intersects the viewport (`IntersectionObserver`). A hidden tab stops the loop; showing it again marks every view dirty. Under Reduced_Motion a view draws only when it is marked dirty: on mount, on resize and when the screen changes its pose or state.

**Release** (17.7, 17.8). `useFilm(canvasRef, make, deps)` creates the view after mount (waiting for the engine chunk the first time) and, on unmount or when `deps` change, calls `view.dispose()`. Dispose stops its observers, removes it from the engine, and disposes its render targets and its composite material. The shared Skeleton, skin and quad stay. Every GSAP timeline a screen makes lives in a `gsap.context(..., root)` that the screen reverts on unmount. So after any number of visits the engine holds the same number of views, geometries and textures as after the first visit to the same screen.

**Test handle.** The engine sets `window.__lichFilm` to a read-only object with `views` (count), `geometries` and `textures` (from `renderer.info.memory`) and `openingScanAt` (the `performance.now()` time the Landing's first scan pass started). The Back flow test and the Perf_Check read it. X has a similar handle (`window.__lich`).

**Who writes what.** Foundation work writes the engine, the shaders and every `FilmOptions` field above, which together cover the six screens: the skin, lens and second exposure for the Landing, the bone-by-bone reveal for the scan, and close-ups and picking for the result. A screen task only calls `useFilm` with options and drives the pose and scan from its own `timeline.ts`.

**Lit rooms later.** The engine draws any object that has `tick`, `draw` and `invalidate`. The morgue, séance and darkroom specs add their scenes through that interface. This spec adds only the X-ray Film_View.

### Font loading (`main.tsx`, `vite.config.ts`)

`main.tsx` imports the eight `@fontsource` weight files and the stylesheets, starts the engine load, sets `gsap.config({ nullTargetWarn: false })` (screens animate only the parts their state shows) and sets `history.scrollRestoration = "manual"`. It waits for `document.fonts.load` of Big Shoulders Display 800, Caveat Brush 400, Atkinson Hyperlegible 400 and Martian Mono 500, or 1,500 ms at most, then mounts React (16.6).

`vite.config.ts` adds a build-only plugin. Its `transformIndexHtml` hook finds the four matching `.woff2` files in the bundle (Latin subset) and adds a `<link rel="preload" as="font" type="font/woff2" crossorigin>` for each to the head (16.7). The config sets `build.chunkSizeWarningLimit` to 800 kB, because the engine chunk holds three.js.

### Favicon (`index.html`, `public/favicon.svg`)

The built app must request no file that is missing, because a 404 logs a console error (16.8). Today the page has no icon link, so the browser asks for `/favicon.ico` and gets a 404. X at the X_Commit has `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />` in its head and a 32 by 32 SVG in `public/`: a dark rounded square with a bone-coloured spine and two pairs of ribs, and a red pencil ring at the lower right. The Web_App does the same. `index.html` gets the same icon link, and `public/favicon.svg` is drawn by the Team with the same shape and colours (D14), not copied from X. Vite copies `public/` into the build, so `vite preview` and Vercel both serve the file. The icon is outside the stylesheets, so the token checks do not read it.

### The screens

Each screen lives in its own folder under `src/screens/` (see Build order and shared files). Its markup, its parts used nowhere else, its timeline constants and its CSS stay in that folder. Each screen is a `main` with `id="main"` and focuses its `h1` on mount (`useScreenHeading`). Each reads data only through `src/lib/api.ts`. Copy is word for word from X except where a Recorded_Difference says otherwise (1.5). Each screen's entrance runs in a `gsap.context` and is skipped under Reduced_Motion, which shows the final state.

#### Landing (`/`, Requirement 20)

Four parts, all in the main chunk:

- **Hero.** A Film_View with `skin: true`, `autoScan`, a slow turn and X's four framing rules by width and height. The copy, the two buttons and the note are in the first viewport and render without the engine (20.1). Opening (20.5): lightbox lit at 0.1 s, dimmed at 0.17 s, lit at 0.26 s; three exposure snaps at 0.36 s, 0.48 s and 0.6 s; the stamp lands at 0.7 s; the first scan pass starts at 0.75 s and sets `openingScanAt`. In the beam's wake the bones and the pencil circles show; the jaw drops once when the beam passes the skull; the skin closes back from the head down. Idle (20.6): if the cursor has not touched the film, the skull turns to the copy from 2.6 s to 6.2 s after the scan starts and blinks once after 4.3 s, and a faint scan pass runs every 7.5 s. Lens (20.3, 20.4, 20.7, 20.8): on a fine pointer the lens follows the cursor through the shader's lens uniform, the native cursor stays visible, the three fracture notes show inside the lens, the skull turns towards the cursor and blinks once when the cursor rests on it, and "Look closer." with an arrow shows until the lens is used. Touch (20.9): the lens tours the three fractures and the skull, one stop every 2.6 s from 0.9 s, and a tap moves it there for 4.2 s. Guide_Note "Hold still. This won’t hurt." (20.10).
- **Treatments.** A Film_View with all three fractures and the three treatments written in pencil. Its timeline plays once when the board reaches 72% of the viewport (GSAP ScrollTrigger, `once`) (20.11, 20.12).
- **Proof preview.** A Film_View with a ghost second exposure. When it reaches 70% of the viewport, the old and fixed films lock into line while the count runs to "12,408 of 12,408 calls match", with the attack bars "over 10 s" and "2 ms". "Run the replay again" replays the timeline. "Read the full sample proof" goes to the proof route.
- **Afterlife and footer.** Six small SVG films linking to `/afterlife/<package>`, "6 revivals. 38 projects protected.", "See every revival", the closing call with both buttons and the footer links (20.11, 20.14).

`?to=proof` scrolls the proof section into view after mount (20.13). Stamps: on the hero film, the treatments film and the proof preview (15.3). No Way_Back (19.2).

#### Sign_In_Screen (`/sign-in`, Requirement 21)

| State | Content | Guide_Note (mood) |
|---|---|---|
| default | Form "Lich admissions · Form A-1", the Step_Line at step 1 (RD3), "Sign in to scan a repo.", the three facts, "Sign in with GitHub" to `/auth/callback` with the Way_Back "Back to the front page" to `/` in the same row (RD2), the small line, pencil "Only the lockfile." | "Name, repo, lockfile. In that order." (idle) |
| `?state=cancelled` | stamp "Walked out", the Step_Line at step 1, X's title and text, "Sign in with GitHub", "Back to the front page" | "The door is still open. Sign in when ready." (empty) |
| `?state=error` | stamp "No answer", the Step_Line at step 1, X's title and text, "Try again", "Back to the front page" | "GitHub is on its lunch break. Try again." (error) |

The Way_Back and the Step_Line follow X at the X_Commit (19.3, 19.11, 21.2, 21.3, D18).

#### Callback_Screen (`/auth/callback`)

"Signing you in.", the wristband printer printing `acme-dev` and "Sam Okafor · admitted 27 Nov 2026" (band slides in 1.4 s in 28 steps, the lines print 0.18 s apart, the lamp blinks), and "Next: choose what Lich may do" or "Next: your repos" (19.4, 21.4). On mount it signs the Session in. After 2.6 s (1.4 s under Reduced_Motion) it replaces its entry with `/repos` if installed, else `/install` (21.5). Guide_Note "Printing your wristband." (loading).

#### Install_Screen (`/install`, Requirement 22)

| State | Content | Guide_Note (mood) |
|---|---|---|
| default | "What may Lich do?", forms C-1 "Read only" and C-2 "Read and pull requests" (radio inputs in a fieldset), C-2 chosen first and marked "Recommended" in pencil. The chosen form's signature "Sam Okafor" writes in over 0.55 s in 12 steps; the other shows "Sign this one instead". The Step_Line at step 1 (RD3). "Continue to GitHub" and the Way_Back "Back to the front page" to `/` in the same row, whether or not the Session is installed (RD2, 19.5, D18). | "Sign one. GitHub keeps the carbon copy." (idle) |
| leaving | the button reads "Opening GitHub" and is disabled; after 900 ms (200 ms under Reduced_Motion) replace with `?state=installed` | same |
| `?state=installed` | "Installed on 4 repos." (D8), the line naming `linkboard, billing-api, old-admin, legacy-cron`, stamp "Filed", the Primary_Action "Open the film cabinet" to `/repos` and the Way_Back "Change the access" to `/install` (19.5). No Step_Line. Marks the Session installed. | "Consent filed. The cabinet is open." (success) |

#### Repos_Screen (`/repos`, Requirement 23)

| State | Content | Guide_Note (mood) |
|---|---|---|
| first load | the loading state for 900 ms on the first visit of a page load, unless Reduced_Motion | as loading |
| default | "Film cabinet.", the line with "4 repos", search "Find a repo", "Install on more repos", the Step_Line at step 1 (RD3) and no Way_Back, because X has none here at the X_Commit (19.6, D18), the drawer "ACME A to Z" with four jackets, the stamp | "Four patients. One needs surgery." (idle) |
| `?state=loading` | four blank jackets with a scan line, `aria-busy` | "Pulling the files." (loading) |
| `?state=empty` | "The GitHub App is not installed on any repo yet.", "No patients yet.", "Install the GitHub App", search disabled, no stamp | "No patients yet. Install the app on a repo." (empty) |
| `?state=nomatch` | search text `acme/payroll`, "No file by that name.", X's text, "Clear the search", "Install on that repo" | "No file by that name. Check the spelling." (empty) |
| typed search | only jackets whose `owner/name` contains the lower-cased trimmed text; no match shows the no-match block | as above |

Each jacket is one large link with X's small SVG film and verdict (23.2). A repo that was never scanned or whose last scan failed links to its Scanning_Screen; the others link to their Result_Screen (23.3).

#### Scanning_Screen (`/repo/:owner/:name/scanning`, Requirement 24)

Layout: the machine "Lich Radiology unit 2" with its "X-ray on" lamp, a Film_View (`mode: "full"`, fractures shown only for the repo's dead packages), the pencil marks, the edge print and the stamp on the left; on the right the repo name as `h1`, the counter, the step log and the found list. The Step_Line (step 1, RD3) sits at the top of the side panel. The Way_Back "Your repos" to `/repos` sits at the foot of the scan side in every state (RD2, 19.7). In each failure state the failure note also has its own Primary_Action and "Back to repos" (24.8, 24.10 to 24.12), as X has both.

The steps come from `api.ts` and are computed as X computes them (24.2):

- OSV counts the dead packages with the Reason_Word "advisory".
- npm counts the dead packages with the Reason_Word "deprecated".
- GitHub shows `round(packages / 6)` source repos and the count of dead packages with the Reason_Word "archived". A count of 0 shows as "None archived.". X computes the GitHub count as `round(packages / 6)` at the X_Commit; the hard-coded "211" in X's unused step list is not a source.
- e18e counts the dead packages whose recommended fix (`FixKind`) is Replace or Remove. It does not read a `replaceable` reason, because the Sample_Data holds none.

No step counts "stale". For `acme/linkboard` the details are "One batched query. 1 advisory.", "1,284 manifests. 2 deprecated.", "214 source repos. None archived." and "2 replacements known.".

| State | What happens | Guide_Note (mood) |
|---|---|---|
| exposing | one 4.8 s timeline: bones show in build order with the scan line under the newest one; the counter runs to the package count in 60 steps; step `i` is done at `i/5` of 4.8 s; each fracture is circled when its bone shows; the jaw opens 0.42 rad over 0.16 s and closes once at the first fracture | "Breathe in. Hold it." (loading) |
| done | "Film ready. Open it now"; after 1,100 ms (1,600 ms under Reduced_Motion) replace the entry with the Result_Screen, also after "Scan again" | "Film ready. Bringing it to the lightbox." (success) |
| left early | 2.4 s later, the Toast "`<owner>/<name>`: 3 fractures found." (or "1 fracture found", or "clean film") with "See the film", kept until dismissed | |
| no lockfile (`acme/legacy-cron`) | fogged blank film, "The film came out blank.", X's text, "Show how to add one", "Back to repos", step 1 failed "No package-lock.json found." | "Blank film. Add a lockfile, then scan again." (error) |
| lockfile Dialog | form ref "Lich radiology · Note 4", "Add a package-lock.json", X's steps, `npm install --package-lock-only`, "I added it. Scan again", "Close" | |
| `?state=access-lost` | film 45% revealed at 0.28 exposure, "We lost the patient.", "Install again", "Back to repos", step 3 failed "App removed. 403 from GitHub." | "The patient left. Install the app again." (error) |
| `?state=rate-limited` | film 55% revealed, "GitHub needs a rest.", the countdown from 2:00, a disabled "Try again in `<m:ss>`" that becomes "Try again" at 0:00, "Back to repos", step 4 failed "Rate limit reached. 429 from GitHub." | "Even GitHub needs a lie-down. Two minutes." (empty) |
| `?state=error` | film 30% revealed, fogged 0.62, "Something went wrong in the machine room.", X's text, "Scan again", "Back to repos", step 2 failed "Stopped. 500 from the scanner." | "Not your fault. Probably. Scan again." (error) |
| Reduced_Motion | the finished film, every step done and every fracture circled at once | |

#### Result_Screen (`/repo/:owner/:name`, Requirement 25)

Left: the lightbox with a turning Film_View (`autoScan`, turn base −0.06, amplitude 0.38, speed 0.16), the lettered pencil circles, the bone tip and the stamp. Right: the report sheet "Radiologist’s report · `<owner>/<name>`". At the top of the sheet sits the Step_Line at step 2 (RD3). Then the heading, "Scan again" (replaces the entry with the Scanning_Screen, 6.6) and "Last scanned `<date>`". At the foot of the sheet a sticky row holds the Way_Back "Your repos" to `/repos` and the Primary_Action "Open `<first dead package>`" to that package's route, "Open url-regex" for `acme/linkboard` (RD2, 19.8). In the clean state the row holds only "Your repos", and "Scan another repo" sits beside "Browse the afterlife" in the clean actions, as X does. While the Result_Screen is loading, the row is hidden (19.14).

Arrival (25.2): the panel drops in over 0.5 s; from 0.15 s the scan line passes in 22 steps 0.03 s apart while exposure rises from 0.1 to 1; the circles draw from 0.8 s and the letters pop from 0.95 s, 0.2 s apart; the sheet slides in from 0.1 s and the entries rise from 0.35 s, 0.12 s apart.

Pointer (25.3 to 25.5): on a fine pointer, moving over the film picks the bone under the cursor (with a 6 px tolerance) and shows its name and "the project", "direct dependency" or "child of `<parent>`", plus "· dead, click to open" for a dead package; a click on a dead bone pushes its package route. On touch, a tap shows the name for 2.6 s with "· dead, opening" and the click that follows opens it.

Each entry (25.7, 25.8): a close-up Film_View with its letter, the name linking to the package route, the version, "Revival exists" or "No revival yet", the Reason_Words as chips ("advisory" and "stale" for `url-regex`, "deprecated" for `request` and `left-pad`), "direct" or "via `<parent>`", "`<n>` call sites", the reason text, Pulse with the ten-step wedge, the Heartbeat strip with "Last release `<date>`", the Forecast sentence, three fix buttons (recommended one primary) to `?pick=<fix>`, "Replace with undici" for `request`, and "Recommended: `<fix>`." with its line and, for a revival, "`@lich-afterlife/url-regex` 1.0.0 protects 14 projects."

Reason chips: X draws all four Reason_Words with one style, a pencil-deep border and pencil-ink text in the mono face. "stale" has no colour of its own in X, so it needs no token of its own. The chip tokens sit in the Radiology result block of `tokens.css` and serve all four words. The "direct", "via" and call-site chips use X's plain chip style, which has its own border token in the same block.

| Repo or state | Heading | Guide_Note (mood, corner) |
|---|---|---|
| `acme/linkboard` | "Three fractures." | "1,284 bones. Three broken. Start with A." (idle, bl) |
| `acme/old-admin` | "One fracture." | "903 bones. One broken. Start with B." (idle, bl) (RD4) |
| `acme/billing-api` | "Clean film." with X's line, "Nothing to set.", the checks list, the clean actions "Scan another repo" and "Browse the afterlife" side by side; the sticky row holds only "Your repos" | "Clean film. Nothing to set." (success, bl) |
| `?state=loading` | "Developing.", three blank entries "Developing film `<i>` of 3", a dark film | "Developing the film." then, after 4 s, "Reading `<packages>` packages." (loading, bl) |
| `acme/legacy-cron` | replaces its entry with the Scanning_Screen (25.12) | |

### Data_Module (`src/lib/api.ts`) and View_Types (`src/lib/view.ts`)

Screens and the Film_Engine import only from `api.ts` and `view.ts` (8.1, 8.9). It makes no network call (8.2).

#### Core types (P1)

Core pull request #3 is merged, and `origin/main` has `@lich/core` at commit `0390d93` (P1). Before the first task that imports `@lich/core`, the developer merges the latest `origin/main` into `p1/ui-foundation` (8.12).

`api.ts` then holds the Sample_Data as core values and maps them to the View_Types, as the next three sections describe (8.7, 8.8). `api.ts` is the only file that imports `@lich/core`, with `import type` only (3.5, 8.9). The typecheck reads core's source through the `@lich/source` condition, with no project reference (see Typecheck of the core import). Screens read only View_Types, so a change to the core types needs a change only in `api.ts`.

Functions:

```ts
export function today(): string;                                  // "27 Nov 2026" (8.11)
export function currentUser(): UserView;
export function listRepos(): RepoView[];
export function findRepo(owner: string, name: string): RepoView | null;
export function scanFor(owner: string, name: string): ScanView | null;
export function deadPackages(): DeadView[];                       // all three, for the Landing
export function skeletonTree(): SkeletonTree;
export function revivals(): RevivalView[];
export function afterlifeTotals(): { revivals: number; projects: number };   // 6 and 38
export function replaySample(): { rows: ReplayRow[]; totalCalls: number };   // 12,408
```

They are synchronous. The backend spec that replaces the Sample_Data changes them to async in the same file and adds the loading states that `useWait` already supports.

## Data Models

### View_Types (`src/lib/view.ts`, Requirement 8.6)

```ts
type FixKindView = "remove" | "replace" | "revive";
type ReasonWord = "advisory" | "deprecated" | "archived" | "stale";

type UserView = { login: string; name: string; initials: string };

type RepoView = {
  owner: string; name: string; slug: string;          // "acme/linkboard"
  visibility: "private" | "public";
  lastScan: string | null;                            // "27 Nov 2026", null = never
  packages: number;
  dead: string[] | null;                              // package names; null = no result
  failed: "no-lockfile" | null;
};

type DeadView = {
  id: string; letter: string; version: string; pulse: number;
  reasons: ReasonWord[]; reasonText: string; note: string;
  forecast: string;                                   // the sentence X shows
  lastRelease: string;                                // "April 2019", as X shows it
  callSites: number; direct: boolean; parent: string | null;
  advised: FixKindView;
  fixes: Record<FixKindView, { label: string; detail: string }>;
  revival: { name: string; version: string; projects: number } | null;
  beat: number[];                                     // 52 quarters, 2014 Q1 to 2026 Q4, 0 to 1
};

type ScanStep = { id: "lock" | "osv" | "npm" | "gh" | "e18e"; label: string; detail: string };
type ScanView = { repo: RepoView; total: number; dead: DeadView[]; steps: ScanStep[] };

type RevivalView = {
  pkg: string; version: string; projects: number; souls: number;
  status: "alive" | "not alive" | "retired";
};

type SkeletonTree = {
  root: string;                                       // "acme/linkboard"
  cervical: string[];                                 // 5 neck bones
  thoracic: { name: string; children: string[] }[];   // 8 vertebrae
  lumbar: string[];                                   // 5 lower-back bones
};

type ReplayRow = { call: string; before: string; after: string; bug?: boolean };
```

### Sample_Data held as core values (Requirement 8.7)

`api.ts` holds:

- **`ScanResult`** for `acme/linkboard` (1,284 packages, 3 dead), `acme/billing-api` (412, 0 dead) and `acme/old-admin` (903, `request` dead). `acme/legacy-cron` has no result, because its scan failed. `scannedAt` is an ISO date in UTC. The `acme/old-admin` result holds a sample `scannedAt` that no screen shows. Screens read the scan date from `RepoView.lastScan`, which is null for `acme/old-admin`, so the Repos_Screen shows "Never" and the Result_Screen shows "Last scanned today" with "27 Nov 2026" in the Edge_Strip, as X does.
- **`DeadEntry`** for each dead package (8.4):
  - `url-regex`: `versions ["5.0.0"]`, `direct false`, `path ["get-urls", "url-regex"]`, `pulse 91`, `recommended { fix: "revive", reason: <the Revive line> }`, `revival { exists: true, name: "@lich-afterlife/url-regex" }`. Two reasons, in this order:
    - `advisory` with one `Advisory`: id `GHSA-v4rh-8p82-6h5w`, aliases `["CVE-2020-7661"]`, severity `"high"`, range `"<=5.0.0"`, `fixed "none"`.
    - `stale` with `lastRelease "2019-04-21"` (version 5.0.0) and `lastCommit "2019-04-21"`.
    - No `archived` and no `deprecated` reason: the source repo is not archived and npm does not mark 5.0.0 as deprecated.
  - `request`: `2.88.2`, `direct true`, reason `deprecated`, `pulse 74`, `recommended.fix "replace"`, `revival { exists: false }`.
  - `left-pad`: `1.3.0`, `direct false`, `path ["table-print", "left-pad"]`, reason `deprecated`, `pulse 38`, `recommended.fix "remove"`, `revival { exists: false }`.
- **`Heartbeat`** per dead package: 52 points, one per quarter from `2014-01-01` to `2026-10-01`, each `count` equal to X's quarterly value times 100 (X's values have two decimals, so the counts are whole numbers).
- **`Forecast`** per dead package, with a sample probability and `modelVersion "sample"`. No screen shows these two fields.
- **Revivals** as `Pick<CatalogueSummary, "original" | "revival" | "latestVersion" | "alive"> & Pick<CatalogueEntry, "passingProjects">`, one for each of X's six revivals.

**Real facts only (8.15).** Every value about a real npm package is a fact checked against npm or GitHub: versions, release and commit dates, the advisory fields and the deprecation flags. The deprecation message of `request` 2.88.2 and of `left-pad` 1.3.0 is the text npm holds for that version, checked in the task. A value that cannot be checked is left out. The only sample values are the Heartbeat points (which follow X's trace, 8.10), the Forecast probabilities and the `acme/old-admin` scan date.

### Extra values (`src/lib/extras.ts`)

Values X shows that core has no field for, in View_Type shapes, with no core import: the letters, the pencil notes, the reason texts, the call sites, the Forecast sentences, the last release dates, the three fix lines per package, the four repos (visibility, last scan date, package count when there is no result, the failure), the user, the "retired" status and the souls counts, the skeleton tree and the replay rows (8.3 to 8.6).

### Mapping (Requirement 8.8)

| View field | From |
|---|---|
| `DeadView.id`, `version`, `direct`, `pulse` | `DeadEntry.name`, `versions[0]`, `direct`, `pulse` |
| `DeadView.parent` | `path[path.length - 2]`, or null when direct |
| `DeadView.reasons` | each `DeadReason.kind`, in order: `advisory`, `deprecated`, `archived` and `stale` map to the Reason_Word of the same name (8.13); `node-incompatible` and `replaceable` map to no word, because the Sample_Data holds neither (8.14) |
| `DeadView.advised` | `recommended.fix` |
| `DeadView.fixes[advised].detail` | `recommended.reason`; the other two lines from extras |
| `DeadView.revival` | `revival.name`, joined to the revival list for `latestVersion` and `passingProjects`; null when `exists` is false |
| `DeadView.beat` | `heartbeat.points[i].count / 100` |
| `DeadView.letter`, `note`, `reasonText`, `forecast`, `lastRelease`, `callSites` | extras, by package name |
| `RepoView.packages` | `ScanResult.totalPackages`, or the extras count when there is no result |
| `RepoView.dead` | the `DeadEntry` names, or null when there is no result |
| `RepoView.lastScan`, `visibility`, `failed` | extras |
| `RevivalView.pkg`, `version`, `projects` | `original`, `latestVersion`, `passingProjects` |
| `RevivalView.status` | extras for "retired", else `alive ? "alive" : "not alive"` |
| `afterlifeTotals()` | the count of revivals and the sum of `passingProjects` (6 and 38) |
| `ScanView.steps` | computed from the dead entries as the Scanning section says |

`src/lib/format.ts` formats numbers with `Intl.NumberFormat("en-GB")` (1,284) and has no other locale logic. The sample dates are already strings in extras.

### Typecheck of the core import

`@lich/core` is added to `apps/web` as a dependency at version `0.0.0`. The browser project (`tsconfig.src.json`) resolves it through the base config's `@lich/source` condition, so the typecheck reads core's TypeScript source. A trial during design (two composite projects, TypeScript 6.0.3) confirmed this works with no project reference, and that a reference to a project with `noEmit` fails with TS6310. So the design adds no reference. Core's source must also typecheck under the browser project's settings (DOM lib, no Node types). Core states its modules run in a browser, and its source uses only `TextEncoder`, `DataView` and `structuredClone`, which the DOM lib has. The first task that imports core runs the Typecheck to confirm.

## Error Handling

- **Unknown path, unknown repo or malformed path part**: the Being_Built_Screen for the radiology Room. No throw.
- **Unknown `?state=`**: the screen's default state.
- **`sessionStorage` unavailable**: the Session lives in memory, signed out.
- **WebGL unavailable**: `Engine.get()` returns `null` and every film stays on its dark base with the copy and buttons working. No console message, because Requirement 16.8 asks for zero warnings.
- **Engine chunk fails to load**: `load.ts` clears its cached promise so the next mount retries, and films stay on their base.
- **Screen chunk fails to load**: `lazyScreen` clears its cached promise and rethrows. A small error boundary around each page leaves the screen area empty and raises the Toast "That did not work. Nothing changed. Try again." The shell stays usable, and following any link tries the load again.
- **Timers on unmount**: every timer that moves on by itself, every interval and every GSAP context is cleared on unmount, so no screen acts after it has gone.
- **Fonts slow**: the app mounts after 1,500 ms with the fallback faces in the token font stacks.
- **X not served** (X_Comparison): the global setup fetches X's URL first and fails with "X is not answering at http://localhost:5200. Check out the X_Commit in X's folder and run `npm run dev` there." (28.9).
- **A comparison fails**: Playwright prints the route, Screen_State and Viewport in the test title, the path of the diff image, and exits non-zero (28.8).

## Testing Strategy

The rules come from `.kiro/steering/testing.md`. There are no unit tests, no property-based tests and no Correctness Properties section. This spec is not the checker or recorder exception, and its behaviour is UI rendering and browser flows, which property-based testing does not fit. The tests are end to end only: the real built app in a real browser. The existing Health_Test in `apps/web/test/` stays unchanged as the `web-shell` spec left it (2.3).

**When.** The Flow_Tests, the X_Comparison and the Perf_Check are written in the last tasks of the spec, after the six screens work end to end (29.9). Tasks before that are checked by running the Typecheck, Lint, Test_Run and Build, and by looking at the screen next to X.

**Expected values** are plain fixed values written in the test: paths, headings, counts. No Node comparison function is the oracle (29.7).

### Flow_Tests (CI, Requirement 29)

`playwright.config.ts` keeps the web server on port 4173 and changes `testDir` to `e2e/flows`. `e2e/home.spec.ts` is removed (2.2). Chromium at Desktop (1440x900), run by the root `npm run test:e2e` in the CI_Workflow on Node 22 and Node 24 (29.8). Each test fails on any console error or warning from the page.

- **Scan flow** (`scan.spec.ts`): `/` → "Scan a repo with GitHub" → "Sign in with GitHub" → the Callback_Screen moves on → "Continue to GitHub" → "Open the film cabinet" → the `acme/linkboard` jacket → note `history.length` → "Scan again" → wait for the scan to land back on `/repo/acme/linkboard`. Pass when the path is `/repo/acme/linkboard`, `history.length` equals the noted value and the page shows "Three fractures." and "1,284 packages read." (29.2).
- **Revive flow** (`revive.spec.ts`): from `/repo/acme/linkboard`, choose "Revive" on the `url-regex` entry. Pass when the path is `/repo/acme/linkboard/url-regex`, the query has `pick=revive`, the page shows "Package detail: being built.", and "Back to the acme/linkboard film" returns to `/repo/acme/linkboard` (29.3).
- **Back flow** (`back.spec.ts`):
  1. Walk the scan flow. Press Back four times and check the paths, in this order: `/repos`, `/install?state=installed`, `/sign-in`, `/`. Press Forward once and check `/sign-in`. Load `/repo/acme/linkboard` and check "Three fractures." (29.4).
  2. Open `/repo/acme/legacy-cron/scanning`, open the lockfile Dialog, press Back, press Forward, and check that no `dialog[open]` exists (29.5).
  3. Visit the In_Scope_Routes in a fixed loop ten times by following links. Record the number of `canvas` elements and the `window.__lichFilm` counts after the first loop, and check that the last loop gives the same numbers (29.6, 17.8).

**Software WebGL in CI (D15).** CI may run Chromium with software WebGL. The Flow_Tests start with no filter. Only if a CI run shows warnings about software WebGL does a task add a list of those exact message texts to the console check. The check skips a message only when its text equals an entry in that list, and fails on every other console error or warning (16.9).

### X_Comparison (local, Requirement 28)

Root script `npm run test:x`, which runs `npm run test:x --workspace @lich/web`. The workspace script runs `vite build && playwright test -c playwright.x.config.ts`. It is not in the CI_Workflow (28.11).

**Setup.** The developer checks out the X_Commit in X's folder and runs `npm run dev`, which serves X at `http://localhost:5200` (P2, P3). The config holds the X_Commit hash as a constant and prints it at the start of the run (28.12). The constant is `68b2ec8`, the X_Commit Pratham named ("X final for the Kiro port").

The config also holds `OPEN_DIFFERENCES`, the Recorded_Differences that X still lacks at the X_Commit. It is set after checking X at `68b2ec8`, and the run prints it. RD2, RD3 and RD4 are expected closed at `68b2ec8`, so the list is expected to be empty. The run confirms it.

**One test per State_List entry and Viewport.** Projects: Desktop 1440x900, Tablet 768x1024, Phone 390x844 with `isMobile` and `hasTouch`, all at pixel ratio 1, Chromium, `reducedMotion: "reduce"` (28.2). Each test:

1. Opens a page on X at `http://localhost:5200/#<path>` and a page on the Web_App at `http://localhost:4173<path>`, in the same browser (28.1). Both get the same `sessionStorage["lich-session"]` through an init script, so signed-in states match.
2. Adds a style to X's page that hides X's "Screen states" control (`.states`) (28.6).
3. Performs the entry's action in both pages with the same role and text locators (choose "Read only", type `billing`, open the Account_Menu, open the lockfile Dialog, leave a scan early for the Toast).
4. Waits for `document.fonts.ready`, for every `main canvas` to have its sized width, and for three animation frames, in both pages (28.2).
5. Compares every region with nothing hidden (28.7), except for the Recorded_Differences in the config's list of differences still open at the X_Commit. For each of those, and only on the screens it touches, the test applies the fallback that the section "Recorded Differences and their regions" gives (28.13).
6. Saves X's screenshot as the expected image at the path the config's `snapshotPathTemplate` gives, inside `apps/web/test-results/x/`, then calls `expect(ourPage).toHaveScreenshot(...)` with `maxDiffPixelRatio: 0.01` and Playwright's default per-pixel threshold (28.5). The test output folder is git-ignored by the existing `test-results/` rule, so nothing from X is stored in the repo (28.10). On failure Playwright writes the diff image there.
7. Fails if our page logged any console error or warning (16.8).

This uses Playwright's own comparator, so no image diff package is added.

**The State_List** (28.3):

| Screen | Entries |
|---|---|
| Landing | `/` full page; `/?to=proof` |
| Sign_In_Screen | default; `?state=cancelled`; `?state=error` |
| Callback_Screen | `/auth/callback` |
| Install_Screen | "Read and pull requests" chosen; "Read only" chosen; `?state=installed` |
| Repos_Screen | default; `?state=loading`; `?state=empty`; `?state=nomatch`; search `billing`; signed in with the Account_Menu open; with the scan-finished Toast |
| Scanning_Screen | `acme/linkboard` done; `acme/legacy-cron`; `acme/legacy-cron` with the lockfile Dialog; `acme/linkboard` with `?state=access-lost`, `?state=rate-limited` at 2:00 and `?state=error` |
| Result_Screen | `acme/linkboard`; `acme/old-admin`; `acme/billing-api`; `acme/linkboard?state=loading` before 4 s and after 4 s |

That is 31 entries at 3 Viewports, 93 comparisons.

**Motion frames** (28.4, D4). Desktop only, without Reduced_Motion. Each test installs the page clock in both pages before loading (`page.clock.install()`), pauses it, waits for the start point below in real time, then advances with `page.clock.runFor()` to each frame time. The page clock drives `setTimeout`, `requestAnimationFrame` and `performance.now`, so GSAP timelines and the film shaders stand still between steps. CSS animations do not follow the page clock, so before each screenshot both pages pause every animation from `document.getAnimations()` and set its `currentTime` to the frame time.

| Motion | Start point | Frame times |
|---|---|---|
| Landing opening | first canvas sized on `/` | 0.10, 0.17, 0.26, 0.40, 0.70, 1.20, 2.00, 3.50 s |
| Scan on the Scanning_Screen (`acme/linkboard`) | first canvas sized | 0.5, 1.5, 2.5, 3.5, 4.5, 5.0 s |
| Result_Screen arrival (`acme/linkboard`) | first canvas sized | 0.15, 0.45, 0.80, 1.20 s |
| Same-Room transition (Repos_Screen jacket `acme/old-admin` to its Scanning_Screen) | the click | 0.05, 0.20, 0.40, 0.65 s |
| Room change (Landing "Scan a repo with GitHub" to the Sign_In_Screen) | the click | 0.05, 0.16, 0.26, 0.40, 0.65 s |
| Guide writing (load `/sign-in`) | the `h1` is in the page | 0.10, 0.30, 0.60, 1.00 s |
| Lift_Panel floor tick (Landing "Revivals", B1 to B5), screenshot clipped to the Lift_Panel | the click | 0.05, 0.18, 0.31, 0.44, 0.60, 0.80 s |

### Perf_Check (local, Requirement 27)

Root script `npm run test:perf`, which runs `npm run test:perf --workspace @lich/web`. The workspace script runs `vite build && playwright test -c playwright.perf.config.ts`. The developer serves X's production build: in X's folder, `npm run build` then `npm run preview`, which serves it on port 5200. The build writes only X's git-ignored `dist/` folder.

Each number is the median of 5 runs, each in a fresh browser context, both apps in the same run (27.1). Two profiles (27.2): Desktop 1440x900 with no throttling, and Phone 390x844 with touch, a 4x CPU slowdown (`Emulation.setCPUThrottlingRate`), 1.6 Mbps download and 150 ms latency (`Network.emulateNetworkConditions`), both through a Chromium DevTools session.

An init script, the same for both apps, records the numbers from inside the page:

| Number | How |
|---|---|
| Headline and buttons in the page | a `MutationObserver` notes `performance.now()` when the `h1` and the "Scan a repo with GitHub" link are both in the page |
| First contentful paint | the `paint` performance entry |
| First Film_View mounted | the first frame at which a `canvas` inside `main` has a width other than the HTML default of 300 |
| Opening scan started | `window.__lichFilm.openingScanAt` in our app; the earliest `state.beamFrom` of the views in X's `window.__lich` |
| Two longest main-thread tasks during the opening | `longtask` entries from navigation to 4 s after the scan starts |
| Gzip size of script before the headline | the script resources whose `startTime` is before the headline time; the test fetches each one and gzips it with Node's `zlib` |
| Frames over 50 ms in each move | a `requestAnimationFrame` loop records frame gaps; the test counts gaps over 50 ms from the click to 1 s after the new screen's `h1` appears |

The moves (27.4): Landing to Sign_In_Screen, Repos_Screen to Scanning_Screen, Scanning_Screen to Result_Screen, Result_Screen to Repos_Screen, and sign out from the Repos_Screen to the Landing. The test prints one table with both apps' numbers and fails when any Web_App number is worse than X's by more than 10% (27.5). The Web_PR lists the table (27.6).

### How the design avoids lag

These follow from X's round 4 profiling and Pratham's review:

- The first screen's words and buttons are in the main chunk; three.js and the engine are a separate chunk that loads in parallel.
- The four first faces are preloaded in the HTML head, and the app waits at most 1,500 ms for them, so headings never move.
- The film programs start compiling before the Skeleton and skin are built, so the first frame does not stall on shaders.
- The Skeleton and skin are built once per visit and shared by every Film_View, so moving between screens or signing out builds no geometry.
- One renderer, one loop, and drawing only for visible views in a visible tab.
- Pencil marks move with `transform` from projected points, with no layout reads in a frame. The Page_Stage reads one box per transition.
- Every other screen's chunk is fetched in idle time after the engine loads, so a route change does not wait on the network.
- Lighter budgets on phones: pixel ratio 1.5, the coarser skin grid.

If the Perf_Check shows a hitch on sign out or remount, the next step is a small pool of render targets in the engine, so a remounted Film_View reuses its targets.

### Checks by hand for the Web_PR

- The X_Comparison result as "`<n>` of `<n>` screenshots match", with the X_Commit (30.2).
- The Perf_Check table (30.3).
- The Preview_Deployment serves `/`, `/repos` and `/repo/acme/linkboard` on a direct load, and `/api/health` answers 200 with `{ "ok": true }` (30.4).
- The list of Recorded_Differences and whether each is open or closed at the X_Commit (30.6).
- Each element the X_Comparison hid, with its Recorded_Difference, or "The X_Comparison hid nothing." (30.8).
- `npm run dev` in `apps/web` and the root commands on Windows and macOS (30.7).
- The built engine chunk still holds GSAP's notice comment, and the two token checks of the Design tokens section print nothing.

## Recorded Differences and their regions

The X_Comparison compares every region with nothing hidden. RD2, RD3 and RD4 are closing differences, expected closed at the X_Commit `68b2ec8`, so they are compared like any other part. The X_Comparison confirms this when it runs. The fallback in the last column applies only to a difference listed in `OPEN_DIFFERENCES` (see X_Comparison), so only to a difference X still has at the X_Commit (28.13).

| Id | Region in our page | Expected at the X_Commit | Fallback if still open |
|---|---|---|---|
| RD2 | the Way_Back buttons, each with `data-rd="RD2"`: "Back to the front page" in the Sign_In_Screen action row (every state) and the Install_Screen default action row, "Your repos" at the foot of the Scanning_Screen side (every state), and "Your repos" in the sticky row at the foot of the Result_Screen sheet. The Repos_Screen has none. | closed: X has a Way_Back, so it is compared | our element gets `display: none`, because X has no element there and the rest of the layout must line up |
| RD3 | the Step_Line, `data-rd="RD3"`: at the top of the Sign_In_Screen form (every state), the Install_Screen default state, the Repos_Screen, the Scanning_Screen side panel and the Result_Screen sheet | closed: X has a Step_Line, so it is compared | as RD2 |
| RD4 | the Guide_Note on the `acme/old-admin` Result_Screen | closed: X's note says "Start with B", so it is compared | the Guide_Note element is hidden in our page and the same region is hidden in X's screenshot |
| RD5 | history only, no pixels | closed: X also replaces the entry on "Scan again" | not compared; the scan and Back flow tests cover it |

The Web_PR lists each element the X_Comparison hid, with its Recorded_Difference, or states that it hid nothing (30.8). It also lists every Recorded_Difference and whether it is open or closed at the X_Commit (30.6).
