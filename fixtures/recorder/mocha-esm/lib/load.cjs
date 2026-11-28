// Loads the ESM Target with require (require(esm)), so the recorder sees a
// second load path into the same Target in one process.
const target = require("lich-fixture-target");

function helloFromRequire(name) {
  return target.default(name);
}

module.exports = { helloFromRequire };
