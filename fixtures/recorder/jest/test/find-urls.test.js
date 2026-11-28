const { findUrls } = require("../src/links.js");

test("finds the URL in a sentence", () => {
  expect(findUrls("Read https://example.com/docs today")).toEqual(["https://example.com/docs"]);
});
