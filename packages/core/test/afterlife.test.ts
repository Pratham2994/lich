// Examples for the afterlife paths and name mapping (Requirements 23, 24.1, 24.2, 24.6 and 27.8).
// Expected strings are worked out by hand from the escape rule in the design, not from src.
import { describe, expect, test } from "vitest";
import {
  InvalidNameError,
  NameTooLongError,
  catalogueEntryPath,
  catalogueIndexPath,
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

const DEVICE_WORD = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

// No function returns the bare segment, so read it back out of the revival folder path.
function segmentOf(pkg: string): string {
  const match = /^revivals\/([^/]+)\/$/.exec(revivalDir(pkg));
  if (match === null) throw new Error(`unexpected revival folder for ${pkg}`);
  return match[1] as string;
}

// Typed by instance, not constructor, because NameTooLongError's constructor takes an extra `limit`.
function expectInvalid(
  run: () => unknown,
  input: string,
  errorClass: abstract new (...args: never[]) => InvalidNameError = InvalidNameError,
): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(errorClass);
  expect((caught as Error).message).toContain(input);
}

describe("name mapping", () => {
  test("an unscoped simple name is kept as it is", () => {
    expect(segmentOf("express")).toBe("express");
    expect(revivalName("express")).toBe("@lich-afterlife/express");
    expect(originalFromSegment("express")).toBe("express");
    expect(originalFromRevivalName("@lich-afterlife/express")).toBe("express");
  });

  test("a scoped name escapes @ and / and decodes back", () => {
    expect(segmentOf("@babel/core")).toBe("_0040babel_002fcore");
    expect(revivalName("@babel/core")).toBe("@lich-afterlife/0_0040babel_002fcore");
    expect(originalFromSegment("_0040babel_002fcore")).toBe("@babel/core");
    expect(originalFromRevivalName("@lich-afterlife/0_0040babel_002fcore")).toBe("@babel/core");
  });

  test("a scoped name whose part starts with _ or - is valid and round trips", () => {
    expect(segmentOf("@types/_foo")).toBe("_0040types_002f_005ffoo");
    expect(revivalName("@types/_foo")).toBe("@lich-afterlife/0_0040types_002f_005ffoo");
    expect(originalFromSegment("_0040types_002f_005ffoo")).toBe("@types/_foo");
    expect(originalFromRevivalName("@lich-afterlife/0_0040types_002f_005ffoo")).toBe("@types/_foo");

    expect(segmentOf("@scope/-foo")).toBe("_0040scope_002f-foo");
    expect(revivalName("@scope/-foo")).toBe("@lich-afterlife/0_0040scope_002f-foo");
    expect(originalFromSegment("_0040scope_002f-foo")).toBe("@scope/-foo");
    expect(originalFromRevivalName("@lich-afterlife/0_0040scope_002f-foo")).toBe("@scope/-foo");
  });

  test("names that differ only in case get segments that differ after lower-casing", () => {
    expect(segmentOf("JSONStream")).toBe("_004a_0053_004f_004e_0053tream");
    expect(segmentOf("jsonstream")).toBe("jsonstream");
    expect(segmentOf("JSONStream").toLowerCase()).not.toBe(segmentOf("jsonstream").toLowerCase());
    expect(revivalName("JSONStream")).toBe("@lich-afterlife/0_004a_0053_004f_004e_0053tream");
    expect(originalFromSegment("_004a_0053_004f_004e_0053tream")).toBe("JSONStream");
  });

  test.each([
    ["con", "_0063on"],
    ["nul", "_006eul"],
    ["com1", "_0063om1"],
    ["lpt1", "_006cpt1"],
    ["con.json", "con_002ejson"],
  ])("the device name %s gets a segment that is not a device word", (pkg, segment) => {
    expect(segmentOf(pkg)).toBe(segment);
    // Windows reserves a device word before any extension, so check the part before the first dot
    // both for the bare segment and for the `<segment>.json` that soulPath and npmCachePath write.
    for (const fileName of [segment, `${segment}.json`]) {
      expect(DEVICE_WORD.test(fileName.split(".")[0] as string)).toBe(false);
    }
    expect(npmCachePath(pkg)).toBe(`cache/npm/${segment}.json`);
    expect(originalFromSegment(segment)).toBe(pkg);
  });
});

