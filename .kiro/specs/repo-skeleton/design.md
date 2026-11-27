# Design Document

## Overview

This design sets up the Lich monorepo so that every later spec adds a workspace and gets typecheck, lint, test, build and CI with no extra set-up. It adds no product code.

The skeleton is a set of root configuration files, one placeholder workspace (`packages/core`) and a CI workflow. The four root scripts drive the whole repo:

- `typecheck`: `tsc` in no-emit mode over every workspace and the root TypeScript files.
- `lint`: ESLint flat config over every JavaScript and TypeScript file.
- `test`: one Vitest run across every workspace.
- `build`: `tsc` per workspace, writing `dist/` folders.

All four run on Windows and macOS with the same result, because every command is a Node tool installed by npm and no command uses shell-specific syntax.

### Tool versions

The design was prototyped against these versions (checked on the npm registry on the day of writing) and all four scripts passed. The caret and tilde ranges below are what the Root_Manifest declares.

| Tool | Range | Prototyped | Reason for the range |
| --- | --- | --- | --- |
| TypeScript | `~6.0.3` | 6.0.3 | Pin the minor. typescript-eslint supports TypeScript `>=4.8.4 <6.1.0`, so TypeScript 7 and even 6.1 would break linting. The tilde allows patch updates only. |
| ESLint | `^10.0.0` | 10.15.0 | Flat config only, which is the single format in ESLint 10. |
| typescript-eslint | `^8.74.0` | 8.74.0 | Supports ESLint `^8.57 || ^9 || ^10` and TypeScript up to `<6.1.0`. |
| `@eslint/js` | `^10.0.0` | 10.0.1 | Tracks ESLint 10. |
| Vitest | `^5.1.2` | 5.1.2 | Needs Node `^22.12 || ^24`, which sets the D1 floor of 22.12. Run mode exits after one pass. |
| `@types/node` | `^22.20.7` | 22.20.7 | Node 22 types, the Supported_Node minimum (D1). Works on Node 24 at runtime. |

Note on TypeScript 7: the native port (TypeScript 7) is the current `latest` tag on npm, but typescript-eslint does not yet support it. Pinning TypeScript to `~6.0.x` keeps typecheck and lint consistent. The team has confirmed the `~6.0.3` range. A later spec can move to TypeScript 7 once typescript-eslint widens its range. Requirement 1.7 limits the root dev tools to the Allowed_Tools, so this spec adds no plugin to bridge that gap.

Note on `@types/node` 22 vs the tsconfig `lib`: Node 22 is the floor, so the types match the floor. The code targets `es2024`, which every supported Node runs.

## Architecture

### File tree the skeleton adds

```
lich/
├─ package.json              Root_Manifest: workspaces and the four scripts
├─ package-lock.json         committed lockfile for npm ci
├─ .nvmrc                    22
├─ tsconfig.base.json        Base_TSConfig: strict, NodeNext, shared compiler options
├─ tsconfig.json             root solution config: project references, typecheck entry
├─ tsconfig.root-files.json  config for root TypeScript files (vitest.config.ts)
├─ eslint.config.js          Lint_Config: flat config, typescript-eslint
├─ vitest.config.ts          Test_Config: one run over every workspace
├─ .gitignore
├─ .gitattributes
├─ .editorconfig
├─ README.md
├─ .github/
│  └─ workflows/
│     └─ ci.yml              CI_Workflow
└─ packages/
   └─ core/                  Core_Workspace, @lich/core
      ├─ package.json
      ├─ tsconfig.json       extends ../../tsconfig.base.json, no-emit, for typecheck
      ├─ tsconfig.build.json extends the base, emits to dist/
      ├─ src/
      │  └─ index.ts         valid ES module, no exports
      └─ test/
         └─ index.test.ts    the one core test
```

The existing `LICENSE` and `.kiro/` stay as they are. The `apps/` and `actions/` folders are named in the workspace patterns but hold no workspace yet; npm accepts a pattern that matches nothing.

### How the four scripts fit together

```mermaid
flowchart TD
  root["Root_Manifest scripts"]
  root --> tc["typecheck: tsc -b tsconfig.json --noEmit style"]
  root --> lint["lint: eslint ."]
  root --> test["test: vitest run"]
  root --> build["build: npm run build --workspaces"]

  tc --> base["tsconfig.base.json"]
  build --> base
  lint --> base
  test --> base

  base --> core["packages/core"]
  test --> vc["vitest.config.ts resolves @lich/source"]
  vc --> core
```

