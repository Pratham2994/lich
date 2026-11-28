// End-to-end test of the CommonJS fixture (Requirement 18): records `url-regex` 5.0.0 through the
// project's own `npm test` (`node --test`, one process per test file), then checks the soul against
// values worked out by hand from the fixture's source and from what `url-regex` documents.
//
// The pinned calls, by test file:
//   is-url.test.js (process 1): two `urlRegex({ exact: true })` factory calls, each followed by one
//     `test` call on the RegExp it returned.                                         = 4 calls
//   text.test.js (process 2): `urlRegex()` for `listUrls`, then `Symbol.match`; `urlRegex()` for
//     `wrapUrls`, then `Symbol.replace` with two replacer `callback` calls.           = 6 calls
// Ten Soul_Calls in all. `url-regex` has no capture groups, so each replacer call gets three
// arguments: the match, its offset and the whole text. Nothing the recorder cannot capture is
// returned, so there are no Not_Provable_Entries.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { behaviourIdsOf, type TaggedValue } from "@lich/core";
import { describe, expect, test } from "vitest";
import { record } from "../src/run.js";
import {
  checkProjectUnchanged,
  checkSoulDir,
  findCall,
  findCalls,
  FIXTURES,
  gitStatusOf,
  processesOf,
  readJunitResults,
  readSoul,
  runWithoutRecorder,
} from "./helpers.js";

const PROJECT = FIXTURES.cjsNodeTest;
const RESULTS_FILE = join(PROJECT, "test-results.xml");

// Copied from the `integrity` of `node_modules/url-regex` in the fixture's package-lock.json.
const URL_REGEX_INTEGRITY =
  "sha512-O08GjTiAFNsSlrUWfqF1jH0H1W3m35ZyadHrGv5krdnmPPoxP27oDTqux/579PtaroiSGm5yma6KT1mHFH6Y/g==";

// The four tests of the fixture, sorted by name as `readJunitResults` sorts them.
const PINNED_TESTS = [
  { name: "a full URL is a URL", status: "passed" },
  { name: "lists the URLs in a text", status: "passed" },
  { name: "not-a-url is not a URL", status: "passed" },
  { name: "wraps each URL in a text", status: "passed" },
];

const TEXT = "See https://example.com and http://example.org/docs here";

const str = (v: string): TaggedValue => ({ t: "string", v });
const num = (v: number): TaggedValue => ({ t: "number", v });
const LAST_INDEX_ZERO = { lastIndex: num(0) };

