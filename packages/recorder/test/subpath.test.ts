// End-to-end test of bug 19: an app that loads a package by a path inside it, such as
// `require("uuid/v4")`, got "The Target never loaded" and no soul. The fixture loads uuid 3.4.0
// three ways, one test file each (one process each under `node --test`):
//   require-subpath.test.js: `require("uuid/v4")`, one call with fixed random bytes.
//   import-subpath.test.mjs: ESM `import "uuid/v1.js"` (a CommonJS file), one call with a fixed
//     clock, and an `import` of uuid's package.json, which is data and must not be recorded.
//   require-root.test.js: `require("uuid")`, one call, which must record as before.
// Three Soul_Calls in all; the two sub-path calls carry their sub-path so the checker replays them
// through the same module.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { record } from "../src/run.js";
import { checkSoulDir, FIXTURES, readSoul } from "./helpers.js";

const PROJECT = FIXTURES.subpath;

describe("fixture that loads the Target by sub-path", () => {
  test(
    "records calls made through uuid/v4 and uuid/v1.js with their sub-paths",
    async () => {
      rmSync(join(PROJECT, ".lich"), { recursive: true, force: true });
      try {
        const result = await record({ projectDir: PROJECT, target: "uuid" });

        expect(result.exitCode).toBe(0);
        expect(result.notWritten).toBeUndefined();
        expect(result.mocked).toBe(false);
        expect(result.processes).toBe(3);
        expect(result.calls).toBe(3);
        expect(result.notProvable).toBe(0);

        const soul = readSoul(result.soulPath);
        expect(soul.package).toBe("uuid");
        expect(soul.version).toBe("3.4.0");
        expect(soul.mocked).toBe(false);
        expect(soul.notProvable).toEqual([]);

        const bySubpath = soul.calls.map((call) => ({ kind: call.kind, subpath: call.subpath, exportPath: call.exportPath }));
        expect(bySubpath).toEqual(
          expect.arrayContaining([
            { kind: "call", subpath: "v4", exportPath: [] },
            { kind: "call", subpath: "v1.js", exportPath: [] },
            { kind: "call", subpath: undefined, exportPath: [] },
          ]),
        );

        const v4 = soul.calls.find((call) => call.subpath === "v4");
        expect(v4?.result).toEqual({ t: "string", v: "02020202-0202-4202-8202-020202020202" });

        checkSoulDir(PROJECT);
      } finally {
        rmSync(join(PROJECT, ".lich"), { recursive: true, force: true });
      }
    },
    120_000,
  );
});
