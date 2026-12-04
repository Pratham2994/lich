// The package by its own name still records as before.
const _ = require("lodash");

test("get through the package root", () => {
  expect(_.get({ a: [2] }, "a[0]")).toBe(2);
});
