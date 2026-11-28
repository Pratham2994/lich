// End-to-end test of the Jest fixture (Requirements 4.2, 4.3, 12.3, 16.1 and 18). It records
// `url-regex` 5.0.0 while the fixture's own Jest runs, and runs the same command without the
// Recorder to check that the project's test results do not change.
//
// The pinned values come from the fixture's source and from the code of `url-regex` 5.0.0, not
// from the Recorder's output: `urlRegex(options)` returns `new RegExp("(?:^...$)", "i")` when
// `options.exact` is set and `new RegExp("...", "ig")` otherwise.
import { realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { SoulCall } from "@lich/core";
import { record } from "../src/run.js";
import {
  checkProjectUnchanged,
  checkSoulDir,
  findCall,
  findCalls,
  FIXTURES,
  gitStatusOf,
  makeTempDir,
  processesOf,
  readJestResults,
  readSoul,
  runWithoutRecorder,
} from "./helpers.js";

// The `integrity` of `node_modules/url-regex` in the fixture's `package-lock.json`.
const URL_REGEX_INTEGRITY =
  "sha512-O08GjTiAFNsSlrUWfqF1jH0H1W3m35ZyadHrGv5krdnmPPoxP27oDTqux/579PtaroiSGm5yma6KT1mHFH6Y/g==";

// The four tests of the fixture, as Jest names them, in code unit order of the name.
const EXPECTED_TESTS = [
  { name: "a full URL is a URL", status: "passed" },
  { name: "finds the URL in a sentence", status: "passed" },
  { name: "not-a-url is not a URL", status: "passed" },
  { name: "the project's setup file ran", status: "passed" },
];

const EXACT_OPTIONS = {
  t: "object",
  v: [{ key: { t: "string", v: "exact" }, value: { t: "boolean", v: true } }],
  proto: "object",
};

// The Instance_Id that the Tagged_Value of a call's result carries.
function resultInstanceId(call: SoulCall): string | undefined {
  const result = call.result as { instanceId?: unknown } | undefined;
  return typeof result?.instanceId === "string" ? result.instanceId : undefined;
}

describe("the Jest fixture", () => {
  test("records url-regex through Jest and leaves the test results unchanged", { timeout: 300_000 }, async () => {
    const projectDir = FIXTURES.jest;
    const withoutDir = makeTempDir();
    const withDir = makeTempDir();
    // The same command for both runs. The recorder adds its own `--setupFiles` flags to its copy.
    const commandFor = (dir: string): string => `npx jest --json --outputFile="${join(dir, "results.json")}"`;
    try {
      const exitWithout = await runWithoutRecorder(commandFor(withoutDir), projectDir);

      const statusBefore = gitStatusOf(projectDir);
      const nodeOptionsBefore = process.env.NODE_OPTIONS;
      const result = await record({ projectDir, target: "url-regex", command: commandFor(withDir) });
      expect(process.env.NODE_OPTIONS).toBe(nodeOptionsBefore);

      // Requirement 16.1: the same exit code and the same tests, each passed, in both runs.
      expect(exitWithout).toBe(0);
      expect(result.exitCode).toBe(0);
      expect(readJestResults(join(withoutDir, "results.json"))).toEqual(EXPECTED_TESTS);
      // Includes "the project's setup file ran": the project's own setup file stayed in the list
      // that the Recorder passed with `--setupFiles` (Requirement 4.2).
      expect(readJestResults(join(withDir, "results.json"))).toEqual(EXPECTED_TESTS);

      // The Record_Result.
      expect(result.soulPath).toBe(join(realpathSync(projectDir), ".lich", "souls", "url-regex.soul.json"));
      expect(result.notWritten).toBeUndefined();
      expect(result.mocked).toBe(false);
      expect(result.otherCopies).toBe(0);
      expect(result.processes).toBe(2);
      expect(result.calls).toBe(6);
      expect(result.notProvable).toBe(0);

      checkProjectUnchanged(projectDir, statusBefore);
      checkSoulDir(projectDir);

      // The Soul_File.
      const soul = readSoul(result.soulPath);
      expect(soul.package).toBe("url-regex");
      expect(soul.version).toBe("5.0.0");
      expect(soul.integrity).toBe(URL_REGEX_INTEGRITY);
      expect(soul.mocked).toBe(false);
      expect(soul.notProvable).toEqual([]);
      expect(soul.calls).toHaveLength(6);
      if (process.env.GITHUB_ACTIONS === "true") {
        expect(soul.source).toEqual({
          kind: "ci",
          repo: process.env.GITHUB_REPOSITORY,
          commit: process.env.GITHUB_SHA,
          runId: process.env.GITHUB_RUN_ID,
        });
      } else {
        expect(soul.source).toEqual({ kind: "local" });
      }

      // Requirement 12.3: each test file has its own Id_Prefix. `find-urls.test.js` makes one
      // method call on a RegExp, and `is-url.test.js` makes two.
      const processes = processesOf(soul);
      expect(new Set(processes.map((entry) => entry.prefix)).size).toBe(2);
      expect(processes.map((entry) => entry.calls).sort((a, b) => a - b)).toEqual([1, 2]);

      // `url-regex` sets `module.exports` to the factory function itself and Jest loads it with
      // `require`, so the Export_Path of a call on it is the empty list: there is no named export.
      //
      // `findUrls`: `urlRegex()` gives a RegExp with the `g` and `i` flags, and `text.match` on it
      // is one `Symbol.match` call on that RegExp. `Symbol.match` runs `exec` inside, and that
      // inner call is left out (Requirement 7.4).
      const factory = findCall(soul, { kind: "call", exportPath: [], args: [] });
      expect(factory.result).toMatchObject({ t: "regexp", flags: "gi", lastIndex: 0 });
      const globalId = resultInstanceId(factory);
      expect(globalId).toEqual(expect.any(String));
      const globalCalls = findCalls(soul, { kind: "method", instanceId: globalId });
      expect(globalCalls).toHaveLength(1);
      expect(globalCalls[0]).toEqual({
        kind: "method",
        instanceId: globalId,
        member: "Symbol.match",
        seq: 0,
        args: [{ t: "string", v: "Read https://example.com/docs today" }],
        result: { t: "array", v: [{ t: "string", v: "https://example.com/docs" }] },
        stateBefore: { lastIndex: { t: "number", v: 0 } },
        stateAfter: { lastIndex: { t: "number", v: 0 } },
      });
      expect(findCalls(soul, { kind: "method", member: "exec" })).toHaveLength(0);

      // `isUrl`: `urlRegex({ exact: true })` gives a RegExp with the `i` flag only, and `.test` on
      // it runs once per test. The text "https://example.com" is a URL, and "not-a-url" is not.
      const exactFactories = findCalls(soul, { kind: "call", exportPath: [], args: [EXACT_OPTIONS as never] });
      expect(exactFactories).toHaveLength(2);
      const exactIds = exactFactories.map(resultInstanceId);
      for (const call of exactFactories) {
        expect(call.result).toMatchObject({ t: "regexp", flags: "i", lastIndex: 0 });
        expect((call.result as { source: string }).source.startsWith("(?:^")).toBe(true);
        expect((call.result as { source: string }).source.endsWith("$)")).toBe(true);
      }
      expect(new Set(exactIds).size).toBe(2);

      const yes = findCall(soul, { kind: "method", member: "test", args: [{ t: "string", v: "https://example.com" }] });
      expect(yes.result).toEqual({ t: "boolean", v: true });
      const no = findCall(soul, { kind: "method", member: "test", args: [{ t: "string", v: "not-a-url" }] });
      expect(no.result).toEqual({ t: "boolean", v: false });
      expect(findCalls(soul, { kind: "method", member: "test" })).toHaveLength(2);
      for (const call of [yes, no]) {
        expect(exactIds).toContain(call.instanceId);
        expect(call.seq).toBe(0);
        expect(call.stateBefore).toEqual({ lastIndex: { t: "number", v: 0 } });
        expect(call.stateAfter).toEqual({ lastIndex: { t: "number", v: 0 } });
      }
      expect(yes.instanceId).not.toBe(no.instanceId);
    } finally {
      rmSync(withoutDir, { recursive: true, force: true });
      rmSync(withDir, { recursive: true, force: true });
    }
  });
});
