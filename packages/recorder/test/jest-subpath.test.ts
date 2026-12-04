// End-to-end test of bug 27: under Jest, an app that loads a package by a path inside it, such as
// `require("lodash/get")`, was not recorded, because Jest's own module registry never reaches the
// Recorder's `require` hook. The fixture runs two Jest test files against lodash 4.17.21:
//   get-subpath.test.js: `require("lodash/get")`, one call.
//   root.test.js: `require("lodash")`, one `_.get` call, which must record as before.
// lodash's own entry (lodash.js) never requires get.js, so the sub-path is safe to wrap.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { record } from "../src/run.js";
import { checkSoulDir, FIXTURES, readSoul } from "./helpers.js";

const PROJECT = FIXTURES.jestSubpath;

describe("Jest fixture that loads the Target by sub-path", () => {
  test(
    "records the call made through lodash/get with its sub-path",
    async () => {
      rmSync(join(PROJECT, ".lich"), { recursive: true, force: true });
      try {
        const result = await record({ projectDir: PROJECT, target: "lodash" });

        expect(result.exitCode).toBe(0);
        expect(result.notWritten).toBeUndefined();
        expect(result.mocked).toBe(false);
        expect(result.processes).toBe(2);
        expect(result.calls).toBe(2);
        expect(result.notProvable).toBe(0);

        const soul = readSoul(result.soulPath);
        expect(soul.package).toBe("lodash");
        expect(soul.version).toBe("4.17.21");
        const calls = soul.calls.map((call) => ({ subpath: call.subpath, exportPath: call.exportPath, result: call.result }));
        expect(calls).toEqual(
          expect.arrayContaining([
            { subpath: "get", exportPath: [], result: { t: "number", v: 1 } },
            { subpath: undefined, exportPath: ["get"], result: { t: "number", v: 2 } },
          ]),
        );

        checkSoulDir(PROJECT);
      } finally {
        rmSync(join(PROJECT, ".lich"), { recursive: true, force: true });
      }
    },
    300_000,
  );
});
