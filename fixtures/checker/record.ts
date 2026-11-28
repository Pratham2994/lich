// Records the checker fixtures: the Tarball_Cache in cache/ and the souls in souls/
// (Requirements 21.1, 21.2, 21.6, 21.9, 21.10). This folder is not a workspace, so @lich/core and
// the root lockfile gain no dependency.
//
// From the repo root:
//   npm run build
//   cd fixtures/checker
//   npm ci
//   node record.ts
//   npx -y node@22 record.ts
//
// Each run writes the souls for the running Node major, because the checker compares the Node
// major with the recording. Node 22.18 and later strip types by default, so no flag is needed.

import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import { gunzipSync } from "node:zlib";
import {
  SOUL_FORMAT_VERSION,
  completePending,
  encode,
  internLargeValues,
  isValidPackageName,
  soulChecksum,
  validateSoul,
} from "../../packages/core/dist/index.js";
import type { EncodeResult, PendingHandle, SoulCall, SoulDocument, TaggedValue } from "../../packages/core/dist/index.js";
import urlRegex from "url-regex";

const require = createRequire(import.meta.url);
const HERE = new URL("./", import.meta.url);
const ASYNC_DIR = new URL("async-fixture/", HERE);
const ASYNC_NAME = "lich-async-fixture";
const ASYNC_VERSION = "1.0.0";

interface LockEntry {
  readonly version: string;
  readonly integrity: string;
}
interface Pin {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
}

function readJson<T>(url: URL): T {
  return JSON.parse(readFileSync(url, "utf8")) as T;
}

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

const own = readJson<{ name: string; version: string }>(new URL("package.json", HERE));
const lock = readJson<{ packages: Record<string, LockEntry | undefined> }>(new URL("package-lock.json", HERE));

function lockedIntegrity(name: string, version: string): string {
  const entry = lock.packages[`node_modules/${name}`];
  check(entry?.version === version, `${name}@${version} is not in package-lock.json`);
  return (entry as LockEntry).integrity;
}

function integrityMatches(bytes: Buffer, token: string): boolean {
  const dash = token.indexOf("-");
  const algorithm = token.slice(0, dash);
  check(["sha1", "sha256", "sha384", "sha512"].includes(algorithm), `unknown integrity algorithm in ${token}`);
  return createHash(algorithm).update(bytes).digest("base64") === token.slice(dash + 1);
}

// execSync runs a shell, which Windows needs to start npm.cmd. Each argument is checked first,
// so no value can change the command.
const SAFE_ARG = /^[\w@./:\\-]+$/;

// Packs into a fresh temporary folder, so nothing is left in this folder if npm fails.
function npmPack(spec: string): Buffer {
  check(SAFE_ARG.test(spec), `unsafe npm pack argument: ${spec}`);
  const dir = mkdtempSync(join(tmpdir(), "lich-pack-"));
  try {
    const out = execSync(`npm pack ${spec} --json`, { cwd: dir, encoding: "utf8" });
    const [packed] = JSON.parse(out) as { filename: string }[];
    if (packed === undefined) throw new Error(`npm pack ${spec} gave no tarball`);
    return readFileSync(join(dir, packed.filename));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The Installer reads <name>/-/<base>-<version>.tgz, the registry's own URL path.
function cacheFile(name: string, version: string): URL {
  const base = name.slice(name.lastIndexOf("/") + 1);
  return new URL(`cache/${name}/-/${base}-${version}.tgz`, HERE);
}

// Through a temporary file and a rename, so a broken run never leaves half a tarball.
function writeCache(file: URL, bytes: Buffer): void {
  mkdirSync(new URL("./", file), { recursive: true });
  const part = new URL(`${file.href}.part`);
  writeFileSync(part, bytes);
  renameSync(part, file);
}

function cacheRegistryPackage(name: string, version: string, tokens: readonly string[]): void {
  check(isValidPackageName(name) && /^[\w.+-]+$/.test(version), `bad package ${name}@${version}`);
  const bytes = npmPack(`${name}@${version}`);
  for (const token of tokens) check(integrityMatches(bytes, token), `${name}@${version} does not match ${token}`);
  writeCache(cacheFile(name, version), bytes);
  console.log(`cached ${name}@${version} (${String(bytes.length)} bytes)`);
}

// The regular files in a gzipped npm tarball, keyed by path with the first segment dropped.
function tarballFiles(gz: Buffer): Map<string, Buffer> {
  const tar = gunzipSync(gz);
  const files = new Map<string, Buffer>();
  let at = 0;
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start: number, length: number): string =>
      header.subarray(start, start + length).toString("utf8").replace(/\0[\s\S]*$/, "");
    const name = [field(345, 155), field(0, 100)].filter((part) => part !== "").join("/");
    const size = Number.parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1);
    at += 512;
    if (type === "" || type === "0") files.set(name.slice(name.indexOf("/") + 1), tar.subarray(at, at + size));
    at += Math.ceil(size / 512) * 512;
  }
  return files;
}

