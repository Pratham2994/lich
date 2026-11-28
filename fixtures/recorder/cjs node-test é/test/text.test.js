"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { listUrls, wrapUrls } = require("../src/links.js");

test("lists the URLs in a text", () => {
  assert.deepEqual(listUrls("See https://example.com and http://example.org/docs here"), [
    "https://example.com",
    "http://example.org/docs",
  ]);
});

test("wraps each URL in a text", () => {
  assert.equal(
    wrapUrls("See https://example.com and http://example.org/docs here"),
    "See <https://example.com> and <http://example.org/docs> here",
  );
});
