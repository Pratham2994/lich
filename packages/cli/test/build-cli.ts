import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const cliDir = fileURLToPath(new URL("..", import.meta.url));
export const binPath = path.join(cliDir, "dist", "bin.js");

// CI runs the tests before the build, so the tests build the CLI themselves.
// Running tsup's own JS file with Node avoids npm.cmd and npx, which need a shell on Windows.
// Test files run in parallel and tsup cleans its output folder, so a file that needs its own
// copy passes a different outDir.
export function buildCli(outDir?: string): void {
  const require = createRequire(import.meta.url);
  const tsupPkgPath = require.resolve("tsup/package.json");
  const tsupPkg = JSON.parse(readFileSync(tsupPkgPath, "utf8")) as { bin: { tsup: string } };
  const tsupBin = path.join(path.dirname(tsupPkgPath), tsupPkg.bin.tsup);
  const result = spawnSync(process.execPath, [tsupBin, ...(outDir === undefined ? [] : ["--out-dir", outDir])], { cwd: cliDir, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`tsup failed:\n${result.stderr}`);
}
