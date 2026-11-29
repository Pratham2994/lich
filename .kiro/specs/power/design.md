# Design Document

## Overview

The Power is a folder of static files in `packages/lich-power/`. Kiro reads its `mcp.json` and starts `lich-cli mcp`. All logic lives in `packages/cli`: a shared module, `src/case.ts`, does the work for the MCP tools and for the `revive` command. The fix is the only AI step. `@lich/checker` decides whether it passes.

## Architecture

```mermaid
flowchart LR
  IDE[Kiro IDE or kiro-cli] --> MJ[Power mcp.json]
  MJ --> MCP[lich-cli mcp]
  CLI[lich-cli revive] --> CASE
  MCP --> CASE[case.ts]
  CASE --> REC[@lich/recorder]
  CASE --> SS[@lich/soul-spec]
  CASE --> CHK[@lich/checker]
```

## File layout

New files are marked (new); changed files are marked (changed).

```
packages/lich-power/                         (new, not a workspace: no package.json)
  plugin.json  mcp.json
  skills/revive-package/SKILL.md
  dev.kiro/INSTRUCTIONS.md  dev.kiro/steering/proof-rules.md
  templates/agents/investigator.json  templates/agents/surgeon.json
  templates/hooks/lich.json  templates/hooks/guard.mjs  templates/hooks/audit.mjs
  templates/workflows/revive.workflow.json
packages/cli/
  package.json                               (changed: @lich/soul-spec, @modelcontextprotocol/sdk)
  tsup.config.ts                             (changed: noExternal, templates copy)
  src/case.ts  src/tarball.ts  src/doctor-checks.ts  src/templates.ts  (new)
  src/mcp/server.ts  src/mcp/tools.ts        (new)
  src/proof-io.ts                            (changed: export segment and casePaths)
  src/lockfile.ts                            (changed: also return the integrity)
  src/commands/check.ts  record.ts           (changed: use the shared code in case.ts)
  src/commands/mcp.ts  init.ts  doctor.ts  revive.ts   (changed: stubs filled)
  test/power.test.ts                         (new: the five end-to-end tests)
.kiro/settings/mcp.json                      (new)
.kiro/steering/structure.md                  (changed: packages/power becomes packages/lich-power)
```

## Components and interfaces

### Paths (`src/proof-io.ts`)

`segment(pkg)` becomes exported. New helpers return absolute paths under the Project_Dir:

```ts
export function casePaths(projectDir: string, pkg: string): {
  dir: string; revival: string; pins: string; attacks: string; check: string; audit: string;
  spec: string;   // .kiro/specs/revive-<seg>
  soul: string;   // .lich/souls/<seg>.soul.json
  report: string; // .lich/reports/<seg>.json
};
```

### Shared case module (`src/case.ts`)

The MCP tools and the commands call these four functions. Neither imports the other. Each throws `CliError` with a message and a next step, and the MCP layer turns that into a tool error.

```ts
export interface OpenCaseResult {
  calls: number; advisoryIds: string[]; warnings: string[];
  revival: string; pins: string; attacks: string | null; spec: string; revivalKept: boolean;
}
export function openCase(projectDir: string, pkg: string, attackInputs?: AttackMap): Promise<OpenCaseResult>;

export interface CaseCheck {
  pass: boolean; verdict: Verdict; matched: number; replayed: number;
  firstDifference: { soulChecksum: string; call: number } | null;
  shortestFailing: FailureEntry | null; reportPath: string;
}
export function runCaseCheck(projectDir: string, pkg: string): Promise<CaseCheck>;

export interface CaseReport {
  summary: string; diff: string; auditLines: number; aiCredits: number; attackInputs: AttackMap;
}
export function caseReport(projectDir: string, pkg: string): Promise<CaseReport>;

export function rerecord(projectDir: string, pkg: string): Promise<{ soul: string; calls: number }>;
```

**`openCase`** runs these steps in order:

