# Requirements: Afterlife screens

## Introduction

This spec adds four screens to `apps/web`: the afterlife (the catalogue of revivals), one revival, how it works, and not found. Each is a 1:1 port of the design prototype in look, motion and copy. They use the shell, tokens, Film_Engine and patterns that `ui-foundation` built. All data is sample data from `src/lib/api.ts`. Nothing calls a backend.

The prototype is called X below.

## Glossary

- **X**: the design prototype. It is read-only and is the source of truth for look, motion and copy.
- **Sample_Data**: the fixed data in `src/lib/api.ts`, held in `@lich/core` formats and returned as view types.
- **Screen_State**: a state a screen shows, chosen with `?state=` in the address, as in `ui-foundation`.
- **Reduced_Motion**: the `prefers-reduced-motion: reduce` setting.

## Requirements

### 1. Afterlife screen

Route `/afterlife`, source `Archive.tsx` in X.

1. THE screen SHALL show a heading, a lede with the revival count, project count and total recorded calls, a search field, a status filter (All, Alive, Not alive, Retired, each with its count) and a wall with one film per revival.
2. Search and the status filter SHALL live in the address (`?q=` and `?status=`), and changing them SHALL replace the history entry, as X does.
3. THE wall SHALL end with the intake card while no search or filter is active.
4. THE screen SHALL have the states `loading` (blank films, and a longer message after the long wait), `nomatch` (the search "leftpad-ng" and the empty wall) and the default state.
5. WHEN the user opens a film, THE app SHALL go to `/afterlife/<name>`.

### 2. Revival screen

Route `/afterlife/:pkg`, source `Revival.tsx` in X.

1. THE screen SHALL show the plate (the old film and the revival film, locked in line), the name with its version and status, the call count, the override line to copy, the record, cause of death, history as an activity strip, status, the fix with its diff, and the Kiro spec it came from.
2. A retired revival SHALL also show the original's own fixed version and its link.
3. The `url-regex` revival SHALL link to its proof in the `acme/linkboard` repo.
4. WHEN the name is not in the catalogue, THE route SHALL show the not-found screen.
5. THE screen SHALL have a way back to the afterlife in the page.

### 3. How it works screen

Route `/how-it-works`, source `How.tsx` in X.

1. THE screen SHALL show the opening block (what Lich is, who it is for, the two actions, the floor directory), the five stops B1 to B5 with their drawings and facts, and the terminal block with three copyable commands and the Power link.
2. THE Lift_Panel floor display SHALL follow the stop in view and clear on leaving the screen.
3. Each drawing SHALL draw in once when it first comes into view. The floor lamps SHALL strike in order on arrival.
4. A floor directory link SHALL scroll to its stop, smoothly unless Reduced_Motion is on.

### 4. Not found screen

Any path that matches no route, source `NotFound.tsx` in X.

1. THE screen SHALL show the heading, the detail line and one button back: to `/repos` when signed in, otherwise to `/`.
2. THE wall SHALL play the lights-out and torch search, then lean slightly towards the pointer. WHILE Reduced_Motion is on, it SHALL show the found state at once.
3. THE wall SHALL be hidden from assistive technology. The heading and the button SHALL sit outside the dark.

### 5. Every screen

1. Colours, type, spacing and motion SHALL come from design tokens. A raw colour or duration in screen CSS is an error.
2. Every action SHALL be a native link, button or form control. The keyboard alone SHALL work, focus SHALL show, and Reduced_Motion SHALL stop all screen animation.
3. Links SHALL use real paths such as `/repos`, not X's hash paths.
4. Each screen SHALL focus its main heading on arrival and set its Guide note.
5. The browser Back and Forward buttons SHALL work, and the in-page way back SHALL work.
6. Copy SHALL be plain, in British English, with exact numbers and no em dashes.
7. Screens SHALL read data only through `src/lib/api.ts` view types. The catalogue sample SHALL follow the `CatalogueEntry` format of `@lich/core`, so the real source replaces it by a swap.

### 6. Test

1. ONE Playwright flow test SHALL walk landing, afterlife, one revival, and back. It SHALL also check that an unknown path shows the not-found screen. It runs with Reduced_Motion on and fails on any console error or warning.
2. There are no other automated tests. The visual match and lag are checked by hand.
