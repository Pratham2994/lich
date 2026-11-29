# Implementation Plan: Power

## Overview

The Power is static files in `packages/lich-power/`; all logic goes into `packages/cli`, with a shared `src/case.ts` behind the MCP tools and `revive`. Each task owns the files it lists and carries the values its subagent needs. Tasks in one wave can run in parallel. No unit or property tests: tasks 1 to 6 end with `npm run typecheck`, `npm run lint` and `npm run build` from the root, all passing; task 7 writes the end-to-end tests.

## Tasks

- [ ] 1. Write the Power files, the structure note and the workspace MCP setup
  - Precondition for every task: `p2/checker-extras` is merged into `main`, and `main` into `p2/power`. Later tasks use its `readPins`, `readAttacks`, `nextNodePath`, `extensionsFor` and `tsup.config.ts`.
  - Owns: `packages/lich-power/plugin.json`, `mcp.json`, `skills/revive-package/SKILL.md`, `dev.kiro/INSTRUCTIONS.md`, `dev.kiro/steering/proof-rules.md`, `templates/agents/investigator.json`, `templates/agents/surgeon.json`, `templates/hooks/lich.json`, `templates/workflows/revive.workflow.json`; `.kiro/settings/mcp.json`; `.kiro/steering/structure.md`.
  - `plugin.json`: `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, `name` `lich-power`, `displayName` "Lich", `version` `0.1.0`, a `description`, `author` `{ "name": "Lich" }`, `repository` set to the public repo URL, `license` `MIT`, `keywords` `["npm", "dead-packages", "revive", "proof"]`. No component fields.
  - `mcp.json`: `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`, `mcpServers.lich` = `{ "type": "stdio", "command": "npx", "args": ["-y", "lich-cli", "mcp"] }`.
  - `templates/hooks/lich.json`: `version` `v1`. Hook `lich-guard`: trigger `PreToolUse`, matcher `write|shell`, command `node .kiro/hooks/guard.mjs`. Hook `lich-audit`: trigger `PostToolUse`, no matcher, command `node .kiro/hooks/audit.mjs`. Both have a 10-second timeout.
  - `investigator.json`: model `claude-haiku-5.5`, `tools: ["read", "@lich"]`, `includeMcpJson: true`. `permissions.rules` allow `fs_read` on `**` and `mcp` on `lich/*`, and deny `fs_write` and `shell` on `**`. Prompt: read the Case_Spec and advisory, reply with a short plan and attack inputs for `open_case`.
  - `surgeon.json`: model `claude-sonnet-5.5`, `tools: ["read", "write", "@lich/check"]`, `includeMcpJson: true`. `permissions.rules` allow `fs_write` on `.lich/cases/*/revival/**`, deny `fs_write` on `**` with `exclude: [".lich/cases/*/revival/**"]`, deny `shell` on `**`. Prompt: make the smallest change, edit only the Revival_Dir, call `check` when done.
  - `revive.workflow.json`: `name` `lich-revive`, `inputs` `{ "package": "string", "segment": "string" }`. Node 1: `step`, id `investigate`, agent `investigator`. Node 2: `repeat`, id `fix-loop`, `maxIterations: 3`, `onMaxIterations: "pause"`, `stopCondition.fileCheck` `{ "path": ".lich/cases/{{segment}}/check.json", "jsonPath": "$.pass", "value": true }`, holding one `step` with agent `surgeon` and a prompt that includes `{{investigate.output}}`.
  - `SKILL.md`: front matter `name: revive-package` and a description naming dead npm packages and Lich. The body lists in order: run `lich-cli init` when `.kiro/agents/surgeon.json` is missing; call `open_case`; hand the fix to the `revive` workflow, else `investigator` then `surgeon`; call `check` after each fix, up to 3 tries; call `report` and show the result.
  - `INSTRUCTIONS.md` and `proof-rules.md`: short rules. Never edit souls, tests, the checker or case files. Make the smallest change. The check decides whether a fix passes.
  - `.kiro/settings/mcp.json`: `{ "mcpServers": { "lich": { "command": "node", "args": ["packages/cli/dist/bin.js", "mcp"] } } }`.
  - `structure.md`: rename `packages/power` to `packages/lich-power` (static Power files, no build), and say the MCP server lives in `packages/cli/src/mcp/`. This needs Pratham's review.
  - _Requirements: 1.1 to 1.10, 10.1_

- [ ] 2. Write the guard and audit hook scripts
  - Owns: `packages/lich-power/templates/hooks/guard.mjs`, `packages/lich-power/templates/hooks/audit.mjs`.
  - Both import only `node:` modules and read stdin as a JSON event (`cwd`, `tool_name`, `tool_input`, `tool_response`).
  - Targets: for write tools, the strings in `path`, `file_path`, `filePath`, `targetFile`, `sourcePath`, `destinationPath` and `paths` (an array). For a `command` string, split it on whitespace and `` ; | & < > ( ) ` = ``, strip quotes, and keep every token holding `/`, `\` or `.`.
  - Guard: empty or invalid JSON exits 2 with "guard: the hook input is not valid JSON". Replace `\` with `/`, resolve against `event.cwd`, then `realpathSync` the deepest existing ancestor and add the rest back. Make it relative to the real root with `/` separators, compared case-insensitively on Windows.
  - A relative path `r` is protected when it starts with `.lich/souls/`, `.lich/reports/`, `packages/checker/` or `node_modules/@lich/`; or a segment is `test`, `tests` or `__tests__`, or the last segment matches `/\.(test|spec)\.[^/]+$/`; or it matches `.lich/cases/<seg>/<rest>` where `<rest>` does not start with `revival/`. The test-file rule also applies inside the Revival_Dir.
  - The first protected target exits 2 with `guard: blocked <r>: <rule>` on stderr. Otherwise exit 0.
  - Audit: always exits 0, and any error is swallowed. Collect targets the same way without resolving links. The case is the `<seg>` of the first target under `.lich/cases/<seg>/`, else the only folder in `.lich/cases/` when there is exactly one, else write nothing. Append one line to `.lich/cases/<seg>/audit.jsonl`: `{"time":"<ISO>","tool":"<tool_name>","input":"<summary>","ok":<bool>}`.
  - The audit `input` is the target paths as `key=value`, a shell command cut to 200 characters, or `package=<name>` for MCP tools (`tool_name` starting `mcp_`). Copy no other key. `ok` is `false` when `tool_response` has `success: false`, an `error` field or `isError: true`.
  - _Requirements: 5.1 to 5.5, 6.1 to 6.3_

- [ ] 3. Add tarball fetch and unpack, paths, lockfile integrity and doctor
  - Owns: `packages/cli/src/tarball.ts`, `src/doctor-checks.ts`, `src/proof-io.ts`, `src/lockfile.ts`, `src/commands/doctor.ts`.
  - `proof-io.ts`: export `segment(pkg)`. Add `casePaths(projectDir, pkg)` returning absolute `{ dir, revival, pins, attacks, check, audit, spec, soul, report }`: `dir` is `.lich/cases/<seg>`, with `revival/`, `pins.json`, `attacks.json`, `check.json`, `audit.jsonl` inside; `spec` is `.kiro/specs/revive-<seg>`; `soul` is `.lich/souls/<seg>.soul.json`; `report` is `.lich/reports/<seg>.json`.
  - `lockfile.ts`: `readLockfile` also returns the package integrity.
  - `tarball.ts`: `fetchTarball(pkg, version, integrity): Promise<Buffer>` and `unpackTarball(tgz, dest): void`.
  - Fetch: when `LICH_TARBALL_CACHE` is set and `<cache>/<pkg>/-/<base>-<version>.tgz` exists (`<base>` is the name after any scope), read it. Otherwise check the name against the npm name pattern and the version against a semver pattern, then run `npm pack <pkg>@<version> --pack-destination <tmp> --json` with `spawnSync` and `shell: true`.
  - Integrity: the lockfile value may hold several `<algo>-<base64>` entries. Pass when one `sha512`, `sha384` or `sha256` entry equals `createHash(algo).update(bytes).digest("base64")`. Otherwise throw `CliError` "Integrity of <pkg>@<version> does not match package-lock.json", next step "Run `npm ci` and try again".
  - Unpack: `gunzipSync`, then a ustar reader over 512-byte blocks. Names: `prefix/name`, pax `x` `path=`, GNU `L`; skip pax `g`. Types `0`/NUL file, `5` folder, others skipped and counted. Strip the first path segment. A backslash, a leading `/`, a drive letter or a `..` segment fails the whole unpack, and every target must stay under `dest` after `path.resolve`. Mode `0o755` when the owner execute bit is set, else `0o644`.
  - `doctor-checks.ts`: `runDoctorChecks(projectDir): DoctorCheck[]` with `{ name, ok, detail, next? }`. Checks: `node` fails below 22.12 (next "Install Node 22.12 or later"); `git` fails when `git --version` does not start ("Install git"); `gh` fails when `gh auth status` exits non-zero or does not start ("Run `gh auth login`"); `kiro-cli` fails when on the path and below 3.4.0 ("Update Kiro CLI"), and a missing `kiro-cli` is ok; `test script` fails when `package.json` has no `scripts.test` ("Add a `test` script to package.json"). `spawnSync` with a 10-second limit and `shell` on Windows only. Versions via `/(\d+)\.(\d+)\.(\d+)/`.
  - `commands/doctor.ts`: print `ok <name>: <detail>` or `fail <name>: <detail>. Next: <next>`. Exit 0 when all pass, else 1.
  - _Requirements: 3.3 to 3.6, 8.1 to 8.7_

- [ ] 4. Add the init command and the build changes
  - Owns: `packages/cli/src/templates.ts`, `src/commands/init.ts`, `packages/cli/tsup.config.ts`, `packages/cli/package.json`. Needs task 1, because the build copies the templates.
  - `templatesDir()` returns `templates/` beside the bundle file (`import.meta.url`), so `dist/templates`.
  - Copy map under the Project_Dir: `agents/*.json` to `.kiro/agents/`, `hooks/*` to `.kiro/hooks/`, `workflows/*` to `.kiro/workflows/`. That is six files.
  - Status per file: `created` when the target is missing, `unchanged` when the bytes match, `kept` when they differ without `--force`, `overwritten` with `--force`. Export the copy for `revive`.
  - Output: `<status> <relative path>` per file, then "lich.yml comes from a later step: the pull request that Lich opens will add it." Exit 0. With `--json`, print `{ files: [{ path, status }] }`.
  - `tsup.config.ts`: `noExternal: [/.*/]`. `onSuccess` also runs `cpSync("../lich-power/templates", "<outDir>/templates", { recursive: true })` and throws when the source is missing. Keep the checker-extras `core.cjs` build.
  - `package.json`: add `@lich/soul-spec` and `@modelcontextprotocol/sdk` `^1.32.2` to `devDependencies`, and build `soul-spec` before `tsup` in the build script. Run `npm install`.
  - _Requirements: 7.1 to 7.7_

- [ ] 5. Add the shared case module
  - Owns: `packages/cli/src/case.ts`, `src/commands/check.ts`, `src/commands/record.ts`. Needs tasks 3 and 4.
  - Exports `openCase`, `runCaseCheck`, `caseReport`, `rerecord`, `loadSoul` and `summaryLine`, with the result shapes in the design's "Shared case module" section. Failures are `CliError`s. No command module imports.
  - `openCase(projectDir, pkg, attackInputs?)`: (1) `runDoctorChecks`; only the `node` check stops the case, other failures go into `warnings`. (2) Missing Soul_File: call `rerecord`. (3) `readLockfile`. (4) `fetchTarball`; a mismatch throws before any write to the Case_Dir. (5) Keep an existing Revival_Dir (`revivalKept: true`); else unpack into `<case>/.revival-tmp/` and rename it to `revival/`, deleting `.revival-tmp/` on failure. (6) Write `pins.json` as the `DependencyPin[]` array `readPins` reads. (7) With `attackInputs`, write `attacks.json`; without, report an existing one or `null`. (8) Call `soulToSpec` with `revivalDir` relative to the Project_Dir with `/` separators, the soul as `{ fileName: ".lich/souls/<seg>.soul.json", soul }` and `badInputs` from the Attacks_File. `deadReasons` holds one `advisory` entry per advisory ID, `{ id, aliases: [], severity: "unknown", range: "=<version>", fixed: "none" }`, or is empty. Replace the four spec files.
  - `runCaseCheck`: `loadSoul` (moved here from `commands/check.ts`), then `check()` from `@lich/checker` with `souls: [soul]`, `oldPackage: { name, version: soul.version, pins: readPins(pinsFile), tarballCache: LICH_TARBALL_CACHE }`, `newDir` = Revival_Dir, `aiCredits: 0`, `extensions: extensionsFor({ attacks, nextNode })`. `attacks` is `readAttacks(attacksFile)` when the file exists; `nextNode` is `await nextNodePath(LICH_NEXT_NODE)` when set. Write the Report_File as `check` does, then `check.json` with exactly `{ pass, verdict, matched, replayed, firstDifference }`, where `pass` is `verdict === "pass"` and `firstDifference` is `{ soulChecksum, call }` or `null`. `shortestFailing` is the `report.failures` entry with the shortest `JSON.stringify(input)`. An `environment-mismatch` throws with the existing `mismatchMessage`.
  - `caseReport`: missing Report_File throws "No report yet. Call `check` first." Else return `summary` from `summaryLine(report)` ("N of M calls match. Verdict: V" plus any `not run` names); `diff` from `git diff --no-index --no-color` of the old tarball unpacked again into a `mkdtemp` folder against the Revival_Dir, prefixes rewritten to `a/` and `b/`, exit code 1 meaning differences, cut at 200 KB; `auditLines` (non-empty lines, or 0); `aiCredits` (`report.fix.aiCredits`, or 0); `attackInputs` (or `{}`).
  - `rerecord`: the body of `commands/record.ts` moved here, returning `{ soul, calls }`.
  - `commands/check.ts` and `record.ts` call these and keep their output unchanged.
  - _Requirements: 2.2, 3.1 to 3.10, 4.1 to 4.7_

- [ ] 6. Add the MCP server and the revive command
  - Owns: `packages/cli/src/mcp/server.ts`, `src/mcp/tools.ts`, `src/commands/mcp.ts`, `src/commands/revive.ts`. Needs tasks 4 and 5.
  - `startMcpServer(projectDir)` uses the low-level `Server` from `@modelcontextprotocol/sdk/server/index.js`, `StdioServerTransport` from `.../server/stdio.js`, and `ListToolsRequestSchema` and `CallToolRequestSchema` from `.../types.js`. No `McpServer` and no `zod`.
  - Tools, with plain JSON Schema inputs in `tools.ts`: `open_case` (`package` string required, `attackInputs` object of string arrays optional), `check`, `report` and `record` (each `package` string required).
  - A missing `package`, a name failing the npm name pattern, or a bad `attackInputs` returns `{ isError: true, content: [{ type: "text", text: "Argument <name>: <problem>" }] }`. A `CliError` becomes a tool error with its next step; the server keeps serving.
  - Answers are short text from result fields only, never soul data. `check` returns the verdict, "N of M calls match" and the Shortest_Failing_Example as `input`, `old` and `new` lines, each cut to 500 characters.
  - Logs go to `process.stderr` only. The Project_Dir is `--cwd` or the start folder. `commands/mcp.ts` calls `startMcpServer(globals.cwd)` and returns when the transport closes.
  - `revive <package>`: (1) Kiro_Bin is `LICH_KIRO_BIN` when set and the file exists, else `kiro-cli` on `PATH` (with `PATHEXT` on Windows). None found: `CliError` "Kiro CLI not found", next "Install Kiro CLI from kiro.dev, or set LICH_KIRO_BIN", `EXIT.usage`. (2) Missing `.kiro/agents/surgeon.json`: run the init copy without `--force` and print its lines. (3) `openCase`, print its summary. (4) Spawn the Kiro_Bin with `chat --agent surgeon --agent-engine v3`, plus `--no-interactive` when `KIRO_API_KEY` is set, and the prompt "Fix <pkg> as described in .kiro/specs/revive-<seg>/. Edit only .lich/cases/<seg>/revival/." A Kiro_Bin ending `.js`, `.mjs` or `.cjs` starts with `process.execPath`. `stdio: "inherit"`, `cwd` the Project_Dir, `env` is `process.env` unchanged. (5) `runCaseCheck`. On pass print the Report_File path, the summary line and "Next: point package.json overrides at the revival and open a pull request. A later Lich step does this for you.", exit 0. Else print the Shortest_Failing_Example and the Report_File path, exit 1.
  - _Requirements: 2.1 to 2.5, 9.1 to 9.7_

- [ ] 7. Write and run the end-to-end tests, then commit
  - Owns: `packages/cli/test/power.test.ts`. Needs every earlier task.
  - Set-up: `prepare()` from `test/prepare.ts` builds the CLI and installs `fixtures/recorder/cjs node-test é`; copy that project into a `mkdtemp` folder. Copy `fixtures/checker/souls/url-regex@5.0.0.node<major>.json` to `.lich/souls/url-regex.soul.json` (15 calls; `open_case` skips recording). Set `LICH_TARBALL_CACHE` to `fixtures/checker/cache`. No test uses the network.
  - MCP test: start `node dist/bin.js mcp --cwd <tmp>` with the SDK `Client` and `StdioClientTransport`. Sorted tool names equal `["check", "open_case", "record", "report"]`. Call `open_case` with the inputs from `fixtures/checker/attacks/url-regex@5.0.0.json`; the Revival_Dir, `pins.json`, `attacks.json` and `.kiro/specs/revive-url-regex/` exist. Copy `fixtures/checker/revivals/url-regex-good` over the Revival_Dir, call `check` with `LICH_NEXT_NODE` set; the text holds "Verdict: pass" and "15 of 15 calls match".
  - Guard test: feed `{ cwd, tool_name: "fs_write", tool_input: { path: ".lich/souls/url-regex.soul.json" } }`; exit 2 and stderr holds that path. A path inside the Revival_Dir exits 0.
  - Init test: run `init` twice on a temp project. First run: six `created` lines and the six files. Second run: six `unchanged` lines and the same bytes.
  - Revive test: `LICH_KIRO_BIN` is a temp `fake-kiro.mjs` that copies `url-regex-good` into the Revival_Dir, `KIRO_API_KEY` unset. Exit 0 and "Verdict: pass".
  - Power files test: `plugin.json` and `mcp.json` parse and carry their `$schema` values. When `kiro-cli` is on the path, `kiro-cli agent validate --path <file>` exits 0 for each agent template; otherwise skip that check.
  - Without `LICH_NEXT_NODE`, tests that need it fail under `CI` and skip locally, as in checker-extras. Expected values are plain fixed values.
  - Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`, on Node 22 and on Node 24. All pass.
  - Tick every task in this file, then commit and push per AGENTS.md with one short imperative subject and no AI credit or co-author trailers.
  - _Requirements: 11.1 to 11.9_

## Notes

- Commit and push after each top-level task, on branch `p2/power`.
- Tasks 1 and 3 to 6 change Pratham's files; see the design's "Needs the other teammate".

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