1. Run `runDoctorChecks`. Only the Node check stops the case; other failures go into `warnings`.
2. If the Soul_File is missing, call `rerecord`.
3. Read the version, integrity and pins with the existing `readLockfile`, extended to return the integrity.
4. Fetch and verify the tarball. A mismatch throws before any write to the Case_Dir.
5. Keep an existing Revival_Dir (`revivalKept`). Otherwise unpack into `<case>/.revival-tmp/` and rename it to `revival/`.
6. Write the Pins_File as the `DependencyPin[]` array that `readPins` reads.
7. With `attackInputs`, write the Attacks_File. Without it, report an existing one, or `null`.
8. Call `soulToSpec` with `revivalDir` relative to the Project_Dir with `/` separators, the soul as `{ fileName: ".lich/souls/<seg>.soul.json", soul }` and `badInputs` from the Attacks_File. `deadReasons` holds one `advisory` entry when there are advisory IDs, each as `{ id, aliases: [], severity: "unknown", range: "=<version>", fixed: "none" }`, and is empty otherwise. Write the four spec files, replacing earlier ones.

**`runCaseCheck`** loads the soul with `loadSoul`, moved from `commands/check.ts` into `case.ts`. It calls `check()` from `@lich/checker` with `souls: [soul]`, `oldPackage: { name, version: soul.version, pins: readPins(pinsFile), tarballCache: LICH_TARBALL_CACHE }`, `newDir` set to the Revival_Dir, `aiCredits: 0` and `extensions: extensionsFor({ attacks, nextNode })`. `attacks` is `readAttacks(attacksFile)` when that file exists. `nextNode` is `await nextNodePath(LICH_NEXT_NODE)` when the variable is set. It writes the Report_File as `check` does, then the Check_File. `shortestFailing` is the entry of `report.failures` with the shortest `JSON.stringify(input)`. An `environment-mismatch` result throws with the existing `mismatchMessage`.

**`caseReport`** throws "No report yet. Call `check` first." when the Report_File is missing. Otherwise it returns:

- `summary`: the line `check` prints, "N of M calls match. Verdict: V" with any `not run` names, from a helper `summaryLine(report)` that `commands/check.ts` also uses.
- `diff`: `git diff --no-index --no-color` of the old tarball, unpacked again into a `mkdtemp` folder, against the Revival_Dir, with the prefixes rewritten to `a/` and `b/`. Exit code 1 means there are differences. It is cut at 200 KB.
- `auditLines` (non-empty lines, or 0), `aiCredits` (`report.fix.aiCredits`, or 0) and `attackInputs` (or `{}`).

**`rerecord`** is the body of `commands/record.ts` moved into `case.ts`, with the same install check and `notWritten` handling. The command keeps its output and calls it.

### Tarball fetch and unpack (`src/tarball.ts`)

```ts
export function fetchTarball(pkg: string, version: string, integrity: string): Promise<Buffer>;
export function unpackTarball(tgz: Buffer, dest: string): void;
```

**Fetch.** With `LICH_TARBALL_CACHE` set and the file present, read `<cache>/<pkg>/-/<base>-<version>.tgz`, where `<base>` is the name after any scope. This is the layout of `fixtures/checker/cache`. Otherwise run `npm pack <pkg>@<version> --pack-destination <tmp> --json` through `spawnSync` with `shell: true`, so `npm.cmd` starts on Windows, and take the file name from the JSON. The name and version are checked against the npm name pattern and a semver pattern before they reach the shell.

**Integrity.** The lockfile value may hold several `<algo>-<base64>` entries. The tarball passes when one `sha512`, `sha384` or `sha256` entry matches `createHash(algo).update(bytes).digest("base64")`. Otherwise it throws "Integrity of <pkg>@<version> does not match package-lock.json", next step "Run `npm ci` and try again".

**Unpack.** `gunzipSync` from `node:zlib`, then a small ustar reader over 512-byte blocks. The name is the ustar `prefix/name`, overridden by a pax `x` header's `path=` or a GNU `L` long name. Pax `g` headers are skipped. Sizes are octal, data is padded to 512 bytes, and two zero blocks end the archive. Type `0` or NUL is a file and `5` a folder; links and other types are skipped and counted in `warnings`. The first path segment is stripped, which is `package/` in npm tarballs. An entry with a backslash, a leading `/`, a drive letter or a `..` segment fails the whole unpack, and every target must stay under `dest` after `path.resolve`. Files get mode `0o755` when the owner execute bit is set, otherwise `0o644`.

### MCP server (`src/mcp/server.ts`, `src/mcp/tools.ts`)

