// Named examples for each Kind and edge case in Requirements 3 to 11 (Requirement 27.2).
import { isDeepStrictEqual, types } from "node:util";
import { describe, expect, test } from "vitest";
import {
  completePending,
  decode,
  DecodeError,
  encode,
  PendingError,
  type PendingHandle,
  type TaggedValue,
  VALUE_TABLE_THRESHOLD,
  type ValueTable,
} from "../src/tagged.js";

// Each example must encode to `tagged`, survive JSON unchanged and decode back
// to the same value by `Object.is`, so -0 and NaN are checked exactly.
function checkRoundTrip(value: unknown, tagged: TaggedValue): void {
  const result = encode(value);
  expect(result.value).toEqual(tagged);
  expect(result.pending).toEqual([]);

  const text = JSON.stringify(result.value);
  expect(JSON.stringify(encode(value).value)).toBe(text);
  const parsed = JSON.parse(text) as TaggedValue;
  expect(parsed).toEqual(result.value);
  expect(decode(parsed)).toBe(value);
}

describe("primitive kinds", () => {
  const examples: [string, unknown, TaggedValue][] = [
    ["undefined", undefined, { t: "undefined" }],
    ["null", null, { t: "null" }],
    ["true", true, { t: "boolean", v: true }],
    ["false", false, { t: "boolean", v: false }],
    ["the empty string", "", { t: "string", v: "" }],
    ["a lone surrogate half", "a\uD800b", { t: "string", v: "a\uD800b" }],
    ["a null character", "a\u0000b", { t: "string", v: "a\u0000b" }],
    ["a bigint above 2^64", 2n ** 64n + 1n, { t: "bigint", v: "18446744073709551617" }],
    ["a negative bigint", -12345678901234567890123n, { t: "bigint", v: "-12345678901234567890123" }],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkRoundTrip(value, tagged);
  });
});

describe("numbers", () => {
  const examples: [string, number, TaggedValue][] = [
    ["the largest finite number", Number.MAX_VALUE, { t: "number", v: Number.MAX_VALUE }],
    ["the smallest finite number", -Number.MAX_VALUE, { t: "number", v: -Number.MAX_VALUE }],
    ["a subnormal number", Number.MIN_VALUE, { t: "number", v: 5e-324 }],
    ["NaN", NaN, { t: "number", v: "NaN" }],
    ["Infinity", Infinity, { t: "number", v: "Infinity" }],
    ["-Infinity", -Infinity, { t: "number", v: "-Infinity" }],
    ["-0", -0, { t: "number", v: "-0" }],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkRoundTrip(value, tagged);
  });
});

// Containers decode to new objects, so they are compared by structure, not identity.
// `toStrictEqual` tells a hole from an undefined item. Re-encoding the decoded value
// also catches what it ignores, such as a property's enumerable flag.
function checkStructuredRoundTrip(value: object, tagged: TaggedValue, options?: typeof NODE_CHECKS): void {
  const result = encode(value, options);
  expect(result.pending).toEqual([]);
  const parsed = JSON.parse(JSON.stringify(result.value)) as TaggedValue;
  expect(parsed).toStrictEqual(tagged);
  const decoded = decode(parsed, undefined, options);
  expect(decoded).toStrictEqual(value);
  expect(encode(decoded, options).value).toStrictEqual(tagged);
}

// The Node-only checks the recorder passes (D7).
// @types/node types Buffer.prototype as any, hence the cast.
const NODE_CHECKS = { isProxy: types.isProxy, bufferPrototype: Buffer.prototype as object };

const str = (v: string): TaggedValue => ({ t: "string", v });
const num = (v: number): TaggedValue => ({ t: "number", v });

describe("arrays", () => {
  const withHole: unknown[] = [undefined];
  withHole[2] = 1;
  const trailingHoles: unknown[] = [1];
  trailingHoles.length = 3;
  const hidden = Object.defineProperty(["a"], "tag", { value: "x", enumerable: false });

  const examples: [string, object, TaggedValue][] = [
    ["the empty array", [], { t: "array", v: [] }],
    ["nested arrays", [[1], "a"], { t: "array", v: [{ t: "array", v: [num(1)] }, str("a")] }],
    [
      "a hole next to an undefined item",
      withHole,
      { t: "array", v: [{ t: "undefined" }, { hole: true }, num(1)] },
    ],
    ["trailing holes", trailingHoles, { t: "array", v: [num(1), { hole: true }, { hole: true }] }],
    [
      "an extra property",
      Object.assign([true], { label: "x" }),
      { t: "array", v: [{ t: "boolean", v: true }], props: [{ key: str("label"), value: str("x") }] },
    ],
    [
      "a non-enumerable extra property",
      hidden,
      { t: "array", v: [str("a")], props: [{ key: str("tag"), value: str("x"), enumerable: false }] },
    ],
    [
      "a match result with no named groups",
      "a1b".match(/\d/) ?? [],
      {
        t: "array",
        v: [str("1")],
        props: [
          { key: str("index"), value: num(1) },
          { key: str("input"), value: str("a1b") },
          { key: str("groups"), value: { t: "undefined" } },
        ],
      },
    ],
    [
      "an exec result with named groups",
      /(?<year>\d{4})-(?<month>\d{2})/.exec("on 2024-05") ?? [],
      {
        t: "array",
        v: [str("2024-05"), str("2024"), str("05")],
        props: [
          { key: str("index"), value: num(3) },
          { key: str("input"), value: str("on 2024-05") },
          {
            key: str("groups"),
            value: {
              t: "object",
              proto: "null",
              v: [
                { key: str("year"), value: str("2024") },
                { key: str("month"), value: str("05") },
              ],
            },
          },
        ],
      },
    ],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkStructuredRoundTrip(value, tagged);
  });

  test("a hole decodes as a hole and an undefined item as an own undefined", () => {
    const decoded = decode(encode(withHole).value) as unknown[];
    expect(Object.hasOwn(decoded, 0)).toBe(true);
    expect(Object.hasOwn(decoded, 1)).toBe(false);
  });

  test("the groups object of an exec result keeps its null prototype", () => {
    const decoded = decode(encode(/(?<y>\d)/.exec("7")).value) as { groups: object };
    expect(Object.getPrototypeOf(decoded.groups)).toBeNull();
  });
});

// `defineProperty` makes keys such as `__proto__` own data keys instead of setting the prototype.
function withData(target: object, key: string, value: unknown, enumerable = true): object {
  return Object.defineProperty(target, key, { value, enumerable, writable: true, configurable: true });
}

