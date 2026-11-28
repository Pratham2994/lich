import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const cliDir = fileURLToPath(new URL("..", import.meta.url));
export const binPath = path.join(cliDir, "dist", "bin.js");

// CI runs the tests before the build, so the tests build the CLI themselves.
// Running tsup's own JS file with Node avoids npm.cmd and npx, which need a shell on Windows.
// Test files run in parallel and tsup cleans its output folder, so a file that needs its own
// copy passes a different outDir.
// The tsup `onSuccess` step copies files from the `dist` folders of core, recorder and checker,
// so those are built first with `tsc -b` (the same way `npm run build` builds them).
function buildInternalPackages(require: NodeRequire): void {
  const tscPkgPath = require.resolve("typescript/package.json");
  const tscBin = path.join(path.dirname(tscPkgPath), "lib", "tsc.js");
  for (const name of ["core", "recorder", "checker"]) {
    const project = path.join(cliDir, "..", name, "tsconfig.build.json");
    const result = spawnSync(process.execPath, [tscBin, "-b", project], { cwd: cliDir, encoding: "utf8", shell: false });
    if (result.status !== 0) throw new Error(`tsc -b failed for @lich/${name}:\n${result.stdout}\n${result.stderr}`);
  }
}

// The newest modification time under a folder, in milliseconds.
function newestMtime(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(full) : statSync(full).mtimeMs);
  }
  return newest;
}

// Four test files build the same `dist` and tsup cleans it, so a build in one file would delete
// the CLI another file is running. A lock folder lets one build at a time, and a build that is
// newer than the sources is not repeated.
function buildDefault(): void {
  const lock = path.join(cliDir, "dist.lock");
  for (let waited = 0; ; waited += 100) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (waited > 120_000) rmSync(lock, { recursive: true, force: true });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  try {
    const sources = [path.join(cliDir, "src"), ...["core", "recorder", "checker", "scanner"].map((n) => path.join(cliDir, "..", n, "src"))];
    const fresh = existsSync(binPath) && statSync(binPath).mtimeMs > Math.max(...sources.map(newestMtime));
    if (!fresh) buildCli(undefined, true);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function buildCli(outDir?: string, locked = false): void {
  if (outDir === undefined && !locked) return buildDefault();
  const require = createRequire(import.meta.url);
  buildInternalPackages(require);
  const tsupPkgPath = require.resolve("tsup/package.json");
  const tsupPkg = JSON.parse(readFileSync(tsupPkgPath, "utf8")) as { bin: { tsup: string } };
  const tsupBin = path.join(path.dirname(tsupPkgPath), tsupPkg.bin.tsup);
  const result = spawnSync(process.execPath, [tsupBin, ...(outDir === undefined ? [] : ["--out-dir", outDir])], { cwd: cliDir, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`tsup failed:\n${result.stderr}`);
}
