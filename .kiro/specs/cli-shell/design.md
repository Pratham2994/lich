# Design Document

## Overview

`packages/cli` holds the `lich-cli` shell. `src/bin.ts` builds a commander program from a fixed list of Command_Modules, runs it, and turns the outcome into an exit code from Exit_Codes. tsup bundles the source, commander and any `@lich/*` imports into one ESM file, `dist/bin.js`. Each of the eight commands is a Stub for now. End-to-end tests build the CLI, then run `dist/bin.js` with `process.execPath`.

Versions, checked on npm while writing this design:

- **commander 15.1.0**: ESM only, `engines.node >=22.12.0`. This matches the repo's Node floor. It has `Command.helpGroup(heading)` and `Command.commandsGroup(heading)` for help groups.
- **tsup 8.5.1**: `engines.node >=18`. tsup 9.0.0 needs Node `^22.18.0 || ^24.11.0 || >=26`, which is stricter than the repo's `>=22.12`, so this design pins 8.5.1.

Both are pinned exactly, as `packages/core` does with `typebox`.

## Architecture

```mermaid
flowchart LR
  bin[src/bin.ts] --> program[src/program.ts]
  program --> registry[src/commands/index.ts]
  registry --> mods[src/commands/*.ts]
  mods --> stub[src/stub.ts]
  program --> exit[src/exit-codes.ts]
  program --> errors[src/errors.ts]
  stub --> output[src/output.ts]
  errors --> exit
```

Files in `packages/cli`:

| Path | Purpose |
| --- | --- |
| `package.json` | Package fields and the `build` script |
| `tsconfig.json` | Typecheck project, referenced from the root `tsconfig.json` |
| `tsup.config.ts` | Build configuration |
| `src/bin.ts` | Entry. Starts with `#!/usr/bin/env node` and calls `main(process.argv)` |
| `src/program.ts` | Builds the commander program and maps outcomes to exit codes |
| `src/exit-codes.ts` | Exit_Codes |
| `src/output.ts` | Output_Helper |
| `src/errors.ts` | Error_Helper and `CliError` |
| `src/stub.ts` | `defineStub(name, description, group?)`, which returns a Stub Command_Module |
| `src/commands/types.ts` | The Command_Module shape |
| `src/commands/index.ts` | The ordered list of Command_Modules |
| `src/commands/{scan,record,check,revive,verify,doctor,init,mcp}.ts` | One Command_Module each |
| `test/cli.test.ts` | E2E_Tests |
| `test/build-cli.ts` | Builds `dist/bin.js` before the tests run |

## Components and Interfaces

### Exit_Codes

```ts
export const EXIT = {
  ok: 0,
  checkFailed: 1,
  usage: 2,
  notBuilt: 3,
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
```

Every other module takes its codes from `EXIT`. `src/bin.ts` sets `process.exitCode` and never calls `process.exit()`, so piped stdout is fully written before Node exits.

### Command_Module

```ts
export interface OptionSpec {
  flags: string;        // commander syntax, for example "--package <name>"
  description: string;
}

export interface GlobalOptions {
  cwd: string;          // absolute, resolved with path.resolve
  json: boolean;
  verbose: boolean;
}

export interface CommandContext {
  globals: GlobalOptions;
  options: Record<string, unknown>;  // the command's own options
  output: Output;
}

export interface CommandModule {
  name: string;
  description: string;
  options: readonly OptionSpec[];
  group?: "tools";      // only mcp sets this
  run(ctx: CommandContext): Promise<ExitCode>;
}
```

`src/commands/index.ts` exports the modules in help order: `scan`, `record`, `check`, `revive`, `verify`, `doctor`, `init`, `mcp`. Command descriptions:

| Command | Description | Owner |
| --- | --- | --- |
| `scan` | Find dead packages in this project and show their Pulse. | Varnika |
| `record` | Run this project's tests and record the soul of a dead package. | Pratham |
| `check` | Replay a soul against the old and new versions and write the proof report. | Pratham |
| `revive` | Fix a dead package and check the fix against its soul. | Pratham |
| `verify` | Check a revival's provenance and proof report. | Varnika |
| `doctor` | Check that this machine and project can run Lich. | Pratham |
| `init` | Add lich.yml and the Lich setup to this project. | Pratham |
| `mcp` | Start the MCP server that Kiro and other tools use. | Pratham |

No Stub has options yet. No Stub imports `@lich/core`, because none needs a type from it (Requirement 1.5).

### Stub

