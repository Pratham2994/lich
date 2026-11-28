// The E2E_Tests (Requirement 22). Each test runs the real check on the fixtures in
// fixtures/checker/, offline: the Tarball_Cache holds every tarball, and the Registry URL can
// never resolve, so a cache miss fails at once instead of reaching the network.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { soulChecksum, validateProofReport } from "@lich/core";
import type { FailureEntry, SoulDocument, TaggedValue } from "@lich/core";
import { check } from "../src/index.js";
import type { CheckInput, CheckResult, DependencyPin, EnvironmentMismatchResult, ReportResult } from "../src/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const fixtures = `${root}fixtures/checker/`;
// The Checker compares the Node major with the recording's, so each Node has its own soul.
const major = process.versions.node.split(".")[0];

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function soulOf(name: string, version: string): SoulDocument {
  return readJson<SoulDocument>(`${fixtures}souls/${name}@${version}.node${major}.json`);
}

function inputFor(soul: SoulDocument, revival: string, limits?: CheckInput["limits"]): CheckInput {
  return {
    souls: [soul],
    oldPackage: {
      name: soul.package,
      version: soul.version,
      pins: readJson<DependencyPin[]>(`${fixtures}pins/${soul.package}@${soul.version}.json`),
      tarballCache: `${fixtures}cache`,
      registry: "https://registry.invalid",
    },
    newDir: `${fixtures}revivals/${revival}`,
    aiCredits: 0,
    ...(limits === undefined ? {} : { limits }),
  };
}

function asReport(result: CheckResult): ReportResult {
  expect(result.kind).toBe("report");
  return result as ReportResult;
}

function asMismatch(result: CheckResult): EnvironmentMismatchResult {
  expect(result.kind).toBe("environment-mismatch");
  return result as EnvironmentMismatchResult;
}

// A changed copy gets a fresh checksum, or the soul intake would reject it before any replay.
function withChecksum(soul: SoulDocument): SoulDocument {
  return { ...soul, checksum: soulChecksum(soul) };
}

// The Call_Position sits under the `call` key of each entry's input object.
function callOf(entry: FailureEntry): unknown {
  const input = entry.input;
  if (input.t !== "object") return undefined;
  const value = input.v.find((p) => p.key.t === "string" && p.key.v === "call")?.value;
  return value?.t === "number" ? value.v : undefined;
}

function field(key: string, value: unknown): { key: TaggedValue; value: unknown } {
  return { key: { t: "string", v: key }, value };
}

const URL_REGEX_OLD_SOURCE =
  '(?:^(?:(?:(?:[a-z]+:)?\\/\\/)|www\\.)(?:\\S+(?::\\S*)?@)?(?:localhost|(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)){3}|(?:(?:[a-z\\u00a1-\\uffff0-9][-_]*)*[a-z\\u00a1-\\uffff0-9]+)(?:\\.(?:[a-z\\u00a1-\\uffff0-9]-*)*[a-z\\u00a1-\\uffff0-9]+)*(?:\\.(?:[a-z\\u00a1-\\uffff]{2,}))\\.?)(?::\\d{2,5})?(?:[/?#][^\\s"]*)?$)';
const URL_REGEX_WRONG_SOURCE =
  '(?:^(?:(?:(?:[a-z]+:)?\\/\\/)|www\\.)(?:\\S+(?::\\S*)?@)?(?:localhost|(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)){3}|(?:[a-z\\u00a1-\\uffff0-9]+(?:[-]+[a-z\\u00a1-\\uffff0-9]+)*)(?:\\.[a-z\\u00a1-\\uffff0-9]+(?:-+[a-z\\u00a1-\\uffff0-9]+)*)*(?:\\.(?:[a-z\\u00a1-\\uffff]{2,}))\\.?)(?::\\d{2,5})?(?:[/?#][^\\s"]*)?$)';

// The Side_Process runs dist/worker.cjs, and CI runs npm test before npm run build.
beforeAll(() => {
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  execFileSync(process.execPath, [tsc, "-b", `${root}packages/checker/tsconfig.build.json`], { stdio: "inherit" });
}, 120_000);

