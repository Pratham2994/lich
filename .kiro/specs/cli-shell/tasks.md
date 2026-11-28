# Implementation Plan: cli-shell

## Overview

This plan adds the `lich-cli` shell in `packages/cli`. The first task sets up the package and its build. The next tasks write the shared modules, the eight stub commands and the commander program, in that order, so each step uses code from the one before. The last two tasks add the single end-to-end test file and then run the root scripts.

All code is TypeScript. There are no unit tests and no property tests. The only test file is `packages/cli/test/cli.test.ts`, which runs the built `dist/bin.js` with Node as a child process.

## Tasks

- [x] 1. Set up the `packages/cli` workspace and its build
  - Create `packages/cli/package.json` with the fields from the design's "Package and typecheck" section: name `lich-cli`, version `0.0.0`, `private: true`, `type: "module"`, `bin` mapping `lich-cli` to `dist/bin.js`, `engines.node >=22.12`, and a `build` script that runs `tsup`.
  - Add `commander` at exactly `15.1.0` and `tsup` at exactly `8.5.1` to `devDependencies`. Install them through npm workspaces so the root `package-lock.json` updates.
  - Create `packages/cli/tsconfig.json` that extends `../../tsconfig.base.json` with `noEmit`, `composite` and `resolveJsonModule`, and includes `src`, `test`, `tsup.config.ts` and `package.json`.
  - Add `{ "path": "./packages/cli" }` to the references in the root `tsconfig.json`.
  - Create `packages/cli/tsup.config.ts` as the design's "Build" section gives it: one ESM entry `bin` from `src/bin.ts`, `platform: "node"`, `target: "node22"`, `noExternal` for `@lich/*` and `commander`, and the `@lich/source` condition in `esbuildOptions`. Add no `banner`.
  - _Requirements: 1.1, 1.2, 1.4_

- [x] 2. Write the shared modules
  - Write `src/exit-codes.ts` with the `EXIT` object (0, 1, 2, 3) and the `ExitCode` type.
  - Write `src/output.ts` with `CommandResult`, `Output` and `createOutput(json)`. Text mode prints `message` and a newline. JSON mode prints `JSON.stringify(result)` and a newline. Both write to stdout.
  - Write `src/errors.ts` with `CliError` and `reportError(err, verbose)`. It prints `error: <message>` and `Next step: <nextStep>` to stderr, adds the stack only when `verbose` is set, and returns the error's own code or `EXIT.checkFailed`.
  - Write `src/commands/types.ts` with `OptionSpec`, `GlobalOptions`, `CommandContext` and `CommandModule`.
  - Write `src/stub.ts` with `defineStub(name, description, group?)`. It imports only `exit-codes.ts`, `output.ts` and the types, so a stub can reach neither the network nor the file system.
  - _Requirements: 3.1, 3.2, 3.3, 4.1, 4.2, 4.5, 4.6_

- [x] 3. Write the eight Command_Modules and the registry
  - Write one file each in `src/commands/` for `scan`, `record`, `check`, `revive`, `verify`, `doctor`, `init` and `mcp`. Each exports `defineStub` called with the name and the description from the design's command table. Only `mcp` passes the group `"tools"`.
  - Write `src/commands/index.ts`, which exports the modules in help order: `scan`, `record`, `check`, `revive`, `verify`, `doctor`, `init`, `mcp`.
  - No command file imports `@lich/core`.
  - _Requirements: 1.5, 2.1_

- [x] 4. Write the program and the bin entry
  - Write `createProgram()` and `main(argv)` in `src/program.ts`, following the design's "Program" and "Error Handling" sections. Read the version from `../package.json` with a JSON import attribute.
  - Add the Global_Options `--cwd <path>`, `--json` and `--verbose` with the design's descriptions. Resolve `--cwd` with `path.resolve` and never read it.
  - Turn off the help command, call `exitOverride()`, set `showHelpAfterError("Run lich-cli --help to see the commands and options.")`, and put `mcp` in the `For tools:` help group.
  - Map outcomes to codes: an action's returned code, `EXIT.ok` for a `CommanderError` with exit code 0, `EXIT.usage` for any other `CommanderError`, and `reportError` for anything else.
  - Write `src/bin.ts`. It starts with `#!/usr/bin/env node`, awaits `main(process.argv)` and sets `process.exitCode`. It never calls `process.exit()`.
  - Build every path with `node:path` and use no shell-specific code.
  - Run `npm run build --workspace lich-cli` once and confirm that `dist/bin.js` exists and its first line is the shebang.
  - _Requirements: 1.3, 1.6, 2.2, 2.3, 2.4, 2.5, 4.1, 4.3, 4.4_

- [x] 5. Write the end-to-end test file
  - Write `test/build-cli.ts` with `buildCli()`. It finds the tsup bin through `createRequire(import.meta.url)` and the `bin.tsup` field of `tsup/package.json`, runs it with `spawnSync(process.execPath, ...)` and `shell: false` in the CLI folder, and throws with tsup's stderr if the status is not 0.
  - Write `test/cli.test.ts`. A `beforeAll` with a 60 second timeout calls `buildCli()`. Each case runs `dist/bin.js` with `spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false })`.
  - Cover these cases with plain fixed expected strings:
    - `--help`: status 0. stdout holds every command name with its description, the line `For tools:` after the `init` line and before the `mcp` line, and `--cwd`, `--json` and `--verbose` with their descriptions.
    - `<command> --help` for each of the eight commands: status 0, and stdout holds that command's description.
    - `--version`: status 0, and stdout is the `version` from `packages/cli/package.json` plus a newline.
    - Each of the eight commands: status 3, and stdout is `<command> is not built yet` plus a newline.
    - `scan --json` and `--json scan`: status 3, and stdout parses to `{ command: "scan", status: "not-built", message: "scan is not built yet" }`.
    - `frobnicate`: status 2, and stderr holds `frobnicate` and `lich-cli --help`.
    - `scan --nope`: status 2, and stderr holds `--nope` and `lich-cli --help`.
    - `scan --cwd`: status 2, and stderr holds `--cwd` and `lich-cli --help`.
  - Run only this file with `npx vitest run packages/cli` and fix the CLI source until it passes. Do not change expected values to fit the output.
  - _Requirements: 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 4.3, 4.4, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_

- [x] 6. Run the root scripts and try the built CLI
  - From the repo root run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`, once each, and confirm each exits with code 0. If one fails, fix the cause and run the full set one more time at most.
  - After the build, run `npx lich-cli --help` from the repo root and confirm it prints the eight commands with `mcp` under `For tools:` and exits with code 0.
  - _Requirements: 1.2, 1.3, 5.7_

## Notes

- No task is optional. The test file in task 5 is the only test in this spec.
- The full root suite runs once in task 6, and at most twice if a fix is needed.
- The Error_Helper path for a thrown error has no test yet, because no command throws. The first spec with a command that can throw adds that case.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6"] }
  ]
}
```