```ts
export function defineStub(name: string, description: string, group?: "tools"): CommandModule {
  return {
    name, description, options: [], group,
    async run({ output }) {
      output.result({ command: name, status: "not-built", message: `${name} is not built yet` });
      return EXIT.notBuilt;
    },
  };
}
```

A Stub touches no network and no file system. The `--cwd` value is resolved to a path string and never read.

### Output_Helper

```ts
export interface CommandResult {
  command: string;
  status: "ok" | "failed" | "not-built";
  message: string;
  data?: unknown;
}
export interface Output { result(r: CommandResult): void }
export function createOutput(json: boolean): Output;
```

Text mode writes `message` and a newline to stdout. JSON mode writes `JSON.stringify(result)` and a newline to stdout. For a Stub with `--json` the line is:

```json
{"command":"scan","status":"not-built","message":"scan is not built yet"}
```

### Error_Helper

```ts
export class CliError extends Error {
  constructor(message: string, readonly nextStep: string, readonly exitCode: ExitCode) { super(message); }
}
export function reportError(err: unknown, verbose: boolean): ExitCode;
```

`reportError` writes to stderr:

```
error: <message>
Next step: <nextStep>
```

With `--verbose` it also writes `err.stack`. Without it, no stack trace is printed. A `CliError` returns its own `exitCode`. Any other error gets the next step `Run the command again with --verbose and report the output.` and exits with `EXIT.checkFailed` (1). Exit_Codes has no separate code for an internal error, and 1 is what Node uses for an uncaught error. Later specs can add a dedicated code through Exit_Codes if they need one.

### Program

`createProgram()` in `src/program.ts`:

1. `new Command("lich-cli")`, with `.version(pkg.version)`, which adds `-V, --version`. `pkg` comes from `import pkg from "../package.json" with { type: "json" }`. esbuild inlines the JSON, so the bundle needs no file at run time.
2. Global_Options: `.option("--cwd <path>", "Run as if started in this folder", process.cwd())`, `.option("--json", "Print the result as JSON")` and `.option("--verbose", "Print extra detail, including stack traces")`. commander reads program options before and after a subcommand by default, as long as `enablePositionalOptions()` is not called. A command's action reads them with `command.optsWithGlobals()`.
3. `.helpCommand(false)`, so the command list holds only the eight commands.
4. `.exitOverride()`, `.showHelpAfterError("Run lich-cli --help to see the commands and options.")` and `.configureOutput({ writeOut, writeErr })` on the program. Subcommands made with `program.command(name)` inherit these settings.
5. For each Command_Module: `program.command(m.name).description(m.description)`, then one `.option()` per `OptionSpec`. If `m.group === "tools"`, add `.helpGroup("For tools:")`. The action calls `m.run(ctx)` and stores the returned code.

User commands stay in commander's default `Commands:` group. commander prints groups in the order their first command was added, so `For tools:` comes after the last User_Command. Global options appear under `Options:` with `-V, --version` and `-h, --help`.

## Data Models

The shell has two data shapes that leave the process. The first is the `CommandResult` that the Output_Helper prints, defined above. In JSON mode it is one line of JSON on stdout, with `command` and `message` as strings, `status` as one of `ok`, `failed` or `not-built`, and an optional `data` that later commands fill in. The second is the exit code, always one of the four values in Exit_Codes. The shell stores nothing and reads no files apart from the `package.json` version that esbuild inlines at build time.

## Error Handling

`main(argv)` runs `await program.parseAsync(argv)` inside `try`:

| Outcome | Exit code |
| --- | --- |
| Action returned a code | that code |
| `CommanderError` with `exitCode` 0 (`commander.helpDisplayed`, `commander.version`) | `EXIT.ok` |
| Any other `CommanderError`, including `commander.unknownCommand`, `commander.unknownOption`, `commander.optionMissingArgument`, `commander.missingArgument`, `commander.excessArguments`, and `commander.help` when no command is given | `EXIT.usage` |
| Any other thrown value | `reportError(err, verbose)` |

commander has already printed its own message for a `CommanderError`, such as `error: unknown command 'foo'` or `error: unknown option '--bar'`, followed by the `showHelpAfterError` line. `main` prints nothing more for those. Usage errors are always plain text on stderr, even with `--json`.

## Build

`tsup.config.ts`:

```ts
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { bin: "src/bin.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  noExternal: [/^@lich\//, "commander"],
  esbuildOptions(options) {
    options.conditions = ["@lich/source"];
  },
});
```

