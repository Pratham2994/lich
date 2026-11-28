"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isUrl } = require("../src/links.js");

test("a full URL is a URL", () => {
  assert.equal(isUrl("https://example.com"), true);
});

test("not-a-url is not a URL", () => {
  assert.equal(isUrl("not-a-url"), false);
});