describe("plain objects", () => {
  const nullProto = Object.assign(Object.create(null) as object, { a: 1 });
  const examples: [string, object, TaggedValue][] = [
    ["the empty object", {}, { t: "object", v: [], proto: "object" }],
    [
      "nested objects",
      { a: { b: "c" } },
      {
        t: "object",
        proto: "object",
        v: [{ key: str("a"), value: { t: "object", proto: "object", v: [{ key: str("b"), value: str("c") }] } }],
      },
    ],
    ["a null prototype", nullProto, { t: "object", proto: "null", v: [{ key: str("a"), value: num(1) }] }],
    [
      "a groups object with a null prototype",
      /(?<year>\d{4})/.exec("2024")?.groups ?? {},
      { t: "object", proto: "null", v: [{ key: str("year"), value: str("2024") }] },
    ],
    [
      "__proto__, constructor and prototype as data keys",
      withData(withData(withData({}, "__proto__", 1), "constructor", 2), "prototype", 3),
      {
        t: "object",
        proto: "object",
        v: [
          { key: str("__proto__"), value: num(1) },
          { key: str("constructor"), value: num(2) },
          { key: str("prototype"), value: num(3) },
        ],
      },
    ],
    [
      "a non-enumerable property",
      withData({ shown: true }, "hidden", "x", false),
      {
        t: "object",
        proto: "object",
        v: [
          { key: str("shown"), value: { t: "boolean", v: true } },
          { key: str("hidden"), value: str("x"), enumerable: false },
        ],
      },
    ],
    [
      "a symbol key after the string keys",
      { [Symbol.for("app.tag")]: 1, a: 2 },
      {
        t: "object",
        proto: "object",
        v: [
          { key: str("a"), value: num(2) },
          { key: { t: "symbol", kind: "registered", description: "app.tag" }, value: num(1) },
        ],
      },
    ],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkStructuredRoundTrip(value, tagged);
  });

  test("a __proto__ data key decodes as an own key and leaves the prototype alone", () => {
    const decoded = decode(encode(withData({}, "__proto__", { polluted: true })).value) as object;
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect(Object.hasOwn(decoded, "__proto__")).toBe(true);
  });

  test("a non-enumerable property decodes as non-enumerable", () => {
    const decoded = decode(encode(withData({}, "hidden", 1, false)).value) as object;
    expect(Object.getOwnPropertyDescriptor(decoded, "hidden")?.enumerable).toBe(false);
  });

  test("an accessor encodes with no value, decodes to a throwing getter and re-encodes the same", () => {
    let calls = 0;
    const value = Object.defineProperty({ a: 1 }, "lazy", {
      get: () => ++calls,
      enumerable: false,
      configurable: true,
    });
    const first = encode(value).value;
    expect(first).toEqual({
      t: "object",
      proto: "object",
      v: [
        { key: str("a"), value: num(1) },
        { key: str("lazy"), accessor: true, enumerable: false },
      ],
    });
    expect(calls).toBe(0);
    const decoded = decode(JSON.parse(JSON.stringify(first)) as TaggedValue) as { lazy: unknown };
    expect(() => decoded.lazy).toThrow("Stand_In");
    expect(JSON.stringify(encode(decoded).value)).toBe(JSON.stringify(first));
  });
});

describe("dates", () => {
  const examples: [string, Date, TaggedValue][] = [
    ["the epoch", new Date(0), { t: "date", v: 0 }],
    ["a time before the epoch", new Date(-1), { t: "date", v: -1 }],
    ["the latest valid time", new Date(8.64e15), { t: "date", v: 8.64e15 }],
    ["an invalid Date", new Date(NaN), { t: "date", v: "invalid" }],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkStructuredRoundTrip(value, tagged);
    const decoded = decode(encode(value).value) as Date;
    // Node 22's isDeepStrictEqual compares time values with `!==`, so two invalid Dates never match.
    if (Number.isNaN(value.getTime())) expect(Number.isNaN(decoded.getTime())).toBe(true);
    else expect(isDeepStrictEqual(decoded, value)).toBe(true);
  });
});

describe("regexps", () => {
  const advanced = /a/y;
  advanced.lastIndex = 3;
  const examples: [string, RegExp, TaggedValue][] = [
    ["a regexp with no flags", /a.c/, { t: "regexp", source: "a.c", flags: "", lastIndex: 0 }],
    ["the empty regexp", new RegExp(""), { t: "regexp", source: "(?:)", flags: "", lastIndex: 0 }],
    ["a slash in the source", /a\/b/g, { t: "regexp", source: "a\\/b", flags: "g", lastIndex: 0 }],
    ["every flag but v", /x/dgimsuy, { t: "regexp", source: "x", flags: "dgimsuy", lastIndex: 0 }],
    ["the v flag", /[\p{L}--[a-z]]/v, { t: "regexp", source: "[\\p{L}--[a-z]]", flags: "v", lastIndex: 0 }],
    ["a sticky regexp part way through", advanced, { t: "regexp", source: "a", flags: "y", lastIndex: 3 }],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkStructuredRoundTrip(value, tagged);
    expect(isDeepStrictEqual(decode(encode(value).value), value)).toBe(true);
  });

  // The Soul_Call fields that hold this Instance_State come with the soul format (task 12.4).
  test("lastIndex is read before and after exec without being changed", () => {
    const re = /o/g;
    const before = encode(re).value;
    expect(re.lastIndex).toBe(0);
    re.exec("foo");
    expect(re.lastIndex).toBe(2);
    const after = encode(re).value;
    expect(re.lastIndex).toBe(2);
    expect(before).toStrictEqual({ t: "regexp", source: "o", flags: "g", lastIndex: 0 });
    expect(after).toStrictEqual({ t: "regexp", source: "o", flags: "g", lastIndex: 2 });
  });
});

describe("errors", () => {
  // An error decodes to a Stand_In: the recorded class when it is a known global, else a
  // plain Error. Its only `stack` is the recorded one, and it re-encodes to the same JSON.
  function checkErrorStandIn(value: Error, tagged: TaggedValue, cls: abstract new (...args: never[]) => Error): void {
    const result = encode(value);
    expect(result.value).toStrictEqual(tagged);
    expect(result.pending).toEqual([]);
    const text = JSON.stringify(result.value);
    const decoded = decode(JSON.parse(text) as TaggedValue) as Error;
    expect(Object.getPrototypeOf(decoded)).toBe(cls.prototype);
    const stack = Object.getOwnPropertyDescriptor(decoded, "stack");
    const recorded = (tagged as { stack?: string }).stack;
    if (recorded === undefined) expect(stack).toBeUndefined();
    else expect(stack).toMatchObject({ value: recorded, enumerable: false });
    expect(JSON.stringify(encode(decoded).value)).toBe(text);
  }

  class ValidationError extends Error {
    field = "email";
  }
  class NamedError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "Custom";
    }
  }
  const withStack = withData(new Error("m"), "stack", "Error: m\n    at recorded (file.js:1:1)", false) as Error;

  const examples: [string, Error, TaggedValue, abstract new (...args: never[]) => Error][] = [
    ["a TypeError", new TypeError("bad"), { t: "error", name: "TypeError", message: "bad" }, TypeError],
    ["an Error with no message", new Error(), { t: "error", name: "Error", message: "" }, Error],
    [
      "an error with a code",
      Object.assign(new Error("no file"), { code: "ENOENT" }),
      { t: "error", name: "Error", message: "no file", code: str("ENOENT") },
      Error,
    ],
    [
      "an error with an undefined cause",
      new RangeError("r", { cause: undefined }),
      { t: "error", name: "RangeError", message: "r", cause: { t: "undefined" } },
      RangeError,
    ],
    [
      "an AggregateError with a cause",
      new AggregateError([new SyntaxError("s"), "x"], "many", { cause: 42 }),
      {
        t: "error",
        name: "AggregateError",
        message: "many",
        cause: num(42),
        errors: [{ t: "error", name: "SyntaxError", message: "s" }, str("x")],
      },
      AggregateError,
    ],
    [
      "a subclass with an own field",
      new ValidationError("bad email"),
      { t: "error", name: "ValidationError", message: "bad email", own: [{ key: str("field"), value: str("email") }] },
      Error,
    ],
    ["a subclass that sets its own name", new NamedError("n"), { t: "error", name: "Custom", message: "n" }, Error],
    [
      "an error with a recorded stack",
      withStack,
      { t: "error", name: "Error", message: "m", stack: "Error: m\n    at recorded (file.js:1:1)" },
      Error,
    ],
  ];

  test.each(examples)("%s", (_name, value, tagged, cls) => {
    checkErrorStandIn(value, tagged, cls);
  });

  test("the Stand_In carries the recorded fields", () => {
    const decoded = decode(encode(new AggregateError([new SyntaxError("s")], "many", { cause: 42 })).value);
    expect(decoded).toBeInstanceOf(AggregateError);
    const agg = decoded as AggregateError;
    expect(agg.message).toBe("many");
    expect(agg.cause).toBe(42);
    expect(agg.errors).toHaveLength(1);
    expect(agg.errors[0]).toBeInstanceOf(SyntaxError);

    const custom = decode(encode(new ValidationError("bad email")).value) as Error & { field?: string };
    expect(custom.name).toBe("ValidationError");
    expect(custom.field).toBe("email");
  });

  test("a thrown value that is not an Error encodes by its own Kind", () => {
    const thrown = (fn: () => never): unknown => {
      try {
        fn();
      } catch (error: unknown) {
        return error;
      }
    };
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the test throws non-Errors on purpose
    expect(encode(thrown(() => { throw "text"; })).value).toEqual(str("text"));
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the test throws non-Errors on purpose
    expect(encode(thrown(() => { throw undefined; })).value).toEqual({ t: "undefined" });
  });
});

