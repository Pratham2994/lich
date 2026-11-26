import { expect, test } from "vitest";
import * as core from "../src/index.js";

test("@lich/core is an ES module with no exports yet", () => {
  expect(Object.keys(core)).toEqual([]);
});
