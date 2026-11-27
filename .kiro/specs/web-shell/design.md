# Design Document

## Overview

This design adds `apps/web`, the empty frame for the Lich website, on top of the merged `repo-skeleton`. The frame is a Vite + React single-page app with one page at `/`, one serverless function at `/api/health`, and the Vercel config that deploys both. It adds no UI: no colours, fonts, design tokens, layout or animation. Those choices stay with the UI spec (steering `ui.md`, block U1).

The whole design turns on one problem the skeleton did not face: the Web_App holds code for two runtimes in one workspace. The page in `src/` runs in a browser and must see the DOM types but not the Node types. The function in `api/`, the tests and the config files run in Node and must see the Node types but not the DOM types. A single `tsconfig` cannot express both, because the available globals differ. So the Web_App splits into two TypeScript projects that both extend the root `tsconfig.base.json`, and both join the root `tsc -b` solution. The split is the core of this spec, and the rest follows from it.

Everything else reuses the skeleton as it stands:

- Lint is the one root `eslint.config.js`. The design adds `.tsx` to its file globs, adds the Playwright output folders and `.vercel` to its ignore list, and adds one block that type-checks `apps/web/src/` with `tsconfig.src.json`.
- Test is the one root `vitest.config.ts`. Its globs already match `apps/*/test`, so the Health_Test joins the single Vitest run with no config change. The Playwright test lives in `apps/web/e2e/` with a `.spec.ts` suffix, which the Vitest globs do not match, so it stays out of `npm test`.
- Build is per workspace. The Web_App's `build` script runs `vite build`, which the root `npm run build --workspaces --if-present` already calls.
- CI is the one workflow. The design adds two steps at the end: install Chromium, then run the end-to-end test.

A trial project built outside the repo during design (one npm install, then deleted, never committed) ran all of this end to end on Node 24.21 and npm 11.19: the two-project typecheck passed, a Node API in `src/` and a DOM global in `api/` each failed typecheck with a `file:line` message, lint passed, the Health_Test passed under Vitest, `vite build` wrote `apps/web/dist/`, and the Playwright test passed against the built app and failed with a non-zero exit when the page text was wrong. Results from that trial are cited inline below.

### Tool versions

Requirement 1.8 asks for the exact major version of each Web_Tool, and 1.9 asks for its Node 22.12 and Node 24 support. Versions were checked on the npm registry and against each tool's current docs on 27 November 2026.