describe("maps and sets", () => {
  const key = { id: 1 };
  const examples: [string, object, TaggedValue][] = [
    ["the empty Map", new Map(), { t: "map", v: [] }],
    ["the empty Set", new Set(), { t: "set", v: [] }],
    [
      "a Map keeps insertion order",
      new Map<unknown, unknown>([[2, "b"], [1, "a"], ["x", undefined]]),
      { t: "map", v: [[num(2), str("b")], [num(1), str("a")], [str("x"), { t: "undefined" }]] },
    ],
    [
      "a Map with an object key and a NaN key",
      new Map<unknown, unknown>([[key, true], [NaN, null]]),
      {
        t: "map",
        v: [
          [{ t: "object", proto: "object", v: [{ key: str("id"), value: num(1) }] }, { t: "boolean", v: true }],
          [{ t: "number", v: "NaN" }, { t: "null" }],
        ],
      },
    ],
    ["a Set keeps insertion order", new Set(["b", "a", 3]), { t: "set", v: [str("b"), str("a"), num(3)] }],
    [
      "a Set nested in a Map",
      new Map([["s", new Set([[1]])]]),
      { t: "map", v: [[str("s"), { t: "set", v: [{ t: "array", v: [num(1)] }] }]] },
    ],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkStructuredRoundTrip(value, tagged);
  });

  test("an object key decodes to the same object the Map holds", () => {
    const decoded = decode(encode(new Map([[{ id: 1 }, "v"]])).value) as Map<object, string>;
    const [first] = decoded.keys();
    expect(first).toStrictEqual({ id: 1 });
    expect(decoded.get(first as object)).toBe("v");
  });

  test("own entries and forEach on the instance never run", () => {
    const calls: string[] = [];
    const map = Object.assign(new Map([[1, 2]]), {
      entries: () => { calls.push("entries"); return [].values(); },
      forEach: () => { calls.push("forEach"); },
    });
    const set = Object.assign(new Set([1]), { values: () => { calls.push("values"); return [].values(); } });
    expect(encode(map).value).toStrictEqual({ t: "map", v: [[num(1), num(2)]] });
    expect(encode(set).value).toStrictEqual({ t: "set", v: [num(1)] });
    expect(calls).toEqual([]);
  });

  test("a repeated Map key or Set item is a decode error", () => {
    expect(() => decode({ t: "map", v: [[num(1), num(2)], [num(1), num(3)]] })).toThrow(/map key is repeated at \/v\/1\/0/);
    expect(() => decode({ t: "set", v: [str("a"), str("a")] })).toThrow(/set item is repeated at \/v\/1/);
  });
});

describe("binary data", () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6]).buffer;
  const examples: [string, object, TaggedValue][] = [
    ["an empty ArrayBuffer", new ArrayBuffer(0), { t: "binary", sub: "ArrayBuffer", v: "" }],
    ["an ArrayBuffer", new Uint8Array([255, 0, 128]).buffer, { t: "binary", sub: "ArrayBuffer", v: "/wCA" }],
    ["a Buffer", Buffer.from("hi"), { t: "binary", sub: "Buffer", v: "aGk=" }],
    ["a Uint8Array", new Uint8Array([104, 105]), { t: "binary", sub: "Uint8Array", v: "aGk=" }],
    [
      "a Float64Array holding NaN and -0",
      new Float64Array([NaN, -0, 1.5]),
      { t: "binary", sub: "Float64Array", v: "AAAAAAAA+H8AAAAAAAAAgAAAAAAAAPg/" },
    ],
    ["a BigInt64Array", new BigInt64Array([-1n]), { t: "binary", sub: "BigInt64Array", v: "//////////8=" }],
    ["a DataView with a byte offset", new DataView(bytes, 1, 3), { t: "binary", sub: "DataView", v: "AgME" }],
    ["a typed array with a byte offset", new Uint16Array(bytes, 2, 1), { t: "binary", sub: "Uint16Array", v: "AwQ=" }],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkStructuredRoundTrip(value, tagged, NODE_CHECKS);
    const decoded = decode(encode(value, NODE_CHECKS).value, undefined, NODE_CHECKS);
    expect(Object.getPrototypeOf(decoded)).toBe(Object.getPrototypeOf(value));
  });

  test("5.9 and 5.10: a Buffer is named Buffer only when the caller passes Buffer.prototype", () => {
    const buffer = Buffer.from("ab");
    expect(encode(buffer, { bufferPrototype: Buffer.prototype as object }).value).toStrictEqual({ t: "binary", sub: "Buffer", v: "YWI=" });
    expect(encode(buffer).value).toStrictEqual({ t: "binary", sub: "Uint8Array", v: "YWI=" });
  });

  test("a Float64Array keeps NaN and -0 exactly", () => {
    const decoded = decode(encode(new Float64Array([NaN, -0])).value) as Float64Array;
    expect(Object.is(decoded[0], NaN)).toBe(true);
    expect(Object.is(decoded[1], -0)).toBe(true);
  });

  test("a pooled Buffer stores only its own bytes and decodes outside the pool", () => {
    const pooled = Buffer.from("hi");
    expect(pooled.buffer.byteLength).toBeGreaterThan(pooled.length);
    expect(encode(pooled, NODE_CHECKS).value).toStrictEqual({ t: "binary", sub: "Buffer", v: "aGk=" });
    const decoded = decode(encode(pooled, NODE_CHECKS).value, undefined, NODE_CHECKS) as Buffer;
    expect(decoded.byteOffset).toBe(0);
    expect(decoded.buffer.byteLength).toBe(2);
  });

  test("a DataView with a byte offset decodes to a buffer of only its bytes", () => {
    const decoded = decode(encode(new DataView(bytes, 1, 3)).value) as DataView;
    expect(decoded.buffer.byteLength).toBe(3);
    expect([decoded.getUint8(0), decoded.getUint8(1), decoded.getUint8(2)]).toEqual([2, 3, 4]);
  });

  test("bad binary payloads are decode errors", () => {
    expect(() => decode({ t: "binary", sub: "Uint8Array", v: "aGk" })).toThrow(/not canonical base64/);
    expect(() => decode({ t: "binary", sub: "Uint8Array", v: "aGl=" })).toThrow(/not canonical base64/);
    expect(() => decode({ t: "binary", sub: "Float64Array", v: "aGk=" })).toThrow(/does not fit a Float64Array/);
    expect(() => decode({ t: "binary", sub: "constructor", v: "" })).toThrow(/not a known Binary/);
  });
});

