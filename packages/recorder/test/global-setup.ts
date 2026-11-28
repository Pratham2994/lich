// Vitest global setup for the Recorder's end-to-end tests. It runs once before the suite:
// it builds `@lich/core` and then `@lich/recorder` (the bundle reads core's `dist/`, and `record`
// points at `dist/register.cjs` and `dist/jest-setup.cjs`), then installs every fixture's pinned
// dependencies with `npm ci`. CI runs `npm test` before `npm run build`, so the tests cannot count
// on an earlier build.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const fixturesDir = join(repoRoot, "fixtures", "recorder");

// Written into `node_modules` after a good `npm ci`, so a second run with the same package.json and
// package-lock.json skips the install. `npm ci` deletes `node_modules`, so the stamp goes with it.
const STAMP_FILE = ".lich-recorder-ci-stamp";

// The outer `npm test` may have been started with `--workspace`. A child npm would read that from
// the environment and look for the workspace in a fixture.
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^npm_config_(workspaces?|include_workspace_root)$/i.test(key)) delete env[key];
  }
  return env;
}

// `shell: true` so `npm` (npm.cmd on Windows) starts. The command is one string with no
// user-supplied part. `cwd` goes to the operating system as it is, so a non-ASCII folder works.
function run(command: string, cwd: string): void {
  const result = spawnSync(command, {
    cwd,
    env: childEnv(),
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) throw new Error(`"${command}" in ${cwd} did not start: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stdout}\n${result.stderr}`.trim().slice(-4000);
    throw new Error(`"${command}" in ${cwd} exited with code ${String(result.status)}.\n${output}`);
  }
}

function stampOf(fixture: string): string {
  const hash = createHash("sha256");
  for (const name of ["package.json", "package-lock.json"]) {
    hash.update(readFileSync(join(fixture, name)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function installFixture(fixture: string): void {
  const stampPath = join(fixture, "node_modules", STAMP_FILE);
  const stamp = stampOf(fixture);
  if (existsSync(stampPath) && readFileSync(stampPath, "utf8") === stamp) return;
  run("npm ci", fixture);
  writeFileSync(stampPath, stamp);
}

export default function setup(): void {
  run("npm run build --workspace @lich/core", repoRoot);
  run("npm run build --workspace @lich/recorder", repoRoot);

  // A fixture is a folder that has its own package-lock.json. `esm-target` has none: it is only
  // packed into the mocha fixture's tarball.
  const fixtures = readdirSync(fixturesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(fixturesDir, entry.name, "package-lock.json")))
    .map((entry) => join(fixturesDir, entry.name))
    .sort();
  for (const fixture of fixtures) installFixture(fixture);
}