`lich-cli mcp` calls `startMcpServer(globals.cwd)`. The server uses the low-level `Server` from `@modelcontextprotocol/sdk/server/index.js` with `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio.js`. It registers `ListToolsRequestSchema` and `CallToolRequestSchema` handlers from `@modelcontextprotocol/sdk/types.js`. The tool input schemas are plain JSON Schema objects in `tools.ts`:

| Tool | Arguments |
|---|---|
| `open_case` | `package` (string, required), `attackInputs` (object of string arrays, optional) |
| `check` | `package` (string, required) |
| `report` | `package` (string, required) |
| `record` | `package` (string, required) |

`tools.ts` checks the arguments before calling `case.ts`. A missing `package`, a name that fails the npm name pattern, or an `attackInputs` that is not a map of string arrays gives `{ isError: true, content: [{ type: "text", text: "Argument <name>: <problem>" }] }`. A thrown `CliError` gives a tool error with its message and next step.

Each answer is short text built from the result fields only, never from soul calls, the soul table or the environment. The `check` answer is the verdict, "N of M calls match" and the Shortest_Failing_Example as `input`, `old` and `new` lines, each cut to 500 characters. The Project_Dir is `--cwd`, or the folder Kiro starts the server in. Logs go to `process.stderr` only. `commands/mcp.ts` returns when the transport closes.

### Guard hook (`templates/hooks/guard.mjs`)

The guard is a self-contained Node script that imports only `node:` modules. It reads all of stdin and parses the PreToolUse event (`cwd`, `tool_name`, `tool_input`). Empty or invalid JSON exits 2 with "guard: the hook input is not valid JSON".

Targets come from `tool_input`. For write tools they are the strings in `path`, `file_path`, `filePath`, `targetFile`, `sourcePath`, `destinationPath` and `paths`. For a `command` string, the command is split on whitespace and `` ; | & < > ( ) ` = ``, quotes are stripped, and every token holding `/`, `\` or `.` is a target.

Each target has `\` replaced by `/` and is resolved against `event.cwd`. Symbolic links are resolved with `realpathSync` on the deepest existing ancestor, with the rest of the path added back, so new files work too. The result is made relative to the real root with `/` separators, compared case-insensitively on Windows. A target outside the root is not matched, because the agent permissions cover that. A relative path `r` is protected when any of these hold:

- `r` starts with `.lich/souls/`, `.lich/reports/`, `packages/checker/` or `node_modules/@lich/`
- a segment of `r` is `test`, `tests` or `__tests__`, or the last segment matches `/\.(test|spec)\.[^/]+$/`
- `r` matches `.lich/cases/<seg>/<rest>` and `<rest>` does not start with `revival/`

The first protected target exits 2 with `guard: blocked <r>: <rule>` on stderr. Otherwise the guard exits 0. The test-file rule also applies inside the Revival_Dir (see Decisions).

### Audit hook (`templates/hooks/audit.mjs`)

The audit hook is self-contained too, and always exits 0. It collects targets as the guard does, without resolving links. The case is the `<seg>` of the first target under `.lich/cases/<seg>/`; otherwise the only folder in `.lich/cases/` when there is exactly one; otherwise the hook writes nothing. It appends one line:

```json
{"time":"2026-12-01T10:00:00.000Z","tool":"fs_write","input":"path=.lich/cases/url-regex/revival/index.js","ok":true}
```

`input` lists the target paths as `key=value`, a shell command cut to 200 characters, or `package=<name>` for MCP tools (`tool_name` starting `mcp_`). No other key is copied, so file contents and tokens never reach the log. `ok` is `false` when `tool_response` has `success: false`, an `error` field or `isError: true`.

### Power files

- **`plugin.json`**: `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, `name` `lich-power`, `displayName` "Lich", `version` `0.1.0`, `description`, `author` `{ "name": "Lich" }`, `repository` set to the public repo URL, `license` `MIT`, and `keywords` `["npm", "dead-packages", "revive", "proof"]`. It has no component fields: skills come from `skills/` and servers from `mcp.json`.
- **`mcp.json`**: `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` and `mcpServers.lich` set to `{ "type": "stdio", "command": "npx", "args": ["-y", "lich-cli", "mcp"] }`.
- **`templates/hooks/lich.json`**: `version` `v1` and two hooks. `lich-guard` has trigger `PreToolUse`, matcher `write|shell` and command `node .kiro/hooks/guard.mjs`. `lich-audit` has trigger `PostToolUse`, no matcher and command `node .kiro/hooks/audit.mjs`. Both have a 10-second timeout.
- **`templates/agents/investigator.json`**: model `claude-haiku-5.5`, `tools: ["read", "@lich"]` and `includeMcpJson: true`. `permissions.rules` allow `fs_read` on `**` and `mcp` on `lich/*`, and deny `fs_write` and `shell` on `**`. The prompt asks it to read the Case_Spec and the advisory, then reply with a short plan and proposed attack inputs. The parent passes those inputs to `open_case`.
- **`templates/agents/surgeon.json`**: model `claude-sonnet-5.5`, `tools: ["read", "write", "@lich/check"]` and `includeMcpJson: true`. `permissions.rules` allow `fs_write` on `.lich/cases/*/revival/**`, deny `fs_write` on `**` with `exclude: [".lich/cases/*/revival/**"]`, and deny `shell` on `**`. The prompt repeats the rules from `INSTRUCTIONS.md`: make the smallest change, edit only the Revival_Dir, and call `check` when done.
- **`templates/workflows/revive.workflow.json`**: `name` `lich-revive`, `inputs` `{ "package": "string", "segment": "string" }`. The first node is a `step` with id `investigate` and agent `investigator`. The second is a `repeat` with id `fix-loop`, `maxIterations: 3`, `onMaxIterations: "pause"` and `stopCondition.fileCheck` of `{ path: ".lich/cases/{{segment}}/check.json", jsonPath: "$.pass", value: true }`. Its one `step` uses agent `surgeon` and a prompt that includes `{{investigate.output}}`.

