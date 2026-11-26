---
inclusion: fileMatch
fileMatchPattern: "apps/web/**"
---

# UI rules

These rules apply to everything in `apps/web/`.

The look, motion, design tokens and animation libraries are decided in the UI spec. Until then, add no styling choices.

## Design tokens

- When the UI spec adds design tokens, all colours, type, spacing and motion come from them, with no one-off values.

## Access

- Every page works with the keyboard alone.
- Focus is always visible.
- Every page respects `prefers-reduced-motion`.

## Copy

- Plain and short.
- Exact numbers: "12,408 of 12,408 recorded calls match", never "all calls match".

## Backend calls

- Pages call the backend only through `src/lib/api.ts`.