// npm on Node 22 and npm on Node 24 can pack different bytes, so the tarball is packed once and
// both souls name the same sha512. The script records the folder's code, so the tarball must
// hold exactly that code.
function asyncFixtureIntegrity(): string {
  const file = cacheFile(ASYNC_NAME, ASYNC_VERSION);
  if (existsSync(file)) {
    console.log(`kept ${ASYNC_NAME}@${ASYNC_VERSION} from the cache`);
  } else {
    writeCache(file, npmPack(fileURLToPath(ASYNC_DIR).replace(/[\\/]$/, "")));
    console.log(`packed ${ASYNC_NAME}@${ASYNC_VERSION}`);
  }
  const bytes = readFileSync(file);
  const files = tarballFiles(bytes);
  const expected = ["index.js", "package.json"];
  check(
    files.size === expected.length && expected.every((name) => files.get(name)?.equals(readFileSync(new URL(name, ASYNC_DIR))) === true),
    `${fileURLToPath(file)} does not hold the files in async-fixture/`,
  );
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

// The calls of one soul and the Instance_Ids of its live objects.
class Recorder {
  readonly calls: SoulCall[] = [];
  readonly #ids = new WeakMap<object, string>();
  readonly #seqs = new Map<string, number>();
  #nextId = 0;

  // Only RegExps get an Instance_Id: they are the only objects that later calls target.
  readonly #instanceIdFor = (obj: object): string | undefined => {
    if (!(obj instanceof RegExp)) return undefined;
    let id = this.#ids.get(obj);
    if (id === undefined) {
      id = `i${String(this.#nextId)}`;
      this.#nextId += 1;
      this.#ids.set(obj, id);
    }
    return id;
  };

  // One encode call per value with an empty idPrefix, so the Reference_Ids and the default
  // Callback_Ids are those the checker's Worker gives the live values.
  encode(value: unknown): EncodeResult {
    return encode(value, {
      idPrefix: "",
      instanceIdFor: this.#instanceIdFor,
      isProxy: types.isProxy,
      bufferPrototype: Buffer.prototype as object,
    });
  }

  tag(value: unknown): TaggedValue {
    return this.encode(value).value;
  }

  // A call is added when it starts, so this is the Settlement_Position at any moment.
  get started(): number {
    return this.calls.length;
  }

  start(call: SoulCall): SoulCall {
    this.calls.push(call);
    return call;
  }

  target(obj: RegExp): { instanceId: string; seq: number } {
    const instanceId = this.#ids.get(obj);
    if (instanceId === undefined) throw new Error("the RegExp has no Instance_Id");
    const seq = this.#seqs.get(instanceId) ?? 0;
    this.#seqs.set(instanceId, seq + 1);
    return { instanceId, seq };
  }
}

function factory(rec: Recorder, options?: urlRegex.Options): RegExp {
  const args = options === undefined ? [] : [options];
  const call = rec.start({ kind: "call", exportPath: [], args: args.map((arg) => rec.tag(arg)) });
  const regex = options === undefined ? urlRegex() : urlRegex(options);
  call.result = rec.tag(regex);
  return regex;
}

// The validator asks for lastIndex around every method call on a RegExp with the g or y flag,
// because those calls read and move it.
function method(rec: Recorder, regex: RegExp, member: string, args: readonly string[], run: () => unknown): unknown {
  const moves = regex.global || regex.sticky;
  const call = rec.start({ kind: "method", ...rec.target(regex), member, args: args.map((arg) => rec.tag(arg)) });
  if (moves) call.stateBefore = { lastIndex: rec.tag(regex.lastIndex) };
  const out = run();
  call.result = rec.tag(out);
  if (moves) call.stateAfter = { lastIndex: rec.tag(regex.lastIndex) };
  return out;
}

function getMember(rec: Recorder, regex: RegExp, member: "lastIndex"): unknown {
  const call = rec.start({ kind: "get", ...rec.target(regex), member, args: [] });
  const out = regex[member];
  call.result = rec.tag(out);
  return out;
}