### Module system decision

Every `package.json`, including the root, sets `"type": "module"`. Every `tsconfig` sets `"module": "nodenext"` and `"moduleResolution": "nodenext"` in the Base_TSConfig. So:

- A `.ts` file is an ES module.
- A `.mts` file is always an ES module and compiles to `.mjs`.
- A `.cts` file is always CommonJS and compiles to `.cjs`.
- A plain `.cjs` file is CommonJS at runtime with no compile step.

This is the modern default for a Node library and matches `tech.md` (TypeScript everywhere, Node 22+). NodeNext makes the module kind of each file explicit from its extension, which removes the guesswork that plain `commonjs` or `esnext` settings leave.

#### Why NodeNext matters for the recorder

The recorder (a later spec) needs a CommonJS `require` hook next to an ESM loader hook, because it must wrap a dead package's exports whether the user's project loads it through `require` or through `import`. Under NodeNext, an ES-module package can still ship a CommonJS file. The recorder package will keep its `require` hook as a `.cts` source that compiles to a `.cjs` file, and its loader hook as a normal `.ts` (ESM) file. Both sit in the same `"type": "module"` package.

The prototype proved this. A probe package with `"type": "module"` held a `src/hook.cts` source. `tsc` compiled it to `dist/hook.cjs` with a `dist/hook.d.cts` declaration. The `.cjs` file loaded both with `require()` and with a dynamic `import()`, and its `__filename` and `module.require` were present, which confirms it ran as CommonJS. The package pointed at the compiled file through a `./hook` export subpath.

#### Chosen approach for `.cts` and `.cjs`

Pick `.cts` source over a hand-written `.cjs` file for any CommonJS code the skeleton or a later package needs. Reasons:

- One toolchain. `tsc` type-checks the `.cts` file like any other source and emits the `.cjs` plus a `.d.cts` declaration. A hand-written `.cjs` file would need `allowJs` and `checkJs` to be type-checked, which widens the compiler's input and is more to configure.
- No `allowJs`. The skeleton leaves `allowJs` off, so the build input stays "TypeScript source only". That keeps the build output stable and the `dist/` free of surprises.
- ESLint handles both. The flat config lints `.cts` with type-aware rules, and lints any plain `.cjs` file (for example a config file a tool reads) with CommonJS globals and `sourceType: "commonjs"`.

So the rule is: write CommonJS as `.cts` and let `tsc` emit the `.cjs`. A `.cts` file imports with `import x = require("x")` and exports with `export =`, because `verbatimModuleSyntax` rejects ESM syntax in CommonJS files (see the Base_TSConfig). A plain `.cjs` file is allowed only for config files that a tool must read as CommonJS, and the lint config has a block for those.

#### ESLint handling of `.cjs`

The flat config has four layers (full config in Components and Interfaces):

1. A base layer over `**/*.{js,mjs,cjs,ts,mts,cts}` with the typescript-eslint type-checked rules.
2. A layer over `**/*.{js,mjs,cjs}` that turns the type-checked rules off (plain JavaScript has no type information) and adds Node globals.
3. A layer over `**/*.cjs` that sets `sourceType: "commonjs"` and adds the `__dirname` and `__filename` globals.
4. A layer over `**/*.cts` that lets `no-require-imports` accept `import x = require("x")`, the import form `verbatimModuleSyntax` requires in `.cts` files.

The prototype confirmed that a `.cjs` file resolves to `sourceType: "commonjs"` with `__dirname` and `__filename` defined and `no-undef` satisfied, while a `.cts` file keeps type-aware rules such as `no-floating-promises`.

#### How `tsc` includes `.cts`

The per-workspace `tsconfig.build.json` includes `src`, so any `.cts` under `src` is compiled with no extra setting. `allowJs` stays off. The prototype's `tsc -b` wrote `hook.cjs`, `hook.cjs.map`, `hook.d.cts` and `hook.d.cts.map` into `dist/` with no special configuration.

#### Proving `.cjs` support without breaking Requirement 2

Requirement 2.7 forbids product code and Requirement 2.4 fixes the core workspace at exactly one test. So the skeleton does not add a `.cts` file to `packages/core`. The `.cts` and `.cjs` handling is proven in two ways that add nothing to the committed skeleton:

