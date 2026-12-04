// End-to-end test of bug 14: the Recorder's own handler on an async iterator step marked the
// promise as handled, so a project that ignored a rejected step no longer got its
// `unhandledRejection` event while recording, and its test failed only under the Recorder.
// The project is written to a temporary folder: a local package whose async generator throws,
// and two scripts, one that ignores the rejected step and one that awaits it in a try block.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { record } from "../src/run.js";
import { makeTempDir, readSoul, runWithoutRecorder } from "./helpers.js";

const TARGET = "lich-fake-iter";

const IGNORED = `
const { failing } = require("${TARGET}");
const seen = [];
process.on("unhandledRejection", (reason) => seen.push(reason));
failing().next();
setTimeout(() => {
  process.exitCode = seen.length === 1 && seen[0] instanceof Error && seen[0].message === "boom" ? 0 : 1;
}, 50);
`;

const HANDLED = `
const { failing } = require("${TARGET}");
const seen = [];
process.on("unhandledRejection", (reason) => seen.push(reason));
(async () => {
  let caught;
  try {
    await failing().next();
  } catch (error) {
    caught = error;
  }
  setTimeout(() => {
    process.exitCode = seen.length === 0 && caught instanceof Error && caught.message === "boom" ? 0 : 1;
  }, 50);
})();
`;

const dirs: string[] = [];

function project(script: string): string {
  const dir = makeTempDir("lich-recorder-iter-");
  dirs.push(dir);
  mkdirSync(join(dir, "node_modules", TARGET), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "iter-project", version: "0.0.0", private: true, scripts: { test: "node run.js" }, dependencies: { [TARGET]: "1.0.0" } }),
  );
  writeFileSync(
    join(dir, "package-lock.json"),
    JSON.stringify({
      name: "iter-project",
      version: "0.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "iter-project", version: "0.0.0", dependencies: { [TARGET]: "1.0.0" } },
        [`node_modules/${TARGET}`]: { version: "1.0.0", integrity: `sha512-${"A".repeat(86)}==` },
      },
    }),
  );
  writeFileSync(join(dir, "node_modules", TARGET, "package.json"), JSON.stringify({ name: TARGET, version: "1.0.0", main: "index.js" }));
  writeFileSync(join(dir, "node_modules", TARGET, "index.js"), 'exports.failing = async function* failing() { throw new Error("boom"); };\n');
  writeFileSync(join(dir, "run.js"), script);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("an async iterator step that rejects", () => {
  test.each([
    ["ignored, so the project's unhandledRejection listener sees it", IGNORED],
    ["handled, so the listener stays quiet", HANDLED],
  ])("%s, with and without the Recorder", async (_name, script) => {
    const dir = project(script);
    expect(await runWithoutRecorder("npm test", dir)).toBe(0);

    const result = await record({ projectDir: dir, target: TARGET });
    expect(result.exitCode).toBe(0);
    expect(result.calls).toBe(1);
    expect(result.notProvable).toBe(0);

    const soul = readSoul(result.soulPath);
    expect(soul.calls[0]?.result).toMatchObject({
      t: "iterator",
      async: true,
      yields: [],
      end: { kind: "throw", value: { t: "error", name: "Error", message: "boom" } },
    });
  }, 120_000);
});
