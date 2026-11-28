// End-to-end test of the Vitest fixture (Requirements 18.2, 18.4, 18.5, 18.7, 18.8, 18.11): one
// recording per pool, `forks` and then `threads`, both on the one fixture folder. Vitest runs the
// tests of a file in order, so the two runs never overlap in that folder.
//
// The pinned values come from the fixture's tests and from what `url-regex` 5.0.0 documents and
// does, worked out by hand, not from a recorded soul.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { SoulCall, TaggedValue } from "@lich/core";
import { record } from "../src/run.js";
import {
  FIXTURES,
  checkProjectUnchanged,
  checkSoulDir,
  findCall,
  findCalls,
  gitStatusOf,
  makeTempDir,
  readSoul,
  readVitestResults,
  runWithoutRecorder,
  withoutVitestEnv,
} from "./helpers.js";

const fixture = FIXTURES.esmVitest;

// `url-regex` 5.0.0 as the fixture's `package-lock.json` pins it.
const URL_REGEX_INTEGRITY =
  "sha512-O08GjTiAFNsSlrUWfqF1jH0H1W3m35ZyadHrGv5krdnmPPoxP27oDTqux/579PtaroiSGm5yma6KT1mHFH6Y/g==";

// The four tests of the fixture, sorted by name as `readVitestResults` sorts them.
const TEST_NAMES = [
  "accepts a full URL",
  "finds nothing in plain text",
  "finds the URL in a sentence",
  "rejects text that is not a URL",
] as const;

// Tagged_Values of the fixture's inputs and results, written out by hand.
const str = (v: string): TaggedValue => ({ t: "string", v });
const num = (v: number): TaggedValue => ({ t: "number", v });
const bool = (v: boolean): TaggedValue => ({ t: "boolean", v });
const options = (key: string): TaggedValue => ({
  t: "object",
  v: [{ key: str(key), value: bool(true) }],
  proto: "object",
});
const lastIndex = (v: number): Record<string, TaggedValue> => ({ lastIndex: num(v) });

const SENTENCE = "Read https://example.com/docs today";
const SENTENCE_URL = "https://example.com/docs";

// What `exec` returns for SENTENCE: the matched text, then `index` (the 5 characters of "Read "),
// `input` and `groups` as own properties of the array (Requirement 4.2 of the Core_Package).
const SENTENCE_MATCH: TaggedValue = {
  t: "array",
  v: [str(SENTENCE_URL)],
  props: [
    { key: str("index"), value: num(5) },
    { key: str("input"), value: str(SENTENCE) },
    { key: str("groups"), value: { t: "undefined" } },
  ],
};

// A global RegExp (`strict` gives the `g` flag) moves `lastIndex` to the end of the match, which
// is 5 + 24 = 29, and back to 0 after a miss.
const SENTENCE_END = 5 + SENTENCE_URL.length;

function instanceIdOf(call: SoulCall): string {
  const value = call.result;
  if (value?.t !== "regexp" || value.instanceId === undefined) {
    throw new Error(`The result of the call is not a RegExp with an Instance_Id: ${JSON.stringify(value)}`);
  }
  return value.instanceId;
}

function regexpOf(call: SoulCall): { source: string; flags: string; lastIndex: number } {
  const value = call.result;
  if (value?.t !== "regexp") throw new Error(`The result of the call is not a RegExp: ${JSON.stringify(value)}`);
  return value;
}