- A throwaway probe workspace during design (not committed) showed the full `.cts` to `.cjs` round trip through build, require and import. This design records the result. That probe ran without `verbatimModuleSyntax`; a later scratch experiment, described under the Base_TSConfig, covers that setting.
- The PR adds a one-line manual check to the PR description: a reviewer may create a scratch `.cts` file under `packages/core/src` that uses `import x = require("x")` and `export =`, run `npm run build`, see `dist/*.cjs` appear, then delete it before merge. This is a check, not committed code.

If a later reviewer wants a standing test, the recorder spec (the first spec that actually needs a `.cjs` file) will own it, because that spec adds the real `require` hook and can test it as product behaviour.

## Components and Interfaces

### Root_Manifest (`package.json`)

```json
{
  "name": "lich",
  "private": true,
  "type": "module",
  "workspaces": ["packages/*", "apps/*", "actions/*"],
  "engines": { "node": ">=22.12" },
  "scripts": {
    "typecheck": "tsc -b tsconfig.json",
    "lint": "eslint .",
    "test": "vitest run",
    "build": "npm run build --workspaces --if-present"
  },
  "devDependencies": {
    "@eslint/js": "^10.0.0",
    "@types/node": "^22.20.7",
    "eslint": "^10.0.0",
    "typescript": "~6.0.3",
    "typescript-eslint": "^8.74.0",
    "vitest": "^5.1.2"
  }
}
```

Notes:

- `"private": true` (1.1). Workspaces in the order `packages/*`, `apps/*`, `actions/*` (1.2). The four scripts (1.3). `engines.node` is `>=22.12`, the D1 minimum (1.4). The floor is 22.12 and not 22.0 because Vitest 5 needs Node 22.12 or newer.
- Only the Allowed_Tools are dev dependencies (1.7). No other tool.
- `typecheck` uses `tsc -b tsconfig.json`, the root solution config. That config references each workspace's no-emit typecheck config and the root files, so one command checks the whole repo and emits nothing but `.tsbuildinfo` (see the typecheck design below).
- `build` runs each workspace's own `build` script. `--if-present` lets a future workspace opt out, though every workspace is expected to build.
- Cross-platform: `tsc`, `eslint`, `vitest` and `npm run` are Node commands on the `PATH` from `node_modules/.bin`. No `rm`, `cp`, `export` or shell variable syntax (8.1, 8.2).

### `.nvmrc`

```
22
```

The Supported_Node minimum major version (1.5). `actions/setup-node` and `nvm` both read it. nvm resolves `22` to the latest 22.x release, which is newer than 22.12, so it meets the `engines.node` floor. CI does not read `.nvmrc`; it sets the Node version from its matrix.

### Base_TSConfig (`tsconfig.base.json`)

```json
{
  "compilerOptions": {
    "strict": true,
    "target": "es2024",
    "lib": ["es2024"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "customConditions": ["@lich/source"],
    "types": ["node"],
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  }
}
```

Notes:

- `strict: true` (3.1). TypeScript 6 defaults strict to true, but the skeleton sets it so a later TypeScript downgrade cannot silently drop it.
- `module` and `moduleResolution` are `nodenext` (module system decision).
- `types: ["node"]`. TypeScript 6 defaults `types` to an empty array, so the skeleton lists `node` to get Node globals. Only `@types/node` is pulled in.
- `customConditions: ["@lich/source"]` lets a workspace expose its TypeScript source to the rest of the repo through an export condition, so typecheck and Vitest read source, not built `dist/`. See the cross-package resolution note below.
- `verbatimModuleSyntax: true` makes `tsc` emit each import and export as written, and makes a type-only import say `import type`. It also fixes how `.cts` files must import and export. See "verbatimModuleSyntax and `.cts` files" below.
- `declaration` and `declarationMap` produce `.d.ts` for the build (5.2). `skipLibCheck` keeps typecheck fast and stable.
- No `rootDir` or `outDir` here. Those belong to the build config, because TypeScript 6 defaults `rootDir` to the config directory and the base config is not the emit root.

#### verbatimModuleSyntax and `.cts` files

The earlier prototype did not set `verbatimModuleSyntax`, so one small experiment checked it. A scratch package outside the repo had `"type": "module"`, this Base_TSConfig (TypeScript 6.0.3, `@types/node` 22) and three sources:

