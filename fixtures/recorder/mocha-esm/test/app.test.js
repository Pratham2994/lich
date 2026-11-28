import assert from "node:assert/strict";
import { addThenTotal, addToMadeCounter, countToThree, hello } from "../src/app.js";
import load from "../lib/load.cjs";

describe("lich-fixture-target", function () {
  it("adds to a counter and reads its total", function () {
    assert.deepEqual(addThenTotal(), { sum: 3, total: 3 });
  });

  it("adds to the counter that makeCounter resolves to", async function () {
    assert.equal(await addToMadeCounter(), 6);
  });

  it("takes every value from countTo", function () {
    assert.deepEqual(countToThree(), [1, 2, 3]);
  });

  it("greets through the default export", function () {
    assert.equal(hello("Ada"), "Hello, Ada");
  });

  it("greets through require", function () {
    assert.equal(load.helloFromRequire("Grace"), "Hello, Grace");
  });
});
