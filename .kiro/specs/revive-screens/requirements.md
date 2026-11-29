# Requirements Document

## Introduction

The ui-foundation spec built the shell, the design tokens, the film engine and the first six screens (landing, sign in, install, repos, scanning, result). Five routes still show the Being Built screen: package, revive, live, soul and proof.

This spec ports those five screens from the design prototype (called X below) into `apps/web`, 1:1 in look, motion and copy. After it, a visitor can go from a scan result to a package, revive it, watch the check run, read its soul and read its proof report, all on sample data. No backend call is made.

## Glossary

- **X**: the read-only design prototype folder `x-lich`. It is the source of truth for look, motion and copy.
- **Screen_Folder**: a folder under `apps/web/src/screens/` with an `index.ts` that holds the named exports of its screens.
- **Sample_Data**: the fixed values behind `src/lib/api.ts`. Screens read them only through the View_Types in `src/lib/view.ts`.
- **Room_Stage**: the lit 3D room renderer that the package, soul and proof scenes draw into. X calls it `StageView`.
- **Flow_Test**: a Playwright test in `apps/web/e2e/flows/`.

Product words (soul, revival, afterlife, pile, proof report, Pulse, Heartbeat, Forecast) keep their meanings from `product.md`.

## Requirements

### Requirement 1: Package screen

**User Story:** As a visitor, I want to open one dead package from my scan and see my three fixes, so that I can choose one.

#### Acceptance Criteria

1. WHEN a visitor opens `/repo/:owner/:name/:pkg`, THE Package_Screen SHALL show the drawer scene, the cause of death, the call sites and the three fixes Remove, Replace and Revive, with the copy and motion of X's `Morgue.tsx`.
2. THE Package_Screen SHALL mark the advised fix, as X does.
3. WHEN a visitor picks Revive, THE Package_Screen SHALL lead to the revive screen for that package.
4. WHEN a visitor picks Remove or Replace, THE Package_Screen SHALL open the same plan or redirect sheet as X.
5. WHERE the address has `?pick=revive`, THE Package_Screen SHALL open with Revive chosen, as the result screen's Revive link expects.
6. WHEN the package is not in the repo's scan, THE Package_Screen SHALL render nothing and leave the router's unknown-route handling to show the missing page.

### Requirement 2: Revive and live screens

**User Story:** As a visitor, I want to start a revive and watch it run, so that I trust the result.

#### Acceptance Criteria

1. WHEN a visitor opens `/repo/:owner/:name/:pkg/revive`, THE Revive_Screen SHALL show the choice of where the revive runs and the Kiro prompt in a copy box, as X's `Slab.tsx` does.
2. WHEN a visitor opens `/repo/:owner/:name/:pkg/live`, THE Live_Screen SHALL show the five steps of the check, with the numbers X shows, and lead on to the soul and the proof report.
3. THE revive and live screens SHALL be two named exports, `Revive` and `Live`, of one Screen_Folder.
4. THE screens SHALL keep the path choice in the address query, so Back and Forward restore it.

### Requirement 3: Soul screen

**User Story:** As a visitor, I want to see the recording of my project's calls into the package, so that I know what the proof is checked against.

#### Acceptance Criteria

1. WHEN a visitor opens `/repo/:owner/:name/:pkg/soul`, THE Soul_Screen SHALL show the séance scene and the ledger of recorded calls from X's `Seance.tsx`.
2. THE ledger counts SHALL add up to 12,408 recorded calls for `url-regex` in `acme/linkboard`.
3. WHEN a visitor picks a ledger line, THE Soul_Screen SHALL spell its answer on the planchette and show its example, result and note.
4. THE Soul_Screen SHALL offer every ledger line to the keyboard, with the same result as a click.

### Requirement 4: Proof screen

**User Story:** As a visitor, I want to read the proof report with exact numbers, so that I can review the pull request with confidence.

#### Acceptance Criteria

1. WHEN a visitor opens `/repo/:owner/:name/:pkg/proof`, THE Proof_Screen SHALL show the proof report of X's `Proof.tsx`: replayed calls, the attack input before and after, the slow-case rule, the allowed difference, the one failing call, the AI credits and the spec excerpt.
2. THE Proof_Screen SHALL write each number exactly, for example "12,408 of 12,408 recorded calls match", and SHALL list what is not provable yet.
3. WHERE the package has no revival, THE Proof_Screen SHALL show X's no-proof state.
4. THE Proof_Screen SHALL show the full diff, as the pull request does.

### Requirement 5: Sample data and view types

1. THE five screens SHALL read all sample values through `src/lib/api.ts`, `src/lib/view.ts` and `src/lib/extras.ts`, and hold no inline sample data.
2. THE new View_Types SHALL import nothing from `@lich/core`.
3. THE new values SHALL be facts about real packages or labelled sample values, as in ui-foundation.

### Requirement 6: Look and tokens

1. THE screens SHALL take colour, type, space and motion from `src/styles/tokens.css`. The new Morgue, Seance and Darkroom tokens SHALL be added in one task, before any screen task.
2. THE screens SHALL use the shell, the film engine and the `ui/` parts unchanged. A needed change to them SHALL be listed, not made.
3. THE new Room_Stage SHALL be new files only, and SHALL use the existing Engine's public methods.

### Requirement 7: Access and navigation

1. EVERY action in the five screens SHALL be a native link, button or form control that Tab reaches and Enter or Space uses.
2. EVERY control SHALL show the shared focus outline.
3. UNDER `prefers-reduced-motion`, THE screens SHALL stop CSS animation and run their timelines to the end state, as the first six screens do.
4. EACH screen SHALL have the in-page way back of X, and browser Back and Forward SHALL walk the flow in order.
5. THE screens SHALL log no console error or warning.

### Requirement 8: Registry and flow test

1. THE registry SHALL point `package`, `revive`, `live`, `soul` and `proof` at the new screens, each loaded on demand, and only the last task SHALL edit it.
2. ONE Flow_Test SHALL walk result, package, Revive, the revive screen and the proof screen, then press browser Back from the proof screen, with reduced motion on.
3. THE old revive Flow_Test, which expects the Being Built heading, SHALL be replaced by this one.

### Requirement 9: Checks

1. EVERY task SHALL end with `npm run typecheck`, `npm run lint` and `npm run build` from the repo root, each exiting 0.
2. THE last task SHALL also run `npm test` and `npm run test:e2e`.
3. THERE SHALL be no unit test, no property-based test and no screenshot test. The visual match and lag are checked by hand outside this spec.