- `req.cts` with `import path = require("node:path")` and `export = function join(...)`. It compiled with no error to a `.cjs` file holding `const path = require("node:path")` and `module.exports = ...`.
- `types.cts` with `import type { ParsedPath } from "node:path"` plus `import fs = require("node:fs")` and `export = {...}`. It compiled with no error.
- `esm.cts` with `import path from "node:path"` and `export function join(...)`. `tsc` failed with exit 2: TS1286 ("ECMAScript imports and exports cannot be written in a CommonJS file under 'verbatimModuleSyntax'") on the import, and TS1287 on the `export` modifier.

An ESM `main.ts` imported the default from `./req.cjs`, compiled, and ran under Node with the expected output.

So `verbatimModuleSyntax` stays in the Base_TSConfig, with this rule for every `.cts` file:

- Import a value with `import x = require("x")`.
- Import a type with `import type { T } from "x"`.
- Export with `export = value`. ESM `export` statements and modifiers are not allowed.

The same experiment showed a lint conflict. The `@typescript-eslint/no-require-imports` rule in the recommended config also flags `import x = require("x")`. The Lint_Config therefore has a `.cts` block that sets the rule's `allowAsImport` option. With that block, `import x = require("x")` passes lint, and a bare `require()` call in a `.cts` file still fails with `no-require-imports`. See the Lint_Config below.

#### Cross-package resolution with the `@lich/source` condition

Each workspace's `package.json` exposes its source under a custom export condition so that other workspaces, typecheck and Vitest read `src/*.ts` directly, while a published build reads `dist`:

```json
"exports": {
  ".": {
    "@lich/source": "./src/index.ts",
    "types": "./dist/index.d.ts",
    "default": "./dist/index.js"
  }
}
```

The team has confirmed this condition. `tsconfig.base.json` sets `customConditions: ["@lich/source"]` so `tsc` follows the source entry. Vitest sets the same condition (see Test_Config). This means a workspace can import another workspace by name (for example `@lich/core`) with no build step first. The prototype confirmed `@lich/probe` importing `@lich/zeta` through this condition during typecheck and test, with no `dist/` present.

### Root solution config (`tsconfig.json`)

```json
{
  "files": [],
  "references": [
    { "path": "./tsconfig.root-files.json" },
    { "path": "./packages/core" }
  ]
}
```

And a small config for the root TypeScript files (`tsconfig.root-files.json`):

```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "composite": true
  },
  "include": ["vitest.config.ts"]
}
```

Notes:

- `tsc -b tsconfig.json` builds the reference graph: the root TypeScript files plus each workspace's typecheck config. This is how one command covers workspace source, workspace tests and the root TypeScript config files such as `vitest.config.ts` (3.3).
- `eslint.config.js` is not in `include`. `allowJs` is off, so `tsc` would never check it, and listing it did nothing. Lint does not need it there either: the Lint_Config's JavaScript layer applies `disableTypeChecked`, which sets `projectService: false` for `.js` files, so ESLint parses `eslint.config.js` with no TypeScript project. The scratch experiment confirmed this. With `eslint.config.js` outside every `tsconfig`, `eslint .` passed with no "not found by the project service" error, `--print-config` showed `projectService: false` for the file, and an unused variable added to it failed lint with `no-unused-vars`. So no `allowDefaultProject` setting is needed. The `// @ts-check` comment stays at the top of the file for editor hints only.
- The root files config has `noEmit: true`, so typechecking the root files writes no JavaScript, only `.tsbuildinfo`. That keeps source folders unchanged (3.6). The prototype's `git status --porcelain` was empty after typecheck.
- Each referenced config must have `composite: true` for `tsc -b` to accept it. The per-workspace typecheck config sets it.
- A type error in any referenced file prints `file:line:col - error TSxxxx` (for example `packages/core/src/index.ts:2:7 - error TS2322`) and exits non-zero (3.4). The prototype confirmed a non-zero exit code and a `file:line:col` message for an error in core source, in the core test and in `vitest.config.ts`. A clean tree exits 0 (3.5).

### Core_Workspace manifest (`packages/core/package.json`)

```json
{
  "name": "@lich/core",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": {
      "@lich/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "scripts": {
    "typecheck": "tsc -b tsconfig.json",
    "build": "tsc -b tsconfig.build.json"
  }
}
```

Notes:

- Name `@lich/core`, `"private": true` (2.1). No dependency on any other workspace (2.5). The root `build` calls this workspace's `build`.
- The workspace `typecheck` script exists so a developer can typecheck one workspace, but the root typecheck goes through the solution config.