The output format is ESM. The repo, `packages/core` and commander 15 are all ESM, and ESM output keeps `import.meta` and top-level `await` without shims.

tsup leaves `dependencies` and `peerDependencies` external by default. commander and tsup go in `devDependencies`, so nothing is external. `noExternal` still names `@lich/*` and commander, so a later move to `dependencies` cannot unbundle them by accident.

esbuild's `conditions` option adds `@lich/source` to the conditions it matches in `exports` and `imports`. `@lich/core` and its `#schema-defs` import then resolve to their `.ts` source, and esbuild compiles that source into the bundle. The build therefore does not need `packages/core/dist`. This matters because the root `build` script runs `packages/cli` before `packages/core` (alphabetical order).

tsup sees the `#!/usr/bin/env node` line at the top of `src/bin.ts`, keeps it in `dist/bin.js` and marks the file executable. On Windows, npm reads the shebang when it creates the `lich-cli.cmd` launcher. No `banner` is used, because a banner plus the source shebang would give two shebang lines.

## Package and typecheck

`packages/cli/package.json`:

```json
{
  "name": "lich-cli",
  "version": "0.0.0",
  "private": true,
  "description": "Gives dead npm packages a second life, with proof.",
  "license": "MIT",
  "type": "module",
  "bin": { "lich-cli": "dist/bin.js" },
  "files": ["dist"],
  "engines": { "node": ">=22.12" },
  "scripts": { "build": "tsup" },
  "devDependencies": { "commander": "15.1.0", "tsup": "8.5.1" }
}
```

`private: true` stops an accidental publish. The publishing spec removes it and adds provenance. `@lich/*` packages are added to `devDependencies` when a command first imports one.

`packages/cli/tsconfig.json` follows the typecheck project in `packages/core`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "composite": true, "resolveJsonModule": true },
  "include": ["src", "test", "tsup.config.ts", "package.json"]
}
```

`package.json` is in `include` because a composite project must list every file it imports. `tsup.config.ts` and `test` are included so that the typed ESLint project service finds them. The root `tsconfig.json` gains `{ "path": "./packages/cli" }`. ESLint needs no change: its global ignore already covers `**/dist/`.

## Testing Strategy

All tests are end-to-end. There are no unit tests and no property tests.

`packages/cli/test/cli.test.ts` matches the root Vitest pattern `{packages,apps,actions}/*/test/**/*.test.ts`, so the root `npm test` runs it. CI runs `npm test` before `npm run build`, so the test builds the CLI itself. `beforeAll` (timeout 60 seconds) calls `buildCli()` from `test/build-cli.ts`. That function resolves tsup's bin script through `createRequire(import.meta.url).resolve("tsup/package.json")` and its `bin.tsup` field. It then runs `spawnSync(process.execPath, [tsupBin], { cwd: cliDir, shell: false })` and throws with tsup's stderr if the exit status is not 0. Spawning Node on a JS file avoids `npm.cmd` and `npx`, which need a shell on Windows.

Each case runs `spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false })`, where `binPath` comes from `path.join(cliDir, "dist", "bin.js")` and `cliDir` from `fileURLToPath(new URL("..", import.meta.url))`. Each case checks stdout, stderr and `status` against fixed strings.

| Case | Expected |
| --- | --- |
| `--help` | status 0. stdout contains each command name with its description from the table above, the line `For tools:` after the `init` line and before the `mcp` line, and `--cwd`, `--json` and `--verbose` with their descriptions |
| `<command> --help` for each command | status 0. stdout contains the command's description |
| `--version` | status 0. stdout is the `version` from `packages/cli/package.json` plus a newline |
| each of the eight commands | status 3. stdout is `<command> is not built yet\n` |
| `scan --json` and `--json scan` | status 3. stdout parses to `{ command: "scan", status: "not-built", message: "scan is not built yet" }` |
| `frobnicate` | status 2. stderr contains `frobnicate` and `lich-cli --help` |
| `scan --nope` | status 2. stderr contains `--nope` and `lich-cli --help` |
| `scan --cwd` | status 2. stderr contains `--cwd` and `lich-cli --help` |

The Error_Helper path for a thrown error (Requirements 4.5 and 4.6) has no case here, because no command throws yet. The first command that can throw adds a case with and without `--verbose`.

Requirement 3.3 (no network calls, no file writes) is met by design: `src/stub.ts` imports only `src/exit-codes.ts` and `src/output.ts`. The test does not try to observe network or file activity.

Requirement 5.7 is checked by running `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root and seeing each exit with code 0.
