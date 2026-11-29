import { expect, test } from "vitest";
import * as core from "../src/index.js";

const functions = [
  "encode",
  "completePending",
  "decode",
  "equalTagged",
  "behaviourIdsOf",
  "internLargeValues",
  "canonicalJson",
  "soulChecksum",
  "verifyChecksum",
  "revivalName",
  "originalFromRevivalName",
  "revivalDir",
  "revivalSourceDir",
  "revivalSpecPath",
  "revivalProofReportPath",
  "revivalHistoryPath",
  "soulPath",
  "catalogueIndexPath",
  "catalogueEntryPath",
  "npmCachePath",
  "isValidPackageName",
  "originalFromSegment",
  "validateSoul",
  "validateProofReport",
  "validateScanResult",
  "validateCatalogueEntry",
  "validateCatalogueIndex",
] as const;

const errorClasses = ["DecodeError", "PendingError", "InvalidNameError", "NameTooLongError"] as const;

const formatVersions = [
  "SOUL_FORMAT_VERSION",
  "PROOF_REPORT_FORMAT_VERSION",
  "SCAN_RESULT_FORMAT_VERSION",
  "CATALOGUE_ENTRY_FORMAT_VERSION",
  "CATALOGUE_INDEX_FORMAT_VERSION",
] as const;

test.each(functions)("exports the function %s", (name) => {
  expect(typeof core[name]).toBe("function");
});

test.each(errorClasses)("exports the error class %s", (name) => {
  expect(core[name].prototype).toBeInstanceOf(Error);
});

test("NameTooLongError is an InvalidNameError", () => {
  expect(core.NameTooLongError.prototype).toBeInstanceOf(core.InvalidNameError);
});

// The scan format is at 2 since the verdict groups and the wider step list (30 Nov).
const FORMAT_VERSION_VALUES: Record<(typeof formatVersions)[number], number> = {
  SOUL_FORMAT_VERSION: 1,
  PROOF_REPORT_FORMAT_VERSION: 1,
  SCAN_RESULT_FORMAT_VERSION: 2,
  CATALOGUE_ENTRY_FORMAT_VERSION: 1,
  CATALOGUE_INDEX_FORMAT_VERSION: 1,
};

test.each(formatVersions)("exports %s at its current version", (name) => {
  expect(core[name]).toBe(FORMAT_VERSION_VALUES[name]);
});

test("exports DEPTH_LIMIT and PROJECT_ID_PATTERN", () => {
  expect(core.DEPTH_LIMIT).toBe(1000);
  expect(core.PROJECT_ID_PATTERN).toBe(
    "^(?!(con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9_-]{0,127}$",
  );
});

test("exports REASON_KINDS_BY_SOURCE with an entry for each data source", () => {
  expect(Object.keys(core.REASON_KINDS_BY_SOURCE).length).toBeGreaterThan(0);
  for (const kinds of Object.values(core.REASON_KINDS_BY_SOURCE)) {
    expect(Array.isArray(kinds)).toBe(true);
  }
});
test.each(["sha256Hex", "VALUE_TABLE_THRESHOLD"])("keeps %s internal", (name) => {
  expect(name in core).toBe(false);
});
test("exports nothing outside the Public_API", () => {
  const expected = [
    ...functions,
    ...errorClasses,
    ...formatVersions,
    "DEPTH_LIMIT",
    "PROJECT_ID_PATTERN",
    "REASON_KINDS_BY_SOURCE",
  ];
  expect(Object.keys(core).sort()).toEqual([...expected].sort());
});
