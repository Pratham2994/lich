// Checks the hand-written Format_Validator against TypeBox's `Check` on the committed
// JSON Schemas (Property 30). TypeBox is used only here: its recursive `Check` is safe on
// these documents because their Tagged_Values are shallow.
import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { Check } from "typebox/schema";
import { describe, expect, test } from "vitest";
import { soulChecksum } from "../src/checksum.js";
import type { SoulDocument } from "../src/soul.js";
import {
  validateCatalogueEntry,
  validateCatalogueIndex,
  validateProofReport,
  validateScanResult,
  validateSoul,
  type ValidationResult,
} from "../src/validate.js";
import {
  arbitraryCatalogueEntry,
  arbitraryCatalogueIndex,
  arbitraryProofReport,
  arbitraryScanResult,
  arbitrarySoul,
} from "./arbitraries.js";

type Json = Record<string, unknown>;
type Mutation = "drop-required" | "wrong-type" | "broken-pattern" | "negative-count" | "unknown-kind";

interface Format {
  readonly file: string;
  readonly schema: Json;
  readonly validate: (doc: unknown) => ValidationResult;
  /** Valid documents only: each keeps every cross-field rule of its format. */
  readonly valid: fc.Arbitrary<unknown>;
  /** The single-field shape changes this format has a field for. */
  readonly mutations: Partial<Record<Mutation, (doc: Json, pick: number) => void>>;
}

const MAX_TAGGED_DEPTH = 10;
const UNKNOWN_KIND = { t: "no-such-kind" };

const readSchema = (file: string): Json =>
  JSON.parse(readFileSync(new URL(`../schema/${file}`, import.meta.url), "utf8")) as Json;

// The corpus holds JSON values only, as a document read from a file would.
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;

// How many Tagged_Values nest inside each other at the deepest point of the document.
function taggedDepth(node: unknown): number {
  if (node === null || typeof node !== "object") return 0;
  const below = Math.max(0, ...Object.values(node).map(taggedDepth));
  return !Array.isArray(node) && typeof (node as Json).t === "string" ? below + 1 : below;
}

// A JSON value of a type the property schema does not allow, or undefined when the
// property has no single `type` to contradict.
function wrongTypeFor(property: unknown): unknown {
  switch ((property as Json | undefined)?.type) {
    case "string":
      return 42;
    case "number":
    case "integer":
    case "boolean":
      return "wrong";
    case "array":
      return {};
    case "object":
      return [];
    default:
      return undefined;
  }
}

function genericMutations(schema: Json): Format["mutations"] {
  const required = schema.required as string[];
  const properties = schema.properties as Json;
  const typed = required.filter((key) => wrongTypeFor(properties[key]) !== undefined);
  return {
    "drop-required": (doc, pick) => {
      delete doc[required[pick % required.length] as string];
    },
    "wrong-type": (doc, pick) => {
      const key = typed[pick % typed.length] as string;
      doc[key] = wrongTypeFor(properties[key]);
    },
  };
}

const soulSchema = readSchema("soul.schema.json");
const proofReportSchema = readSchema("proof-report.schema.json");
const scanResultSchema = readSchema("scan-result.schema.json");
const catalogueEntrySchema = readSchema("catalogue-entry.schema.json");
const catalogueIndexSchema = readSchema("catalogue-index.schema.json");

const FORMATS: readonly Format[] = [
  {
    file: "soul.schema.json",
    schema: soulSchema,
    validate: validateSoul,
    valid: arbitrarySoul.map((soul) => {
      const doc = asJson(soul) as unknown as SoulDocument;
      doc.checksum = soulChecksum(doc);
      return doc;
    }),
    mutations: {
      ...genericMutations(soulSchema),
      "broken-pattern": (doc) => {
        doc.checksum = "NOT-A-SHA-256";
      },
      "negative-count": (doc) => {
        ((doc.calls as Json[])[0] as Json).seq = -1;
      },
      "unknown-kind": (doc) => {
        ((doc.calls as Json[])[0] as Json).args = [UNKNOWN_KIND];
      },
    },
  },
  {
    file: "proof-report.schema.json",
    schema: proofReportSchema,
    validate: validateProofReport,
    valid: arbitraryProofReport.filter((draw) => draw.breaks === null).map((draw) => asJson(draw.report)),
    mutations: {
      ...genericMutations(proofReportSchema),
      "broken-pattern": (doc) => {
        (doc.seed as Json).commitment = "NOT-A-SHA-256";
      },
      "negative-count": (doc) => {
        (doc.totals as Json).recordedReplayed = -1;
      },
      "unknown-kind": (doc) => {
        (doc.failures as Json[]).push({ from: { variant: "v1" }, input: UNKNOWN_KIND, oldOutcome: { t: "null" }, newOutcome: { t: "null" } });
      },
    },
  },
  {
    file: "scan-result.schema.json",
    schema: scanResultSchema,
    validate: validateScanResult,
    valid: arbitraryScanResult.filter((draw) => draw.loneReplaceable.length === 0).map((draw) => asJson(draw.result)),
    mutations: {
      ...genericMutations(scanResultSchema),
      "negative-count": (doc) => {
        doc.totalPackages = -1;
      },
    },
  },
  {
    file: "catalogue-entry.schema.json",
    schema: catalogueEntrySchema,
    validate: validateCatalogueEntry,
    valid: arbitraryCatalogueEntry.map(asJson),
    mutations: {
      ...genericMutations(catalogueEntrySchema),
      "negative-count": (doc) => {
        doc.passingProjects = -1;
      },
    },
  },
  {
    file: "catalogue-index.schema.json",
    schema: catalogueIndexSchema,
    validate: validateCatalogueIndex,
    valid: arbitraryCatalogueIndex.map(asJson),
    mutations: genericMutations(catalogueIndexSchema),
  },
];

interface Case {
  readonly format: Format;
  readonly doc: Json;
  readonly mutation: Mutation | null;
}

// Half the cases are valid documents and half are one shape change of a valid document.
const caseArb: fc.Arbitrary<Case> = fc.constantFrom(...FORMATS).chain((format) => {
  const kinds = Object.keys(format.mutations) as Mutation[];
  return fc
    .record({
      doc: format.valid,
      mutation: fc.oneof(fc.constant(null), fc.constantFrom(...kinds)),
      pick: fc.nat(),
    })
    .map(({ doc, mutation, pick }): Case => {
      const json = structuredClone(doc) as Json;
      if (mutation !== null) format.mutations[mutation]?.(json, pick);
      return { format, doc: json, mutation };
    });
});

describe("Property 30", () => {
  test("the Format_Validator accepts a document exactly when the committed schema does", () => {
    // Feature: core-contracts, Property 30: For all shallow documents in a generated corpus, the hand-written Format_Validator accepts a document exactly when the schema library accepts it against the committed JSON Schema.
    // **Validates: Requirements 25.3, 25.4, 25.5**
    fc.assert(
      fc.property(caseArb, ({ format, doc, mutation }) => {
        expect(taggedDepth(doc)).toBeLessThanOrEqual(MAX_TAGGED_DEPTH);
        const schemaAccepts = Check(format.schema as never, doc);
        const result = format.validate(doc);
        const label = `${format.file} ${mutation ?? "valid"}: ${JSON.stringify(result.errors.slice(0, 3))}`;
        expect(result.valid, label).toBe(schemaAccepts);
        // Valid documents keep every cross-field rule, and each change breaks the shape,
        // so both sides must give the expected answer, not only the same one.
        expect(schemaAccepts, label).toBe(mutation === null);
      }),
      { numRuns: 1000 },
    );
  });
});