- **`SKILL.md`**: front matter with `name: revive-package` and a description that names dead npm packages and Lich. The body lists the five steps from Requirement 1.9 in order.
- **`INSTRUCTIONS.md`** and **`proof-rules.md`**: short rules. Never edit souls, tests, the checker or case files. Make the smallest change. The check decides whether a fix passes.

### init command (`src/templates.ts`, `commands/init.ts`)

`templatesDir()` returns `path.join(path.dirname(fileURLToPath(import.meta.url)), "templates")`. In the bundle that is `dist/templates`. The copy map is:

| From `templates/` | To, under the Project_Dir |
|---|---|
| `agents/*.json` | `.kiro/agents/` |
| `hooks/*` | `.kiro/hooks/` |
| `workflows/*` | `.kiro/workflows/` |

Each file is `created` when the target is missing, `unchanged` when the bytes match, `kept` when they differ without `--force`, and `overwritten` with `--force`. `init` prints `<status> <relative path>` per file, then "lich.yml comes from a later step: the pull request that Lich opens will add it.", and exits 0. With `--json` it prints `{ files: [{ path, status }] }`.

### doctor command (`src/doctor-checks.ts`, `commands/doctor.ts`)

```ts
export interface DoctorCheck { name: string; ok: boolean; detail: string; next?: string }
export function runDoctorChecks(projectDir: string): DoctorCheck[];
```

| Check | Fails when | Next step |
|---|---|---|
| node | `process.versions.node` is below 22.12 | Install Node 22.12 or later |
| git | `git --version` does not start | Install git |
| gh | `gh auth status` exits non-zero or does not start | Run `gh auth login` |
| kiro-cli | it is on the path and `kiro-cli --version` is below 3.4.0 | Update Kiro CLI |
| test script | `package.json` has no `scripts.test` | Add a `test` script to package.json |

Each process runs through `spawnSync` with a 10-second limit and `shell` on Windows only. Versions are parsed with `/(\d+)\.(\d+)\.(\d+)/`. A missing `kiro-cli` is an `ok` line. The command prints `ok <name>: <detail>` or `fail <name>: <detail>. Next: <next>`, and exits 0 when all pass, otherwise 1.

### revive command (`commands/revive.ts`)