describe("check", () => {
  test("a good revival matches every recorded call", async () => {
    const soul = soulOf("url-regex", "5.0.0");
    const result = asReport(await check(inputFor(soul, "url-regex-good")));
    expect(validateProofReport(result.report).valid).toBe(true);
    expect(result.report.totals.recordedReplayed).toBe(15);
    expect(result.report.totals.recordedMatched).toBe(15);
    expect(result.report.failures).toEqual([]);
    expect(result.report.souls.length).toBe(1);
    expect(result.report.souls[0]?.allMatched).toBe(true);
    expect(result.firstDifference).toBe(undefined);
    // Core forbids a pass while the safety checks have not run.
    expect(result.report.verdict).toBe("fail");
  });

  test("a wrong revival gives the first difference at call 6", async () => {
    const soul = soulOf("url-regex", "5.0.0");
    const result = asReport(await check(inputFor(soul, "url-regex-wrong")));
    expect(result.firstDifference).toEqual({ soulChecksum: soul.checksum, call: 6 });
    expect(result.report.totals.recordedReplayed).toBe(15);
    expect(result.report.totals.recordedMatched).toBe(13);
    const [five, six] = result.report.failures;
    expect(five).toEqual({
      from: { soulChecksum: soul.checksum },
      input: {
        t: "object",
        proto: "object",
        v: [
          field("call", { t: "number", v: 5 }),
          field("kind", { t: "string", v: "call" }),
          field("exportPath", { t: "array", v: [] }),
          field("args", { t: "array", v: [{ t: "object", proto: "object", v: [field("exact", { t: "boolean", v: true })] }] }),
          field("failedThrough", { t: "number", v: 6 }),
        ],
      },
      oldOutcome: {
        t: "object",
        proto: "object",
        v: [
          field("outcome", { t: "string", v: "returned" }),
          field("value", { t: "regexp", source: URL_REGEX_OLD_SOURCE, flags: "i", lastIndex: 0, instanceId: "i1" }),
        ],
      },
      newOutcome: {
        t: "object",
        proto: "object",
        v: [
          field("outcome", { t: "string", v: "returned" }),
          field("value", { t: "regexp", source: URL_REGEX_WRONG_SOURCE, flags: "i", lastIndex: 0, instanceId: "i1" }),
        ],
      },
    });
    expect(six).toEqual({
      from: { soulChecksum: soul.checksum },
      input: {
        t: "object",
        proto: "object",
        v: [
          field("call", { t: "number", v: 6 }),
          field("kind", { t: "string", v: "method" }),
          field("instanceId", { t: "string", v: "i1" }),
          field("member", { t: "string", v: "test" }),
          field("args", { t: "array", v: [{ t: "string", v: "http://my_site.example.com" }] }),
        ],
      },
      oldOutcome: {
        t: "object",
        proto: "object",
        v: [field("outcome", { t: "string", v: "returned" }), field("value", { t: "boolean", v: true })],
      },
      newOutcome: {
        t: "object",
        proto: "object",
        v: [field("outcome", { t: "string", v: "returned" }), field("value", { t: "boolean", v: false })],
      },
    });
  });

  test("a hanging revival times out on call 10 and the rest still match", async () => {
    const soul = soulOf("url-regex", "5.0.0");
    const result = asReport(await check(inputFor(soul, "url-regex-hang", { perCallMs: 500 })));
    expect(result.report.totals.recordedMatched).toBe(14);
    const entry = result.report.failures.find((e) => callOf(e) === 10);
    expect(entry?.newOutcome).toEqual({
      t: "object",
      proto: "object",
      v: [field("outcome", { t: "string", v: "timeout" }), field("limitMs", { t: "number", v: 500 })],
    });
  });

  test("a forging revival cannot reach the parent, so call 10 still differs", async () => {
    const soul = soulOf("url-regex", "5.0.0");
    const result = asReport(await check(inputFor(soul, "url-regex-forge")));
    expect(result.firstDifference).toEqual({ soulChecksum: soul.checksum, call: 10 });
    expect(result.report.totals.recordedReplayed).toBe(15);
    expect(result.report.totals.recordedMatched).toBe(14);
    expect(result.report.failures.length).toBe(1);
    // The revival returns, in place of call 10's RegExp, how its own send attempts went.
    expect(result.report.failures[0]?.newOutcome).toEqual({
      t: "object",
      proto: "object",
      v: [
        field("outcome", { t: "string", v: "returned" }),
        field("value", { t: "string", v: "every process.send failed with TypeError" }),
      ],
    });
  });

  test("a changed recorded result gives an environment mismatch at call 7", async () => {
    const soul = soulOf("url-regex", "5.0.0");
    const truth: TaggedValue = { t: "boolean", v: true };
    const calls = soul.calls.map((call, index) => (index === 7 ? { ...call, result: truth } : call));
    const changed = withChecksum({ ...soul, calls });
    const result = asMismatch(await check(inputFor(changed, "url-regex-good")));
    expect(result.soulChecksum).toBe(changed.checksum);
    expect(result.call?.position).toBe(7);
  });

  test("a changed Node version gives an environment mismatch naming node", async () => {
    const soul = soulOf("url-regex", "5.0.0");
    const changed = withChecksum({ ...soul, env: { ...soul.env, node: "99.0.0" } });
    const result = asMismatch(await check(inputFor(changed, "url-regex-good")));
    expect(result.fields?.map((f) => f.field)).toEqual(["node"]);
    expect(result.fields?.[0]?.recorded).toBe("99.0.0");
  });

  test("an async revival matches callbacks, promises and an iterator", async () => {
    const soul = soulOf("lich-async-fixture", "1.0.0");
    const result = asReport(await check(inputFor(soul, "async-good")));
    expect(result.report.totals.recordedReplayed).toBe(7);
    expect(result.report.totals.recordedMatched).toBe(7);
    expect(result.report.failures).toEqual([]);
  });
});
