// Checks the five root schemas: draft, `$id`, Format_Version and that every `$ref`
// resolves inside its own file (Requirements 11.7, 25.1, 25.2, 26.1).
import { describe, expect, test } from "vitest";
import * as defs from "../src/schema-defs.js";
import * as versions from "../src/versions.js";

const roots = [
  ["soul", defs.SoulSchema, versions.SOUL_FORMAT_VERSION, true],
  ["proof-report", defs.ProofReportSchema, versions.PROOF_REPORT_FORMAT_VERSION, true],
  ["scan-result", defs.ScanResultSchema, versions.SCAN_RESULT_FORMAT_VERSION, false],
  ["catalogue-entry", defs.CatalogueEntrySchema, versions.CATALOGUE_ENTRY_FORMAT_VERSION, false],
  ["catalogue-index", defs.CatalogueIndexSchema, versions.CATALOGUE_INDEX_FORMAT_VERSION, false],
] as const;

// The JSON text is what the generator writes, so the checks run on it rather than the objects.
const asJson = (schema: unknown): Record<string, unknown> =>
  JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;

function collectRefs(node: unknown, out: string[]): string[] {
  if (Array.isArray(node)) for (const item of node) collectRefs(item, out);
  else if (node !== null && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") out.push(value);
      else collectRefs(value, out);
    }
  }
  return out;
}

function resolvePointer(root: unknown, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, key)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

describe.each(roots)("%s schema", (name, schema, formatVersion, holdsTagged) => {
  const json = asJson(schema);

  test("names draft 2020-12 and has its own $id", () => {
    expect(json.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(json.$id).toMatch(new RegExp(`/${name}\\.schema\\.json$`));
  });

  test("pins formatVersion to the constant", () => {
    const props = json.properties as Record<string, { const?: unknown }>;
    expect(props.formatVersion?.const).toBe(formatVersion);
    expect(json.required).toContain("formatVersion");
  });

  test("every $ref resolves inside the file", () => {
    const refs = collectRefs(json, []);
    expect(refs.length > 0).toBe(holdsTagged);
    for (const ref of refs) expect(resolvePointer(json, ref), ref).toBeDefined();
  });
});

test("TaggedValue is defined once with every kind, including redacted", () => {
  const json = asJson(defs.SoulSchema);
  const tagged = (json.$defs as Record<string, { properties: { t: { enum: string[] } }; allOf: unknown[] }>)
    .TaggedValue;
  if (tagged === undefined) throw new Error("no TaggedValue under $defs");
  const kinds = tagged.properties.t.enum;
  expect(new Set(kinds).size).toBe(23);
  expect(kinds).toContain("redacted");
  expect(tagged.allOf).toHaveLength(23);
  expect(Object.keys(json.$defs as object)).toEqual(["TaggedValue"]);
});