1. Resolve the Kiro_Bin: `LICH_KIRO_BIN` when set and the file exists, otherwise `kiro-cli` found on `PATH` (with `PATHEXT` on Windows). When none is found, throw `CliError` "Kiro CLI not found", with next step "Install Kiro CLI from kiro.dev, or set LICH_KIRO_BIN", and `EXIT.usage`.
2. When `.kiro/agents/surgeon.json` is missing, run the init copy without `--force` and print its lines.
3. Run `openCase` and print its summary.
4. Spawn the Kiro_Bin with `chat --agent surgeon --agent-engine v3`, plus `--no-interactive` when `KIRO_API_KEY` is set, and a fixed prompt: "Fix <pkg> as described in .kiro/specs/revive-<seg>/. Edit only .lich/cases/<seg>/revival/." A Kiro_Bin ending in `.js`, `.mjs` or `.cjs` is started with `process.execPath`. `stdio` is `inherit`, `cwd` is the Project_Dir, and the environment is `process.env` unchanged, so `KIRO_API_KEY` never appears in arguments, logs or files. A non-zero exit is printed as a warning.
5. Run `runCaseCheck`. On `pass`, print the Report_File path, the summary line and "Next: point package.json overrides at the revival and open a pull request. A later Lich step does this for you." Then exit 0. Otherwise print the Shortest_Failing_Example and the Report_File path, and exit 1.

### Build (`packages/cli/tsup.config.ts`)

- `noExternal` becomes `[/.*/]`. The published `lich-cli` has no `dependencies`, so a package left outside the bundle would be missing after install. esbuild keeps `node:` built-ins external on `platform: "node"`.
- `onSuccess` also copies `../lich-power/templates` to `<outDir>/templates` with `cpSync(..., { recursive: true })`. It throws when the folder is missing.
- `package.json` gains `@lich/soul-spec` and `@modelcontextprotocol/sdk` (`^1.32.2`) in `devDependencies`, and `soul-spec` joins the build script before `tsup`.

### Workspace MCP setup

`.kiro/settings/mcp.json` holds `{ "mcpServers": { "lich": { "command": "node", "args": ["packages/cli/dist/bin.js", "mcp"] } } }`.

## Data models

The case folder is `.lich/cases/<seg>/` with `revival/`, `pins.json` (`[{ name, version, integrity }]`), `attacks.json`, `check.json` and `audit.jsonl`. The soul is `.lich/souls/<seg>.soul.json`, the report `.lich/reports/<seg>.json` and the spec `.kiro/specs/revive-<seg>/`. `check.json` is `{ pass, verdict, matched, replayed, firstDifference }`, where `pass` is `verdict === "pass"` and `firstDifference` is `{ soulChecksum, call }` or `null`. There is no new `@lich/core` format.

## Error handling

Every failure in `case.ts` is a `CliError`. Commands print it through `reportError`; the MCP layer returns it as a tool error and keeps serving. An integrity mismatch throws before any write. A failed unpack deletes `.revival-tmp/`. The guard fails closed and the audit hook fails open.

## Testing strategy

There are no unit or property tests. `packages/cli/test/power.test.ts` holds the five end-to-end tests from Requirement 11, written in the last task. Before then, each task ends with typecheck, lint and build.

The set-up runs `prepare()` from `test/prepare.ts`, which builds the CLI and installs `fixtures/recorder/cjs node-test é`, and copies that project into a `mkdtemp` folder. Its own recording gives 10 calls, so the MCP and revive tests copy `fixtures/checker/souls/url-regex@5.0.0.node<major>.json`, the soul the existing `check` test uses, to `.lich/souls/url-regex.soul.json`. `open_case` then skips recording, and the check replays 15 calls. Both lockfiles pin url-regex 5.0.0, ip-regex 4.3.0 and tlds 1.261.0 with the same integrity values. `LICH_TARBALL_CACHE` points at `fixtures/checker/cache`, so no test uses the network.

