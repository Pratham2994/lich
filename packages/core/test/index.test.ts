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

test.each(formatVersions)("exports %s as 1", (name) => {
  expect(core[name]).toBe(1);
});

test("exports DEPTH_LIMIT and PROJECT_ID_PATTERN", () => {
  expect(core.DEPTH_LIMIT).toBe(1000);
  expect(core.PROJECT_ID_PATTERN).toBe(
    "^(?!(con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9_-]{0,127}$",
  );
});

test("exports nothing outside the Public_API", () => {
  const expected = [...functions, ...errorClasses, ...formatVersions, "DEPTH_LIMIT", "PROJECT_ID_PATTERN"];
  expect(Object.keys(core).sort()).toEqual([...expected].sort());
});
