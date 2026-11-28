// Shared set-up for the record and check end-to-end tests. CI runs the tests before the build,
// so the tests build what they need themselves.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { binPath, buildCli, cliDir } from "./build-cli.js";

export const repoRoot = path.resolve(cliDir, "..", "..");
export const recorderFixture = path.join(repoRoot, "fixtures", "recorder", "cjs node-test é");

// The outer `npm test` may have been started with `--workspace`. A child npm would read that from
// the environment and look for the workspace in a fixture.
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^npm_config_(workspaces?|include_workspace_root)$/i.test(key)) delete env[key];
  }
  return env;
}

// `shell: true` so `npm` (npm.cmd on Windows) starts. Each command is a fixed string.
function run(command: string, cwd: string): void {
  const result = spawnSync(command, { cwd, env: childEnv(), shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error !== undefined) throw new Error(`"${command}" did not start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`"${command}" exited with code ${String(result.status)}.\n${`${result.stdout}\n${result.stderr}`.slice(-4000)}`);
  }
}

// Builds the three internal packages, installs the recorder fixture and builds the CLI. The built
// CLI must sit in `packages/cli/dist`: the bundled recorder and checker find their runtime files
// and `@lich/core` relative to it. Returns the path to bin.js.
export function prepare(): string {
  for (const name of ["core", "recorder", "checker"]) run(`npm run build --workspace @lich/${name}`, repoRoot);
  if (!existsSync(path.join(recorderFixture, "node_modules"))) run("npm ci", recorderFixture);
  buildCli();
  return binPath;
}