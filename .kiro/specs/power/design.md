# Design Document

## Overview

The Power is a folder of static files in `packages/lich-power/`. Kiro reads its `mcp.json` and starts `lich-cli mcp`. All logic lives in `packages/cli`, where `src/case.ts` serves the MCP tools and the `revive` command. The fix is the only AI step. `@lich/checker` decides whether it passes.

Two layers keep the agent away from the proof: workspace hooks that block writes to protected paths from any chat while a case is open (shown by an Open_Marker file), and the agents' `permissions.rules`, which also work in the IDE.

## Architecture

```mermaid
flowchart LR
  IDE[Kiro, through Power mcp.json] --> MCP[lich-cli mcp]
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
  src/case.ts  src/tarball.ts  src/doctor-checks.ts  src/templates.ts  src/next-node.ts  (new)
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
  open: string;   // .lich/cases/<seg>/open
  spec: string;   // .kiro/specs/revive-<seg>
  soul: string;   // .lich/souls/<seg>.soul.json
  report: string; // .lich/reports/<seg>.json
};
```

### Shared case module (`src/case.ts`)

The MCP tools and the commands call these four functions; neither imports the other. Each throws `CliError` with a message and a next step.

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
  nextNodeMissing: boolean;
}
export function runCaseCheck(projectDir: string, pkg: string): Promise<CaseCheck>;

export interface CaseReport {
  summary: string; diff: string; auditLines: number; aiCredits: number;
  attackInputs: AttackMap; attackSource: string; closed: boolean;
}
export function caseReport(projectDir: string, pkg: string): Promise<CaseReport>;

export function rerecord(projectDir: string, pkg: string): Promise<{ soul: string; calls: number }>;
```

**`openCase`** runs these steps in order:

1. Run `runDoctorChecks`. Only the Node check stops the case; other failures go into `warnings`.
2. If the Soul_File is missing, call `rerecord`.
3. Read the version, integrity and pins with `readLockfile`, extended to return the integrity.
4. Fetch and verify the tarball. A mismatch throws before any write to the Case_Dir.
5. Keep an existing Revival_Dir (`revivalKept`). Otherwise unpack into `<case>/.revival-tmp/` and rename it to `revival/`.
6. Write the Pins_File as the `DependencyPin[]` array that `readPins` reads.
7. With `attackInputs`, write the Attacks_File. Without it, report an existing one, or `null`.
8. Call `soulToSpec` with `revivalDir` (relative to the Project_Dir, `/` separators), the soul as `{ fileName: ".lich/souls/<seg>.soul.json", soul }` and `badInputs` from the Attacks_File. `deadReasons` holds one `advisory` entry when there are advisory IDs, each as `{ id, aliases: [], severity: "unknown", range: "=<version>", fixed: "none" }`, or is empty. Write the four spec files, replacing earlier ones.
9. Write the empty Open_Marker.

**`runCaseCheck`** loads the soul with `loadSoul`, moved from `commands/check.ts` into `case.ts`. It calls `check()` from `@lich/checker` with `souls: [soul]`, `oldPackage: { name, version: soul.version, pins: readPins(pinsFile), tarballCache: LICH_TARBALL_CACHE }`, `newDir` set to the Revival_Dir, `aiCredits: 0` and `extensions: extensionsFor({ attacks, nextNode })`. `readPins`, `readAttacks` and `nextNodePath` come from `src/check-inputs.ts`. `attacks` is `readAttacks(attacksFile)` when that file exists. `nextNode` is `await nextNodePath(LICH_NEXT_NODE)` when the variable is set, so a bad path throws as `check --next-node` does, and `findNextNode()?.path` otherwise. It writes the Report_File as `check` does, then the Check_File. `shortestFailing` is the entry of `report.failures` with the shortest `JSON.stringify(input)`. An `environment-mismatch` result throws with the existing `mismatchMessage`.

`nextNodeMissing` is true when the verdict is `fail`, `matched === replayed > 0`, no entry of `report.advisories` has status `fail`, and the only entry of `report.safety` with status `fail` or `not run` is `node-versions` with `not run`. The `check` tool and `revive` then add the Next Node line: `The node-versions check did not run: no other Node major was found. Next: ` plus `NEXT_NODE_STEP`.

### Next Node lookup (`src/next-node.ts`)

```ts
export const NEXT_NODE_STEP =
  "install Node 22 or 24 (the one you are not running) or set LICH_NEXT_NODE to its node binary; without it the verdict cannot be pass";