describe("symbols", () => {
  const examples: [string, symbol, TaggedValue][] = [
    ["a registered symbol", Symbol.for("app.key"), { t: "symbol", kind: "registered", description: "app.key" }],
    ["Symbol.iterator", Symbol.iterator, { t: "symbol", kind: "well-known", description: "Symbol.iterator" }],
    [
      "Symbol.asyncIterator",
      Symbol.asyncIterator,
      { t: "symbol", kind: "well-known", description: "Symbol.asyncIterator" },
    ],
  ];

  test.each(examples)("%s decodes to the same symbol", (_name, value, tagged) => {
    checkRoundTrip(value, tagged);
  });

  const unique: [string, symbol, TaggedValue][] = [
    ["a unique symbol", Symbol("local"), { t: "symbol", kind: "unique", description: "local" }],
    ["a unique symbol with an empty description", Symbol(""), { t: "symbol", kind: "unique", description: "" }],
    ["a unique symbol with no description", Symbol(), { t: "symbol", kind: "unique" }],
    [
      "a unique symbol named like a well-known one",
      Symbol("Symbol.iterator"),
      { t: "symbol", kind: "unique", description: "Symbol.iterator" },
    ],
  ];

  test.each(unique)("%s decodes to a new symbol with the same description", (_name, value, tagged) => {
    const result = encode(value);
    expect(result.value).toStrictEqual(tagged);
    const decoded = decode(JSON.parse(JSON.stringify(result.value)) as TaggedValue) as symbol;
    expect(typeof decoded).toBe("symbol");
    expect(decoded).not.toBe(value);
    expect(decoded.description).toBe(value.description);
    expect(encode(decoded).value).toStrictEqual(tagged);
  });

  test("bad symbol payloads are decode errors", () => {
    expect(() => decode({ t: "symbol", kind: "well-known", description: "Symbol.nothing" })).toThrow(
      /not a well-known symbol/,
    );
    expect(() => decode({ t: "symbol", kind: "registered" })).toThrow(/has no description/);
  });
});

describe("functions", () => {
  function add(a: number, b: number): number {
    return a + b;
  }
  const marker = (): string => "the source of this body";

  test("a function keeps its Callback_Id, name and length but never its source", () => {
    const tagged: TaggedValue = { t: "function", callbackId: "cb0", name: "add", length: 2 };
    const result = encode(add);
    expect(result.value).toStrictEqual(tagged);
    expect(result.pending).toEqual([]);
    expect(JSON.stringify(encode(marker).value)).not.toContain("the source");

    const standIn = decode(JSON.parse(JSON.stringify(tagged)) as TaggedValue) as (...args: unknown[]) => unknown;
    expect(typeof standIn).toBe("function");
    expect(standIn.name).toBe("add");
    expect(standIn.length).toBe(2);
    expect(() => standIn(1, 2)).toThrow(/Callback_Id cb0/);
    expect(encode(standIn).value).toStrictEqual(tagged);
  });

  test("an anonymous arrow function has an empty name", () => {
    expect(encode([(): void => undefined][0]).value).toStrictEqual({ t: "function", callbackId: "cb0", name: "", length: 0 });
  });

  test("default Callback_Ids follow first-reach order and restart on each encode call", () => {
    const ids = (value: unknown, idPrefix?: string): string[] => {
      const out = encode(value, idPrefix === undefined ? undefined : { idPrefix }).value as { v: TaggedValue[] };
      return out.v.map((item) => (item as { callbackId: string }).callbackId);
    };
    const g = (x: number): number => x;
    expect(ids([add, g])).toEqual(["cb0", "cb1"]);
    expect(ids([add, g], "p1#")).toEqual(["p1#cb0", "p1#cb1"]);
    expect(ids([g])).toEqual(["cb0"]);
  });

  test("callbackIdFor gives each function its id", () => {
    const g = (x: number): number => x;
    const known = new Map<unknown, string>([[add, "p2#add"], [g, "p2#g"]]);
    const result = encode([add, g], { callbackIdFor: (fn) => known.get(fn) ?? "missing" });
    expect(result.value).toStrictEqual({
      t: "array",
      v: [
        { t: "function", callbackId: "p2#add", name: "add", length: 2 },
        { t: "function", callbackId: "p2#g", name: "g", length: 1 },
      ],
    });
  });

  test("bad function payloads are decode errors", () => {
    expect(() => decode({ t: "function", callbackId: "", name: "f", length: 0 })).toThrow(/callbackId/);
    expect(() => decode({ t: "function", callbackId: "cb0", name: "f", length: -1 })).toThrow(/length/);
  });
});

describe("instance ids", () => {
  test("an object carries an Instance_Id only when instanceIdFor returns one", () => {
    const re = /a/g;
    const fn = (): void => undefined;
    const ids = new Map<object, string>([[re, "p1#re0"], [fn, "p1#fn0"]]);
    const result = encode({ re, fn, list: [] }, { instanceIdFor: (obj) => ids.get(obj) });
    expect(result.value).toStrictEqual({
      t: "object",
      proto: "object",
      v: [
        { key: str("re"), value: { t: "regexp", source: "a", flags: "g", lastIndex: 0, instanceId: "p1#re0" } },
        { key: str("fn"), value: { t: "function", callbackId: "cb0", name: "fn", length: 0, instanceId: "p1#fn0" } },
        { key: str("list"), value: { t: "array", v: [] } },
      ],
    });
  });
});