// The 15 calls in the design's url-regex table. Inputs stay short, because a long input can make
// the 5.0.0 RegExp backtrack for a very long time.
function recordUrlRegex(): Recorder {
  const rec = new Recorder();
  const oneUrl = "http://lich.dev";
  // The first URL starts after the lastIndex that call 1 leaves, so call 2 finds it.
  const twoUrls = "read these two: https://example.com/a and www.example.org/b";

  const i0 = factory(rec);
  check(i0.flags === "gi", `i0 has flags ${i0.flags}`);
  method(rec, i0, "test", [oneUrl], () => i0.test(oneUrl));
  check(i0.lastIndex <= twoUrls.indexOf("https"), "call 1 leaves lastIndex past the first URL of call 2");
  const first = method(rec, i0, "exec", [twoUrls], () => i0.exec(twoUrls));
  const second = method(rec, i0, "exec", [twoUrls], () => i0.exec(twoUrls));
  const none = method(rec, i0, "exec", [twoUrls], () => i0.exec(twoUrls));
  check(first !== null && second !== null && none === null && i0.lastIndex === 0, "calls 2 to 4 do not walk both URLs");

  const i1 = factory(rec, { exact: true });
  check(i1.flags === "i", `i1 has flags ${i1.flags}`);
  const withUnderscore = "http://my_site.example.com";
  check(method(rec, i1, "test", [withUnderscore], () => i1.test(withUnderscore)) === true, "call 6 is not true");
  check(method(rec, i1, "test", ["not a url"], () => i1.test("not a url")) === false, "call 7 is not false");

  const i2 = factory(rec, { strict: false });
  const noProtocol = "example.com/docs";
  method(rec, i2, "exec", [noProtocol], () => i2.exec(noProtocol));

  factory(rec, { exact: true, strict: false });

  const i4 = factory(rec);
  method(rec, i4, "Symbol.match", [twoUrls], () => i4[Symbol.match](twoUrls));
  method(rec, i4, "Symbol.replace", [twoUrls, "<link>"], () => i4[Symbol.replace](twoUrls, "<link>"));

  getMember(rec, i0, "lastIndex");
  check(rec.calls.length === 15, `url-regex has ${String(rec.calls.length)} calls`);
  return rec;
}

interface AsyncFixture {
  each(items: readonly number[], fn: (item: number, index: number) => unknown): number;
  later(value: string, fail?: boolean): Promise<string>;
  range(n: number): Generator<number, undefined, undefined>;
}

function pendingOf(result: EncodeResult, kind: PendingHandle["kind"]): PendingHandle {
  const handle = result.pending.find((h) => h.kind === kind && h.pointer === "");
  if (handle === undefined) throw new Error(`the result has no pending ${kind}`);
  return handle;
}

// Settles the promise's node at the Settlement_Position of the moment it settles.
async function settle(rec: Recorder, result: EncodeResult, promise: Promise<unknown>): Promise<number> {
  const handle = pendingOf(result, "promise");
  try {
    const value = await promise;
    const at = rec.started;
    completePending(handle, { kind: "fulfilled", value: rec.tag(value), at });
    return at;
  } catch (reason) {
    const at = rec.started;
    completePending(handle, { kind: "rejected", reason: rec.tag(reason), at });
    return at;
  }
}

// The 7 calls in the design's async table.
async function recordAsync(): Promise<Recorder> {
  const fixture = require("./async-fixture") as AsyncFixture;
  const rec = new Recorder();

  const items = [1, 2, 3];
  // `each` ignores what the callback returns, so it returns nothing.
  const onItem = (item: number, index: number): undefined => {
    const fn = each.args[1];
    if (fn?.t !== "function") throw new Error("call 0 has no function argument");
    const call = rec.start({ kind: "callback", callbackId: fn.callbackId, args: [rec.tag(item), rec.tag(index)], duringCall: 0 });
    call.result = rec.tag(undefined);
    return undefined;
  };
  const each = rec.start({ kind: "call", exportPath: ["each"], args: [rec.tag(items), rec.tag(onItem)] });
  const count = fixture.each(items, onItem);
  each.result = rec.tag(count);
  check(count === 3 && rec.calls.length === 4, "call 0 did not call back three times");

  const ok = rec.start({ kind: "call", exportPath: ["later"], args: [rec.tag("ok")] });
  const okPromise = fixture.later("ok");
  const okResult = rec.encode(okPromise);
  ok.result = okResult.value;
  check((await settle(rec, okResult, okPromise)) === 5, "call 4 did not settle at 5");

  const bad = rec.start({ kind: "call", exportPath: ["later"], args: [rec.tag("bad"), rec.tag(true)] });
  const badPromise = fixture.later("bad", true);
  const badResult = rec.encode(badPromise);
  bad.result = badResult.value;
  check((await settle(rec, badResult, badPromise)) === 6, "call 5 did not settle at 6");

  const range = rec.start({ kind: "call", exportPath: ["range"], args: [rec.tag(3)] });
  const iterator = fixture.range(3);
  const rangeResult = rec.encode(iterator);
  range.result = rangeResult.value;
  const handle = pendingOf(rangeResult, "iterator");
  // Read to its end after the call, so every yield and the end are at 7.
  for (let step = iterator.next(); ; step = iterator.next()) {
    if (step.done === true) {
      completePending(handle, { kind: "end", end: "return", value: rec.tag(step.value), at: rec.started });
      break;
    }
    completePending(handle, { kind: "yield", value: rec.tag(step.value), at: rec.started });
  }
  check(rec.calls.length === 7, `the async soul has ${String(rec.calls.length)} calls`);
  return rec;
}

