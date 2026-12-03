// The package by its own name still records as before.
const test = require("node:test");
const assert = require("node:assert");
const uuid = require("uuid");

test("v4 through the package root", () => {
  assert.equal(uuid.v4({ random: Array(16).fill(1) }), "01010101-0101-4101-8101-010101010101");
});
