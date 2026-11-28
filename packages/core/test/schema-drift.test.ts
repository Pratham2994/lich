// Guards the committed files in `schema/` against drift from `src/schema-defs.ts`
// (Requirements 1.7, 25.1, 25.2, 25.6). Run `npm run gen-schema` in packages/core to fix a failure.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SCHEMA_FILES, schemaJson } from "../src/schema-defs.js";

const schemaDir = new URL("../schema/", import.meta.url);
const require = createRequire(import.meta.url);
const readCommitted = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(file, schemaDir), "utf8")) as Record<string, unknown>;

// Written out here rather than read from the source, so a kind dropped from the
// definitions fails this test (Requirement 2.2).
const KINDS = [
  "undefined", "null", "boolean", "number", "bigint", "string", "array", "object",
  "date", "regexp", "error", "map", "set", "binary", "symbol", "function", "promise",
  "iterator", "class", "ref", "tableRef", "unsupported", "redacted",
];
const HOLDS_TAGGED = new Set(["soul.schema.json", "proof-report.schema.json"]);

describe.each(Object.entries(SCHEMA_FILES))("%s", (file, root) => {
  const committed = readCommitted(file);

  test("matches its root definition", () => {
    expect(JSON.parse(schemaJson(root)), `${file} is out of date; run npm run gen-schema`).toEqual(committed);
  });

  test("has an $id and names draft 2020-12", () => {
    expect(committed.$id, file).toEqual(expect.any(String));
    expect(committed.$schema, file).toBe("https://json-schema.org/draft/2020-12/schema");
  });

  test(`resolves from @lich/core/schema/${file.replace(".schema.json", "")}`, () => {
    const resolved = require.resolve(`@lich/core/schema/${file.replace(".schema.json", "")}`);
    expect(resolved, file).toBe(fileURLToPath(new URL(file, schemaDir)));
  });

});

// Counts the nodes that list the kinds in `properties.t.enum`, so an inlined copy of the
// union anywhere in the file is caught as well as a missing one.
function kindLists(node: unknown, out: string[][]): string[][] {
  if (Array.isArray(node)) for (const item of node) kindLists(item, out);
  else if (node !== null && typeof node === "object") {
    const t = (node as { properties?: { t?: { enum?: unknown } } }).properties?.t?.enum;
    if (Array.isArray(t)) out.push(t as string[]);
    for (const value of Object.values(node)) kindLists(value, out);
  }
  return out;
}

describe.each([...HOLDS_TAGGED])("%s", (file) => {
  test("defines TaggedValue once with every kind, including redacted", () => {
    const committed = readCommitted(file);
    const tagged = (committed.$defs as Record<string, unknown> | undefined)?.TaggedValue;
    expect(tagged, file).toBeDefined();
    const lists = kindLists(committed, []);
    expect(lists, file).toHaveLength(1);
    expect([...lists[0]!].sort(), file).toEqual([...KINDS].sort());
    expect(kindLists(tagged, []), file).toHaveLength(1);
  });
});