### Core_Workspace typecheck config (`packages/core/tsconfig.json`)

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "composite": true
  },
  "include": ["src", "test"]
}
```

Extends the base (2.2, 3.2). Includes `src` and `test`, so typecheck covers tests (3.3). `noEmit` with `composite` lets it sit under the root solution build and emit only `.tsbuildinfo`.

### Core_Workspace build config (`packages/core/tsconfig.build.json`)

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "rootDir": "src",
    "outDir": "dist",
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "include": ["src"]
}
```

Notes:

- Includes `src` only, so test files never reach `dist/` (5.3).
- `rootDir: "src"` and `outDir: "dist"` put compiled files straight under `dist/` (5.2). The prototype wrote `dist/index.js` and `dist/index.d.ts`, no nested `dist/src/`.
- `tsBuildInfoFile` under `dist/` keeps the incremental state with the output, so `.gitignore` of `dist/` also ignores it, and a second build with no change reproduces the same `dist/` (5.6). The prototype hashed 16 output files and found zero differences on a second build.

### Core_Workspace source (`packages/core/src/index.ts`)

```ts
export {};
```

A valid ES module with no exports (2.3). The `export {}` makes it a module rather than a script.

### Core_Workspace test (`packages/core/test/index.test.ts`)

```ts
import { expect, test } from "vitest";
import * as core from "../src/index.js";

test("@lich/core is an ES module with no exports yet", () => {
  expect(Object.keys(core)).toEqual([]);
});
```

Exactly one test, and it passes (2.4). It imports the module namespace and asserts it has no keys, which also checks 2.3. The import path ends in `.js` because NodeNext requires the compiled specifier; Vitest resolves it to the `.ts` source through the `@lich/source` condition.

### Lint_Config (`eslint.config.js`)

```js
// @ts-check
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const nodeGlobals = {
  console: "readonly",
  process: "readonly",
  URL: "readonly",
};

export default defineConfig([
  globalIgnores(["**/dist/", "**/coverage/", "**/*.tsbuildinfo"]),
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts}"],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: nodeGlobals },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { __dirname: "readonly", __filename: "readonly" },
    },
  },
  {
    files: ["**/*.cts"],
    rules: {
      "@typescript-eslint/no-require-imports": ["error", { allowAsImport: true }],
    },
  },
]);
```

Notes:

- Flat config format (4.1). The typescript-eslint recommended type-checked config over every TypeScript file (4.2).
- The file is `eslint.config.js`, loaded as an ES module because the root `package.json` has `"type": "module"`.
- `projectService: true` turns on type-aware linting. Decision below.
- `globalIgnores` skips `dist/`, coverage and build info (4.4). ESLint ignores `node_modules` by default.
- The JavaScript layer turns type-aware rules off, because plain `.js`, `.mjs` and `.cjs` have no project types. `disableTypeChecked` also sets `projectService: false` for those files, so they need no `tsconfig`. The `.cjs` layer adds CommonJS source type and the two CommonJS globals (module system decision).
- The `.cts` layer sets `allowAsImport: true` on `no-require-imports`. Without it the recommended config rejects `import x = require("x")`, which is the only value import `verbatimModuleSyntax` allows in a `.cts` file. A bare `require()` call still fails the rule. The scratch experiment confirmed both results.
- A rule set to error makes ESLint print `file:line rule` and exit 1 (4.5); a clean tree exits 0 (4.6). The prototype confirmed both, including a real `no-require-imports` and `require-await` catch.
- `files: ["**/*.{js,mjs,cjs,ts,mts,cts}"]` plus the root location means every TypeScript and JavaScript file in the repo and the root config files are linted (4.3).

#### Type-aware vs plain linting decision

Use type-aware linting (`recommendedTypeChecked` with `projectService: true`). Reasons:

- The type-checked rules catch real bugs that plain rules miss, such as a floating promise or an unsafe `any`. Lich replays recorded calls and compares results, so promise and type mistakes matter.
- `projectService: true` is the current typescript-eslint way to find each file's `tsconfig` with no per-file wiring. It picks up new workspaces automatically, which Requirement 7 needs.
- Cost: type-aware linting is slower, but the repo is small and CI runs it once per job. The correctness gain is worth it.

The trade-off is that `projectService` must be able to find a `tsconfig` for every linted TypeScript file. The root TypeScript file (`vitest.config.ts`) is covered by `tsconfig.root-files.json`; each workspace is covered by its own `tsconfig.json`. JavaScript files such as `eslint.config.js` need no `tsconfig`, because the JavaScript layer turns `projectService` off for them. If a stray file sits outside every project, `projectService` reports it, which is a useful signal rather than a silent pass.

