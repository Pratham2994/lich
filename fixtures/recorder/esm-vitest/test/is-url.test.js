import { expect, test } from "vitest";
import { isUrl } from "../src/links.js";

test("accepts a full URL", () => {
  expect(isUrl("https://example.com")).toBe(true);
});

test("rejects text that is not a URL", () => {
  expect(isUrl("not-a-url")).toBe(false);
});
