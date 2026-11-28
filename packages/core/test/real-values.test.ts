// Round-trips the Real_Value_Fixtures captured by fixtures/capture (Requirements 13.2, 13.3, 27.4, 27.5).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { decode, encode, equalTagged, type TaggedValue } from "../src/tagged.js";

interface Fixture {
  readonly package: string;
  readonly version: string;
  readonly node: string;
  readonly values: readonly { readonly label: string; readonly value: TaggedValue }[];
}

const REAL_DIR = new URL("./fixtures/real/", import.meta.url);
const CAPTURE_PACKAGE = new URL("../../../fixtures/capture/package.json", import.meta.url);

const pinned = (JSON.parse(readFileSync(CAPTURE_PACKAGE, "utf8")) as { dependencies: Record<string, string> })
  .dependencies;
const files = readdirSync(REAL_DIR).filter((name) => name.endsWith(".json")).sort();
const fixtures = new Map<string, Fixture>(
  files.map((name) => [name, JSON.parse(readFileSync(new URL(name, REAL_DIR), "utf8")) as Fixture]),
);

function fixtureOf(pkg: string): Fixture {
  const found = [...fixtures.values()].find((f) => f.package === pkg);
  if (found === undefined) throw new Error(`no fixture for ${pkg}`);
  return found;
}

// Every node in the tree, found with a stack because a fixture can be deep.
function nodes(root: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const todo: unknown[] = [root];
  for (let item = todo.pop(); item !== undefined; item = todo.pop()) {
    if (typeof item !== "object" || item === null) continue;
    if (!Array.isArray(item)) out.push(item as Record<string, unknown>);
    for (const child of Object.values(item)) todo.push(child);
  }
  return out;
}

function hasMarker(t: TaggedValue): boolean {
  return nodes(t).some((n) => n.t === "unsupported" || n.t === "redacted");
}

const allValues = [...fixtures.entries()].flatMap(([file, f]) =>
  f.values.map((v) => ({ name: `${file} ${v.label}`, value: v.value })),
);

describe("Real_Value_Fixtures", () => {
  test("there are five, one per package, at the pinned versions", () => {
    expect(files).toHaveLength(5);
    expect([...fixtures.values()].map((f) => f.package).sort()).toEqual(Object.keys(pinned).sort());
    for (const [file, f] of fixtures) {
      expect(f.version).toBe(pinned[f.package]);
      expect(file).toBe(`${f.package}@${f.version}.json`);
    }
  });

  test.each(allValues)("encode(decode(t)) has the same JSON text: $name", ({ value }) => {
    expect(JSON.stringify(encode(decode(value)).value)).toBe(JSON.stringify(value));
  });

  test.each(allValues.filter(({ value }) => !hasMarker(value)))(
    "encode(decode(t)) equals t: $name",
    ({ value }) => {
      expect(equalTagged(encode(decode(value)).value, value)).toBe(true);
    },
  );

  test("url-regex holds a RegExp with an Instance_Id", () => {
    const found = nodes(fixtureOf("url-regex").values).some(
      (n) => n.t === "regexp" && typeof n.instanceId === "string",
    );
    expect(found).toBe(true);
  });

  test("useragent holds a class instance", () => {
    expect(nodes(fixtureOf("useragent").values).some((n) => n.t === "class")).toBe(true);
  });

  test("async holds a function and a settled promise", () => {
    const all = nodes(fixtureOf("async").values);
    expect(all.some((n) => n.t === "function")).toBe(true);
    const settled = all.some((n) => {
      if (n.t !== "promise") return false;
      const state = n.state as { status?: unknown } | undefined;
      return state?.status === "fulfilled" || state?.status === "rejected";
    });
    expect(settled).toBe(true);
  });
});
