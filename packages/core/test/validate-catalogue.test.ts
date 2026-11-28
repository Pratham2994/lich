// Catalogue_Entry and Catalogue_Index examples for the Format_Validator (Requirements 22.1 to 22.4,
// 22.6, 22.7, 25.4, 25.5, 26.2, 27.6).
import { describe, expect, test } from "vitest";
import { validateCatalogueEntry, validateCatalogueIndex, type FormatError } from "../src/validate.js";
type Doc = Record<string, unknown>;

const ACCEPTED = { valid: true, errors: [] };

function entry(extra: Doc = {}): Doc {
  return {
    formatVersion: 1,
    original: "left-pad",
    revival: "@lich-afterlife/left-pad",
    versions: [{ version: "1.3.1", fixes: "1.3.0", proofReport: "revivals/left-pad/1.3.1/proof-report.json" }],
    deadReasons: [
      { kind: "archived", repoUrl: "https://github.com/stevemao/left-pad", archivedAt: "2020-01-01T00:00:00Z" },
    ],
    alive: true,
    passingProjects: 3,
    lastCheckedAt: "2025-01-01T00:00:00Z",
    ...extra,
  };
}

function summary(extra: Doc = {}): Doc {
  return {
    original: "left-pad",
    revival: "@lich-afterlife/left-pad",
    latestVersion: "1.3.1",
    alive: true,
    entry: "revivals/left-pad/entry.json",
    ...extra,
  };
}

function index(items: Doc[] = [summary()], extra: Doc = {}): Doc {
  return { formatVersion: 1, items, ...extra };
}

function errorsOf(result: { valid: boolean; errors: readonly FormatError[] }): readonly FormatError[] {
  expect(result.valid).toBe(false);
  return result.errors;
}

describe("valid catalogue documents", () => {
  test("a Catalogue_Entry is accepted", () => {
    expect(validateCatalogueEntry(entry())).toEqual(ACCEPTED);
  });
  test("a Catalogue_Index is accepted", () => {
    expect(validateCatalogueIndex(index())).toEqual(ACCEPTED);
  });
});

describe("broken catalogue documents", () => {
  test("an entry with no revival names /revival", () => {
    const doc = entry();
    delete doc.revival;
    expect(errorsOf(validateCatalogueEntry(doc))).toContainEqual({ pointer: "/revival", message: "is required" });
  });
  test("an entry with passingProjects -1 names /passingProjects", () => {
    const errors = errorsOf(validateCatalogueEntry(entry({ passingProjects: -1 })));
    expect(errors).toContainEqual({ pointer: "/passingProjects", message: "must be at least 0, found -1" });
  });
  test("a summary with no entry path names /items/0/entry", () => {
    const item = summary();
    delete item.entry;
    const errors = errorsOf(validateCatalogueIndex(index([item])));
    expect(errors).toContainEqual({ pointer: "/items/0/entry", message: "is required" });
  });
  test.each([
    ["Catalogue_Entry", (): readonly FormatError[] => errorsOf(validateCatalogueEntry(entry({ formatVersion: 2 })))],
    [
      "Catalogue_Index",
      (): readonly FormatError[] => errorsOf(validateCatalogueIndex(index(undefined, { formatVersion: 2 }))),
    ],
  ])("a %s with formatVersion 2 names 2 and the supported version 1", (_name, run) => {
    expect(run()).toEqual([
      { pointer: "/formatVersion", message: "format version 2 is not supported (supported versions: 1)" },
    ]);
  });
});
