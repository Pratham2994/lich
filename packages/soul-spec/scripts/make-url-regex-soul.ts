// Writes the Fixture_Soul in test/fixtures/url-regex.soul.json (Requirements 9.1 to 9.3).
// The end-to-end test reads the committed file and never runs this script (9.4).
//
// From the repo root, after `npm run build` and `npm ci` in fixtures/capture:
//   node --experimental-strip-types packages/soul-spec/scripts/make-url-regex-soul.ts
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { types } from "node:util";
import {
  SOUL_FORMAT_VERSION,
  encode,
  internLargeValues,
  soulChecksum,
  validateSoul,
} from "../../core/dist/index.js";
import type { SoulCall, SoulDocument, TaggedValue } from "../../core/dist/index.js";

const CAPTURE_DIR = new URL("../../../fixtures/capture/", import.meta.url);
const OUT_FILE = new URL("../test/fixtures/url-regex.soul.json", import.meta.url);

// Loaded from fixtures/capture, so the soul is of the real package and the workspace gains no dependency.
const require = createRequire(new URL("package.json", CAPTURE_DIR));
const urlRegex = require("url-regex") as (options?: { exact?: boolean; strict?: boolean }) => RegExp;
const { version } = require("url-regex/package.json") as { version: string };

interface LockEntry {
  readonly version?: string;
  readonly integrity?: string;
}
const lock = JSON.parse(readFileSync(new URL("package-lock.json", CAPTURE_DIR), "utf8")) as {
  packages: Record<string, LockEntry | undefined>;
};
const locked = lock.packages["node_modules/url-regex"];
if (locked?.integrity === undefined) throw new Error("fixtures/capture/package-lock.json has no integrity for url-regex");
if (locked.version !== version) throw new Error(`installed url-regex ${version} differs from the lockfile's ${String(locked.version)}`);

// Each RegExp gets a stable Instance_Id, so the method calls can name the RegExp they ran on.
const ids = new WeakMap<object, string>();
let nextId = 0;
function instanceIdFor(obj: object): string | undefined {
  if (!(obj instanceof RegExp)) return undefined;
  let id = ids.get(obj);
  if (id === undefined) {
    id = `i${String(nextId)}`;
    nextId += 1;
    ids.set(obj, id);
  }
  return id;
}

// No pending handles can arise: url-regex returns no promise or iterator.
function enc(value: unknown): TaggedValue {
  return encode(value, { instanceIdFor, isProxy: types.isProxy, bufferPrototype: Buffer.prototype as object }).value;
}

const calls: SoulCall[] = [];
function callDefault(options?: { exact?: boolean; strict?: boolean }): RegExp {
  const result = options === undefined ? urlRegex() : urlRegex(options);
  calls.push({ kind: "call", exportPath: [], args: options === undefined ? [] : [enc(options)], result: enc(result) });
  return result;
}

// A method call on a g-flag RegExp records lastIndex before and after, because it moves.
const seqs = new Map<string, number>();
function callMethod(re: RegExp, member: "test" | "match", input: string): void {
  const instanceId = instanceIdFor(re);
  if (instanceId === undefined) throw new Error("a method call needs a RegExp");
  const seq = seqs.get(instanceId) ?? 0;
  seqs.set(instanceId, seq + 1);
  const stateBefore = { lastIndex: enc(re.lastIndex) };
  // `match` runs through the RegExp's Symbol.match, which is what String.prototype.match calls.
  const result = member === "test" ? re.test(input) : re[Symbol.match](input);
  const stateAfter = { lastIndex: enc(re.lastIndex) };
  calls.push({ kind: "method", instanceId, member, seq, args: [enc(input)], result: enc(result), stateBefore, stateAfter });
}

const first = callDefault();
callDefault({ exact: true });
callDefault({ strict: false });
callMethod(first, "test", "https://example.com");
callMethod(first, "test", "not a url");
callMethod(first, "match", "see https://example.com now");

const intl = Intl.DateTimeFormat().resolvedOptions();
const draft: SoulDocument = internLargeValues({
  formatVersion: SOUL_FORMAT_VERSION,
  package: "url-regex",
  version,
  integrity: locked.integrity,
  env: { node: process.versions.node, platform: process.platform, locale: intl.locale, timeZone: intl.timeZone },
  source: { kind: "local" },
  mocked: false,
  recorder: { name: "make-url-regex-soul", version: "0.0.0" },
  calls,
  valueTable: {},
  notProvable: [],
  checksum: "0".repeat(64),
});
const soul: SoulDocument = { ...draft, checksum: soulChecksum(draft) };

const result = validateSoul(soul);
if (!result.valid) {
  for (const error of result.errors) console.error(`${error.pointer}: ${error.message}`);
  throw new Error("validateSoul rejected the Fixture_Soul");
}

writeFileSync(OUT_FILE, JSON.stringify(soul, null, 2) + "\n");
console.log(`wrote url-regex.soul.json (${String(calls.length)} calls)`);
