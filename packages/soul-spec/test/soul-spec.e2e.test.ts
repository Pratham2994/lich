import { readFileSync } from "node:fs";
import { validateSoul } from "@lich/core";
import type { SoulDocument } from "@lich/core";
import { soulToSpec } from "@lich/soul-spec";
import type { SoulToSpecInput, SpecFiles, SpecOutput } from "@lich/soul-spec";
import { describe, expect, it } from "vitest";

const FIXTURES = new URL("fixtures/", import.meta.url);
const EXPECTED = new URL("expected/", FIXTURES);
const FILE_NAMES = [".config.kiro", "bugfix.md", "design.md", "tasks.md"] as const;

const soulJson: unknown = JSON.parse(readFileSync(new URL("url-regex.soul.json", FIXTURES), "utf8"));
const expected = (name: keyof SpecFiles): string => readFileSync(new URL(name, EXPECTED), "utf8");

// The same input as scripts/write-expected.ts, which wrote the committed expected files.
const INPUT: SoulToSpecInput = {
  packageName: "url-regex",
  revivalDir: "revivals/url-regex/",
  souls: [{ fileName: "souls/url-regex.soul.json", soul: soulJson as SoulDocument }],
  deadReasons: [
    {
      kind: "advisory",
      advisories: [
        { id: "GHSA-v4rh-8p82-6h5w", aliases: ["CVE-2020-7661"], severity: "HIGH", range: ">=0", fixed: "none" },
      ],
    },
  ],
  advisoryDetails: {
    "GHSA-v4rh-8p82-6h5w": {
      summary: "Regular Expression Denial of Service in url-regex",
      cwes: ["CWE-400", "CWE-1333"],
    },
  },
  specId: "00000000-0000-4000-8000-000000000000",
};

// soul-spec must not touch the network, so any fetch during the call fails the test.
let fetchCalls = 0;
function runOffline(): SpecOutput {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => {
    fetchCalls += 1;
    throw new Error("soul-spec must not call fetch");
  };
  try {
    return soulToSpec(INPUT);
  } finally {
    globalThis.fetch = realFetch;
  }
}

const lines = (text: string): string[] => text.split("\n");
const headings = (text: string, prefix: string): string[] => lines(text).filter((l) => l.startsWith(prefix));
const numbers = (text: string, section: string): string[] =>
  lines(text)
    .filter((l) => l.startsWith(`${section}.`))
    .map((l) => l.slice(0, l.indexOf(" ")).slice(section.length + 1));

describe("soulToSpec on the url-regex fixture soul", () => {
  const output = runOffline();
  const { files } = output;

  it("starts from a valid soul and makes no network call", () => {
    expect(validateSoul(soulJson).valid).toBe(true);
    expect(fetchCalls).toBe(0);
  });

  it("names the folder revive-url-regex and returns exactly four files", () => {
    expect(output.folderName).toBe("revive-url-regex");
    expect(Object.keys(files).sort()).toEqual([".config.kiro", "bugfix.md", "design.md", "tasks.md"]);
  });

  it.each(FILE_NAMES)("returns %s equal to the committed expected file", (name) => {
    expect(files[name] === expected(name)).toBe(true);
    expect(files[name]).toBe(expected(name));
  });

  it("writes bugfix.md in the bugfix format", () => {
    const text = files["bugfix.md"];
    expect(headings(text, "#")).toEqual([
      "# Bugfix Requirements Document",
      "## Introduction",
      "## Bug Analysis",
      "### Current Behavior (Defect)",
      "### Expected Behavior (Correct)",
      "### Unchanged Behavior (Regression Prevention)",
    ]);
    expect(text.includes("## Architecture")).toBe(false);
    expect(text.includes("## Data Models")).toBe(false);

    expect(numbers(text, "1")).toEqual(["1"]);
    expect(numbers(text, "2")).toEqual(["1"]);
    expect(numbers(text, "3")).toEqual(["1", "2", "3"]);

    for (const line of lines(text)) {
      if (line.startsWith("1.")) {
        expect(line).toMatch(/^1\.\d+ WHEN .+ THEN the system .+$/);
        expect(line.includes("SHALL")).toBe(false);
      }
      if (line.startsWith("2.")) {
        expect(line).toMatch(/^2\.\d+ WHEN .+ THEN the system SHALL .+$/);
        expect(line.includes("SHALL CONTINUE TO")).toBe(false);
      }
      if (line.startsWith("3.")) expect(line).toMatch(/^3\.\d+ WHEN .+ THEN the system SHALL CONTINUE TO .+$/);
    }

    const unchanged = lines(text).filter((l) => l.startsWith("3."));
    expect(unchanged.map((l) => l.slice(0, l.indexOf(" (")))).toEqual([
      "3.1 WHEN the project calls urlRegex()",
      '3.2 WHEN the project calls .test("https://example.com") on the object returned by urlRegex()',
      '3.3 WHEN the project calls .match("see https://example.com now") on the object returned by urlRegex()',
    ]);
  });

  it("writes design.md with both properties and their Validates lines", () => {
    const text = files["design.md"];
    expect(headings(text, "## ")).toEqual([
      "## Overview",
      "## Glossary",
      "## Bug Details",
      "## Expected Behavior",
      "## Hypothesized Root Cause",
      "## Fix Implementation",
      "## Correctness Properties",
      "## Testing Strategy",
    ]);
    expect(headings(text, "### ")).toEqual(["### Property 1: Bug Condition", "### Property 2: Preservation"]);
    expect(lines(text).filter((l) => l.startsWith("**Validates:"))).toEqual([
      "**Validates: Requirements 2.1**",
      "**Validates: Requirements 3.1, 3.2, 3.3**",
    ]);
    expect(text.includes("## Architecture")).toBe(false);
    expect(text.includes("## Data Models")).toBe(false);
  });

  it("writes tasks.md in the implementation plan format", () => {
    const text = files["tasks.md"];
    expect(headings(text, "#")).toEqual(["# Implementation Plan", "## Overview", "## Tasks", "## Notes"]);
    expect(text.includes("Task Dependency Graph")).toBe(false);
  });

  it("writes a .config.kiro that opens as a requirements-first bugfix spec", () => {
    const config = JSON.parse(files[".config.kiro"]) as Record<string, unknown>;
    expect(config["specId"]).toBe("00000000-0000-4000-8000-000000000000");
    expect(config["workflowType"]).toBe("requirements-first");
    expect(config["specType"]).toBe("bugfix");
  });

  it("returns the same text on a second call", () => {
    const again = runOffline();
    expect(again.folderName).toBe("revive-url-regex");
    for (const name of FILE_NAMES) expect(again.files[name]).toBe(files[name]);
    expect(fetchCalls).toBe(0);
  });
});
