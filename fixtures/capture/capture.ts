// Captures the Real_Value_Fixtures in packages/core/test/fixtures/real (Requirements 27.4, 27.5).
// This folder is not a workspace, so @lich/core and the root lockfile gain no dependency.
//
// From the repo root:
//   npm run build
//   cd fixtures/capture
//   npm ci
//   node --experimental-strip-types capture.ts
//
// Node 22.18 and later strip types by default, so `node capture.ts` also works there.

import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { types } from "node:util";
import { completePending, encode } from "../../packages/core/dist/index.js";
import type { EncodeResult, PendingHandle, TaggedValue } from "../../packages/core/dist/index.js";
import urlRegex from "url-regex";
import useragent from "useragent";
import is from "is_js";
import Joi from "joi";
import async from "async";

const require = createRequire(import.meta.url);
const OUT_DIR = new URL("../../packages/core/test/fixtures/real/", import.meta.url);
const ID_PREFIX = "fx#";

interface Labelled {
  readonly label: string;
  readonly value: TaggedValue;
}

// One Instance_Id space per package, so RegExps and class instances carry stable ids.
function instanceIds(): (obj: object) => string | undefined {
  const ids = new WeakMap<object, string>();
  let next = 0;
  return (obj) => {
    const proto: unknown = Object.getPrototypeOf(obj);
    const plain = proto === null || proto === Object.prototype || proto === Array.prototype;
    if (plain && !(obj instanceof RegExp)) return undefined;
    let id = ids.get(obj);
    if (id === undefined) {
      id = `${ID_PREFIX}i${next}`;
      next += 1;
      ids.set(obj, id);
    }
    return id;
  };
}

class Capture {
  readonly values: Labelled[] = [];
  readonly #instanceIdFor = instanceIds();
  #at = 0;

  readonly pkg: string;

  constructor(pkg: string) {
    this.pkg = pkg;
  }

  // The Node-only checks a recorder passes, so a Proxy is marked and a Buffer keeps its name (D7).
  encode(value: unknown): EncodeResult {
    return encode(value, {
      idPrefix: ID_PREFIX,
      instanceIdFor: this.#instanceIdFor,
      isProxy: types.isProxy,
      bufferPrototype: Buffer.prototype as object,
    });
  }

  add(label: string, value: unknown): EncodeResult {
    const result = this.encode(value);
    this.values.push({ label, value: result.value });
    return result;
  }

