const { isUrl } = require("../src/links.js");

test("the project's setup file ran", () => {
  expect(globalThis.fixtureSetupRan).toBe(true);
});

test("a full URL is a URL", () => {
  expect(isUrl("https://example.com")).toBe(true);
});

test("not-a-url is not a URL", () => {
  expect(isUrl("not-a-url")).toBe(false);
});
