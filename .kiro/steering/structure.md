---
inclusion: always
---

# Structure

## Layout

```
lich/
├─ .kiro/                specs/, steering/, hooks/, agents/, settings/
├─ packages/
│  ├─ core/              shared types and formats, and their JSON Schemas
│  ├─ scanner/           finds dead packages and computes Pulse
│  ├─ recorder/          require hook and ESM loader hooks that write souls
│  ├─ soul-spec/         turns a soul into a Kiro bugfix spec (plain code)
│  ├─ checker/           old versus new: replay, variants, intended difference,
│  │                     mutation testing, safety checks
│  ├─ forecast/          runs the trained Forecast model in TypeScript
│  ├─ cli/               lich-cli: the commands, including mcp
│  └─ lich-power/        the Kiro Power: static files, no build
├─ apps/web/             Vite + React site, api/ serverless functions
├─ actions/lich-check/   the reusable GitHub Action that lich.yml calls
├─ ml/                   Python, offline
├─ fixtures/             small test projects and known dead packages
└─ docs/
```

## What each part does

- **`packages/core`**: the shared types and formats for the soul, tagged values, the report, the scan result and afterlife paths, plus a JSON Schema for each.
- **`packages/scanner`**: reads the lockfile and checks each package against OSV, npm, GitHub, e18e and Node compatibility. Computes Pulse.
- **`packages/recorder`**: a require hook and ESM loader hooks that wrap a dead package's exports while the project's tests run, and write the soul.
- **`packages/soul-spec`**: turns a soul and the reason the package is dead into a Kiro bugfix spec. Plain code, no AI.
- **`packages/checker`**: runs old and new versions side by side, replays the soul and generated variants, allows only the intended difference, and runs mutation testing and safety checks.
- **`packages/forecast`**: runs the model trained in `ml/`.
- **`packages/cli`**: `lich-cli`, the only published package. It bundles the internal packages and the MCP server.
- **`packages/lich-power`**: the Kiro Power, as static files with no build: `plugin.json`, `mcp.json`, skills, and the agent, hook and workflow templates that `lich-cli init` copies. The MCP server lives in `packages/cli/src/mcp/`.
- **`apps/web`**: the website, and its serverless functions in `api/`.
- **`actions/lich-check`**: the GitHub Action that each user's `lich.yml` calls.
- **`ml/`**: Python code that trains Forecast. Offline only.
- **`fixtures/`**: small test projects and known dead packages for tests.

## Dependencies

- Everything depends on `core`. `core` depends on nothing internal.
- `cli` glues together `scanner`, `recorder`, `soul-spec`, `checker` and `forecast`.
- The MCP server in `packages/cli/src/mcp/` calls the same internal functions as the CLI commands. It must not import the command modules.
- `lich-cli` bundles the MCP server and starts it with `npx lich-cli mcp`. The Power's `mcp.json` runs that command.
- `actions/lich-check` only calls `lich-cli`. It does not import the internal packages.
- `apps/web/api` uses only `scanner`, `forecast` and `core`. User code never runs on our servers, so the web backend never uses `recorder` or `checker`.
