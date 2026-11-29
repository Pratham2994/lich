# Implementation Plan: Power

## Overview

The Power is static files in `packages/lich-power/`; the logic is in `packages/cli`, with `src/case.ts` shared by the MCP tools and `revive`. Each task owns the files it lists. No unit or property tests: tasks 1 to 6 end with root `npm run typecheck`, `lint` and `build`; task 7 writes the end-to-end tests.

## Tasks

- [ ] 1. Write the Power files, the structure note and the workspace MCP setup
  - Later tasks use `readPins`, `readAttacks` and `nextNodePath` from `packages/cli/src/check-inputs.ts`, and `extensionsFor` from `@lich/checker`.
  - Owns: `packages/lich-power/plugin.json`, `mcp.json`, `skills/revive-package/SKILL.md`, `dev.kiro/INSTRUCTIONS.md`, `dev.kiro/steering/proof-rules.md`, `templates/agents/investigator.json`, `templates/agents/surgeon.json`, `templates/hooks/lich.json`, `templates/workflows/revive.workflow.json`; `.kiro/settings/mcp.json`; `.kiro/steering/structure.md`.
  - `plugin.json`: `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, `name` `lich-power`, `displayName` "Lich", `version` `0.1.0`, `description`, `author` `{ "name": "Lich" }`, `repository` the repo URL, `license` `MIT`, `keywords` `["npm", "dead-packages", "revive", "proof"]`. No component fields.
  - `mcp.json`: `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`, `mcpServers.lich` = `{ "type": "stdio", "command": "npx", "args": ["-y", "lich-cli", "mcp"] }`.
  - `templates/hooks/lich.json` (stays): `version` `v1`; `lich-guard`: `PreToolUse`, matcher `write|shell`, `node .kiro/hooks/guard.mjs`; `lich-audit`: `PostToolUse`, no matcher, `node .kiro/hooks/audit.mjs`; timeout 10 seconds each.
  - `investigator.json` and `surgeon.json`: copy the design's two JSON blocks ("Power files") exactly. With `kiro-cli` on the path, `kiro-cli agent validate --path <file>` exits 0 for each.
  - `revive.workflow.json`: `name` `lich-revive`, `inputs` `{ "package": "string", "segment": "string" }`. Node 1: `step` `investigate`, agent `investigator`: read the advisory, then call `open_case` with `package` and `attackInputs`. Node 2: `repeat` `fix-loop`, `maxIterations: 3`, `onMaxIterations: "pause"`, `stopCondition.fileCheck` `{ "path": ".lich/cases/{{segment}}/check.json", "jsonPath": "$.pass", "value": true }`, around one `step` with agent `surgeon` whose prompt includes `{{investigate.output}}`.
  - `SKILL.md`: front matter `name: revive-package`, description naming dead npm packages and Lich. Steps: `lich-cli init` when `.kiro/agents/surgeon.json` is missing; investigator reads the advisory and calls `open_case` with `attackInputs`; fix through the `revive` workflow, else `investigator` then `surgeon`; `check` after each fix, up to 3 tries; `report` and show it.
  - `INSTRUCTIONS.md` and `proof-rules.md`: never edit souls, tests, the checker or case files; make the smallest change; the check decides.
  - `.kiro/settings/mcp.json`: `{ "mcpServers": { "lich": { "command": "node", "args": ["packages/cli/dist/bin.js", "mcp"] } } }`.
  - `structure.md`: `packages/power` becomes `packages/lich-power` (static, no build); the MCP server is in `packages/cli/src/mcp/`.
  - _Requirements: 1.1 to 1.11, 10.1_

- [ ] 2. Write the guard and audit hook scripts
  - Owns: `packages/lich-power/templates/hooks/guard.mjs` and `audit.mjs`.
  - Both import only `node:` modules. With no `.lich/cases/*/open` under the event's `cwd`, exit 0 at once. Else read stdin as a JSON event (`cwd`, `tool_name`, `tool_input`, `tool_response`).
  - Targets: strings in `path`, `file_path`, `filePath`, `targetFile`, `sourcePath`, `destinationPath` and the `paths` array. A `command` string is split on whitespace and `` ; | & < > ( ) ` = ``, quotes stripped, keeping tokens holding `/`, `\` or `.`.
  - Guard: empty or invalid JSON exits 2 with "guard: the hook input is not valid JSON". Replace `\` with `/`, resolve against `event.cwd`, `realpathSync` the deepest existing ancestor plus the rest, then make it relative to the real root (`/` separators, case-insensitive on Windows). Targets outside the root are allowed.
  - `r` is protected when it starts with `.lich/souls/`, `.lich/reports/`, `packages/checker/` or `node_modules/@lich/`; or a segment is `test`, `tests` or `__tests__`, or the last segment matches `/\.(test|spec)\.[^/]+$/`; or it is `.lich/cases/<seg>/<rest>` with `<rest>` not starting `revival/` (covers `open`). The test-file rule applies inside the Revival_Dir too.
  - The first protected target exits 2 with this stderr, one sentence per open `<seg>`: `guard: blocked <r>: <rule>. A Lich case is open. To close it, delete .lich/cases/<seg>/open, or pass the check and call report.` Otherwise exit 0.
  - Audit: always exits 0, swallowing errors. Same targets, links not resolved. Case: the `<seg>` of the first target under `.lich/cases/<seg>/`, else the only open case, else none. Append to `.lich/cases/<seg>/audit.jsonl`: `{"time":"<ISO>","tool":"<tool_name>","input":"<summary>","ok":<bool>}`.
  - `input` is target paths as `key=value`, a shell command cut to 200 characters, or `package=<name>` for `mcp_` tools. No other key. `ok` is `false` when `tool_response` has `success: false`, `error` or `isError: true`.
  - _Requirements: 5.1 to 5.6, 6.1 to 6.4_

- [ ] 3. Add tarball fetch and unpack, paths, lockfile integrity, Next Node lookup and doctor
  - Owns: `packages/cli/src/tarball.ts`, `src/doctor-checks.ts`, `src/proof-io.ts`, `src/lockfile.ts`, `src/next-node.ts` (new), `src/commands/doctor.ts`.
  - `proof-io.ts`: export `segment(pkg)` and `casePaths(projectDir, pkg)`, absolute `{ dir, revival, pins, attacks, check, audit, open, spec, soul, report }`: `dir` `.lich/cases/<seg>` holds `revival/`, `pins.json`, `attacks.json`, `check.json`, `audit.jsonl`, `open`; `spec` `.kiro/specs/revive-<seg>`; `soul` `.lich/souls/<seg>.soul.json`; `report` `.lich/reports/<seg>.json`.
  - `lockfile.ts`: `readLockfile` also returns the integrity.
  - `tarball.ts`: `fetchTarball(pkg, version, integrity): Promise<Buffer>` and `unpackTarball(tgz, dest): void`.
  - Fetch: read `<cache>/<pkg>/-/<base>-<version>.tgz` (`<base>` is the name after any scope) when `LICH_TARBALL_CACHE` is set and it exists. Else check the name (npm pattern) and version (semver), then run `npm pack <pkg>@<version> --pack-destination <tmp> --json` with `spawnSync` and `shell: true`.
  - Integrity: pass when a `sha512`, `sha384` or `sha256` lockfile entry equals `createHash(algo).update(bytes).digest("base64")`. Else throw `CliError` "Integrity of <pkg>@<version> does not match package-lock.json", next step "Run `npm ci` and try again".
  - Unpack: `gunzipSync`, then ustar over 512-byte blocks. Names: `prefix/name`, pax `x` `path=`, GNU `L`; skip pax `g`. Types `0`/NUL file, `5` folder, others skipped and counted. Strip the first segment. A backslash, leading `/`, drive letter or `..` segment fails the unpack; every target stays under `dest` after `path.resolve`. Mode `0o755` when the owner execute bit is set, else `0o644`.
  - `next-node.ts`: export `NEXT_NODE_STEP` = `"install Node 22 or 24 (the one you are not running) or set LICH_NEXT_NODE to its node binary; without it the verdict cannot be pass"` and `findNextNode(): { path: string; source: "env" | "found" } | undefined`. Probe: `execFileSync(path, ["--version"], { timeout: 5000, encoding: "utf8" })`, major from `/^v(\d+)\./`. A set `LICH_NEXT_NODE` gives `env` when its major differs from the running one, else `undefined`.
  - Unset: `NN` is 24 on Node 22, 22 on Node 24, else `undefined`. Search order (`~` is `os.homedir()`): nvm `~/.nvm/versions/node/v<NN>.*/bin/node`; fnm `$FNM_DIR/node-versions/v<NN>.*/installation/bin/node` when set, then `~/.local/share/fnm/node-versions/...`, then on macOS `~/Library/Application Support/fnm/node-versions/...`; Volta `~/.volta/tools/image/node/<NN>.*/bin/node`; Homebrew `/opt/homebrew/opt/node@<NN>/bin/node`, then `/usr/local/opt/node@<NN>/bin/node`; Windows `%NVM_HOME%\v<NN>.*\node.exe`. Folder names `<NN>.<minor>.<patch>`, with or without `v`, newest first. First probe showing `NN` gives `found`. No download, no new dependency.
  - `doctor-checks.ts`: `runDoctorChecks(projectDir): DoctorCheck[]` with `{ name, level: "ok" | "warn" | "fail", detail, next? }`. Fails: `node` below 22.12 ("Install Node 22.12 or later"); `git` when `git --version` fails to start ("Install git"); `gh` when `gh auth status` exits non-zero or fails to start ("Run `gh auth login`"); `kiro-cli` when on the path and below 3.4.0 ("Update Kiro CLI"), missing is ok; `test script` when `package.json` has no `scripts.test` ("Add a `test` script to package.json"). `spawnSync`, 10-second limit, `shell` on Windows only. Versions via `/(\d+)\.(\d+)\.(\d+)/`.
  - `next node` line, never `fail`: `ok next node: <path>`, or when `findNextNode()` is `undefined`, `warn next node: no other Node major found. Next: ` plus `NEXT_NODE_STEP`.
  - Each `.lich/cases/<seg>/open` adds a `warn`: detail "case <seg> is open, so the Lich hooks are active", next "Pass the check and call report, or delete .lich/cases/<seg>/open".
  - `commands/doctor.ts`: print `<level> <name>: <detail>`, adding `. Next: <next>` for warn and fail. Exit 1 when any line is `fail`, else 0.
  - _Requirements: 3.3 to 3.6, 8.1 to 8.9_

- [ ] 4. Add the init command and the build changes
  - Owns: `packages/cli/src/templates.ts`, `src/commands/init.ts`, `packages/cli/tsup.config.ts`, `packages/cli/package.json`. Needs task 1 (its templates).
  - `templatesDir()` is `templates/` beside the bundle (`import.meta.url`), so `dist/templates`.
  - Copy under the Project_Dir: `agents/*.json` to `.kiro/agents/`, `hooks/*` to `.kiro/hooks/`, `workflows/*` to `.kiro/workflows/`. Six files: two agents, `lich.json`, `guard.mjs`, `audit.mjs`, `revive.workflow.json`.
  - Status per file: `created` (missing), `unchanged` (same bytes), `kept` (differs, no `--force`), `overwritten` (`--force`). Export the copy for `revive`.
  - Print `<status> <relative path>` per file, then "lich.yml comes from a later step: the pull request that Lich opens will add it." Exit 0. `--json` prints `{ files: [{ path, status }] }`.
  - `tsup.config.ts`: `noExternal: [/.*/]`. `onSuccess` also runs `cpSync("../lich-power/templates", "<outDir>/templates", { recursive: true })`, throwing when the source is missing. Keep the `core.cjs` build.
  - `package.json`: add `@lich/soul-spec` and `@modelcontextprotocol/sdk` `^1.32.2` to `devDependencies`, and build `soul-spec` before `tsup`. Run `npm install`.
  - _Requirements: 7.1 to 7.7_

- [ ] 5. Add the shared case module
  - Owns: `packages/cli/src/case.ts`, `src/commands/check.ts`, `src/commands/record.ts`. Needs tasks 3 and 4.
  - Exports `openCase`, `runCaseCheck`, `caseReport`, `rerecord`, `loadSoul` and `summaryLine`, shaped as in the design's "Shared case module". Failures are `CliError`s; no command imports.
  - `openCase(projectDir, pkg, attackInputs?)`: (1) `runDoctorChecks`; only a `node` failure stops, others go into `warnings`. (2) Missing Soul_File: `rerecord`. (3) `readLockfile`. (4) `fetchTarball`; a mismatch throws before any Case_Dir write. (5) Keep an existing Revival_Dir (`revivalKept: true`); else unpack into `<case>/.revival-tmp/`, rename to `revival/`, delete `.revival-tmp/` on failure. (6) Write `pins.json` as the `DependencyPin[]` `readPins` reads. (7) With `attackInputs`, the server writes `attacks.json`; without, report an existing one or `null`. (8) `soulToSpec` with `revivalDir` relative to the Project_Dir (`/`), the soul as `{ fileName: ".lich/souls/<seg>.soul.json", soul }` and `badInputs` from the Attacks_File. `deadReasons`: one `advisory` entry per ID, `{ id, aliases: [], severity: "unknown", range: "=<version>", fixed: "none" }`, or is empty. Replace the four spec files. (9) Write empty `.lich/cases/<seg>/open`.
  - `runCaseCheck`: `loadSoul` (moved from `commands/check.ts`), then `@lich/checker` `check()` with `souls: [soul]`, `oldPackage: { name, version: soul.version, pins: readPins(pinsFile), tarballCache: LICH_TARBALL_CACHE }`, `newDir` the Revival_Dir, `aiCredits: 0`, `extensions: extensionsFor({ attacks, nextNode })`. `attacks` is `readAttacks(attacksFile)` when the file exists. `nextNode` is `await nextNodePath(LICH_NEXT_NODE)` (from `src/check-inputs.ts`) when set, so a bad path throws as `check --next-node` does, else `findNextNode()?.path`. Write the Report_File as `check` does, then `check.json` with exactly `{ pass, verdict, matched, replayed, firstDifference }`: `pass` is `verdict === "pass"`, `firstDifference` is `{ soulChecksum, call }` or `null`. `shortestFailing`: the `report.failures` entry with the shortest `JSON.stringify(input)`. `environment-mismatch` throws `mismatchMessage`.
  - `nextNodeMissing` is true when the verdict is `fail`, `matched === replayed > 0`, no `report.advisories` entry has status `fail`, and the only `report.safety` entry with status `fail` or `not run` is `node-versions` with `not run`.
  - `caseReport`: no Report_File throws "No report yet. Call `check` first." With `check.json` `pass: true`, remove `.lich/cases/<seg>/open`, set `closed: true`. Return `summary` from `summaryLine(report)` ("N of M calls match. Verdict: V" plus any `not run` names); `diff` from `git diff --no-index --no-color` of the old tarball re-unpacked into a `mkdtemp` folder against the Revival_Dir, prefixes `a/` and `b/`, exit 1 means differences, cut at 200 KB; `auditLines` (non-empty lines, or 0); `aiCredits` (`report.fix.aiCredits`, or 0); `attackInputs` (or `{}`); `attackSource` "proposed by the investigator through open_case".
  - `rerecord`: the body of `commands/record.ts`, returning `{ soul, calls }`. `check.ts` and `record.ts` call these, output unchanged.
  - _Requirements: 2.2, 3.1 to 3.11, 4.1 to 4.9_

- [ ] 6. Add the MCP server and the revive command
  - Owns: `packages/cli/src/mcp/server.ts`, `src/mcp/tools.ts`, `src/commands/mcp.ts`, `src/commands/revive.ts`. Needs tasks 4 and 5.
  - `startMcpServer(projectDir)`: low-level `Server` from `@modelcontextprotocol/sdk/server/index.js`, `StdioServerTransport` from `.../server/stdio.js`, `ListToolsRequestSchema` and `CallToolRequestSchema` from `.../types.js`. No `McpServer`, no `zod`.
  - Tools, plain JSON Schema inputs in `tools.ts`: `open_case` (`package` string required, optional `attackInputs` object of string arrays), and `check`, `report`, `record` (`package` string required).
  - A missing or invalid `package`, or a bad `attackInputs`, returns `{ isError: true, content: [{ type: "text", text: "Argument <name>: <problem>" }] }`. A `CliError` becomes a tool error with its next step; the server keeps serving.
  - Next Node line, added when `nextNodeMissing`: `The node-versions check did not run: no other Node major was found. Next: ` plus `NEXT_NODE_STEP`.
  - Answers use result fields, never soul data. `check` returns the verdict, "N of M calls match", the Shortest_Failing_Example as `input`, `old` and `new` lines, each cut to 500 characters, and the Next Node line. `report` lists the attack inputs under "Attack inputs (proposed by the investigator through open_case)" and says when the case was closed.
  - Logs go to `process.stderr` only. Project_Dir is `--cwd` or the start folder. `commands/mcp.ts` calls `startMcpServer(globals.cwd)`, returning when the transport closes.
  - `revive <package>`: (1) Kiro_Bin is `LICH_KIRO_BIN` when set and present, else `kiro-cli` on `PATH` (`PATHEXT` on Windows). None: `CliError` "Kiro CLI not found", next "Install Kiro CLI from kiro.dev, or set LICH_KIRO_BIN", `EXIT.usage`. (2) Missing `.kiro/agents/surgeon.json`: run the init copy without `--force`, print its lines. (3) `openCase`, print the summary. (4) Spawn the Kiro_Bin with `chat --agent surgeon --agent-engine v3`, plus `--no-interactive` when `KIRO_API_KEY` is set, and the prompt "Fix <pkg> as described in .kiro/specs/revive-<seg>/. Edit only .lich/cases/<seg>/revival/." A Kiro_Bin ending `.js`, `.mjs` or `.cjs` starts with `process.execPath`. `stdio: "inherit"`, `cwd` the Project_Dir, `env` `process.env` unchanged. (5) `runCaseCheck`. On pass print the Report_File path, the summary line and "Next: point package.json overrides at the revival and open a pull request. A later Lich step does this for you.", exit 0. Else print the Shortest_Failing_Example, the Next Node line, and the Report_File path, exit 1.
  - _Requirements: 2.1 to 2.5, 4.9, 9.1 to 9.8_

- [ ] 7. Write and run the end-to-end tests, then commit
  - Owns: `packages/cli/test/power.test.ts`. Needs tasks 1 to 6.
  - Set-up: `prepare()` (`test/prepare.ts`) builds the CLI and installs `fixtures/recorder/cjs node-test é`; copy it to a `mkdtemp` folder. Copy `fixtures/checker/souls/url-regex@5.0.0.node<major>.json` to `.lich/souls/url-regex.soul.json` (15 calls; no recording). `LICH_TARBALL_CACHE` is `fixtures/checker/cache`. No network.
  - MCP test: start `node dist/bin.js mcp --cwd <tmp>` with the SDK `Client` and `StdioClientTransport`. Sorted tool names equal `["check", "open_case", "record", "report"]`. `open_case` with the inputs in `fixtures/checker/attacks/url-regex@5.0.0.json`; the Revival_Dir, `pins.json`, `attacks.json` and `.kiro/specs/revive-url-regex/` exist. Copy `fixtures/checker/revivals/url-regex-good` over the Revival_Dir; `check` text holds "Verdict: pass" and "15 of 15 calls match".
  - Guard test: feed `{ cwd, tool_name: "fs_write", tool_input: { path: ".lich/souls/url-regex.soul.json" } }`. With `.lich/cases/url-regex/open`: exit 2, stderr holds both paths. No marker: exit 0. Marker back, path `.lich/cases/url-regex/revival/index.js`: exit 0.
  - Init test: `init` twice on a temp project: six `created` lines and the files, then six `unchanged` lines and the same bytes. Then `lich-cli doctor`, ignoring its exit code: assert a line starting `ok` or `warn` that contains `next node`.
  - Revive test: `LICH_KIRO_BIN` is a temp `fake-kiro.mjs` copying `url-regex-good` into the Revival_Dir, `KIRO_API_KEY` unset: exit 0, "Verdict: pass".
  - Power files test: `plugin.json` and `mcp.json` parse with their `$schema` values. With `kiro-cli` on the path, `kiro-cli agent validate --path <file>` exits 0 per agent template; else skip.
  - No extra test file for the lookup. The MCP and revive tests pass `LICH_NEXT_NODE` from the environment to the spawned CLI explicitly, never relying on the lookup. Without it they fail under `CI` and skip locally. Expected values are fixed.
  - `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` pass on Node 22 and Node 24.
  - Tick every task, commit and push.
  - _Requirements: 11.1 to 11.9_

## Notes

- Commit and push after each top-level task, on branch `p2/power`.
- Tasks 1 and 3 to 6 touch Pratham's files; see the design's "Needs the other teammate".

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2", "3"] },
    { "id": 1, "tasks": ["4"] },
    { "id": 2, "tasks": ["5"] },
    { "id": 3, "tasks": ["6"] },
    { "id": 4, "tasks": ["7"] }
  ]
}
```
