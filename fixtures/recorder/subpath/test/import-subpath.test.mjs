// An ESM `import` of a CommonJS module inside the package. The package.json import is data and
// must not be recorded.
import test from "node:test";
import assert from "node:assert";
import v1 from "uuid/v1.js";
import manifest from "uuid/package.json" with { type: "json" };

test("v1 from a fixed clock", () => {
  assert.equal(v1({ node: [1, 2, 3, 4, 5, 6], clockseq: 1, msecs: 1700000000000, nsecs: 0 }).length, 36);
  assert.equal(manifest.name, "uuid");
});
