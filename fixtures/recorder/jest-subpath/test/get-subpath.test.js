// A `require` of a module inside the package, as many real projects do (lodash/get).
const get = require("lodash/get");

test("get through lodash/get", () => {
  expect(get({ a: { b: 1 } }, "a.b")).toBe(1);
});