### Test_Config (`vitest.config.ts`)

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    resolve: {
      conditions: ["@lich/source", "module", "node", "development|production"],
    },
  },
  test: {
    include: ["{packages,apps,actions}/*/test/**/*.test.ts"],
  },
});
```

Notes:

- `include` globs over `packages/*`, `apps/*` and `actions/*`, so Vitest finds tests in every workspace (6.1) and runs them in one process (6.2). The root `test` script uses `vitest run`, which runs each test once and exits (6.3).
- A failing test prints its name and makes Vitest exit non-zero (6.4); all passing exits 0 (6.5). Vitest 5 `run` mode is single-pass by default.
- `ssr.resolve.conditions` includes `@lich/source` so Vitest reads each workspace's TypeScript source through the export condition. The three extra conditions (`module`, `node`, `development|production`) are Vite's server defaults, which must be repeated because setting `conditions` replaces the default list rather than extending it. The prototype confirmed that without them a cross-workspace import failed to resolve, and with them every test passed with no `dist/` present.
- fast-check works with no change to this config (6.6). fast-check is an ordinary import inside a test file; Vitest runs it like any other code. The prototype installed fast-check, added a property test with `numRuns: 100` and it passed. fast-check is not in the Allowed_Tools, so the skeleton does not add it; a later spec adds it as its own dev dependency, matching `tech.md`.

Note on the `projects` option: Vitest 5 offers a `projects` array for per-workspace config. The skeleton uses a single root config with `include` globs instead, because every workspace shares one setup and a single config is less to maintain. A later spec that needs a different environment for one workspace (for example jsdom for `apps/web`) can move to `projects` then. This is called out so the choice is deliberate.

### `.gitignore`

```
node_modules/
dist/
coverage/
*.tsbuildinfo
*.log

.env
.env.*
!.env.example
```

Ignores installed and built files, coverage and logs (10.1), and `.env` files (10.2). The `!.env.example` line comes after `.env.*` and re-includes `.env.example` files, the one exception to 10.2 (10.6). Git applies the last matching pattern, so the order matters. It does not ignore `.kiro/` or `package-lock.json`, so both stay tracked (10.3, 10.4). `git check-ignore` on any file under `.kiro/` reports it as not ignored (10.5).

### `.gitattributes`

```
* text=auto eol=lf
```

The exact line Requirement 8.3 names. It normalises line endings to LF in the repo, so a Windows clone and a macOS clone see the same bytes (8.5).

### `.editorconfig`

```ini
root = true

[*]
end_of_line = lf
insert_final_newline = true
charset = utf-8
indent_style = space
indent_size = 2
```

LF line endings for all files (8.4), plus a small set of shared editor defaults.

### README (`README.md`)

Outline, written in British English, plain short sentences, no em dashes (11.4):

1. One paragraph: what Lich is, taken from `product.md` (Lich gives dead npm packages a second life, with a proof that the project still behaves the same) (11.1).
2. Prerequisites: Node 22.12 or later, with a pointer to `.nvmrc` (11.6, D1).
3. Install: run `npm ci` (11.2).
4. The four scripts, one line each (11.3):
   - `npm run typecheck`: check the types of every workspace.
   - `npm run lint`: lint every file.
   - `npm test`: run every workspace's tests once.
   - `npm run build`: compile every workspace to `dist/`.
5. Layout: a short pointer to `.kiro/steering/structure.md`.
6. Licence: MIT, see `LICENSE` (11.5, the file is unchanged).

### CI_Workflow (`.github/workflows/ci.yml`)

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  check:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        node: [22, 24]
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ matrix.node }}
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm run lint
      - run: npm test
      - run: npm run build
```

Notes:

- Runs on pull requests and on pushes to `main` (9.1, 9.2).
- Steps in the exact order: `npm ci`, typecheck, lint, test, build (9.3). A failed step stops the job, because each `run` step fails the job on a non-zero exit (9.4).
- Matrix on Node 22 and 24 (9.5, D1). `fail-fast: false` so one Node version failing still shows the other's result.
- `runs-on: ubuntu-latest` only, matching D2 while the repo is private.
- `cache: npm` in `setup-node` caches the npm download cache, keyed on the lockfile by default (9.7).
- `permissions: contents: read` at the top, the only permission (9.8). No secrets are used anywhere (9.9).
- The `concurrency` group is one per ref: `github.ref` is `refs/heads/<branch>` for a push and `refs/pull/<n>/merge` for a pull request. With `cancel-in-progress: true`, a new run on a ref cancels the older run still in progress on that ref (9.10). Runs on different refs never cancel each other.
- Action major versions (`checkout@v5`, `setup-node@v5`) are pinned to a major tag. The build pins to the versions current at writing; a maintenance update can bump them.

Note on D2 and Requirement 12: while CI is Ubuntu only, the Windows and macOS results in Requirements 12.1 and 12.2 are produced by hand and written into the Skeleton_PR description (12.4). Windows and macOS CI must arrive no later than the `lich-cli` end-to-end tests.

## Data Models

The skeleton has no runtime data model. Its "data" is the set of configuration files above and their fixed fields. The one structured interface worth stating is the workspace shape that every later workspace copies:

```
packages/<name>/        (or apps/<name>/ or actions/<name>/)
├─ package.json         name "@lich/<name>", "private": true, "type": "module",
│                       exports with the @lich/source condition, a "build" script
├─ tsconfig.json        extends ../../tsconfig.base.json, noEmit + composite, includes src and test
├─ tsconfig.build.json  extends the base, composite, rootDir src, outDir dist
├─ src/                 ES module source (.ts, optionally .mts or .cts;
│                       .cts files use import x = require("x") and export =)
└─ test/                *.test.ts files
```

## Steps to add a workspace later

This is the exact procedure for Requirement 7. Following it makes a new workspace join lint, test and CI with no config change, and typecheck and build after one change to one root file.

1. Create the folder under `packages/`, `apps/` or `actions/`, for example `packages/scanner/`.
2. Add `packages/scanner/package.json` with `name` `@lich/scanner`, `"private": true`, `"type": "module"`, the `exports` block with the `@lich/source` condition, and a `"build": "tsc -b tsconfig.build.json"` script. Declare any internal dependency (for example `"@lich/core": "0.0.0"`) here.
3. Add `packages/scanner/tsconfig.json` extending `../../tsconfig.base.json` with `noEmit` and `composite`, including `src` and `test`.
4. Add `packages/scanner/tsconfig.build.json` extending the base with `composite`, `rootDir: "src"`, `outDir: "dist"`. If it depends on another workspace, add that workspace's build config to `references`.
5. Add `src/` and `test/` with at least one test.
6. Run `npm install` so npm links the new workspace into `node_modules`. (`npm ci` alone fails until the lockfile records the new workspace, so run `npm install` once and commit the updated `package-lock.json`.)
7. The single root file change: add `{ "path": "./packages/scanner" }` to the `references` array in the root `tsconfig.json`. This brings the new workspace into `npm run typecheck`. Its `build` is already picked up by `npm run build --workspaces`.

What needs no change:

- Lint: `eslint .` with `projectService` finds the new workspace's `tsconfig` on its own (7.1).
- Test: the `vitest.config.ts` globs already match `packages/*/test` (7.2).
- CI: `ci.yml` runs the four root scripts, which now include the new workspace, so the workflow file does not change (7.3).

So typecheck needs one line added to the root `tsconfig.json` (and build needs nothing), which satisfies Requirement 7.4's "at most one change to one root file". The prototype confirmed a second workspace with a `.cts` file and a dependency on a third workspace joined all four scripts this way.

## Error Handling

The skeleton's "errors" are command failures, and each must exit non-zero with a clear message so CI can stop:

- Typecheck: a type error prints `path:line:col - error TSxxxx: message` and `tsc` exits non-zero (3.4). Confirmed in the prototype for source, test and root config files.
- Lint: a rule violation prints the file, line and rule id and ESLint exits 1 (4.5). A config that cannot find a project for a file also fails loudly, which is the intended signal.
- Build: a compile error prints the `tsc` diagnostic and exits non-zero (5.4).
- Test: a failing test prints its name and the assertion diff and Vitest exits 1 (6.4).
- `npm ci`: an out-of-date or missing lockfile makes `npm ci` fail before any script runs (1.6). This is why adding a workspace uses `npm install` once to refresh the lockfile.
- CI: `fail-fast: false` keeps the Node 22 and Node 24 jobs independent, so one failing does not hide the other's result.

A clean tree makes every command exit 0 (3.5, 4.6, 5.5, 6.5), which the prototype confirmed for all four scripts.

## Correctness Properties

No correctness properties apply to this spec, and the team has agreed to that. The skeleton has no runtime logic that varies with input. See Testing Strategy for the reason and for the checks used instead.

## Testing Strategy

### Why property-based testing does not apply

Property-based testing fits pure functions with a large input space, such as parsers, serializers and algorithms. This spec adds none. Every acceptance criterion is one of: a fixed fact about a config file, a command exit code, or GitHub Actions behaviour. There is no "for all inputs X, property P(X) holds" statement worth testing, because the skeleton has no runtime logic that varies with input. The prework analysis classified every criterion as SMOKE, EXAMPLE or INTEGRATION, and none as PROPERTY. So the Correctness Properties section above states that none apply, and this design uses command-level checks instead.

A later spec that adds real logic (the scanner's Pulse, the soul-spec transform, the checker's replay) will add property-based tests with fast-check, which this skeleton already supports.

### Command-level checks (the main strategy)

The skeleton is verified by running its own four scripts on a clean checkout and reading the exit codes and output. These are the checks, grouped by requirement:

- Typecheck (3.3 to 3.6): run `npm run typecheck` on the clean tree and expect exit 0. Then, as a manual check in the PR, inject a type error into `packages/core/src/index.ts`, into `packages/core/test/index.test.ts` and into `vitest.config.ts` in turn, and confirm each makes typecheck exit non-zero with a `file:line:col - error TSxxxx` message. Run `git status --porcelain` after a clean typecheck and expect no output, proving source folders are unchanged.
- Lint (4.3 to 4.6): run `npm run lint` on the clean tree, expect exit 0. Run it again after `npm run build` and confirm it still passes and reports no `dist/` files, proving the ignore works. Inject a rule break and confirm a non-zero exit with the file, line and rule.
- Build (5.1 to 5.6): run `npm run build`, list every `dist/` folder and confirm `.js` and `.d.ts` files exist and no file comes from a test. Hash every `dist/` file, build again with no change and confirm the hashes match (idempotence).
- Test (6.1 to 6.6): run `npm test` and confirm the summary shows the one core test file and one passing test, then exits (2.4, 6.1 to 6.3). Temporarily break the core test and confirm a non-zero exit.
- Ignore rules (10.1 to 10.6): run `git check-ignore -v` on sample paths (`node_modules/x`, `packages/core/dist/index.js`, `a.log`, `.env`, `.env.local`, `apps/web/.env.production`) and expect them ignored, and on `package-lock.json`, `.env.example`, `apps/web/.env.example` and sample `.kiro/` paths and expect them not ignored (10.6 covers the two `.env.example` paths). For 10.5, pipe every tracked file under `.kiro/` through `git check-ignore --stdin` and expect no output.
- `.cts` rule: as part of the manual `.cts` check in the PR description, the scratch `.cts` file uses `import x = require("x")` and `export =`, and `npm run typecheck`, `npm run lint` and `npm run build` all pass with it in place. Deleted before merge.

### Config reads (SMOKE checks in review)

For the fixed-content criteria (1.1, 1.2, 1.4, 1.5, 1.7, 2.1, 2.5 to 2.7, 3.1, 3.2, 8.3, 8.4, 11.1 to 11.6), the reviewer reads the file in the diff. For 1.4 and 11.6, `engines.node` is `>=22.12` and the README names Node 22.12 or later. `git diff --exit-code origin/main -- LICENSE` confirms the licence is unchanged (11.5). The plain-writing checker runs on `README.md` and this design.

### Integration checks (CI and cross-platform)

- CI (9.1 to 9.10): the Skeleton_PR's own CI run is the check. The reviewer reads `ci.yml` for the step order, matrix, cache, permissions, absence of secrets and the per-ref `concurrency` group. For 9.10, push two commits to the Skeleton_PR branch in quick succession and confirm the Actions tab shows the first run as cancelled and the second run as the one that completes.
- Cross-platform (8.1, 8.2, 8.5, 12.1, 12.2): run `npm ci` then all four scripts on Windows and on macOS by hand, record the results in the PR (12.4). Review every script against the deny list (`rm`, `cp`, `export`, shell variable syntax).
- Adding a workspace (7.1 to 7.4): proven during design with a throwaway probe workspace that carried a `.cts` file and a cross-workspace dependency. A reviewer may repeat it from the steps above and then discard the probe.

### The one committed test

The skeleton commits exactly one test, the core test described above (2.4). It is an example test, not a property test. Everything else is a command-level or review check, which fits a skeleton that has no runtime logic to exercise.