1. **MCP**: start `node dist/bin.js mcp --cwd <tmp>` with the SDK `Client` and `StdioClientTransport`. Assert the sorted tool names are `check, open_case, record, report`. Call `open_case` with the inputs from `fixtures/checker/attacks/url-regex@5.0.0.json` and assert the Revival_Dir, Pins_File, Attacks_File and Case_Spec exist. Copy `url-regex-good` over the Revival_Dir, call `check` with `LICH_NEXT_NODE` set, and assert "Verdict: pass" and "15 of 15 calls match".
2. **Guard**: feed `{ cwd, tool_name: "fs_write", tool_input: { path: ".lich/souls/url-regex.soul.json" } }` and assert exit 2 with that path on stderr; feed a Revival_Dir path and assert exit 0.
3. **init**: run twice on a temp project. Assert six `created` lines and the files after the first run, and six `unchanged` lines and the same bytes after the second.
4. **revive**: set `LICH_KIRO_BIN` to a temp `fake-kiro.mjs` that copies `url-regex-good` into the Revival_Dir, with `KIRO_API_KEY` unset. Assert exit 0 and "Verdict: pass".
5. **Power files**: parse `plugin.json` and `mcp.json` and assert both `$schema` values. When `kiro-cli` is on the path, assert `kiro-cli agent validate --path <file>` exits 0 for each agent template.

Without `LICH_NEXT_NODE`, the tests that need it fail under `CI` and are skipped locally, as in checker-extras.

## Decisions

1. Folder `packages/lich-power/`, not `packages/power/`: Requirement 1.1 names it and it matches the plugin name. `structure.md` is updated in this PR for Pratham's review.
2. MCP server in `packages/cli/src/mcp/`: the Power folder has no build, and this removes the import cycle `structure.md` warns about.
3. Review item 1 accepted: the workspace `.kiro/settings/mcp.json` runs the local build; the `lich-cli` 0.1.0 publish comes later.
4. Review item 2 accepted: the investigator proposes attack inputs and `open_case` writes `attacks.json`, so the checker never makes inputs up.
5. Review item 3 accepted: no credit cap; the workflow and skill stop after 3 fix rounds.
6. Unpack inside the CLI, not exported from checker: exporting would change `packages/checker`, which is out of scope.
7. Shared `case.ts`: the MCP server never imports a command module (Requirement 2.2).
8. Models `claude-haiku-5.5` (0.06x credits) and `claude-sonnet-5.5` (1.30x): both are in `kiro-cli chat --list-models` on Kiro CLI 3.6.2.
9. Agents use `tools` and `permissions.rules` only: the Kiro reference marks `allowedTools` and `toolsSettings` as CLI 2.x fields that V3 ignores.
10. `revive` passes `--agent-engine v3`: with `--no-interactive` the default is v2, which does not read `permissions.rules`.
11. Low-level `Server` with JSON Schema, not `McpServer`: `McpServer` needs `zod` imports, and the SDK is the only new dependency.
12. `noExternal: [/.*/]`: a hand-kept list of the SDK's dependencies breaks when they change.
13. `mcp.json` uses `.../1.0.0/mcp.schema.json` and `type: "stdio"`, following the Agent Plugins 1.0 examples; the docs do not show the file in full.
14. The test-file rule also applies inside the Revival_Dir: the proof rules forbid editing tests, and a package's own tests are not replayed.
15. `open_case` stops only on the Node check: `gh` and `kiro-cli` are not needed to open a case.
16. An existing Revival_Dir is kept, so a second `open_case` does not wipe the agent's work.
17. Dead reasons come from the advisory IDs, because `open_case` makes no network calls.
18. The diff uses `git diff --no-index`: `doctor` already requires `git`.
19. The audit `ok` field reads `success`, `error` and `isError`: the Kiro docs do not show the PostToolUse payload.
20. The repeat pauses at the cap, so a person decides after 3 failed rounds.
21. The tests seed the 15-call checker soul: no recorder fixture records 15 calls, and `cjs node-test é` has matching pins.

## Needs the other teammate

- `.kiro/steering/structure.md`: rename `packages/power` to `packages/lich-power` and move the MCP server note to `packages/cli`.
- `packages/cli/tsup.config.ts` is shared with checker-extras, which adds the `core.cjs` build. This spec changes `noExternal` and adds the templates copy, so merge checker-extras first.
- The `mcp`, `init`, `doctor` and `revive` stubs, `proof-io.ts`, `lockfile.ts` (which now also returns the integrity), and the `loadSoul` and `record` code moved into `case.ts` are in Pratham's CLI files.
- Add `@lich/soul-spec` to the `lich-cli` devDependencies and to its build script.
- This spec uses `readPins`, `readAttacks`, `nextNodePath` and `extensionsFor` from checker-extras, so it depends on that branch being merged.
