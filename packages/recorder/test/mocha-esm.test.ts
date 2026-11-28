// End-to-end test of the mocha fixture (Requirement 18.3, 18.6): an ESM Target installed from a
// packed tarball, with a class instance, a settled promise and an iterator. Every pinned value
// below was worked out by hand from fixtures/recorder/mocha-esm (src/app.js, lib/load.cjs,
// test/app.test.js) and fixtures/recorder/esm-target/index.js, not copied from the recorder's output.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { TaggedValue } from "@lich/core";
import { record } from "../src/run.js";
import {
  FIXTURES,
  checkProjectUnchanged,
  checkSoulDir,
  findCall,
  findCalls,
  gitStatusOf,
  makeTempDir,
  readMochaResults,
  readSoul,
  runWithoutRecorder,
} from "./helpers.js";

const PROJECT = FIXTURES.mochaEsm;

// `--reporter-option output=<file>` makes mocha write the JSON report to a file, so the test
// runner's own output stays out of the result. The path is quoted because a temporary folder can
// hold a space.
function mochaCommand(resultFile: string): string {
  return `npx mocha --reporter json --reporter-option "output=${resultFile}"`;
}

// An Instance_Id is <pid>-<threadId>-<random>-i<n>, so only its shape is fixed.
const anInstanceId = (): unknown => expect.stringMatching(/-i\d+$/);
const num = (v: number): TaggedValue => ({ t: "number", v });
const str = (v: string): TaggedValue => ({ t: "string", v });

// The five test names of test/app.test.js, in code unit order as `readMochaResults` sorts them.
const TEST_NAMES = [
  "lich-fixture-target adds to a counter and reads its total",
  "lich-fixture-target adds to the counter that makeCounter resolves to",
  "lich-fixture-target greets through require",
  "lich-fixture-target greets through the default export",
  "lich-fixture-target takes every value from countTo",
];
const ALL_PASSED = TEST_NAMES.map((name) => ({ name, status: "passed" }));

// From the fixture's package-lock.json, entry "node_modules/lich-fixture-target".
const INTEGRITY = "sha512-1+6y8cJmSXB6pmF8MiXzFoXTBLLwB4ZIEBZ5By8YUujtTnUfkgPx74NtMc9npjDvvfXGIuTnBtaNRwVsvAh3fg==";