describe("shared and circular references", () => {
  const emptyObject = (id?: number): TaggedValue =>
    id === undefined ? { t: "object", v: [], proto: "object" } : { t: "object", v: [], proto: "object", id };
  const ref = (id: number): TaggedValue => ({ t: "ref", ref: id });

  // Re-encoding the decoded value must give the same JSON text, ids included (13.3).
  function decodeAndCheck(tagged: TaggedValue): unknown {
    const decoded = decode(JSON.parse(JSON.stringify(tagged)) as TaggedValue);
    expect(JSON.stringify(encode(decoded).value)).toBe(JSON.stringify(tagged));
    return decoded;
  }

  test("[a, a] stores a once and shares it again on decode", () => {
    const a = {};
    const tagged: TaggedValue = { t: "array", v: [emptyObject(0), ref(0)] };
    expect(encode([a, a]).value).toStrictEqual(tagged);
    const [first, second] = decodeAndCheck(tagged) as [object, object];
    expect(first).toBe(second);
  });

  test("a self-referencing object encodes without error and decodes to the same cycle", () => {
    const self: Record<string, unknown> = {};
    self.self = self;
    const tagged: TaggedValue = { t: "object", v: [{ key: str("self"), value: ref(0) }], proto: "object", id: 0 };
    expect(encode(self).value).toStrictEqual(tagged);
    const decoded = decodeAndCheck(tagged) as Record<string, unknown>;
    expect(decoded.self).toBe(decoded);
  });

  test("a Map whose key and value are the same object keeps them one object", () => {
    const k = {};
    const tagged: TaggedValue = { t: "map", v: [[emptyObject(0), ref(0)]] };
    expect(encode(new Map([[k, k]])).value).toStrictEqual(tagged);
    const decoded = decodeAndCheck(tagged) as Map<object, object>;
    const [[key, value]] = [...decoded] as [[object, object]];
    expect(decoded.get(key)).toBe(value);
    expect(key).toBe(value);
  });

  test("Reference_Ids follow first-reach order, not the order of the second appearance", () => {
    const a = {};
    const b = {};
    expect(encode([a, b, b, a]).value).toStrictEqual({
      t: "array",
      v: [emptyObject(0), emptyObject(1), ref(1), ref(0)],
    });
  });

  test("a ref to an id not defined before it is a decode error with its pointer", () => {
    expect(() => decode({ t: "array", v: [ref(0)] })).toThrow(/Reference_Id 0 is not defined at \/v\/0/);
    expect(() => decode({ t: "array", v: [ref(0), emptyObject(0)] })).toThrow(/Reference_Id 0 is not defined/);
    expect(() => decode({ t: "array", v: [emptyObject(0), emptyObject(0)] })).toThrow(/defined twice at \/v\/1/);
  });

  test("a re-encoded promise Stand_In takes Reference_Ids from the current encode call", () => {
    const stored: TaggedValue = {
      t: "promise",
      state: { status: "fulfilled", value: { t: "array", v: [emptyObject(0), ref(0)] }, at: 1 },
    };
    const standIn = decode(stored);
    const x = {};
    expect(encode([x, x, standIn]).value).toStrictEqual({
      t: "array",
      v: [
        emptyObject(0),
        ref(0),
        { t: "promise", state: { status: "fulfilled", value: { t: "array", v: [emptyObject(1), ref(1)] }, at: 1 } },
      ],
    });
  });

  test("a default Callback_Id skips an id a function Stand_In already carries", () => {
    const standIn = decode({ t: "function", callbackId: "cb0", name: "old", length: 0 });
    const fresh = (): void => undefined;
    const ids = (value: unknown[]): string[] =>
      (encode(value).value as { v: { callbackId: string }[] }).v.map((fn) => fn.callbackId);
    expect(ids([fresh, standIn])).toEqual(["cb1", "cb0"]);
    expect(ids([standIn, fresh])).toEqual(["cb0", "cb1"]);
  });

  test("decode keeps each prefixed Instance_Id, so re-encoding writes it back", () => {
    const tagged: TaggedValue = {
      t: "array",
      v: [
        { t: "class", className: "Agent", own: [], instanceId: "p1#ua0", id: 0 },
        { t: "error", name: "TypeError", message: "bad", instanceId: "p2#err0" },
        { t: "regexp", source: "a", flags: "g", lastIndex: 0, instanceId: "p1#re0" },
        { t: "function", callbackId: "p2#cb3", name: "f", length: 1, instanceId: "p2#fn0" },
        ref(0),
      ],
    };
    decodeAndCheck(tagged);
  });
});

// A promise Stand_In settles on a later turn, so a short wait tells pending from settled.
async function settledState(promise: Promise<unknown>): Promise<string> {
  const timeout = new Promise<string>((resolve) => setTimeout(() => { resolve("pending"); }, 20));
  return Promise.race([promise.then(() => "fulfilled", () => "rejected"), timeout]);
}

