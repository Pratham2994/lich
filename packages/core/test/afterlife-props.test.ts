// Property tests for the afterlife names (design, Correctness Properties).
import * as fc from "fast-check";
import { expect, test } from "vitest";
import {
  catalogueEntryPath,
  InvalidNameError,
  isValidPackageName,
  NameTooLongError,
  npmCachePath,
  originalFromRevivalName,
  originalFromSegment,
  revivalDir,
  revivalHistoryPath,
  revivalName,
  revivalProofReportPath,
  revivalSourceDir,
  revivalSpecPath,
  soulPath,
} from "../src/afterlife.js";
import {
  arbitraryInvalidNpmName,
  arbitraryInvalidProjectId,
  arbitraryNpmName,
  arbitraryNpmNamePair,
} from "./arbitraries.js";

const SAFE = /^[a-z0-9_-]+$/;
const DEVICE_WORD = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const SCOPE = "@lich-afterlife/";
const MAX_REVIVAL_NAME_LENGTH = 214;
const MAX_SEGMENT_LENGTH = 250;

// The design's escape rule, written again here so the length check does not trust src.
function expectedMapping(name: string): { segment: string; revival: string } {
  const escape = (i: number): string => `_${name.charCodeAt(i).toString(16).padStart(4, "0")}`;
  if (/^[a-z0-9][a-z0-9-]*$/.test(name) && !DEVICE_WORD.test(name)) {
    return { segment: name, revival: SCOPE + name };
  }
  let segment = "";
  if (DEVICE_WORD.test(name)) {
    segment = escape(0) + name.slice(1);
  } else {
    for (let i = 0; i < name.length; i++) segment += /^[a-z0-9-]$/.test(name.charAt(i)) ? name.charAt(i) : escape(i);
  }
  return { segment, revival: `${SCOPE}0${segment}` };
}

function isOverLimit(name: string): boolean {
  const { segment, revival } = expectedMapping(name);
  return revival.length > MAX_REVIVAL_NAME_LENGTH || segment.length > MAX_SEGMENT_LENGTH;
}

// Every Afterlife_Paths function that takes a package name, plus both decoders fed the
// encoding the design gives for that name.
function everyFunction(name: string): (() => unknown)[] {
  const { segment, revival } = expectedMapping(name);
  return [
    () => revivalName(name),
    () => revivalDir(name),
    () => revivalSourceDir(name),
    () => revivalSpecPath(name),
    () => revivalProofReportPath(name, "1.0.0"),
    () => revivalHistoryPath(name),
    () => soulPath(name, "project-1"),
    () => catalogueEntryPath(name),
    () => npmCachePath(name),
    () => originalFromSegment(segment),
    () => originalFromRevivalName(revival),
  ];
}

// The segment is private in src, so it is read back from the public `revivals/<segment>/`.
function segmentOf(name: string): string {
  const dir = revivalDir(name);
  expect(dir.startsWith("revivals/") && dir.endsWith("/")).toBe(true);
  return dir.slice("revivals/".length, -1);
}

// Runs `fn`, and returns undefined only when it throws a NameTooLongError.
function unlessTooLong<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    if (error instanceof NameTooLongError) return undefined;
    throw error;
  }
}

function checkSafe(name: string): void {
  const label = JSON.stringify(name);
  expect(isValidPackageName(name), `generated name ${label}`).toBe(true);
  if (isOverLimit(name)) {
    for (const fn of everyFunction(name)) expect(fn, `refusal of ${label}`).toThrow(NameTooLongError);
    return;
  }
  for (const fn of everyFunction(name)) fn();

  const segment = segmentOf(name);
  expect(segment, `segment of ${label}`).toMatch(SAFE);
  expect(DEVICE_WORD.test(segment), `segment ${segment} is a device word`).toBe(false);
  expect(segment.length, `segment length of ${label}`).toBeLessThanOrEqual(MAX_SEGMENT_LENGTH);
  expect(segment.length, `segment length of ${label}`).toBe(expectedMapping(name).segment.length);

  const revival = revivalName(name);
  expect(revival.startsWith(SCOPE)).toBe(true);
  const token = revival.slice(SCOPE.length);
  expect(token, `revival token of ${label}`).toMatch(SAFE);
  expect(DEVICE_WORD.test(token), `revival token ${token} is a device word`).toBe(false);
  expect(revival).toBe(revival.toLowerCase());
  expect(revival.length, `revival name length of ${label}`).toBeLessThanOrEqual(MAX_REVIVAL_NAME_LENGTH);
  expect(isValidPackageName(revival), `revival name of ${label}`).toBe(true);
}