  // Encodes a promise and settles its node when the promise settles.
  async addPromise(label: string, promise: Promise<unknown>): Promise<void> {
    const result = this.add(label, promise);
    const handle = result.pending.find((h: PendingHandle) => h.kind === "promise" && h.pointer === "");
    if (handle === undefined) throw new Error(`${label}: no pending handle for the promise`);
    try {
      const value = await promise;
      completePending(handle, { kind: "fulfilled", value: this.encode(value).value, at: this.#next() });
    } catch (reason) {
      completePending(handle, { kind: "rejected", reason: this.encode(reason).value, at: this.#next() });
    }
  }

  #next(): number {
    const at = this.#at;
    this.#at += 1;
    return at;
  }

  write(version: string): void {
    const doc = {
      package: this.pkg,
      version,
      node: process.version,
      values: stripStacks(JSON.parse(JSON.stringify(this.values)) as unknown),
    };
    const text = JSON.stringify(doc, null, 2) + "\n";
    if (/"stack"\s*:/.test(text)) throw new Error(`${this.pkg}: a stack field is left`);
    const file = new URL(`${this.pkg}@${version}.json`, OUT_DIR);
    writeFileSync(file, text);
    console.log(`wrote ${this.pkg}@${version}.json (${this.values.length} values)`);
  }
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

function versionOf(pkg: string): string {
  return (require(`${pkg}/package.json`) as { version: string }).version;
}

// url-regex: inputs stay under 40 characters, because longer ones can make its RegExp hang.
function captureUrlRegex(): void {
  const c = new Capture("url-regex");
  const inputs = ["see https://example.com now", "www.lich.dev/a?b=1", "mail me at a@b", "http://127.0.0.1:8080/x"];
  for (const input of inputs) if (input.length >= 40) throw new Error(`url-regex input too long: ${input}`);

  const global = urlRegex();
  c.add("urlRegex()", global);
  c.add("urlRegex({ exact: true })", urlRegex({ exact: true }));
  for (const input of inputs) {
    c.add(`urlRegex().exec(${JSON.stringify(input)})`, urlRegex().exec(input));
    c.add(`${JSON.stringify(input)}.match(urlRegex())`, input.match(urlRegex()));
    c.add(`urlRegex({ exact: true }).test(${JSON.stringify(input)})`, urlRegex({ exact: true }).test(input));
  }
  // The same g-flag RegExp before and after exec, so lastIndex moves.
  c.add("global before exec", global);
  global.exec(inputs[0] ?? "");
  c.add("global after exec", global);
  c.write(versionOf("url-regex"));
}

// useragent: parse returns Agent instances; os and device are getters on the prototype.
function captureUseragent(): void {
  const c = new Capture("useragent");
  const strings = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    "curl/8.4.0",
  ];
  strings.forEach((ua, i) => {
    const agent = useragent.parse(ua);
    c.add(`parse(ua${String(i)})`, agent);
    c.add(`parse(ua${String(i)}).os`, agent.os);
    c.add(`parse(ua${String(i)}).device`, agent.device);
    c.add(`parse(ua${String(i)}).toString()`, agent.toString());
    c.add(`parse(ua${String(i)}).toJSON()`, agent.toJSON());
  });
  c.add("user-agent strings", strings);
  c.write(versionOf("useragent"));
}

// is_js: boolean checks on a few inputs.
function captureIsJs(): void {
  const c = new Capture("is_js");
  const inputs: [string, unknown][] = [
    ["string", "lich"],
    ["number", 42],
    ["empty array", []],
    ["object", { a: 1 }],
    ["null", null],
    ["email", "a@b.co"],
  ];
  for (const [name, input] of inputs) {
    c.add(`is.string(${name})`, is.string(input));
    c.add(`is.number(${name})`, is.number(input));
    c.add(`is.array(${name})`, is.array(input));
    c.add(`is.empty(${name})`, is.empty(input));
    c.add(`is.existy(${name})`, is.existy(input));
    c.add(`is.email(${name})`, is.email(input));
    c.add(`is.not.object(${name})`, is.not.object(input));
  }
  c.add("is.all.string(a, b)", is.all.string("a", "b"));
  c.add("is.any.number(a, 1)", is.any.number("a", 1));
  c.write(versionOf("is_js"));
}

// joi: a chained schema builder and one passing and one failing validate.
function captureJoi(): void {
  const c = new Capture("joi");
  const schema = Joi.object({
    name: Joi.string().min(2).max(20).required(),
    age: Joi.number().integer().min(0),
  });
  c.add("Joi.string().min(2).max(20).required()", Joi.string().min(2).max(20).required());
  c.add("Joi.object({ name, age })", schema);
  c.add("schema.validate(passing)", schema.validate({ name: "Ada", age: 36 }));
  c.add("schema.validate(failing)", schema.validate({ name: "A", age: -1 }, { abortEarly: false }));
  c.write(versionOf("joi"));
}

// async: a callback API and a promise API, with the functions passed in.
async function captureAsync(): Promise<void> {
  const c = new Capture("async");
  const double = (n: number, cb: (err: Error | null, out?: number) => void): void => {
    setImmediate(() => { cb(null, n * 2); });
  };
  const fail = (n: number, cb: (err: Error | null, out?: number) => void): void => {
    setImmediate(() => { cb(n > 1 ? new Error(`too big: ${String(n)}`) : null, n); });
  };

  await new Promise<void>((resolve) => {
    const done = (err: Error | null | undefined, out?: (number | undefined)[]): void => {
      c.add("async.map callback (err, out)", [err ?? null, out]);
      resolve();
    };
    c.add("async.map arguments", [[1, 2, 3], double, done]);
    async.map([1, 2, 3], double, done);
  });

  await new Promise<void>((resolve) => {
    const done = (err: Error | null | undefined, out?: (number | undefined)[]): void => {
      c.add("async.mapSeries failing callback (err, out)", [err ?? null, out]);
      resolve();
    };
    c.add("async.mapSeries failing arguments", [[1, 2, 3], fail, done]);
    async.mapSeries([1, 2, 3], fail, done);
  });

  const asyncDouble = async (n: number): Promise<number> => n * 2;
  c.add("async.map promise arguments", [[4, 5], asyncDouble]);
  await c.addPromise("async.map([4, 5], asyncDouble)", async.map([4, 5], asyncDouble));
  await c.addPromise(
    "async.parallel rejected",
    async.parallel([async () => 1, async () => { throw new TypeError("nope"); }]),
  );
  c.write(versionOf("async"));
}

captureUrlRegex();
captureUseragent();
captureIsJs();
captureJoi();
await captureAsync();