async function recordWithPool(pool: "forks" | "threads"): Promise<void> {
  const resultsDir = makeTempDir("lich-vitest-with-");
  const plainDir = makeTempDir("lich-vitest-without-");
  // The fixture sits inside the repo's npm workspace root, so the inner Vitest would use the same
  // `node_modules/.vitest-cache` as the outer one and the two can clash at startup. The inner run
  // keeps its module cache off.
  const commandFor = (dir: string): string =>
    `npx vitest run --pool=${pool} --fsModuleCache=false --reporter=json --outputFile="${join(dir, "results.json")}"`;
  const statusBefore = gitStatusOf(fixture);
  const nodeOptionsBefore = process.env.NODE_OPTIONS;

  try {
    // The run with the Recorder.
    const result = await withoutVitestEnv(() =>
      record({ projectDir: fixture, target: "url-regex", command: commandFor(resultsDir) }),
    );
    expect(process.env.NODE_OPTIONS).toBe(nodeOptionsBefore);

    expect(result.exitCode).toBe(0);
    expect(result.notWritten).toBeUndefined();
    expect(result.mocked).toBe(false);
    expect(result.otherCopies).toBe(0);
    // One worker per test file (two) unless the pool shares one, so 1 or 2.
    expect(result.processes).toBeGreaterThanOrEqual(1);
    expect(result.processes).toBeLessThanOrEqual(2);
    // Four factory calls, two `test` calls and two `exec` calls.
    expect(result.calls).toBe(8);
    expect(result.notProvable).toBe(0);

    const soul = readSoul(result.soulPath);
    checkProjectUnchanged(fixture, statusBefore);
    checkSoulDir(fixture);

    expect(soul.package).toBe("url-regex");
    expect(soul.version).toBe("5.0.0");
    expect(soul.integrity).toBe(URL_REGEX_INTEGRITY);
    expect(soul.mocked).toBe(false);
    if (process.env.GITHUB_ACTIONS === "true") {
      expect(soul.source.kind).toBe("ci");
      expect(soul.source).toMatchObject({
        repo: process.env.GITHUB_REPOSITORY,
        commit: process.env.GITHUB_SHA,
        runId: process.env.GITHUB_RUN_ID,
      });
    } else {
      expect(soul.source.kind).toBe("local");
    }
    expect(soul.calls).toHaveLength(8);
    expect(soul.notProvable).toHaveLength(0);

    // `isUrl` makes a RegExp with `{ exact: true }` and `firstUrl` one with `{ strict: true }`.
    // Each of the fixture's four tests calls one of them once.
    const exactFactories = findCalls(soul, { kind: "call", args: [options("exact")] });
    const strictFactories = findCalls(soul, { kind: "call", args: [options("strict")] });
    expect(exactFactories).toHaveLength(2);
    expect(strictFactories).toHaveLength(2);
    expect(findCalls(soul, { kind: "method" })).toHaveLength(4);

    // `{ exact: true }` gives a case-insensitive RegExp that must match the whole text, so it holds
    // `^` and `$` and no `g` flag, and `lastIndex` stays 0. The source starts with the protocol
    // group and ends with the optional path.
    for (const factory of exactFactories) {
      const regexp = regexpOf(factory);
      expect(regexp.flags).toBe("i");
      expect(regexp.lastIndex).toBe(0);
      expect(regexp.source.startsWith("(?:^(?:(?:(?:[a-z]+:)?\\/\\/)|www\\.)(?:\\S+(?::\\S*)?@)?(?:localhost|")).toBe(true);
      expect(regexp.source.endsWith('[^\\s"]*)?$)')).toBe(true);
    }
    // The default of `url-regex` gives a global RegExp without the anchors.
    for (const factory of strictFactories) {
      const regexp = regexpOf(factory);
      expect(regexp.flags).toBe("gi");
      expect(regexp.lastIndex).toBe(0);
      expect(regexp.source.startsWith("(?:(?:(?:[a-z]+:)?\\/\\/)|www\\.)(?:\\S+(?::\\S*)?@)?(?:localhost|")).toBe(true);
      expect(regexp.source.endsWith('[^\\s"]*)?')).toBe(true);
    }
    const exactIds = exactFactories.map(instanceIdOf);
    const strictIds = strictFactories.map(instanceIdOf);

    // test("not-a-url") is false and test("https://example.com") is true, each on a RegExp from
    // an exact factory call, and `lastIndex` is 0 before and after.
    const rejected = findCall(soul, { kind: "method", member: "test", args: [str("not-a-url")] });
    expect(rejected.result).toEqual(bool(false));
    const accepted = findCall(soul, { kind: "method", member: "test", args: [str("https://example.com")] });
    expect(accepted.result).toEqual(bool(true));
    for (const call of [rejected, accepted]) {
      expect(exactIds).toContain(call.instanceId);
      expect(call.seq).toBe(0);
      expect(call.thrown).toBeUndefined();
      expect(call.stateBefore).toEqual(lastIndex(0));
      expect(call.stateAfter).toEqual(lastIndex(0));
    }
    expect(rejected.instanceId).not.toBe(accepted.instanceId);

    // exec on a RegExp from a strict factory call.
    const found = findCall(soul, { kind: "method", member: "exec", args: [str(SENTENCE)] });
    expect(found.result).toEqual(SENTENCE_MATCH);
    expect(found.stateBefore).toEqual(lastIndex(0));
    expect(found.stateAfter).toEqual(lastIndex(SENTENCE_END));
    const missed = findCall(soul, { kind: "method", member: "exec", args: [str("no links here")] });
    expect(missed.result).toEqual({ t: "null" });
    expect(missed.stateBefore).toEqual(lastIndex(0));
    expect(missed.stateAfter).toEqual(lastIndex(0));
    for (const call of [found, missed]) {
      expect(strictIds).toContain(call.instanceId);
      expect(call.seq).toBe(0);
      expect(call.thrown).toBeUndefined();
    }
    expect(found.instanceId).not.toBe(missed.instanceId);

    // The run with the Recorder: exit code 0 and the four tests passed.
    const withRecorder = readVitestResults(join(resultsDir, "results.json"));
    expect(withRecorder.map((outcome) => outcome.name)).toEqual([...TEST_NAMES]);
    expect(withRecorder.every((outcome) => outcome.status === "passed")).toBe(true);

    // The same command without the Recorder gives the same exit code and the same list.
    const plainCode = await withoutVitestEnv(() => runWithoutRecorder(commandFor(plainDir), fixture));
    expect(plainCode).toBe(0);
    const without = readVitestResults(join(plainDir, "results.json"));
    expect(without.map((outcome) => outcome.name)).toEqual([...TEST_NAMES]);
    expect(without.every((outcome) => outcome.status === "passed")).toBe(true);
  } finally {
    rmSync(resultsDir, { recursive: true, force: true });
    rmSync(plainDir, { recursive: true, force: true });
    // The Lich_Dir is the Recorder's own output and is not tracked, so each run starts without it.
    rmSync(join(fixture, ".lich"), { recursive: true, force: true });
  }
}

describe("the Vitest fixture", () => {
  // Each test starts Vitest twice, once with the Recorder and once without, so the limit is well
  // above the 30 second default of the root config.
  test("records the same soul with the forks pool", { timeout: 240_000 }, async () => {
    await recordWithPool("forks");
  });

  test("records the same soul with the threads pool", { timeout: 240_000 }, async () => {
    await recordWithPool("threads");
  });
});