test("mocha fixture: records a class instance, a settled promise and an iterator", { timeout: 180_000 }, async () => {
  const tempDir = makeTempDir();
  try {
    // The run without the Recorder comes first, so a leftover soul cannot touch it.
    const withoutFile = join(tempDir, "without.json");
    const withoutCode = await runWithoutRecorder(mochaCommand(withoutFile), PROJECT);

    const statusBefore = gitStatusOf(PROJECT);
    const nodeOptionsBefore = process.env.NODE_OPTIONS;
    const withFile = join(tempDir, "with.json");
    const result = await record({ projectDir: PROJECT, target: "lich-fixture-target", command: mochaCommand(withFile) });

    // 16.4: the Record_Function leaves its own NODE_OPTIONS as it was.
    expect(process.env.NODE_OPTIONS).toBe(nodeOptionsBefore);

    // Requirement 17: the Record_Result.
    expect(result.exitCode).toBe(0);
    expect(result.soulPath).toMatch(/lich-fixture-target\.soul\.json$/);
    expect(result.notWritten).toBeUndefined();
    expect(result.mocked).toBe(false);
    expect(result.otherCopies).toBe(0);
    expect(result.processes).toBe(1);
    // Eight calls into the Target: see the list below. The class and the generator hold no getter
    // and nothing else is out of reach, so the soul has no Not_Provable_Entry.
    expect(result.calls).toBe(8);
    expect(result.notProvable).toBe(0);

    // 13.10: the file passes validateSoul and verifyChecksum (the helper throws otherwise).
    const soul = readSoul(result.soulPath);
    expect(soul.package).toBe("lich-fixture-target");
    expect(soul.version).toBe("1.0.0");
    expect(soul.integrity).toBe(INTEGRITY);
    expect(soul.mocked).toBe(false);
    expect(soul.notProvable).toEqual([]);
    expect(soul.calls).toHaveLength(8);

    // Mocha runs the five tests in order in one process, so the calls start in this order.
    expect(soul.calls.map((call) => `${call.kind}:${call.member ?? (call.exportPath ?? []).join(".")}`)).toEqual([
      "construct:Counter",
      "method:add",
      "method:total",
      "call:makeCounter",
      "method:add",
      "call:countTo",
      "call:default",
      "call:default",
    ]);

    // Test 1: `new Counter(1)`, then add(2) (3), then total() (3). The instance has no own data
    // field, because Counter keeps its sum in a private field.
    const construct = findCall(soul, { kind: "construct", exportPath: ["Counter"] });
    expect(construct.args).toEqual([num(1)]);
    expect(construct.result).toEqual({ t: "class", className: "Counter", own: [], instanceId: anInstanceId() });
    const counterId = construct.instanceId ?? (construct.result as { instanceId?: string }).instanceId;
    expect(counterId).toMatch(/-i\d+$/);

    const add = findCall(soul, { kind: "method", member: "add", seq: 0, args: [num(2)] });
    expect(add.instanceId).toBe(counterId);
    expect(add.result).toEqual(num(3));
    expect(add.thrown).toBeUndefined();
    const total = findCall(soul, { kind: "method", member: "total", seq: 1 });
    expect(total.instanceId).toBe(counterId);
    expect(total.args).toEqual([]);
    expect(total.result).toEqual(num(3));
    // Only these two calls target the first instance.
    expect(findCalls(soul, { kind: "method", instanceId: counterId })).toHaveLength(2);

    // Test 2: makeCounter(5) returns a promise that fulfils with a Counter after a 10 ms timer. By
    // then four calls have started (positions 0 to 3), so the Settlement_Position is 4. The later
    // add(1) targets that settled instance, with sequence number 0 on it, and gives 6.
    const made = findCall(soul, { kind: "call", exportPath: ["makeCounter"] });
    expect(made.args).toEqual([num(5)]);
    expect(made.result).toEqual({
      t: "promise",
      state: {
        status: "fulfilled",
        value: { t: "class", className: "Counter", own: [], instanceId: anInstanceId() },
        at: 4,
      },
    });
    const settledId = (made.result as { state: { value: { instanceId: string } } }).state.value.instanceId;
    expect(settledId).not.toBe(counterId);
    const addLater = findCall(soul, { kind: "method", member: "add", seq: 0, args: [num(1)] });
    expect(addLater.instanceId).toBe(settledId);
    expect(addLater.result).toEqual(num(6));
    expect(findCalls(soul, { kind: "method", instanceId: settledId })).toHaveLength(1);

    // Test 3: countTo(3) takes 1, 2 and 3 through the spread, and the generator then returns
    // undefined. Six calls had started when the values were taken, so each position is 6.
    const counted = findCall(soul, { kind: "call", exportPath: ["countTo"] });
    expect(counted.args).toEqual([num(3)]);
    const iterator = counted.result as {
      t: string;
      async: boolean;
      yields: unknown[];
      end: { kind: string; at: number; value?: TaggedValue };
    };
    expect(iterator.t).toBe("iterator");
    expect(iterator.async).toBe(false);
    expect(iterator.yields).toEqual([
      { value: num(1), at: 6 },
      { value: num(2), at: 6 },
      { value: num(3), at: 6 },
    ]);
    expect(iterator.end.kind).toBe("return");
    expect(iterator.end.at).toBe(6);
    // The generator has no return statement. The end holds no value or an undefined one.
    expect(iterator.end.value ?? { t: "undefined" }).toEqual({ t: "undefined" });

    // Test 4: a call on the default export through an ESM import.
    const greetCalls = findCalls(soul, { kind: "call", exportPath: ["default"] });
    expect(greetCalls).toHaveLength(2);
    const greeted = findCall(soul, { kind: "call", exportPath: ["default"], args: [str("Ada")] });
    expect(greeted.result).toEqual(str("Hello, Ada"));
    expect(greeted.thrown).toBeUndefined();

    // Test 5: the call made through lib/load.cjs, which loads the ESM Target with require (3.4).
    const required = findCall(soul, { kind: "call", exportPath: ["default"], args: [str("Grace")] });
    expect(required.result).toEqual(str("Hello, Grace"));
    expect(required.thrown).toBeUndefined();

    // 16.1: the same exit code and the same five test names, all passed, with and without.
    expect(withoutCode).toBe(0);
    expect(readMochaResults(withoutFile)).toEqual(ALL_PASSED);
    expect(readMochaResults(withFile)).toEqual(ALL_PASSED);

    // 16.3 and 13.8: nothing outside .lich changed, and the Soul_Dir holds no Process_File.
    checkProjectUnchanged(PROJECT, statusBefore);
    checkSoulDir(PROJECT);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
