# Design: Afterlife screens

## Approach

Each screen is a folder under `apps/web/src/screens/` with an `index.ts` that holds its named export, the same way the repos and result screens are built. The shared files (data, tokens, steering, registry, router) are edited by the main agent. Screen folders are written by the `screen-builder` agent, which can write only inside its own folder.

Port rules for every screen:

- Read the X screen and its CSS. Keep the markup, class names, copy and motion values. Change only what the stack needs: real paths for links, tokens for values, `api.ts` for data, `useReducedMotion`, `useScreenHeading`, `useGuide` and `useWait` from the shell.
- X's hash links (`#/repos`) become real paths (`/repos`). Navigation inside a screen uses `navigate` from `router.ts`.
- GSAP timelines go in a `timeline.ts` in the folder, as in `repos/`. Durations and eases come from `motion/tokens.ts`.
- CSS goes in one file per screen folder. Every colour, size, space and duration is `var(--...)`.
- Reuse `SampleStamp`, `WayBack`, `ui/TinyFilm`, `ui/Film` (`BlankFilm`), `ui/Pencil`, `ui/icons`, and `useFilm` for any 3D film.

## Files

| Folder | Owner task | Files |
|---|---|---|
| `src/screens/afterlife/` | 2.1 | `index.ts` (`Afterlife`), `Afterlife.tsx`, `timeline.ts`, `afterlife.css` |
| `src/screens/not-found/` | 2.2 | `index.ts` (`NotFound`), `NotFound.tsx`, `timeline.ts`, `not-found.css` |
| `src/screens/revival/` | 3 | `index.ts` (`Revival`), `Revival.tsx`, `History.tsx`, `revival.css` |
| `src/screens/how/` | 4 | `index.ts` (`How`), `How.tsx`, `Drawings.tsx`, `timeline.ts`, `how.css` |
| shared | 1 | `lib/api.ts`, `lib/extras.ts`, `lib/view.ts`, `styles/tokens.css`, `.kiro/steering/design.md` |
| shared | 5 | `screens/registry.ts`, `router.ts`, `e2e/flows/afterlife.spec.ts`, `tasks.md` |

## Data

`api.ts` already has `revivals()` and `afterlifeTotals()`. This spec adds, in the same style (core values inside, view types outside, synchronous):

- The six sample revivals are widened from the landing's small record to full `CatalogueEntry` values: `versions` (with `fixes` and `proofReport`), `deadReasons`, `alive`, `passingProjects`, `lastCheckedAt`.
- `revivalFor(pkg): RevivalDetail | null`. `RevivalDetail` holds the name, version, original version, status, projects, calls, revival date, last release, cause, fix text, spec path, plate bone (`url-regex`, `request` or `left-pad`), the retired-by note, the diff files and the two activity markers for the history strip.
- `aliveAt(): number`. The sample value is 2. The soul pile spec sets the real value.
- `howFacts()`: the numbers How shows that no other function holds (tests, distinct inputs, credits, packages read). The totals come from existing functions.
- `DiffFile` and `RevivalDetail` are added to `view.ts`.

Real packages keep the rule from `ui-foundation`: each cause, advisory and date is a real fact checked against npm or the advisory, or it is left out.

## Tokens

Task 1 writes every token the four screens need into `tokens.css` and `design.md` before any screen starts: a new "Archive" group for the afterlife and revival screens, a "Lobby" block for how it works, and a "Radiology" block for not found. Screen tasks never edit either file. A screen that finds a token missing lists it in its reply, and the main agent adds it before the task is accepted.

## Screen notes

- **Afterlife.** `?q`, `?status` and `?state` are read from the route. The search input keeps local state and calls `navigate(..., { replace: true })`. The wall clips in with a stagger and replays when the status changes. The slot tilt and drop come from two fixed arrays, as X does.
- **Revival.** The plate is a Film_View (`closeup` of the fracture, with a `ghost` second film) from `useFilm`. WHILE WebGL is missing it shows `BlankFilm`. The marks and the count-up are plain React and GSAP. An unknown name renders the `not-found` screen's export.
- **How.** The floor display uses `setFloor` from app-state, fed by an `IntersectionObserver`. The drawings are SVG with `pathLength={1}` so the draw-in is one dash tween.
- **Not found.** The torch is three CSS custom properties (`--bx`, `--by`, `--dark`, `--br`) set by one GSAP timeline.

## Screen CSS

Task 1 also wrote a first stylesheet for each screen folder (fterlife.css, evival.css, how.css, 
ot-found.css). Each holds the prototype rules for that screen, with every value already replaced by its token. The screen tasks read that file first, keep its class names in the markup, and change a rule only when the screen needs it. A value that has no token is added by the main agent, not by the screen task.

Class names changed from the prototype, so that no rule reaches another screen:

- Revival: `ecg*` is `rv-plot*` and `text-link-ink` is `rv-text-link`. The rest of the revival page keeps the proof screen's class names (`dr-*`, `darkroom`, `copybox`).
- How: `display-1` and `text-link` get an `hw-` prefix. Its copy boxes use the shared `copybox` class.
- Afterlife and not found: no change.

The motion values for the four timelines are tokens too (`--dur-archive-*`, `--dur-revival-*`, `--dur-how-*`, `--dur-nf-*` and their `--ease-js-*` partners). Positions inside one timeline stay named constants in its `timeline.ts`, as `design.md` says.
## Decisions

1. **`CopyBox`, `Diff`, `Sheet`, the count-up and the plate come from the package and proof screen folders.** The revive-screens branch merged before this one, so no local copies remain. Revival keeps `rv-*` classes only for its own layout, and uses the `dr-*`, `darkroom` and `copybox` classes of the shared parts.
2. **The history strip keeps its own `rv-plot*` classes**, because the Heartbeat rules it copies live in the result screen's stylesheet, which is not loaded on this route.
3. **An unknown revival name shows the not-found screen from inside the revival screen.** The alternative is a router check. This needs no router change and matches X.
4. **The router rows and the registry are flipped in the last task, not per screen.** Only that task touches the two shared files.
5. **Sample date and status stay as X has them**, including one retired and two not-alive revivals, so every status has a page.
6. **`alive at 2 projects` is the sample threshold from `aliveAt()`.** It is not hard-coded in a screen.

## Listed for the end

- Shared files this spec edits that another branch may also edit: `lib/api.ts`, `lib/extras.ts`, `lib/view.ts`, `styles/tokens.css`, `.kiro/steering/design.md`, `router.ts` and `screens/registry.ts`. Only additions and four registry lines. Expect a merge on `main` before the pull request.
- No change to `packages/core` or the shell is planned. A shell change that a screen task finds necessary is listed, not made.
