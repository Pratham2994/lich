---
inclusion: always
---

# Tech

## Languages

- TypeScript everywhere.
- Python only in `ml/`, offline, for training Forecast. Nothing that ships runs Python: `packages/forecast` runs the trained model in TypeScript.

## Workspaces and packages

- npm workspaces: `packages/*`, `apps/*` and `actions/*`.
- Internal packages are named `@lich/<name>` and are never published.
- Only `lich-cli` goes to npm. Its build bundles the internal packages it needs.
- Use the root `package.json` scripts for typecheck, lint, test and build. Do not invent other commands.

## Tests

- Vitest for tests, fast-check for property-based tests.
- Prefer end-to-end tests of `lich-cli` and real flows over many small unit tests.

## Web

- Vite + React single-page app with client-side routes.
- Animation libraries are chosen in the UI spec.
- Backend: TypeScript serverless functions in `apps/web/api/`, deployed on Vercel.
- No database. Public data is files in the afterlife repo.

## Jobs and publishing

- Jobs run on GitHub Actions.
- Publishing uses npm trusted publishing (OIDC) with provenance. Never use a stored npm token.

## Platforms

- `lich-cli` must work on Windows, macOS and Linux.
- Hook scripts are Node scripts, never bash, so they run on all three.

## Licence

MIT.