// A stack holds local file paths. It is optional and never compared, so it is dropped.
function stripStacks(value: unknown): unknown {
  const todo: unknown[] = [value];
  for (let item = todo.pop(); item !== undefined; item = todo.pop()) {
    if (typeof item !== "object" || item === null) continue;
    if ("stack" in item) Reflect.deleteProperty(item, "stack");
    for (const child of Object.values(item)) todo.push(child);
  }
  return value;
}

const LOCAL_PATHS = [fileURLToPath(new URL("../../", HERE)), homedir()].flatMap((path) => {
  const trimmed = path.replace(/[\\/]$/, "").toLowerCase();
  return [trimmed, trimmed.replaceAll("\\", "/"), JSON.stringify(trimmed).slice(1, -1)];
});

function writeSoul(name: string, version: string, integrity: string, rec: Recorder): void {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const draft: SoulDocument = {
    formatVersion: SOUL_FORMAT_VERSION,
    package: name,
    version,
    integrity,
    env: { node: process.versions.node, platform: process.platform, locale, timeZone },
    source: { kind: "local" },
    mocked: false,
    recorder: { name: own.name, version: own.version },
    calls: rec.calls,
    valueTable: {},
    notProvable: [],
    checksum: "",
  };
  // The large url-regex sources go to the Value_Table, as the soul format asks (core 10.3).
  const soul = internLargeValues(stripStacks(JSON.parse(JSON.stringify(draft))) as SoulDocument);
  soul.checksum = soulChecksum(soul);
  const result = validateSoul(soul);
  if (!result.valid) {
    const lines = result.errors.map((e) => `  ${e.pointer}: ${e.message}`).join("\n");
    throw new Error(`${name}@${version} is not a valid soul:\n${lines}`);
  }
  const text = JSON.stringify(soul, null, 2) + "\n";
  const lower = text.toLowerCase();
  check(!/"stack"\s*:/.test(text), `${name}: a stack field is left`);
  check(!LOCAL_PATHS.some((path) => lower.includes(path)), `${name}: the soul holds a local path`);
  const major = process.versions.node.split(".")[0] ?? "";
  const file = `${name}@${version}.node${major}.json`;
  mkdirSync(new URL("souls/", HERE), { recursive: true });
  writeFileSync(new URL(`souls/${file}`, HERE), text);
  console.log(`wrote souls/${file} (${String(soul.calls.length)} calls, Node ${process.versions.node})`);
}

const URL_REGEX_VERSION = "5.0.0";
const installed = (require("url-regex/package.json") as { version: string }).version;
check(installed === URL_REGEX_VERSION, `node_modules holds url-regex ${installed}: run npm ci first`);

const urlRegexIntegrity = lockedIntegrity("url-regex", URL_REGEX_VERSION);
cacheRegistryPackage("url-regex", URL_REGEX_VERSION, [urlRegexIntegrity]);
for (const pin of readJson<Pin[]>(new URL(`pins/url-regex@${URL_REGEX_VERSION}.json`, HERE))) {
  cacheRegistryPackage(pin.name, pin.version, [lockedIntegrity(pin.name, pin.version), pin.integrity]);
}
const asyncIntegrity = asyncFixtureIntegrity();

writeSoul("url-regex", URL_REGEX_VERSION, urlRegexIntegrity, recordUrlRegex());
writeSoul(ASYNC_NAME, ASYNC_VERSION, asyncIntegrity, await recordAsync());
