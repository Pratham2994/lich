---
inclusion: fileMatch
fileMatchPattern: "apps/web/**"
---

# UI rules

These rules apply to everything in `apps/web/`.

## Look and motion

- A Halloween look that is bold and tasteful and looks hand-made, not generated.
- Motion with GSAP and Motion.
- Three.js on the landing page. Anywhere else only with a clear reason.

## Design tokens

- Colours, type, spacing and motion come only from the design tokens in `apps/web/src/styles/`.
- No one-off values. If a value is missing, add a token.

## Access

- Every page works with the keyboard alone.
- Focus is always visible.
- Every page respects `prefers-reduced-motion`.

## Copy

- Plain and short.
- Exact numbers: "12,408 of 12,408 recorded calls match", never "all calls match".

## Backend calls

- Pages call the backend only through `src/lib/api.ts`.