describe("promises", () => {
  test("a promise encodes as pending, unawaited, with one handle", () => {
    const promise = Promise.resolve(1);
    let thenCalls = 0;
    // `defineProperty` returns the promise itself, which the test leaves alone on purpose.
    void Object.defineProperty(promise, "then", { value: () => { thenCalls += 1; } });
    const result = encode({ p: promise });
    expect(result.value).toStrictEqual({
      t: "object",
      proto: "object",
      v: [{ key: str("p"), value: { t: "promise", state: { status: "pending" } } }],
    });
    expect(result.pending).toEqual([{ kind: "promise", pointer: "/v/0/value" }]);
    expect(thenCalls).toBe(0);
  });

  test("a fulfilled event sets the state and its at in place", () => {
    const result = encode(Promise.resolve(1));
    const [handle] = result.pending as [PendingHandle];
    completePending(handle, { kind: "fulfilled", value: num(1), at: 3 });
    expect(result.value).toStrictEqual({ t: "promise", state: { status: "fulfilled", value: num(1), at: 3 } });
  });

  test("a rejected event sets the state and its at in place", () => {
    const rejected = Promise.reject(new Error("no"));
    void rejected.catch(() => undefined);
    const result = encode(rejected);
    const [handle] = result.pending as [PendingHandle];
    completePending(handle, { kind: "rejected", reason: { t: "error", name: "Error", message: "no" }, at: 5 });
    expect(result.value).toStrictEqual({
      t: "promise",
      state: { status: "rejected", reason: { t: "error", name: "Error", message: "no" }, at: 5 },
    });
  });

  test("a fulfilled Stand_In fulfils with the decoded value and re-encodes the same", async () => {
    const tagged: TaggedValue = { t: "promise", state: { status: "fulfilled", value: { t: "array", v: [num(1)] }, at: 2 } };
    const standIn = decode(tagged) as Promise<unknown>;
    await expect(standIn).resolves.toStrictEqual([1]);
    const again = encode(standIn);
    expect(again.value).toStrictEqual(tagged);
    expect(again.pending).toEqual([]);
  });

  test("a rejected Stand_In rejects with the decoded value and raises no unhandledRejection", async () => {
    const tagged: TaggedValue = { t: "promise", state: { status: "rejected", reason: str("boom"), at: 4 } };
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => { unhandled.push(reason); };
    process.on("unhandledRejection", listener);
    try {
      const standIn = decode(tagged) as Promise<unknown>;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
      await expect(standIn).rejects.toBe("boom");
      expect(encode(standIn).value).toStrictEqual(tagged);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });

  test("a pending Stand_In stays pending and re-encodes the same", async () => {
    const tagged: TaggedValue = { t: "promise", state: { status: "pending" } };
    const standIn = decode(tagged) as Promise<unknown>;
    expect(await settledState(standIn)).toBe("pending");
    expect(encode(standIn)).toStrictEqual({ value: tagged, pending: [] });
  });
});

const unfinished = (async: boolean): TaggedValue => ({
  t: "iterator",
  async,
  yields: [],
  end: { kind: "unfinished", at: 0 },
});

describe("iterators", () => {
  test("a sync iterator encodes as not finished and is left undrained", () => {
    const iterator = [1, 2][Symbol.iterator]();
    let nextCalls = 0;
    Object.defineProperty(iterator, "next", { value: () => { nextCalls += 1; } });
    const result = encode(iterator);
    expect(result.value).toStrictEqual(unfinished(false));
    expect(result.pending).toEqual([{ kind: "iterator", pointer: "" }]);
    expect(nextCalls).toBe(0);
  });

  test("a generator is not started", () => {
    let started = false;
    function* numbers(): Generator<number> {
      started = true;
      yield 1;
    }
    expect(encode(numbers()).value).toStrictEqual(unfinished(false));
    expect(started).toBe(false);
  });

  test("an async generator encodes as an async iterator", () => {
    // eslint-disable-next-line @typescript-eslint/require-await -- an async generator with no await is enough here
    async function* numbers(): AsyncGenerator<number> {
      yield 1;
    }
    expect(encode(numbers()).value).toStrictEqual(unfinished(true));
  });

  test("yield events append in order, each with its at", () => {
    const result = encode(new Map([[1, 2]]).keys());
    const [handle] = result.pending as [PendingHandle];
    completePending(handle, { kind: "yield", value: num(1), at: 1 });
    completePending(handle, { kind: "yield", value: num(2), at: 4 });
    expect(result.value).toStrictEqual({
      t: "iterator",
      async: false,
      yields: [{ value: num(1), at: 1 }, { value: num(2), at: 4 }],
      end: { kind: "unfinished", at: 0 },
    });
  });

  const ends: [string, "return" | "throw" | "early", TaggedValue | undefined, number][] = [
    ["return with a value", "return", str("done"), 6],
    ["throw with a value", "throw", { t: "error", name: "Error", message: "bad" }, 7],
    ["early with no value", "early", undefined, 8],
  ];

  test.each(ends)("an end event for %s sets the end and its at", (_name, kind, value, at) => {
    const result = encode([].values());
    const [handle] = result.pending as [PendingHandle];
    completePending(handle, value === undefined ? { kind: "end", end: kind, at } : { kind: "end", end: kind, value, at });
    const end = value === undefined ? { kind, at } : { kind, value, at };
    expect(result.value).toStrictEqual({ t: "iterator", async: false, yields: [], end });
  });

  const collect = (iterator: Iterator<unknown>): IteratorResult<unknown>[] => {
    const seen: IteratorResult<unknown>[] = [];
    for (let i = 0; i < 3; i++) seen.push(iterator.next());
    return seen;
  };

  test("a sync Stand_In yields the recorded values, returns the recorded way and re-encodes the same", () => {
    const tagged: TaggedValue = {
      t: "iterator",
      async: false,
      yields: [{ value: num(1), at: 1 }, { value: num(2), at: 2 }],
      end: { kind: "return", value: str("done"), at: 3 },
    };
    const standIn = decode(tagged) as Iterator<unknown>;
    expect(encode(standIn)).toStrictEqual({ value: tagged, pending: [] });
    expect(collect(standIn)).toEqual([
      { value: 1, done: false },
      { value: 2, done: false },
      { value: "done", done: true },
    ]);
    expect(encode(standIn).value).toStrictEqual(tagged);
  });

  test("a sync Stand_In ends with a throw, early or unfinished the recorded way", () => {
    const end = (kind: string, value?: TaggedValue): TaggedValue =>
      ({ t: "iterator", async: false, yields: [], end: value === undefined ? { kind, at: 1 } : { kind, value, at: 1 } }) as TaggedValue;
    expect(() => (decode(end("throw", str("bad"))) as Iterator<unknown>).next()).toThrow("bad");
    expect((decode(end("early")) as Iterator<unknown>).next()).toEqual({ value: undefined, done: true });
    expect(() => (decode(end("unfinished")) as Iterator<unknown>).next()).toThrow(/no recorded values/);
  });

  test("an async Stand_In is async, yields the recorded values and throws the recorded way", async () => {
    const tagged: TaggedValue = {
      t: "iterator",
      async: true,
      yields: [{ value: str("a"), at: 1 }],
      end: { kind: "throw", value: str("bad"), at: 2 },
    };
    const standIn = decode(tagged) as AsyncIterator<unknown> & AsyncIterable<unknown>;
    expect(typeof standIn[Symbol.asyncIterator]).toBe("function");
    await expect(standIn.next()).resolves.toEqual({ value: "a", done: false });
    await expect(standIn.next()).rejects.toBe("bad");
    expect(encode(standIn).value).toStrictEqual(tagged);
  });
});

describe("completePending errors", () => {
  test("an event that does not fit the handle's kind is a PendingError", () => {
    const [promiseHandle] = encode(new Promise(() => undefined)).pending as [PendingHandle];
    expect(() => { completePending(promiseHandle, { kind: "yield", value: num(1), at: 1 }); }).toThrow(PendingError);
    expect(() => { completePending(promiseHandle, { kind: "yield", value: num(1), at: 1 }); }).toThrow(
      /a yield event does not fit a promise handle/,
    );
    const [iteratorHandle] = encode([].values()).pending as [PendingHandle];
    expect(() => { completePending(iteratorHandle, { kind: "fulfilled", value: num(1), at: 1 }); }).toThrow(
      /a fulfilled event does not fit an iterator handle/,
    );
  });

  test("an event on a settled promise or an ended iterator is a PendingError", () => {
    const [promiseHandle] = encode(new Promise(() => undefined)).pending as [PendingHandle];
    completePending(promiseHandle, { kind: "fulfilled", value: num(1), at: 1 });
    expect(() => { completePending(promiseHandle, { kind: "rejected", reason: num(2), at: 2 }); }).toThrow(
      /the promise has already settled/,
    );
    const [iteratorHandle] = encode([].values()).pending as [PendingHandle];
    completePending(iteratorHandle, { kind: "end", end: "early", at: 1 });
    expect(() => { completePending(iteratorHandle, { kind: "yield", value: num(1), at: 2 }); }).toThrow(
      /the iterator has already ended/,
    );
    expect(() => { completePending(iteratorHandle, { kind: "end", end: "return", at: 2 }); }).toThrow(PendingError);
  });
});

describe("class instances", () => {
  // A class instance decodes to a Stand_In with the recorded class name and own keys, and it
  // re-encodes to the same JSON text (Requirements 9.4 and 13.2).
  function checkClassStandIn(value: object, tagged: TaggedValue & { t: "class" }): void {
    const result = encode(value);
    expect(result.value).toStrictEqual(tagged);
    expect(result.pending).toEqual([]);
    const text = JSON.stringify(result.value);
    const decoded = decode(JSON.parse(text) as TaggedValue) as object;
    expect((decoded.constructor as { name: string }).name).toBe(tagged.className);
    expect(Reflect.ownKeys(decoded)).toEqual(Reflect.ownKeys(value));
    expect(JSON.stringify(encode(decoded).value)).toBe(text);
  }

  class Point {
    x = 1;
    y = 2;
  }
  class Point3 extends Point {
    z = 3;
  }
  const Anonymous = (() => class {})();
  class Hidden {
    constructor() {
      Object.defineProperty(this, "secret", { value: "s", enumerable: false, writable: true, configurable: true });
    }
  }
  class List extends Array<number> {}
  const list = List.from([7]);
  const noConstructor = Object.assign(Object.create({ greet: (): string => "hi" }) as object, { a: 1 });

  const examples: [string, object, TaggedValue & { t: "class" }][] = [
    ["an instance with own fields", new Point(), { t: "class", className: "Point", own: [{ key: str("x"), value: num(1) }, { key: str("y"), value: num(2) }] }],
    [
      "a subclass keeps its own name and every own field",
      new Point3(),
      {
        t: "class",
        className: "Point3",
        own: [{ key: str("x"), value: num(1) }, { key: str("y"), value: num(2) }, { key: str("z"), value: num(3) }],
      },
    ],
    ["an anonymous class", new Anonymous(), { t: "class", className: "", own: [] }],
    ["a non-enumerable own field", new Hidden(), { t: "class", className: "Hidden", own: [{ key: str("secret"), value: str("s"), enumerable: false }] }],
    ["a prototype with no constructor", noConstructor, { t: "class", className: "", own: [{ key: str("a"), value: num(1) }] }],
    [
      "an Array subclass",
      list,
      { t: "class", className: "List", own: [{ key: str("0"), value: num(7) }, { key: str("length"), value: num(1), enumerable: false }] },
    ],
  ];

  test.each(examples)("%s", (_name, value, tagged) => {
    checkClassStandIn(value, tagged);
  });

  test("a parser-style result encodes, decodes and re-encodes with no getter called", () => {
    let getterCalls = 0;
    class Base {
      get isMobile(): boolean {
        getterCalls += 1;
        return false;
      }
    }
    class OperatingSystem extends Base {
      readonly family: string;
      readonly major: string;
      constructor(family: string, major: string) {
        super();
        this.family = family;
        this.major = major;
      }
      get version(): string {
        getterCalls += 1;
        return this.major;
      }
    }
    class Agent extends Base {
      readonly family: string;
      readonly major: string;
      readonly os: OperatingSystem;
      constructor(family: string, major: string) {
        super();
        this.family = family;
        this.major = major;
        this.os = new OperatingSystem("Mac OS X", "14");
      }
      get version(): string {
        getterCalls += 1;
        return this.major;
      }
      toString(): string {
        return `${this.family} ${this.version}`;
      }
    }
    const agent = new Agent("Chrome", "120");
    const tagged: TaggedValue = {
      t: "class",
      className: "Agent",
      own: [
        { key: str("family"), value: str("Chrome") },
        { key: str("major"), value: str("120") },
        {
          key: str("os"),
          value: {
            t: "class",
            className: "OperatingSystem",
            own: [{ key: str("family"), value: str("Mac OS X") }, { key: str("major"), value: str("14") }],
          },
        },
      ],
    };
    const result = encode(agent);
    expect(result.value).toStrictEqual(tagged);
    const decoded = decode(JSON.parse(JSON.stringify(result.value)) as TaggedValue) as {
      family: string;
      os: { family: string; constructor: { name: string } };
    };
    expect(decoded.family).toBe("Chrome");
    expect(decoded.os.family).toBe("Mac OS X");
    expect(decoded.os.constructor.name).toBe("OperatingSystem");
    expect(encode(decoded).value).toStrictEqual(tagged);
    expect(getterCalls).toBe(0);
  });

  test("a constructor or name that is a getter is not called and gives the empty name", () => {
    let calls = 0;
    class StaticName {}
    Object.defineProperty(StaticName, "name", {
      get: () => {
        calls += 1;
        return "Other";
      },
    });
    const proto = Object.defineProperty({}, "constructor", {
      get: () => {
        calls += 1;
        return StaticName;
      },
    });
    expect(encode(new StaticName()).value).toStrictEqual({ t: "class", className: "", own: [] });
    expect(encode(Object.create(proto)).value).toStrictEqual({ t: "class", className: "", own: [] });
    expect(calls).toBe(0);
  });

  test("the Stand_In's class cannot be constructed", () => {
    const decoded = decode({ t: "class", className: "Point", own: [] }) as { constructor: new () => unknown };
    expect(() => new decoded.constructor()).toThrow(/the class Point is a Stand_In/);
  });

  test("bad class payloads are decode errors", () => {
    expect(() => decode({ t: "class", className: 1, own: [] } as unknown as TaggedValue)).toThrow(/className/);
    expect(() => decode({ t: "class", className: "A", own: {} } as unknown as TaggedValue)).toThrow(/not a list/);
  });
});

describe("unsupported and redacted values", () => {
  const marker = (v: string): TaggedValue => ({ t: "unsupported", v });

  // A marker decodes to a Stand_In that re-encodes to the same JSON text (Requirements 11.9 and 13.3).
  function checkMarker(value: unknown, tagged: TaggedValue): void {
    const result = encode(value);
    expect(result.value).toStrictEqual(tagged);
    expect(result.pending).toEqual([]);
    const text = JSON.stringify(result.value);
    expect(JSON.stringify(encode(decode(JSON.parse(text) as TaggedValue)).value)).toBe(text);
  }

  class Tags extends Map<string, number> {
    label = "t";
  }
  class Bag extends Set<number> {}
  class Stamp extends Date {}
  class Pattern extends RegExp {}
  class Bytes extends Uint8Array {}
  const AnonymousMap = (() => class extends Map {})();
  const detached = (): ArrayBuffer => {
    const buffer = new ArrayBuffer(4);
    buffer.transfer();
    return buffer;
  };
  const withLastIndex = (lastIndex: unknown): RegExp => {
    const re = /a/g;
    Reflect.set(re, "lastIndex", lastIndex);
    return re;
  };

  const examples: [string, unknown, string][] = [
    ["a WeakMap", new WeakMap(), "WeakMap"],
    ["a WeakSet", new WeakSet(), "WeakSet"],
    ["a WeakRef", new WeakRef({}), "WeakRef"],
    ["a FinalizationRegistry", new FinalizationRegistry(() => undefined), "FinalizationRegistry"],
    ["a boxed number", new Number(1), "Number"],
    ["a boxed string", new String("s"), "String"],
    ["a boxed bigint", Object(1n) as object, "BigInt"],
    ["a boxed symbol", Object(Symbol("s")) as object, "Symbol"],
    ["an Intl object", new Intl.Collator("en"), "Intl.Collator"],
    ["an object with the Date prototype but no time value", Object.create(Date.prototype), "Date"],
    // The entries, time value or bytes sit in internal slots, so a class instance would drop them.
    ["a Map subclass", new Tags([["a", 1]]), "Tags"],
    ["an anonymous Map subclass", new AnonymousMap(), "Map"],
    ["a Set subclass", new Bag([1]), "Bag"],
    ["a Date subclass", new Stamp(0), "Stamp"],
    ["a RegExp subclass", new Pattern("a"), "Pattern"],
    ["a typed array subclass", new Bytes(2), "Bytes"],
    ["a SharedArrayBuffer", new SharedArrayBuffer(4), "SharedArrayBuffer"],
    ["a view of a SharedArrayBuffer", new Uint8Array(new SharedArrayBuffer(4)), "Uint8Array"],
    ["a resizable ArrayBuffer", new ArrayBuffer(4, { maxByteLength: 8 }), "ArrayBuffer"],
    ["a detached ArrayBuffer", detached(), "ArrayBuffer"],
    ["a RegExp whose lastIndex is a string", withLastIndex("1"), "RegExp"],
    ["a RegExp whose lastIndex is NaN", withLastIndex(NaN), "RegExp"],
  ];

  test.each(examples)("%s", (_name, value, typeName) => {
    checkMarker(value, marker(typeName));
  });

  test("a container keeps every other part next to a marker", () => {
    checkMarker(
      { weak: new WeakMap(), n: 1 },
      { t: "object", proto: "object", v: [{ key: str("weak"), value: marker("WeakMap") }, { key: str("n"), value: num(1) }] },
    );
  });

  test("an accessor array item is marked and its getter is not called", () => {
    let calls = 0;
    const list = [1, 2, 3];
    Object.defineProperty(list, 1, {
      get: () => {
        calls += 1;
        return 2;
      },
    });
    checkMarker(list, { t: "array", v: [num(1), marker("accessor"), num(3)] });
    expect(calls).toBe(0);
  });

  test("an error subclass whose message getter throws still encodes", () => {
    class Loud extends Error {
      code = "E_LOUD";
      constructor() {
        super("hidden");
        Object.defineProperty(this, "message", {
          get: (): never => {
            throw new Error("boom");
          },
        });
      }
    }
    expect(encode(new Loud()).value).toStrictEqual({
      t: "error",
      name: "Loud",
      message: "",
      code: str("E_LOUD"),
      own: [{ key: str("message"), accessor: true, enumerable: false }],
    });
  });

  test("a Proxy is marked and none of its traps runs", () => {
    const calls: string[] = [];
    // The handler is itself a Proxy, so every trap the engine looks up is recorded.
    const tracked = <T extends object>(target: T): T =>
      new Proxy(target, new Proxy({}, { get: (_t, trap) => { calls.push(String(trap)); return undefined; } }));
    const { proxy: revoked, revoke } = Proxy.revocable({}, {});
    revoke();
    const value = {
      object: tracked({ a: 1 }),
      list: tracked([1]),
      fn: tracked(() => 1),
      revoked,
      heir: Object.create(tracked({})) as object,
      err: withData(new Error("e"), "errors", tracked([1]), false),
    };
    const entry = (key: string, v: TaggedValue) => ({ key: str(key), value: v });
    expect(encode(value, { isProxy: types.isProxy }).value).toStrictEqual({
      t: "object",
      proto: "object",
      v: [
        entry("object", marker("Proxy")),
        entry("list", marker("Proxy")),
        entry("fn", marker("Proxy")),
        entry("revoked", marker("Proxy")),
        entry("heir", marker("Proxy")),
        entry("err", {
          t: "error",
          name: "Error",
          message: "e",
          own: [{ key: str("errors"), value: marker("Proxy"), enumerable: false }],
        }),
      ],
    });
    expect(calls).toEqual([]);
  });

  test("11.11: with no isProxy, a Proxy over a plain object is encoded as the object its traps show", () => {
    expect(encode(new Proxy({ a: 1 }, {})).value).toStrictEqual({
      t: "object",
      proto: "object",
      v: [{ key: str("a"), value: num(1) }],
    });
  });

  test("a Redacted_Marker decodes to a Stand_In that re-encodes byte for byte", () => {
    const texts = [
      '{"t":"redacted","typeName":"string","reason":"looks like an API token"}',
      // A different key order and a nested marker survive as they are.
      '{"t":"array","v":[{"t":"redacted","reason":"","typeName":"Buffer"}]}',
    ];
    for (const text of texts) {
      expect(JSON.stringify(encode(decode(JSON.parse(text) as TaggedValue)).value)).toBe(text);
    }
  });

  test("bad marker payloads are decode errors", () => {
    expect(() => decode({ t: "unsupported", v: 1 } as unknown as TaggedValue)).toThrow(/unsupported payload/);
    expect(() => decode({ t: "redacted", typeName: "x" } as unknown as TaggedValue)).toThrow(/typeName or reason/);
  });
});

describe("value table references", () => {
  const str = (v: string): TaggedValue => ({ t: "string", v });
  const tableRef = (key: string): TaggedValue => ({ t: "tableRef", key });
  const list = (...v: TaggedValue[]): TaggedValue => ({ t: "array", v });
  const big = "x".repeat(VALUE_TABLE_THRESHOLD);

  test("a tableRef decodes to its entry, and each place gets its own copy", () => {
    const table: ValueTable = { s: str(big), o: { t: "object", v: [{ key: str("k"), value: str(big) }], proto: "object" } };
    const decoded = decode(list(tableRef("s"), tableRef("o"), tableRef("o")), table) as [string, object, object];
    expect(decoded).toStrictEqual([big, { k: big }, { k: big }]);
    expect(decoded[1]).not.toBe(decoded[2]);
  });

  test("an entry that holds a tableRef resolves it, and its refs reach ids around it", () => {
    const table: ValueTable = { outer: list(tableRef("inner"), { t: "ref", ref: 0 }), inner: tableRef("leaf"), leaf: str(big) };
    const [shared, [leaf, again]] = decode(list({ t: "object", v: [], proto: "object", id: 0 }, tableRef("outer")), table) as [
      object,
      [string, object],
    ];
    expect(leaf).toBe(big);
    expect(again).toBe(shared);
  });

  test("a long chain of entries decodes without a stack overflow", () => {
    const table: ValueTable = { k0: str("end") };
    for (let i = 1; i <= 10_000; i++) table[`k${i}`] = list(tableRef(`k${i - 1}`));
    let decoded = decode(tableRef("k10000"), table);
    for (let i = 0; i < 10_000; i++) decoded = (decoded as unknown[])[0];
    expect(decoded).toBe("end");
  });

  test("a key the table lacks is a DecodeError that names the key", () => {
    expect(() => decode(list(tableRef("abc")), { other: str("") })).toThrow(DecodeError);
    expect(() => decode(list(tableRef("abc")), { other: str("") })).toThrow(/Value_Table has no key abc at \/v\/0/);
    expect(() => decode(tableRef("__proto__"), {})).toThrow(/Value_Table has no key __proto__/);
  });

  test("a tableRef with no table passed is a DecodeError that names the key", () => {
    expect(() => decode(list(tableRef("abc")))).toThrow(DecodeError);
    expect(() => decode(list(tableRef("abc")))).toThrow(/key abc cannot be resolved because no Value_Table was given/);
  });

  test("a cycle in the table is a DecodeError, not an endless walk", () => {
    expect(() => decode(tableRef("a"), { a: tableRef("a") })).toThrow(/Value_Table key a leads back to itself/);
    expect(() => decode(tableRef("a"), { a: list(tableRef("b")), b: list(str(""), tableRef("a")) })).toThrow(
      /Value_Table key a leads back to itself at \/v\/0\/v\/1/,
    );
  });
});