// Feature: core-contracts, Property 24: For all pairs of different accepted names, their path segments differ even when compared without regard to case, and their revival names differ and are each a valid lower-case npm name; every segment and revival name uses only safe characters and no Windows device word. For every valid npm name that is not accepted, every Afterlife_Paths function throws a NameTooLongError, and the mapped revival name or segment really is over its limit.
// Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.6
test("Property 24: name mapping is injective", () => {
  fc.assert(
    fc.property(arbitraryNpmNamePair, ([a, b]) => {
      const segmentA = unlessTooLong(() => segmentOf(a));
      const segmentB = unlessTooLong(() => segmentOf(b));
      if (segmentA === undefined || segmentB === undefined) return;
      expect(segmentA.toLowerCase()).not.toBe(segmentB.toLowerCase());
      expect(revivalName(a)).not.toBe(revivalName(b));
    }),
    { numRuns: 1000 },
  );
});

// Feature: core-contracts, Property 24: For all pairs of different accepted names, their path segments differ even when compared without regard to case, and their revival names differ and are each a valid lower-case npm name; every segment and revival name uses only safe characters and no Windows device word. For every valid npm name that is not accepted, every Afterlife_Paths function throws a NameTooLongError, and the mapped revival name or segment really is over its limit.
// Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.6
test("Property 24: every segment and revival name is safe, or the name is refused as too long", () => {
  fc.assert(
    fc.property(arbitraryNpmName, (name) => {
      checkSafe(name);
    }),
    { numRuns: 1000 },
  );
});

// Feature: core-contracts, Property 25: For all accepted names, the original name is recovered from its path segment and from its revival package name.
// Validates: Requirements 24.5
test("Property 25: name mapping round trips, or the name is refused as too long", () => {
  fc.assert(
    fc.property(arbitraryNpmName, (name) => {
      const label = JSON.stringify(name);
      if (isOverLimit(name)) {
        const { segment, revival } = expectedMapping(name);
        expect(() => originalFromSegment(segment), `segment refusal of ${label}`).toThrow(NameTooLongError);
        expect(() => originalFromRevivalName(revival), `revival refusal of ${label}`).toThrow(NameTooLongError);
        return;
      }
      expect(originalFromSegment(segmentOf(name)), `segment round trip of ${label}`).toBe(name);
      expect(originalFromRevivalName(revivalName(name)), `revival round trip of ${label}`).toBe(name);
    }),
    { numRuns: 1000 },
  );
});

// The message quotes the input with JSON.stringify, so a NUL or a lone surrogate is
// looked for in its escaped form.
function expectNamesInput(fn: () => unknown, input: string, label: string): void {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown, label).toBeInstanceOf(InvalidNameError);
  const error = thrown as InvalidNameError;
  expect(error.input, label).toBe(input);
  expect(error.message, label).toContain(JSON.stringify(input));
}

// Every Afterlife_Paths function that takes a package name.
function everyPackageNameFunction(name: string): [string, () => unknown][] {
  return [
    ["revivalName", () => revivalName(name)],
    ["revivalDir", () => revivalDir(name)],
    ["revivalSourceDir", () => revivalSourceDir(name)],
    ["revivalSpecPath", () => revivalSpecPath(name)],
    ["revivalProofReportPath", () => revivalProofReportPath(name, "1.0.0")],
    ["revivalHistoryPath", () => revivalHistoryPath(name)],
    ["soulPath", () => soulPath(name, "project-1")],
    ["catalogueEntryPath", () => catalogueEntryPath(name)],
    ["npmCachePath", () => npmCachePath(name)],
  ];
}

// Feature: core-contracts, Property 26: For all invalid package names, and for all project ids that are empty or hold `/`, `\` or `..` or a disallowed character, the path functions throw an error that names the input.
// Validates: Requirements 23.7, 23.8
test("Property 26: invalid package names throw an InvalidNameError that names the input", () => {
  fc.assert(
    fc.property(arbitraryInvalidNpmName, (name) => {
      const label = JSON.stringify(name);
      expect(isValidPackageName(name), `generated name ${label}`).toBe(false);
      for (const [fnName, fn] of everyPackageNameFunction(name)) expectNamesInput(fn, name, `${fnName}(${label})`);
    }),
    { numRuns: 1000 },
  );
});

// Feature: core-contracts, Property 26: For all invalid package names, and for all project ids that are empty or hold `/`, `\` or `..` or a disallowed character, the path functions throw an error that names the input.
// Validates: Requirements 23.7, 23.8
test("Property 26: invalid project ids throw an InvalidNameError that names the input", () => {
  fc.assert(
    fc.property(arbitraryInvalidProjectId, (projectId) => {
      expectNamesInput(() => soulPath("express", projectId), projectId, `soulPath("express", ${JSON.stringify(projectId)})`);
    }),
    { numRuns: 1000 },
  );
});
