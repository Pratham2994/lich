import { expect, test } from "vitest";
import { firstUrl } from "../src/links.js";

test("finds the URL in a sentence", () => {
  expect(firstUrl("Read https://example.com/docs today")).toBe("https://example.com/docs");
});

test("finds nothing in plain text", () => {
  expect(firstUrl("no links here")).toBe(null);
});