describe("CommonJS fixture with node --test", () => {
  test(
    "records url-regex and keeps the project's results",
    async () => {
      // A `.lich` folder from an earlier run would hide a recorder that wrote nothing this time.
      rmSync(join(PROJECT, ".lich"), { recursive: true, force: true });
      try {
        const statusBefore = gitStatusOf(PROJECT);
        const nodeOptionsBefore = process.env.NODE_OPTIONS;

        // No `command`, so `record` runs the default `npm test`.
        const result = await record({ projectDir: PROJECT, target: "url-regex" });

        expect(process.env.NODE_OPTIONS).toBe(nodeOptionsBefore);
        expect(result.exitCode).toBe(0);
        expect(result.notWritten).toBeUndefined();
        expect(result.mocked).toBe(false);
        expect(result.otherCopies).toBe(0);
        expect(result.processes).toBe(2);
        expect(result.calls).toBe(10);
        expect(result.notProvable).toBe(0);
        expect(result.soulPath).toBeTypeOf("string");

        // The test file results of the run with the Recorder, read before the next run replaces them.
        const withRecorder = readJunitResults(RESULTS_FILE);
        expect(withRecorder).toEqual(PINNED_TESTS);

        const soul = readSoul(result.soulPath);
        expect(soul.package).toBe("url-regex");
        expect(soul.version).toBe("5.0.0");
        expect(soul.integrity).toBe(URL_REGEX_INTEGRITY);
        expect(soul.mocked).toBe(false);
        expect(soul.notProvable).toEqual([]);
        expect(soul.calls).toHaveLength(10);
        expect(soul.env.node).toBe(process.versions.node);
        expect(soul.env.platform).toBe(process.platform);

        // 14.7 and 14.8: the soul says where it was recorded.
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

        // The ids on the calls name two Test_Processes: two calls with an id in the first, four in the second.
        const idCounts = processesOf(soul).map((p) => p.calls).sort((a, b) => a - b);
        expect(idCounts).toEqual([2, 4]);

        expect(findCalls(soul, { kind: "call" })).toHaveLength(4);
        expect(findCalls(soul, { kind: "method" })).toHaveLength(4);
        expect(findCalls(soul, { kind: "callback" })).toHaveLength(2);
        expect(findCalls(soul, { kind: "get" })).toHaveLength(0);
        expect(findCalls(soul, { kind: "construct" })).toHaveLength(0);

        // The two `urlRegex({ exact: true })` calls and the two `urlRegex()` calls. The export is the
        // function itself, so its Export_Path is empty.
        const exactOptions: TaggedValue = {
          t: "object",
          v: [{ key: str("exact"), value: { t: "boolean", v: true } }],
          proto: "object",
        };
        expect(findCalls(soul, { kind: "call", exportPath: [], args: [exactOptions] })).toHaveLength(2);
        const plainFactoryCalls = findCalls(soul, { kind: "call", exportPath: [], args: [] });
        expect(plainFactoryCalls).toHaveLength(2);

        // test("not-a-url") is false, on the RegExp that `urlRegex({ exact: true })` returned.
        const notUrlTest = findCall(soul, { kind: "method", member: "test", args: [str("not-a-url")] });
        expect(notUrlTest.result).toEqual({ t: "boolean", v: false });
        expect(notUrlTest.thrown).toBeUndefined();
        expect(notUrlTest.seq).toBe(0);
        expect(notUrlTest.stateBefore).toEqual(LAST_INDEX_ZERO);
        expect(notUrlTest.stateAfter).toEqual(LAST_INDEX_ZERO);
        const exactInstanceId = notUrlTest.instanceId;
        expect(exactInstanceId).toMatch(/^\d+-\d+-[0-9a-f]+-i\d+$/);

        const fullUrlTest = findCall(soul, { kind: "method", member: "test", args: [str("https://example.com")] });
        expect(fullUrlTest.result).toEqual({ t: "boolean", v: true });
        expect(fullUrlTest.seq).toBe(0);
        expect(fullUrlTest.stateBefore).toEqual(LAST_INDEX_ZERO);
        expect(fullUrlTest.stateAfter).toEqual(LAST_INDEX_ZERO);
        expect(fullUrlTest.instanceId).not.toBe(exactInstanceId);

        // The factory call that returned that RegExp carries its Instance_Id, and `behaviourIdsOf`
        // gives that id for the call (6.5). The exact RegExp has the `i` flag only.
        const exactFactoryPosition = soul.calls.findIndex(
          (call) => call.kind === "call" && (call.result as { instanceId?: string } | undefined)?.instanceId === exactInstanceId,
        );
        expect(exactFactoryPosition).toBeGreaterThanOrEqual(0);
        const exactFactory = soul.calls[exactFactoryPosition];
        expect(exactFactory?.exportPath).toEqual([]);
        expect(exactFactory?.args).toEqual([exactOptions]);
        const exactResult = exactFactory?.result as { t: string; flags: string; source: string; lastIndex: number } | undefined;
        expect(exactResult?.t).toBe("regexp");
        expect(exactResult?.flags).toBe("i");
        expect(exactResult?.lastIndex).toBe(0);
        // `url-regex` wraps the pattern as `(?:^...$)` when `exact` is true.
        expect(exactResult?.source.startsWith("(?:^")).toBe(true);
        expect(exactResult?.source.endsWith("$)")).toBe(true);
        expect([...behaviourIdsOf(soul, exactFactoryPosition)]).toEqual([exactInstanceId]);

        // Nothing is recorded inside a recorded call, so `Symbol.match` and `Symbol.replace` leave out
        // the `exec` calls they make on the RegExp.
        expect(findCalls(soul, { kind: "method", member: "exec" })).toHaveLength(0);

        // text.match(urlRegex()): the two URLs of the text, on a `g` and `i` RegExp.
        const match = findCall(soul, { kind: "method", member: "Symbol.match" });
        expect(match.args).toEqual([str(TEXT)]);
        expect(match.result).toEqual({ t: "array", v: [str("https://example.com"), str("http://example.org/docs")] });
        expect(match.seq).toBe(0);
        // A `g` match starts at 0 and ends at 0, because the last search fails and resets `lastIndex`.
        expect(match.stateBefore).toEqual(LAST_INDEX_ZERO);
        expect(match.stateAfter).toEqual(LAST_INDEX_ZERO);
        const matchFactoryPosition = soul.calls.findIndex(
          (call) => call.kind === "call" && (call.result as { instanceId?: string } | undefined)?.instanceId === match.instanceId,
        );
        expect(matchFactoryPosition).toBeGreaterThanOrEqual(0);
        expect(soul.calls[matchFactoryPosition]?.args).toEqual([]);
        expect((soul.calls[matchFactoryPosition]?.result as { flags?: string } | undefined)?.flags).toBe("gi");
        expect([...behaviourIdsOf(soul, matchFactoryPosition)]).toEqual([match.instanceId]);

        // text.replace(urlRegex(), fn): one outer call, then one `callback` call for each URL.
        const replaces = findCalls(soul, { kind: "method", member: "Symbol.replace" });
        expect(replaces).toHaveLength(1);
        const replace = replaces[0];
        expect(replace?.seq).toBe(0);
        expect(replace?.stateBefore).toEqual(LAST_INDEX_ZERO);
        expect(replace?.stateAfter).toEqual(LAST_INDEX_ZERO);
        expect(replace?.result).toEqual(str("See <https://example.com> and <http://example.org/docs> here"));
        expect(replace?.instanceId).not.toBe(match.instanceId);
        expect(replace?.args).toHaveLength(2);
        expect(replace?.args[0]).toEqual(str(TEXT));
        // The replacer is an anonymous arrow function with one parameter.
        const replacer = replace?.args[1] as { t: string; callbackId: string; name: string; length: number } | undefined;
        expect(replacer?.t).toBe("function");
        expect(replacer?.name).toBe("");
        expect(replacer?.length).toBe(1);

        const replacePosition = soul.calls.indexOf(replace as NonNullable<typeof replace>);
        const callbacks = findCalls(soul, { kind: "callback", callbackId: replacer?.callbackId });
        expect(callbacks).toHaveLength(2);
        expect(callbacks.map((call) => call.duringCall)).toEqual([replacePosition, replacePosition]);
        // 4 is the length of "See "; 28 adds the 19 characters of the first URL and " and ".
        expect(callbacks.map((call) => call.args)).toEqual([
          [str("https://example.com"), num(4), str(TEXT)],
          [str("http://example.org/docs"), num(28), str(TEXT)],
        ]);
        expect(callbacks.map((call) => call.result)).toEqual([
          str("<https://example.com>"),
          str("<http://example.org/docs>"),
        ]);

        // 13.10 is checked by `readSoul`. 16.3: the project and the Soul_Dir are as 2.7 and R-D7 say.
        checkProjectUnchanged(PROJECT, statusBefore);
        checkSoulDir(PROJECT);

        // The same command without the Recorder gives the same exit code and the same results (16.1).
        const exitWithout = await runWithoutRecorder("npm test", PROJECT);
        expect(exitWithout).toBe(0);
        expect(readJunitResults(RESULTS_FILE)).toEqual(PINNED_TESTS);
        checkProjectUnchanged(PROJECT, statusBefore);
      } finally {
        rmSync(join(PROJECT, ".lich"), { recursive: true, force: true });
      }
    },
    // Two runs of `npm test`, each of which starts npm, node --test and two test processes.
    180_000,
  );
});