| Tool | Major | Checked | Node 22.12 and Node 24 support (source) |
| --- | --- | --- | --- |
| Vite | 8 | 8.4.0 | `engines.node` is `^20.19.0 \|\| >=22.12.0`. The Vite 8 announcement states Vite 8 requires Node 20.19+ or 22.12+, the same as Vite 7 ([Vite 8 blog, vitejs.dev](https://vite.dev/blog/announcing-vite8)). Node 24 falls in `>=22.12.0`. |
| `@vitejs/plugin-react` | 6 | 6.3.0 | `engines.node` is `^20.19.0 \|\| >=22.12.0` and the peer dependency is `vite: ^8.0.0`. Version 6 is the first that supports Vite 8 and the one required for it ([plugin-react CHANGELOG and package.json, github.com/vitejs/vite-plugin-react](https://github.com/vitejs/vite-plugin-react)). |
| React | 19 | 19.3.1 | No restrictive `engines`; React 19 runs on any current Node. Used only at build time here, so the browser is its runtime. |
| React DOM | 19 | 19.3.1 | Peer dependency `react: ^19.3.1`. Same as React. |
| `@types/react` | 19 | 19.3.3 | Types only, no runtime. Matches React 19. |
| `@types/react-dom` | 19 | 19.3.0 | Types only; peer `@types/react: ^19.3.0`. |
| `@playwright/test` | 1 | 1.65.1 | `engines.node` is `>=20`. The Playwright docs give the system requirement as the latest 22.x, 24.x or 26.x of Node ([Playwright system requirements, playwright.dev](https://playwright.dev/docs/intro#system-requirements)). Both CI versions are covered. |
| fast-check | 4 | 4.11.0 | `engines.node` is `>=12.17.0`. Covers both. Named by steering `tech.md` as the property-based testing tool. |

Note on fast-check: the approved requirements list it as a Web_Tool for the Health_Test's two property tests (the glossary entry was updated in review). It is a dev dependency of `@lich/web`, not of the root, which keeps `repo-skeleton` Requirement 1.7 (the root dev tools stay the Allowed_Tools) intact and matches `tech.md`, which names fast-check for property tests.

Note on TypeScript: the Web_App does not add TypeScript. It uses the root `typescript` `~6.0.3` from `repo-skeleton`. Vite 8 does not type-check during build (it transpiles with esbuild/Rolldown), so the root Typecheck is what checks the Web_App's types.

## Architecture

### File tree the Web_App adds

```
apps/
└─ web/                         Web_App, @lich/web
   ├─ package.json              name @lich/web, Web_Tools, dev/build/preview/test:e2e scripts
   ├─ index.html                SPA entry, <html lang="en-GB">, <title>Lich</title>
   ├─ vite.config.ts            Vite + @vitejs/plugin-react, preview port fixed
   ├─ vercel.json               Vercel_Config: Vite preset, npm ci installs, SPA rewrite that excludes /api
   ├─ playwright.config.ts      E2E_Test config: build, vite preview, Chromium
   ├─ tsconfig.json             Node project: api, test, e2e, config files (Node types, no DOM)
   ├─ tsconfig.src.json         browser project: src (DOM types, no Node types)
   ├─ src/
   │  ├─ main.tsx               createRoot + StrictMode, mounts the page
   │  ├─ App.tsx                the Placeholder_Page: a single "Lich" heading
   │  └─ vite-env.d.ts          Vite client type reference
   ├─ api/
   │  └─ health.ts              Health_Function: Web standard fetch handler
   ├─ test/
   │  └─ health.test.ts         Health_Test: Vitest + fast-check
   └─ e2e/
      └─ home.spec.ts           the one E2E_Test (Playwright)
```

Root files that change:

- `tsconfig.json` (root solution): add two references, `./apps/web` and `./apps/web/tsconfig.src.json`.
- `package.json` (root): add the `test:e2e` script.
- `eslint.config.js`: add `tsx` to the file globs, the Playwright and `.vercel` folders to `globalIgnores`, and a block that lints `apps/web/src/` with `tsconfig.src.json`.
- `.gitignore`: add the Playwright output folders and `.vercel`.
- `.github/workflows/ci.yml`: add the Chromium install and E2E_Run steps.

`vitest.config.ts` does not change. `tsconfig.base.json`, `tsconfig.root-files.json`, `.gitattributes`, `.editorconfig`, `.nvmrc` and `packages/core/*` do not change. Requirement 6.11 holds because none of the shared config that drives `packages/core` is touched; the trial confirmed `@lich/core`'s typecheck, lint, test and build were unchanged with the Web_App present.

### The two TypeScript projects

```mermaid
flowchart TD
  base["tsconfig.base.json\nstrict, nodenext, verbatimModuleSyntax,\ncustomConditions @lich/source"]
  root["root tsconfig.json\n(tsc -b solution)"]

  root --> rootfiles["tsconfig.root-files.json\nvitest.config.ts"]
  root --> core["packages/core"]
  root --> webnode["apps/web/tsconfig.json  (Node project)\napi/, test/, e2e/, vite.config.ts, playwright.config.ts\ntypes: [node], lib es2024, no DOM"]
  root --> websrc["apps/web/tsconfig.src.json  (browser project)\nsrc/\ntypes: [], lib es2024+DOM, jsx react-jsx"]

  base --> webnode
  base --> websrc
```

Both web projects extend the base, so they keep `strict`, `verbatimModuleSyntax`, `noUncheckedIndexedAccess` and the rest. Each overrides only what its runtime needs. Both set `noEmit` and `composite` so they sit under the root `tsc -b` and emit only `.tsbuildinfo`, exactly as `packages/core` does. The root solution gains both as references, so one `npm run typecheck` checks the page, the function, the tests and every TypeScript config file in the Web_App (Requirement 6.1). The trial confirmed `tsc -b` drove both projects and a clean tree exited 0.

### How Vercel serves the app and the function

```mermaid
flowchart TD
  req["incoming request"]
  req --> fn{"/api/* matches a\nfunction file?"}
  fn -- yes --> health["run apps/web/api/health.ts"]
  fn -- "no, but path is /api/*" --> notfound["Vercel default 404\n(SPA rewrite excludes /api)"]
  req --> file{"matches a file in\ndist/ build output?"}
  file -- yes --> static["serve the static file"]
  file -- "no, non-/api path" --> rewrite["SPA rewrite -> /index.html (200)"]
```

Vercel resolves a request against functions and static files before it applies rewrites ([Vercel custom 404 docs, vercel.com](https://vercel.com/docs/routing/custom-404-pages)). So `/api/health` reaches the function (Requirement 4.1) and a built asset is served from `dist/` (Requirement 4.3). The SPA fallback is a single rewrite whose source excludes `/api/`, so an unknown `/api/*` path matches neither a function nor the rewrite and returns Vercel's default 404 with no HTML page (Requirement 4.2), while any non-`/api` path with no file falls through to `index.html` with 200 (Requirement 4.4). This keeps the Web_App at exactly one serverless function (Requirement 10.2); a catch-all 404 function would add a second one.

## Components and Interfaces

### Web_App manifest (`apps/web/package.json`)

```json
{
  "name": "@lich/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview --port 4173 --strictPort",
    "test:e2e": "playwright test"
  },
  "dependencies": {
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@playwright/test": "^1.65.1",
    "@types/react": "^19.3.3",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.3.0",
    "fast-check": "^4.11.0",
    "vite": "^8.4.0"
  }
}
```

Notes:

- Name `@lich/web`, `"private": true`, `"type": "module"` (Requirement 1.1). Only the Web_Tools as dependencies (1.2, 1.3). React and React DOM are runtime dependencies; the rest are dev tools. No dependency on any other workspace, including `@lich/core` (1.4).
- No `engines` field (1.7). The root `engines.node` `>=22.12` covers the Web_App on Node 22 and Node 24. Vercel's Node version is set to 22.x in the dashboard (precondition P4), not through `engines`, so CI on Node 24 does not warn.
- `preview` fixes the port to 4173 with `--strictPort` so the Playwright `webServer` URL is stable and a stray server on that port fails loudly rather than shifting the port ([Vite preview options, vite.dev](https://vite.dev/config/preview-options)).
- `npm install` once at the repo root records `@lich/web` and every Web_Tool in the Root_Lockfile, so `npm ci` from the root installs the Web_App (1.5). The updated `package-lock.json` is committed.
- All scripts are Node commands from `node_modules/.bin`, no shell-specific syntax, so `dev`, `build`, `preview` and `test:e2e` run the same under `cmd.exe` and `sh` (Requirements 5.4, 6.10).

### Browser project (`apps/web/tsconfig.src.json`)

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "composite": true,
    "tsBuildInfoFile": "./tsconfig.src.tsbuildinfo",
    "lib": ["es2024", "dom", "dom.iterable"],
    "types": [],
    "module": "preserve",
    "moduleResolution": "bundler",
    "jsx": "react-jsx"
  },
  "include": ["src"]
}
```

Notes:

- `lib` adds `dom` and `dom.iterable`, so `src/` sees `window`, `document` and the DOM APIs (Requirement 6.12).
- `types: []` drops the Node types from `src/`. The base config sets `types: ["node"]`; the empty array overrides it, so a Node API in `src/` is a type error (Requirement 6.14). The trial confirmed `process.env` in a `src/` file failed with `TS2591: Cannot find name 'process'`.
- `jsx: "react-jsx"` compiles JSX with the React 19 automatic runtime, so a `.tsx` file needs no `import React`.
- `module: "preserve"` with `moduleResolution: "bundler"` matches how Vite resolves modules: a bundler, not Node's runtime resolver. This is why `src/` can import `./App` with no file extension, which `nodenext` would reject. `bundler` is compatible with the base config's `customConditions`, so the condition stays valid. The trial typechecked `src/` with these settings and the `main.tsx` + `App.tsx` pair with no extension on the relative import.
- `noEmit` and `composite` let it ride under the root `tsc -b`; `tsBuildInfoFile` keeps the build-info file beside the config, where `.gitignore` already ignores `*.tsbuildinfo`.

### Node project (`apps/web/tsconfig.json`)

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "composite": true
  },
  "include": ["api", "test", "e2e", "vite.config.ts", "playwright.config.ts"]
}
```

Notes:

- No `lib` or `types` override, so it inherits the base `lib: ["es2024"]` and `types: ["node"]`. The function, the tests and the config files see the Node globals and not the DOM (Requirement 6.13). A DOM-only global in `api/` is a type error (Requirement 6.15): the trial confirmed `window` failed with `TS2304` and `document` with `TS2584` in an `api/` file.
- `Request`, `Response` and `new Request(...)` resolve here even without the DOM lib, because `@types/node` declares them as globals. In the installed `@types/node` 22.20.7, `web-globals/fetch.d.ts` exposes `Response` and the fetch globals from `undici-types`, and `undici-types` declares the static `Response.json(...)` method. So the handler and the Health_Test compile against the Node types alone. This is the point of the note on Requirement 6.15: `Request` and `Response` belong to both type sets, so the function may use them, while `window` and `document` belong only to the DOM set and are rejected.
- This file is named `tsconfig.json`, so Vercel's Node runtime finds it when it compiles `api/health.ts`. Vercel walks up from the Root Directory (`apps/web`) to the nearest `tsconfig.json` and compiles the function with its own emit settings, overriding `noEmit` and `composite`, so neither setting breaks the Vercel build ([Vercel Node.js TypeScript docs, vercel.com](https://vercel.com/docs/functions/runtimes/node-js)). Vercel does not support Project References in that config, and this file uses none; references live only in the root solution config, which Vercel never reads.
- `e2e` is included so `playwright.config.ts` and the spec file are typechecked, but Vitest never runs them (see Test_Config).

### Root solution config (`tsconfig.json`)

```json
{
  "files": [],
  "references": [
    { "path": "./tsconfig.root-files.json" },
    { "path": "./packages/core" },
    { "path": "./apps/web" },
    { "path": "./apps/web/tsconfig.src.json" }
  ]
}
```

Adding the two web references is the one root-file change that brings the Web_App into `npm run typecheck`, the same mechanism `repo-skeleton` Requirement 7 defined. Build needs no change, because `npm run build --workspaces` already calls `@lich/web`'s `build`.

### Placeholder page (`apps/web/index.html`, `src/main.tsx`, `src/App.tsx`)

`index.html`:

```html
<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Lich</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`src/main.tsx`:

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

const container = document.getElementById("root");
if (container === null) {
  throw new Error("The page has no #root element.");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

`src/App.tsx`:

```tsx
export function App() {
  return (
    <main>
      <h1>Lich</h1>
    </main>
  );
}
```

Notes:

- `lang="en-GB"` and `<title>Lich</title>` (Requirement 2.3). The page's only visible content is the "Lich" heading (2.1). No stylesheet, inline style, font or image is imported, so the browser's default styles apply (2.2). No animation runs, so `prefers-reduced-motion` is respected with nothing to add (2.4). React mounts through `createRoot` with `StrictMode`, and there is no router library (2.5). `createRoot` and `StrictMode` are the React 19 client entry points ([React createRoot reference, react.dev](https://react.dev/reference/react-dom/client/createRoot)).
- The page has no interactive element, so the `ui.md` keyboard and focus rules hold with the browser defaults and no extra code.
- `createRoot` returning into a possibly null `getElementById` is guarded, because `strict` with `noUncheckedIndexedAccess` from the base config makes the null case explicit.

A `src/vite-env.d.ts` with `/// <reference types="vite/client" />` gives `src/` the Vite client ambient types. It carries no runtime code.

### Health function (`apps/web/api/health.ts`)

```ts
export default {
  fetch(request: Request): Response {
    if (request.method !== "GET") {
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET" },
      });
    }
    return Response.json({ ok: true });
  },
};
```

Notes:

- A Web standard handler: a default export object with a `fetch` method that takes a `Request` and returns a `Response` (Requirement 3.7). Vercel's Node runtime accepts this exact shape ([Vercel Node.js runtime docs, vercel.com](https://vercel.com/docs/functions/runtimes/node-js)). Written in TypeScript (3.5). It imports nothing, so it imports nothing from `src/` (3.6) and does not depend on `@vercel/node` (3.8).
- A GET returns `Response.json({ ok: true })`, which is status 200 with the body `{"ok":true}` and the `Content-Type: application/json` header set by the platform's `Response.json` (Requirements 3.1, 3.2). The handler ignores the query string, so a GET with a query string answers the same 200 (3.3).
- Any method other than GET returns 405 with the `Allow: GET` header, decided in the handler's own code (Requirements 3.4, 3.9, decision D2). A 405 body is empty.
- The design chose the default-export `fetch` form over the named `export function GET(...)` form that Vercel also supports. Reason: the named-export form lets the platform answer other methods, which would move the 405 decision out of the handler and break Requirements 3.9 and 3.10. The single `fetch` handler receives every method and decides the 405 itself, so the Vercel_Config needs no method rule (3.10).

Caution on method normalisation: `new Request(url, { method })` upper-cases the six common tokens (`delete`, `get`, `head`, `options`, `post`, `put`) in any mix of case, leaves other tokens as written, and throws a `TypeError` for the forbidden tokens `CONNECT`, `TRACE` and `TRACK` in any case. So a request built with `"get"` or `"Get"` arrives as `GET` and gets 200, and a request built with `"patch"` arrives as `patch` and gets 405. The handler's `!== "GET"` check is correct for every method the platform can deliver, because the platform delivers the method already normalised. The property test for 3.4 generates method tokens and drops any token that is `GET`, `CONNECT`, `TRACE` or `TRACK` when upper-cased, so every generated token is constructible and reaches the handler as a non-GET (see the Health test).

HEAD gets 405. Requirement 3.4 covers any method other than GET, and the requirements make no exception for HEAD. `new Request(url, { method: "HEAD" })` is valid with no body, and `new Response(null, { status: 405 })` is valid, so the handler and the test treat HEAD like any other non-GET method.

### Vercel config (`apps/web/vercel.json`)

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "vite",
  "installCommand": "cd ../.. && npm ci",
  "functions": {
    "api/**/*.ts": {
      "installCommand": "cd ../.. && npm ci"
    }
  },
  "rewrites": [
    { "source": "/((?!api/).*)", "destination": "/index.html" }
  ]
}
```

Notes:

- `framework: "vite"` sets the Framework Preset for every deployment and overrides the preset in the dashboard ([vercel.json `framework`, vercel.com](https://vercel.com/docs/project-configuration/vercel-json#framework)). The Vercel_Project was created with the repo root as its Root Directory, so its preset may still be "Other". "Other" serves `public` if it exists, or else the project root, so it would not serve `dist/` ([Configuring a Build, Output Directory, vercel.com](https://vercel.com/docs/builds/configure-a-build#output-directory)). The design therefore does not rely on detection.
- No `buildCommand` and no `outputDirectory` are set, because the Vite preset already gives the right values. In Vercel's framework list the Vite preset has the build command `vite build` (its placeholder reads "`npm run build` or `vite build`") and the output directory `dist` ([Vercel `frameworks.ts`, github.com/vercel/vercel](https://github.com/vercel/vercel/blob/main/packages/frameworks/src/frameworks.ts)). The Web_App's `build` script is `vite build`, so either command gives the same `dist/`. These preset values apply only while the Build Command and Output Directory override toggles in the dashboard are off. The Preview_Deployment checks confirm this (see Testing Strategy).
- `installCommand: "cd ../.. && npm ci"` replaces Vercel's default install. For a project with a `package-lock.json`, Vercel's default install is `npm install` ([Vercel package managers, vercel.com](https://vercel.com/docs/package-managers)). `npm install` rewrites an out-of-date lockfile instead of failing, so without this field Requirement 4.6 would not hold. `npm ci` fails when `package-lock.json` and a `package.json` disagree. The install runs in the Root Directory (`apps/web`), so `cd ../..` moves to the repo root, where `npm ci` uses the Root_Lockfile and the workspaces (Requirement 4.5). This works because the build can read files outside the Root Directory (P3) ([Configuring a Build, Root Directory, vercel.com](https://vercel.com/docs/builds/configure-a-build#root-directory)).
- The `functions` entry sets the same install for the Health_Function. Vercel's build docs say Node functions in `api/` use their own install command, separate from the top-level `installCommand`, and that `functions[glob].installCommand` replaces it ([Configuring a Build, Custom Install Command for your API, vercel.com](https://vercel.com/docs/builds/configure-a-build#custom-install-command-for-your-api)). The `@vercel/node` builder source agrees: with no function-level command it runs `npm install --no-audit`, and Vercel's builder detection lists API builders before the frontend builder ([`packages/node/src/build.ts`](https://github.com/vercel/vercel/blob/main/packages/node/src/build.ts), [`packages/fs-detectors/src/detect-builders.ts`](https://github.com/vercel/vercel/blob/main/packages/fs-detectors/src/detect-builders.ts), github.com/vercel/vercel). If that `npm install` ran first, it could rewrite a stale lockfile and the later `npm ci` would pass, which breaks Requirement 4.6. With both installs set to `npm ci`, a stale lockfile fails whichever runs first. The function install runs in the Root Directory too, so `cd ../..` reaches the repo root. The cost is that `npm ci` runs twice per build.
- `cd ../.. && npm ci` uses `sh` syntax. That is fine here: the command runs only on Vercel's Linux build, and Requirement 6.10 covers the Web_App scripts and the Root_Scripts, not the Vercel_Config.
- One rewrite: the SPA fallback. Its `source` uses path-to-regexp, where a negative lookahead must sit inside a group, so `/((?!api/).*)` matches every path except those starting with `api/` ([Vercel vercel.json rewrites, vercel.com](https://vercel.com/docs/project-configuration/vercel-json)). This sends app paths to `index.html` (Requirement 4.4) and leaves `/api/*` to functions or the default 404 (4.1, 4.2).
- No rule matches on the request method (Requirement 3.10). `framework`, `installCommand` and `functions[...].installCommand` set build steps only, and none of them looks at a request. The `functions` entry adds no function, so the Web_App still has exactly one (Requirement 10.2).
- No secret and no environment variable is used (Requirements 4.8, 8.5). The build runs on Node 22 as set by P4 (4.7).

### Vite config (`apps/web/vite.config.ts`)

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  preview: { port: 4173, strictPort: true },
});
```

`vite build` writes the single-page app to `apps/web/dist/` (Requirement 6.5). `dist/` holds `index.html` and the hashed asset bundle; test files and `api/` files are not part of the Vite graph, so they never reach `dist/` (6.7). The trial build produced `dist/index.html` and `dist/assets/index-*.js` only. The React plugin is version 6, the first that supports Vite 8.

### Playwright config (`apps/web/playwright.config.ts`)

```ts
import { defineConfig, devices } from "@playwright/test";

const url = "http://localhost:4173";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  use: { baseURL: url },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run preview",
    url,
    reuseExistingServer: !process.env.CI,
  },
});
```

Notes:

- `testDir: "e2e"` with the default `.spec.ts` match keeps the E2E_Test apart from the Vitest `.test.ts` files, so Vitest never runs it and Playwright never runs the Health_Test.
- `webServer.command` is `npm run preview`, which serves the built app on the fixed port; Playwright waits for `url` before the test and stops the server after ([Playwright webServer docs, playwright.dev](https://playwright.dev/docs/test-webserver)). So the E2E_Run serves the built Web_App, runs the test in Chromium, then exits (Requirement 7.3). `reuseExistingServer: !process.env.CI` reuses a local dev server but never in CI. `forbidOnly` in CI stops a stray `test.only` from passing silently.
- One browser project, Chromium (Requirement 7.3, decision D1).

### E2E test (`apps/web/e2e/home.spec.ts`)

```ts
import { expect, test } from "@playwright/test";

test("the home page shows Lich", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Lich", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Lich");
});
```

Exactly one E2E_Test (Requirement 7.2). It opens `/` and passes only when the page shows "Lich" (7.1). A failed assertion prints the test name and exits non-zero (7.4); a pass exits 0 (7.5). The trial ran this green against the built app, and when the heading text was changed to a wrong value the run printed the failing test and exited non-zero.

### Health test (`apps/web/test/health.test.ts`)

```ts
import fc from "fast-check";
import { expect, test } from "vitest";
import health from "../api/health.js";

const base = "https://lich.test/api/health";

// new Request() upper-cases "get" to GET and throws on CONNECT, TRACE and TRACK in any case.
const excluded = new Set(["GET", "CONNECT", "TRACE", "TRACK"]);
const nonGetMethod = fc
  .stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,11}$/)
  .filter((m) => !excluded.has(m.toUpperCase()));

test("Feature: web-shell, Property 1: GET with any query string answers 200 { ok: true }", () => {
  fc.assert(
    fc.property(fc.webQueryParameters(), (query) => {
      const response = health.fetch(new Request(`${base}?${query}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
    }),
    { numRuns: 100 },
  );
});

test("Feature: web-shell, Property 2: any non-GET method answers 405 with Allow: GET", () => {
  fc.assert(
    fc.property(nonGetMethod, (method) => {
      const response = health.fetch(new Request(base, { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET");
    }),
    { numRuns: 100 },
  );
});

test("a plain GET answers 200 with the JSON body { ok: true }", async () => {
  const response = health.fetch(new Request(base));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
```

Notes:

- The Health_Test calls the handler directly with a `new Request(...)` and checks the returned `Response` (Requirement 7.6). It needs no network and no Vercel account, because the handler is a plain function (7.8). The trial ran it under Vitest in ~200 ms with no network.
- Property 1 generates a query string with `fc.webQueryParameters()` and covers Requirement 3.3. The plain example checks the JSON body for 3.1. Both assert the `application/json` header for 3.2.
- Property 2 generates method tokens and covers Requirements 3.4 and 7.7. `fc.stringMatching` builds strings that match a regular expression and is part of fast-check 4 (checked on 4.11.0). The pattern yields 1 to 12 characters: a letter, then letters, digits or `-`. Letters, digits and `-` are all `tchar` characters in the HTTP `token` rule, so every value is a valid method token. The filter drops any token that is `GET`, `CONNECT`, `TRACE` or `TRACK` when upper-cased. That removes every spelling of GET, which `new Request()` would turn into `GET`, and every spelling of the forbidden tokens, which it would reject (see the caution under the Health function). Every other token, including `HEAD`, `head`, `OPTIONS` and `patch`, reaches the handler as a non-GET and must get 405.
- A trial run of this generator on Node 24.21 with fast-check 4.11.0 made 10,000 requests. None reached the handler as `GET` and none threw. Node may print an `UNDICI-FETCH-patch` warning when the generator yields lower-case `patch`. The warning does not fail the test.
- The import path ends in `.js` because the Node project resolves with `nodenext`, which wants the compiled specifier; Vitest resolves it to the `.ts` source. This matches the `packages/core` test convention.
- fast-check runs 100 iterations per property (Requirement for property tests). Each test is tagged with the feature name and property number.

### Root scripts (`package.json`)

The root gains one script:

```json
"test:e2e": "npm run test:e2e --workspace @lich/web"
```

`npm test` stays `vitest run`, so it runs the Health_Test and every other workspace test in one pass and leaves the E2E_Test out (Requirements 6.8, 6.9, decision D1). `npm run typecheck`, `npm run lint` and `npm run build` are unchanged in the root; they now cover the Web_App because of the new tsconfig references, the `.tsx` lint glob and the per-workspace build.

### Lint config (`eslint.config.js`)

Three edits to the existing flat config:

1. Add `tsx` to the TypeScript file glob, so `.tsx` files are linted with the recommended typescript-eslint rules (Requirement 6.3):

```js
files: ["**/*.{js,mjs,cjs,ts,mts,cts,tsx}"],
```

2. Add the Playwright output and `.vercel` folders to the existing `globalIgnores`, so the Lint skips them (Requirements 9.3):

```js
globalIgnores([
  "**/dist/",
  "**/coverage/",
  "**/*.tsbuildinfo",
  "**/test-results/",
  "**/playwright-report/",
  "**/blob-report/",
  "**/playwright/.cache/",
  "**/.vercel/",
]),
```

3. Add a block, placed straight after the main TypeScript block, that lints `apps/web/src/` with the browser project:

```js
{
  files: ["apps/web/src/**/*.{ts,tsx}"],
  languageOptions: {
    parserOptions: {
      projectService: false,
      project: "./apps/web/tsconfig.src.json",
    },
  },
},
```

No React lint plugin is added (Requirement 6.3 note). A rule set to error prints the file, line and rule and exits non-zero (6.4). The trial confirmed `.tsx` linting caught an unused variable and that the ignore list kept the Playwright output and `.vercel` out of the lint.

Why the third block. The type-aware rules must see `src/` with the DOM types and without the Node types, as the Typecheck does (Requirements 6.3, 6.12). `projectService` asks the TypeScript server which config owns a file, and it starts from the nearest `tsconfig.json`. For a `src/` file that is `apps/web/tsconfig.json`, which neither includes nor references `src/`. A second trial during this review (typescript-eslint 8.74.0, ESLint 10.15.0, TypeScript 6.0.3, outside the repo, then deleted) settled what happens next:

- With `projectService` alone and the root solution `tsconfig.json` referencing `tsconfig.src.json`, the server went on to the root config and found `tsconfig.src.json` through that reference. A `process.env` read in `src/` failed lint with `no-unsafe-member-access`, which shows the browser project was used. So `projectService` does not find `tsconfig.src.json` by itself. It finds it only through the root reference.
- With the root reference removed, every `src/` file failed with "was not found by the project service".
- With the block above, `src/` used `tsconfig.src.json` whether or not the root reference was there, the `process.env` read failed the same way, and a clean tree passed.

The design picks the explicit block because it pins `src/` to `tsconfig.src.json` in one visible place and does not depend on how the TypeScript server searches past the nearest config. The block must set `projectService: false`. Flat config merges `parserOptions`, so the `projectService: true` from the main block would otherwise stay on, and typescript-eslint reports an error when `project` and `projectService` are both enabled ([typescript-eslint parser docs, `project` with `projectService`](https://typescript-eslint.io/packages/parser/#project)). The block inherits `tsconfigRootDir` from the main block, so the `project` path is relative to the repo root. All other files keep `projectService`: `api/`, `test/`, `e2e/` and the config files resolve to `apps/web/tsconfig.json`. typescript-eslint recommends `projectService` over `project` in general, because `project` can give lint different types from the editor ([typescript-eslint typed linting troubleshooting](https://typescript-eslint.io/troubleshooting/typed-linting/#can-i-customize-the-tsconfig-used-for-the-project)). Here both give the same config: the editor reaches `tsconfig.src.json` through the root reference, as the first trial case showed.

The mapping lives only in `eslint.config.js`. `apps/web/tsconfig.json`, which Vercel reads to compile the Health_Function, gains no reference to `tsconfig.src.json` and does not include `src/`. Vercel does not support project references in that file.

### Git ignore (`.gitignore`)

Add the folders the web tools write:

```
test-results/
playwright-report/
blob-report/
**/playwright/.cache/
.vercel
```

These ignore the Playwright test output and report folders (Requirement 9.1) and the local `.vercel` folder (9.2). The cache rule needs the `**/` prefix because Git anchors a pattern with a slash in the middle to the repo root, so `playwright/.cache/` alone would not match `apps/web/playwright/.cache/`. Every `repo-skeleton` rule stays, including the tracked `.kiro/` folder and the ignored `.env` files (9.4). `.gitattributes` and `.editorconfig` do not change.

### CI workflow (`.github/workflows/ci.yml`)

The steps gain two entries at the end, after `npm run build`:

```yaml
      - run: npm run build
      - run: npx playwright install --with-deps chromium
      - run: npm run test:e2e
```

Notes:

- The step order becomes `npm ci`, typecheck, lint, test, build, Chromium install, E2E_Run, which is the order Requirement 8.1 sets (decision D1). A failed step stops the job (8.2).
- `npx playwright install --with-deps chromium` downloads only the Chromium browser and its system libraries, the install the Playwright docs recommend for CI ([Playwright CI docs, playwright.dev](https://playwright.dev/docs/ci)). It runs after `npm ci` so the Playwright package is present.
- The matrix, triggers, read-only `contents` permission, npm cache and per-ref cancel rule from `repo-skeleton` stay, so every step runs on Node 22 and Node 24 (Requirements 8.3, 8.4). Playwright 1.65 supports both. No secret and no Vercel token is used (8.5).

## Data Models

The Web_App has no stored data model. Its two structured interfaces are:

- The Health_Function handler: a default-export object `{ fetch(request: Request): Response }`. The response is either `200` with `{ "ok": true }` and `Content-Type: application/json`, or `405` with an `Allow: GET` header and an empty body.
- The Vercel_Config: a `vercel.json` object with `framework: "vite"`, a top-level `installCommand`, one `functions` entry for `api/**/*.ts` that sets only `installCommand`, and one `rewrites` entry, `{ source, destination }`.

The workspace shape follows the `repo-skeleton` template, with the one change that an app that serves a browser and Node in one place carries two tsconfig projects instead of one, and a Vite build instead of `tsc` (decision D3): an app has no importers, so it emits no type declarations, which is why the skeleton's "every workspace compiles with `tsc` and writes declarations" reads as covering the `packages/*` libraries only.

## Correctness Properties

*A property is a characteristic or behaviour that should hold true across all valid executions of a system, essentially a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These tests fit this spec only in one narrow place: the Health_Function is a pure function whose output varies with its input (the request method and the query string). Everything else in the spec is fixed configuration, a command exit code, or Vercel platform behaviour, which the prework classified as SMOKE, EXAMPLE or INTEGRATION. So this section states two properties, both for the Health_Function, and the Testing Strategy covers the rest with command checks, example tests and by-hand platform checks.

### Property 1: A GET answers 200 with the ok body, whatever the query string

For any query string, a GET request to `/api/health` carrying that query string produces a response with status 200, the JSON body `{ "ok": true }` and the `Content-Type: application/json` header.

**Validates: Requirements 3.1, 3.2, 3.3, 7.6**

### Property 2: Any non-GET method answers 405 with an Allow header of GET

For any HTTP method that is not GET (after case normalisation) and that the platform can deliver, a request to `/api/health` with that method produces a response with status 405 and an `Allow` header whose value is `GET`.

**Validates: Requirements 3.4, 7.7**

## Error Handling

Each command must exit non-zero with a clear message so CI stops at the first failure:

- Typecheck: a type error in any web file, including a Node API used in `src/` or a DOM global used in `api/`, prints `path:line:col - error TSxxxx` and `tsc` exits non-zero (Requirements 6.2, 6.14, 6.15). Confirmed in the trial for all three cases.
- Lint: a rule violation in a `.ts` or `.tsx` file prints the file, line and rule and ESLint exits non-zero (6.4).
- Build: a Vite build failure prints the error and exits non-zero (6.6).
- Test: a failing Health_Test, including a failing property with its shrunk counterexample from fast-check, prints the test name and Vitest exits non-zero.
- E2E_Run: a failing E2E_Test prints the test name and Playwright exits non-zero (7.4). Confirmed in the trial.
- Vercel build: an out-of-date Root_Lockfile fails `npm ci` before the build (4.6). Both installs, the top-level one and the Health_Function's, are `npm ci`, so the failure does not depend on which runs first.
- Lint on `src/`: if the block that points `src/` at `tsconfig.src.json` is missing and the root reference is gone, every `src/` file fails with "was not found by the project service" and ESLint exits non-zero.

A clean tree makes every command exit 0 (Requirements 7.5, 11.5), which the trial confirmed for typecheck, lint, test, build and the E2E_Run.

## Testing Strategy

### Property-based tests (fast-check)

The two correctness properties are each implemented by a single fast-check property inside the Health_Test, at 100 runs each, tagged `Feature: web-shell, Property N: ...`. fast-check is the tool `tech.md` names; the design does not hand-roll property testing. Property 1 uses `fc.webQueryParameters()` to explore query strings. Property 2 generates method tokens with `fc.stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,11}$/)` and drops any token that is `GET`, `CONNECT`, `TRACE` or `TRACK` when upper-cased, so every generated case reaches the handler as a real non-GET, HEAD included.

### Example and command tests

- Health_Test: one plain-GET example checks the exact JSON body for Requirement 3.1 alongside the two properties.
- E2E_Test: one Playwright test covers Requirement 2.1 end to end and is the browser check Requirement 7 asks for. The team prefers this end-to-end check over many small unit tests of the page.
- Command checks on a clean checkout: run the four root scripts plus `test:e2e` and read the exit codes (Requirements 6.1 to 6.9, 11.5). Inject one error of each kind (a type error in `src/`, a Node API in `src/`, a DOM global in `api/`, a lint break in a `.tsx` file, a broken Health_Test, a wrong page text) and confirm each exits non-zero with a located message. The trial ran each of these.
- Type-environment checks: the two injected typecheck errors above are the checks for Requirements 6.12 to 6.15.
- **Step L1: Lint uses the browser project for `src/`.** The tasks must include this step. Run `npm run lint` on a clean tree. `src/main.tsx` uses the DOM API `document.getElementById`, and it must pass under the type-aware rules from `recommendedTypeChecked`, such as `@typescript-eslint/no-unsafe-call` and `@typescript-eslint/no-unsafe-assignment`. Those rules would fail it if `document` had no type. The Lint output must contain no "was not found by the project service" message. Then add `export const v: string = process.env.X ?? "";` to a `.tsx` file in `src/` and run `npm run lint` again. It must exit non-zero with `@typescript-eslint/no-unsafe-member-access` on that line, which shows that `src/` was linted without the Node types. Remove the line afterwards. This checks Requirements 6.3 and 6.12 for the Lint.

### Integration and by-hand checks

- Vercel routing and build (Requirement 4) and the done check (Requirement 11) are verified against the Preview_Deployment on the Web_PR: open `/` and see "Lich", and GET `/api/health` and see `200 { "ok": true }`. The results, with the preview URL, go in the Web_PR description (11.2, 11.3, 11.4).
- Vercel build settings, checked on the same Preview_Deployment. In the dashboard's Build and Deployment settings, the Build Command and Output Directory override toggles are off, so the Vite preset's `vite build` and `dist` apply. The build log shows the Framework Preset as Vite, shows ``Running "install" command: `cd ../.. && npm ci` `` once for the app and once for the function, shows no plain `npm install`, and shows `vite build` writing `dist/`.
- Vercel compiles the Health_Function. Vercel compiles `api/health.ts` with `apps/web/tsconfig.json`, which extends `tsconfig.base.json` with `module: nodenext`, `verbatimModuleSyntax` and `customConditions`. The trial could not test Vercel's compiler, so this is a by-hand check: the build log shows the function compiled with no TypeScript error, and GET `/api/health` on the Preview_Deployment answers 200. If it fails, the fix goes in a follow-up through the spec process. It is not fixed by changing `tsconfig.base.json`.
- CI (Requirement 8) is verified by the Web_PR's own CI run and by reading `ci.yml` for the step order, matrix, permissions, cache and absence of secrets.
- Cross-platform (Requirements 5.4, 6.10, 11.5, 11.6): run `npm ci` then the root scripts and `npm run dev` by hand on Windows and macOS with Node 22.12 or later, and record the results in the Web_PR, because CI runs on Ubuntu only (`repo-skeleton` decision D2). The design was exercised on Windows with Node 24.21 during the trial.

### Why no property tests elsewhere

The page render, the Vercel routing, the build, CI and the git rules have no "for all inputs X, property P(X)" statement worth 100 iterations: they are a fixed page, platform behaviour, or configuration facts. Testing them with a generator would add cost and no coverage. The scanner, soul-spec and checker specs, which carry real input-varying logic, are where property tests grow.