describe("path functions", () => {
  test("every path function returns the fixed path with / as the separator", () => {
    const seg = "_0040babel_002fcore";
    const paths = [
      [revivalDir("@babel/core"), `revivals/${seg}/`],
      [revivalSourceDir("@babel/core"), `revivals/${seg}/source/`],
      [revivalSpecPath("@babel/core"), `revivals/${seg}/spec/`],
      [revivalProofReportPath("@babel/core", "7.24.0-rc.1"), `revivals/${seg}/proof/7.24.0-rc.1.json`],
      [revivalHistoryPath("@babel/core"), `revivals/${seg}/history.json`],
      [soulPath("@babel/core", "my-app_1"), `souls/${seg}/my-app_1.json`],
      [catalogueIndexPath(), "catalogue/index.json"],
      [catalogueEntryPath("@babel/core"), `catalogue/entries/${seg}.json`],
      [npmCachePath("@babel/core"), `cache/npm/${seg}.json`],
    ];
    for (const [actual, expected] of paths) {
      expect(actual).toBe(expected);
      expect(actual).not.toContain("\\");
    }
  });

  test("a package named index does not get the catalogue index path", () => {
    expect(catalogueEntryPath("index")).toBe("catalogue/entries/index.json");
    expect(catalogueEntryPath("index")).not.toBe(catalogueIndexPath());
  });
});

describe("invalid inputs", () => {
  test.each(["", "_foo", "-foo", ".foo", "@scope/.foo", "@scope", "a b", "a".repeat(215)])(
    "the package name %j throws an InvalidNameError that names it",
    (pkg) => {
      expectInvalid(() => revivalName(pkg), pkg);
      expectInvalid(() => revivalDir(pkg), pkg);
      expectInvalid(() => soulPath(pkg, "my-app"), pkg);
      expectInvalid(() => catalogueEntryPath(pkg), pkg);
      expectInvalid(() => npmCachePath(pkg), pkg);
    },
  );

  test.each(["", "a/b", "..", "My-App", "con", "-app", "x".repeat(129)])(
    "the project id %j throws an InvalidNameError that names it",
    (id) => {
      expectInvalid(() => soulPath("express", id), id);
    },
  );

  test.each(["1.0", "v1.0.0", "1.0.0-RC.1"])("the version %j throws an InvalidNameError that names it", (version) => {
    expectInvalid(() => revivalProofReportPath("express", version), version);
  });
});

describe("length limits", () => {
  test("a name whose revival name is over 214 characters throws NameTooLongError", () => {
    // Segment `_0040a_002f` + 211 = 222 characters, so the revival name is 16 + 1 + 222 = 239.
    const pkg = `@a/${"a".repeat(211)}`;
    expectInvalid(() => revivalName(pkg), pkg, NameTooLongError);
    expectInvalid(() => revivalDir(pkg), pkg, NameTooLongError);
    expectInvalid(() => npmCachePath(pkg), pkg, NameTooLongError);
  });

  test("a name whose segment is over 250 characters throws NameTooLongError", () => {
    // Each capital escapes to 5 characters, so the segment is 1,070 characters.
    const pkg = "A".repeat(214);
    expectInvalid(() => revivalDir(pkg), pkg, NameTooLongError);
    expectInvalid(() => soulPath(pkg, "my-app"), pkg, NameTooLongError);
    expectInvalid(() => catalogueEntryPath(pkg), pkg, NameTooLongError);
  });

  test("names whose revival name is exactly 214 characters are accepted", () => {
    // Simple: 16 + 198 = 214.
    const simple = "a".repeat(198);
    expect(revivalName(simple)).toBe(`@lich-afterlife/${simple}`);
    expect(revivalName(simple)).toHaveLength(214);
    // Escaped: segment 11 + 186 = 197, revival name 16 + 1 + 197 = 214.
    const scoped = `@a/${"a".repeat(186)}`;
    const segment = `_0040a_002f${"a".repeat(186)}`;
    expect(revivalDir(scoped)).toBe(`revivals/${segment}/`);
    expect(revivalName(scoped)).toBe(`@lich-afterlife/0${segment}`);
    expect(revivalName(scoped)).toHaveLength(214);
    expect(originalFromRevivalName(`@lich-afterlife/0${segment}`)).toBe(scoped);
    // One more character breaks the limit.
    expectInvalid(() => revivalName("a".repeat(199)), "a".repeat(199), NameTooLongError);
  });
});
