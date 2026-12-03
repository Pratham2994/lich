// `require` of a module inside the package, as many real projects do (uuid/v4, lodash/get).
const test = require("node:test");
const assert = require("node:assert");
const v4 = require("uuid/v4");

test("v4 from fixed random bytes", () => {
  assert.equal(v4({ random: Array(16).fill(2) }), "02020202-0202-4202-8202-020202020202");
});