export function findNextNode(): { path: string; source: "env" | "found" } | undefined;
```

The probe runs `execFileSync(path, ["--version"], { timeout: 5000, encoding: "utf8" })` and reads the major from `/^v(\d+)\./`. A set `LICH_NEXT_NODE` is returned as `env` when the probe shows a major other than the running one, otherwise `undefined`. Unset, the wanted major `NN` is 24 on Node 22 and 22 on Node 24 (any other major gives `undefined`), searched in this order, with `~` from `os.homedir()`:


- nvm: `~/.nvm/versions/node/v<NN>.*/bin/node`
- fnm: `$FNM_DIR/node-versions/v<NN>.*/installation/bin/node` when `FNM_DIR` is set, then `~/.local/share/fnm/node-versions/...` and, on macOS, `~/Library/Application Support/fnm/node-versions/...`
- Volta: `~/.volta/tools/image/node/<NN>.*/bin/node`
- Homebrew: `/opt/homebrew/opt/node@<NN>/bin/node`, then `/usr/local/opt/node@<NN>/bin/node`
- Windows: `%NVM_HOME%\v<NN>.*\node.exe` (nvm-windows)

In a versions folder, names matching `<NN>.<minor>.<patch>`, with or without `v`, are tried newest first. The first file whose probe shows `NN` is returned as `found`. Nothing is downloaded and no dependency is added.

**`caseReport`** throws "No report yet. Call `check` first." when the Report_File is missing. When the Check_File has `pass: true`, it removes the Open_Marker and sets `closed`. It returns:

- `summary`: "N of M calls match. Verdict: V" with any `not run` names, from a helper `summaryLine(report)` that `commands/check.ts` also uses.
- `diff`: `git diff --no-index --no-color` of the old tarball, unpacked again into a `mkdtemp` folder, against the Revival_Dir, with `a/` and `b/` prefixes and cut at 200 KB. Exit code 1 means differences.
- `auditLines` (non-empty lines, or 0) and `aiCredits` (`report.fix.aiCredits`, or 0).
- `attackInputs` (or `{}`), with `attackSource` "proposed by the investigator through open_case".

**`rerecord`** is the body of `commands/record.ts` moved into `case.ts`; the command keeps its output and calls it.

### Tarball fetch and unpack (`src/tarball.ts`)

```ts
export function fetchTarball(pkg: string, version: string, integrity: string): Promise<Buffer>;
export function unpackTarball(tgz: Buffer, dest: string): void;
```

**Fetch.** With `LICH_TARBALL_CACHE` set and the file present, read `<cache>/<pkg>/-/<base>-<version>.tgz`, where `<base>` is the name after any scope. Otherwise run `npm pack <pkg>@<version> --pack-destination <tmp> --json` through `spawnSync` with `shell: true`, so `npm.cmd` starts on Windows. The name and version must match the npm name and semver patterns before they reach the shell.

**Integrity.** The tarball passes when one `sha512`, `sha384` or `sha256` entry of the lockfile value matches `createHash(algo).update(bytes).digest("base64")`. Otherwise it throws "Integrity of <pkg>@<version> does not match package-lock.json", next step "Run `npm ci` and try again".

**Unpack.** `gunzipSync`, then a small ustar reader over 512-byte blocks. Names come from ustar `prefix/name`, a pax `path=` or a GNU `L` entry. Type `0` or NUL is a file and `5` a folder; other types are skipped and counted in `warnings`. The leading `package/` is stripped. A backslash, a leading `/`, a drive letter or a `..` segment fails the whole unpack, and every target must stay under `dest` after `path.resolve`. Files get mode `0o755` when the owner execute bit is set, otherwise `0o644`.

### MCP server (`src/mcp/server.ts`, `src/mcp/tools.ts`)

`lich-cli mcp` calls `startMcpServer(globals.cwd)`. It uses the SDK low-level `Server` with `StdioServerTransport`, and plain JSON Schema inputs in `tools.ts`. The tools `open_case`, `check`, `report` and `record` each take `package` (string, required); `open_case` also takes `attackInputs` (object of string arrays, optional).

`tools.ts` checks the arguments before calling `case.ts`. A missing `package`, a name that fails the npm name pattern, or an `attackInputs` that is not a map of string arrays gives `{ isError: true, content: [{ type: "text", text: "Argument <name>: <problem>" }] }`. A thrown `CliError` gives a tool error with its message and next step.

Answers use result fields only, never soul calls or the environment. The `check` answer is the verdict, "N of M calls match", the Shortest_Failing_Example as `input`, `old` and `new` lines cut to 500 characters, and the Next Node line when `nextNodeMissing`. The `report` answer lists the attack inputs under "Attack inputs (proposed by the investigator through open_case)" and says when the case was closed. The Project_Dir is `--cwd`, or the folder Kiro starts the server in. Logs go to `process.stderr` only.

### Open case lookup

Both hooks first list `.lich/cases/*/open` under the event's `cwd` with `readdirSync`, and exit 0 at once when there is none. The marker is a case file, so the Protected_Path rules stop an agent deleting it to escape the guard.

### Guard hook (`templates/hooks/guard.mjs`)

The guard is a self-contained Node script that imports only `node:` modules. After the lookup it parses the PreToolUse event from stdin (`cwd`, `tool_name`, `tool_input`). Empty or invalid JSON exits 2 with "guard: the hook input is not valid JSON".

Targets come from `tool_input`. For write tools they are the strings in `path`, `file_path`, `filePath`, `targetFile`, `sourcePath`, `destinationPath` and `paths`. For a `command` string, the command is split on whitespace and `` ; | & < > ( ) ` = ``, quotes are stripped, and every token holding `/`, `\` or `.` is a target.

Each target has `\` replaced by `/` and is resolved against `event.cwd`. Links are resolved with `realpathSync` on the deepest existing ancestor plus the rest of the path, so new files work too. The result is made relative to the real root with `/` separators, compared case-insensitively on Windows. Targets outside the root are left to the agent permissions. A relative path `r` is protected when any of these hold:

- `r` starts with `.lich/souls/`, `.lich/reports/`, `packages/checker/` or `node_modules/@lich/`
- a segment of `r` is `test`, `tests` or `__tests__`, or the last segment matches `/\.(test|spec)\.[^/]+$/`
- `r` matches `.lich/cases/<seg>/<rest>` and `<rest>` does not start with `revival/`, which covers the Open_Marker

The first protected target exits 2 with this on stderr, where `<seg>` is each open case:

```
guard: blocked <r>: <rule>. A Lich case is open. To close it, delete .lich/cases/<seg>/open, or pass the check and call report.
```

Otherwise the guard exits 0.

### Audit hook (`templates/hooks/audit.mjs`)

The audit hook is self-contained too and always exits 0. It collects targets as the guard does, without resolving links. The case is the `<seg>` of the first target under `.lich/cases/<seg>/`, else the only open case, else none and nothing is written. It appends one line:

```json
{"time":"2026-12-01T10:00:00.000Z","tool":"fs_write","input":"path=.lich/cases/url-regex/revival/index.js","ok":true}
```

`input` lists the target paths as `key=value`, a shell command cut to 200 characters, or `package=<name>` for MCP tools (`tool_name` starting `mcp_`). No other key is copied, so file contents and tokens never reach the log. `ok` is `false` when `tool_response` has `success: false`, an `error` field or `isError: true`.

### Power files

- **`plugin.json`**: the `$schema` from Requirement 1.2, `name` `lich-power`, `displayName` "Lich", `version` `0.1.0`, `description`, `author` `{ "name": "Lich" }`, `repository` set to the public repo URL, `license` `MIT`, and `keywords` `["npm", "dead-packages", "revive", "proof"]`.
- **`mcp.json`**: `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` and `mcpServers.lich` set to `{ "type": "stdio", "command": "npx", "args": ["-y", "lich-cli", "mcp"] }`.
- **`templates/hooks/lich.json`**: `version` `v1` and two hooks. `lich-guard` has trigger `PreToolUse`, matcher `write|shell` and command `node .kiro/hooks/guard.mjs`. `lich-audit` has trigger `PostToolUse`, no matcher and command `node .kiro/hooks/audit.mjs`. Both have a 10-second timeout.
- **`templates/workflows/revive.workflow.json`**: `name` `lich-revive`, `inputs` `{ "package": "string", "segment": "string" }`. First a `step` `investigate` with agent `investigator`, whose prompt says to read the advisory and call `open_case` with `attackInputs`. Then a `repeat` `fix-loop` with `maxIterations: 3`, `onMaxIterations: "pause"` and `stopCondition.fileCheck` of `{ path: ".lich/cases/{{segment}}/check.json", jsonPath: "$.pass", value: true }`. Its one `step` uses agent `surgeon` and a prompt that includes `{{investigate.output}}`.
- **`SKILL.md`**: front matter with `name: revive-package` and a description that names dead npm packages and Lich. The body lists the five steps from Requirement 1.10 in order.
- **`INSTRUCTIONS.md`** and **`proof-rules.md`**: short rules. Never edit souls, tests, the checker or case files. Make the smallest change. The check decides whether a fix passes.

The agent templates are exactly these, and both passed `kiro-cli agent validate` on Kiro CLI 3.6.2. `templates/agents/investigator.json`:

```json
{
  "name": "investigator",
  "description": "Reads the soul and the advisory, then opens the Lich case with attack inputs.",
  "prompt": "Read .lich/souls/<seg>.soul.json and the advisory it names. Propose inputs that trigger the advisory, then call open_case with package and attackInputs keyed by advisory ID. Reply with a short plan for the fix. Never edit files.",
  "model": "claude-haiku-5.5",
  "tools": ["read", "@lich", "@power-lich-power-lich"],
  "includeMcpJson": true,
  "includePowers": true,
  "permissions": {
    "rules": [
      { "capability": "fs_read", "match": ["**"], "effect": "allow" },
      { "capability": "mcp", "match": ["lich/*", "power-lich-power-lich/*"], "effect": "allow" },
      { "capability": "fs_write", "match": ["**"], "effect": "deny" },
      { "capability": "shell", "match": ["*"], "effect": "deny" }
    ]
  }
}
```

`templates/agents/surgeon.json`:

```json
{
  "name": "surgeon",
  "description": "Makes the smallest fix to the revival copy and checks it with Lich.",
  "prompt": "Make the smallest change that fixes the case in .kiro/specs/revive-<seg>/. Edit only .lich/cases/<seg>/revival/. Never edit souls, tests, the checker or case files. Call check when done; the check decides whether the fix passes.",
  "model": "claude-sonnet-5.5",
  "tools": ["read", "write", "@lich/check", "@power-lich-power-lich/check"],
  "includeMcpJson": true,
  "includePowers": true,
  "permissions": {
    "rules": [
      { "capability": "fs_write", "match": [".lich/cases/*/revival/**"], "effect": "allow" },
      { "capability": "fs_write", "match": ["**"], "exclude": [".lich/cases/*/revival/**"], "effect": "deny" },
      { "capability": "shell", "match": ["*"], "effect": "deny" }
    ]
  }
}
```

### init command (`src/templates.ts`, `commands/init.ts`)

`templatesDir()` returns `path.join(path.dirname(fileURLToPath(import.meta.url)), "templates")`, which is `dist/templates` in the bundle. `init` copies `agents/*.json` to `.kiro/agents/`, `hooks/*` to `.kiro/hooks/` and `workflows/*` to `.kiro/workflows/` under the Project_Dir.

Each file is `created` when the target is missing, `unchanged` when the bytes match, `kept` when they differ without `--force`, and `overwritten` with it. It prints `<status> <relative path>` per file, then "lich.yml comes from a later step: the pull request that Lich opens will add it.", and exits 0. With `--json` it prints `{ files: [{ path, status }] }`.

### doctor command (`src/doctor-checks.ts`, `commands/doctor.ts`)

```ts
export interface DoctorCheck { name: string; level: "ok" | "warn" | "fail"; detail: string; next?: string }
export function runDoctorChecks(projectDir: string): DoctorCheck[];
```

| Check | Fails when | Next step |
|---|---|---|
| node | `process.versions.node` is below 22.12 | Install Node 22.12 or later |
| git | `git --version` does not start | Install git |
| gh | `gh auth status` exits non-zero or does not start | Run `gh auth login` |
| kiro-cli | it is on the path and `kiro-cli --version` is below 3.4.0 | Update Kiro CLI |
| test script | `package.json` has no `scripts.test` | Add a `test` script to package.json |
| next node | never; warns when `findNextNode()` is `undefined` | `NEXT_NODE_STEP` |

Each process runs through `spawnSync` with a 10-second limit and `shell` on Windows only. A missing `kiro-cli` is `ok`. Each `.lich/cases/<seg>/open` adds a `warn` line: "case <seg> is open, so the Lich hooks are active", next step "Pass the check and call report, or delete .lich/cases/<seg>/open". The command prints `<level> <name>: <detail>`, adding `. Next: <next>` for warn and fail lines. It exits 1 when any line is `fail`, otherwise 0. The `next node` line is `ok next node: <path>`, or `warn next node: no other Node major found. Next: ` plus `NEXT_NODE_STEP`.

### revive command (`commands/revive.ts`)

1. Resolve the Kiro_Bin: `LICH_KIRO_BIN` when set and the file exists, otherwise `kiro-cli` found on `PATH` (with `PATHEXT` on Windows). When none is found, throw `CliError` "Kiro CLI not found", with next step "Install Kiro CLI from kiro.dev, or set LICH_KIRO_BIN", and `EXIT.usage`.
2. When `.kiro/agents/surgeon.json` is missing, run the init copy without `--force` and print its lines.
3. Run `openCase` and print its summary.
4. Spawn the Kiro_Bin with `chat --agent surgeon --agent-engine v3`, plus `--no-interactive` when `KIRO_API_KEY` is set, and "Fix <pkg> as described in .kiro/specs/revive-<seg>/. Edit only .lich/cases/<seg>/revival/." A Kiro_Bin ending in `.js`, `.mjs` or `.cjs` starts with `process.execPath`. `stdio` is `inherit` and the environment is `process.env`, so `KIRO_API_KEY` never appears in arguments, logs or files.
5. Run `runCaseCheck`. On `pass`, print the Report_File path, the summary line and "Next: point package.json overrides at the revival and open a pull request. A later Lich step does this for you." Then exit 0. Otherwise print the Shortest_Failing_Example, the Next Node line when `nextNodeMissing`, and the Report_File path, and exit 1.

### Build (`packages/cli/tsup.config.ts`)

- `noExternal` becomes `[/.*/]`. The published `lich-cli` has no `dependencies`, so everything is bundled.
- `onSuccess` also copies `../lich-power/templates` to `<outDir>/templates` with `cpSync(..., { recursive: true })`, and throws when the folder is missing.
- `package.json` gains `@lich/soul-spec` and `@modelcontextprotocol/sdk` (`^1.32.2`) in `devDependencies`, and `soul-spec` joins the build script before `tsup`.

### Workspace MCP setup

`.kiro/settings/mcp.json` holds `{ "mcpServers": { "lich": { "command": "node", "args": ["packages/cli/dist/bin.js", "mcp"] } } }`.

## Data models

The paths are those of `casePaths`. `pins.json` is `[{ name, version, integrity }]` and `open` is empty. `check.json` is `{ pass, verdict, matched, replayed, firstDifference }`, where `pass` is `verdict === "pass"` and `firstDifference` is `{ soulChecksum, call }` or `null`. There is no new `@lich/core` format.

## Error handling

Commands print a `CliError` through `reportError`; the MCP layer returns it as a tool error and keeps serving. A failed unpack deletes `.revival-tmp/`. The guard fails closed while a case is open, and the audit hook fails open.

## Testing strategy

There are no unit or property tests. `packages/cli/test/power.test.ts` holds the five end-to-end tests from Requirement 11, written in the last task. Before then, each task ends with typecheck, lint and build.

The set-up runs `prepare()` from `test/prepare.ts` and copies `fixtures/recorder/cjs node-test é` into a `mkdtemp` folder. The MCP and revive tests copy `fixtures/checker/souls/url-regex@5.0.0.node<major>.json` to `.lich/souls/url-regex.soul.json`, so `open_case` skips recording and the check replays 15 calls. `LICH_TARBALL_CACHE` points at `fixtures/checker/cache`, so no test uses the network.

1. **MCP**: start `node dist/bin.js mcp --cwd <tmp>` with the SDK `Client` and `StdioClientTransport`. Assert the sorted tool names are `check, open_case, record, report`. Call `open_case` with the inputs from `fixtures/checker/attacks/url-regex@5.0.0.json` and assert the Revival_Dir, Pins_File, Attacks_File and Case_Spec exist. Copy `url-regex-good` over the Revival_Dir, call `check`, and assert "Verdict: pass" and "15 of 15 calls match".
2. **Guard**: feed `{ cwd, tool_name: "fs_write", tool_input: { path: ".lich/souls/url-regex.soul.json" } }`. With `.lich/cases/url-regex/open` present, assert exit 2 and stderr holding that path and the marker path. Without the marker, assert exit 0. With the marker and the path `.lich/cases/url-regex/revival/index.js`, assert exit 0.
3. **init**: run twice on a temp project. Assert six `created` lines and the files after the first run, and six `unchanged` lines and the same bytes after the second. Then run `lich-cli doctor` and, whatever its exit code, assert a line that starts with `ok` or `warn` and contains `next node`.
4. **revive**: set `LICH_KIRO_BIN` to a temp `fake-kiro.mjs` that copies `url-regex-good` into the Revival_Dir, with `KIRO_API_KEY` unset. Assert exit 0 and "Verdict: pass".
5. **Power files**: parse `plugin.json` and `mcp.json` and assert both `$schema` values. When `kiro-cli` is on the path, assert `kiro-cli agent validate --path <file>` exits 0 for each agent template.

There is no new test file. The MCP and revive tests pass `LICH_NEXT_NODE` from CI's environment to the spawned CLI explicitly, so they never depend on the lookup. Without it they fail under `CI` and are skipped locally, as now.

## Decisions

1. Folder `packages/lich-power/`, not `packages/power/`: Requirement 1.1 names it and it matches the plugin name.
2. MCP server in `packages/cli/src/mcp/`: the Power folder has no build, and this removes the import cycle `structure.md` warns about.
3. The investigator calls `open_case` with its attack inputs after reading the advisory. The MCP server process writes `attacks.json`, and the agent's write deny covers only the agent's own write tools.
4. Models `claude-haiku-5.5` (0.06x credits) and `claude-sonnet-5.5` (1.30x): both are in `kiro-cli chat --list-models` on Kiro CLI 3.6.2.
5. Agents use `tools` and `permissions.rules` only: the Kiro reference marks `allowedTools` and `toolsSettings` as CLI 2.x fields that V3 ignores.
6. Hooks stay in the workspace: agent-level `hooks` are CLI only, and the IDE ignores agent files that contain them ([agent config changes](https://kiro.dev/docs/ide/whats-new-v1/agent-config/)). The Open_Marker scopes them to an open case.
7. Both agents set `includePowers: true` and name the Lich tools under both server names: `lich` from the workspace `mcp.json`, and `power-lich-power-lich` when the IDE loads the installed Power. `kiro-cli agent validate` accepted both.
8. `revive` passes `--agent-engine v3`: with `--no-interactive` the default is v2, which does not read `permissions.rules`.
9. Low-level `Server` with JSON Schema, not `McpServer`: `McpServer` needs `zod`, and the SDK is the only new dependency.
10. The test-file rule also applies inside the Revival_Dir: the proof rules forbid editing tests, and a package's own tests are not replayed.
11. `open_case` stops only on the Node check: `gh` and `kiro-cli` are not needed to open a case.
12. Dead reasons come from the advisory IDs: `open_case` makes no network calls.
13. The audit `ok` field reads `success`, `error` and `isError`: the Kiro docs do not show the PostToolUse payload.
14. The repeat pauses at the cap, so a person decides after 3 failed rounds.
15. The Next_Node is looked up among installed Node majors in known folders, not downloaded: a download needs the network and a checked hash. `doctor` warns when none is found, so the user knows why the verdict cannot be `pass`.
16. The Open_Marker freezes the proof inputs: `open_case` writes the sha256 of the soul, the pins and the attack file with `openedAt`, and `check` refuses when any of them changed, however the file was changed. `record` refuses while the case is open, opening it again with other bytes is refused, `report` prints the hashes, and the guard also protects `node_modules/<package>`.

## Needs the other teammate

Pratham reviews the `structure.md` rename and the changes to his CLI files (the stubs, `proof-io.ts`, `lockfile.ts`, and the code moved into `case.ts`). The checker-extras code it uses is merged (#20).
