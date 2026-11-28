import { expect, test } from "./console.js";

// The films render on software WebGL. When a frame takes over 500 ms, GSAP
// moves its timelines on by only 33 ms, so on a slow CI runner every tween
// runs several times longer than its duration. The waits allow for that.
// The scan takes close to six seconds before it hands back to the result.
const SCAN_WAIT = 60_000;
// The Callback_Screen moves on by itself after 2.6 s.
const CALLBACK_WAIT = 30_000;
// The flow takes about 18 s on a fast machine.
const TEST_TIMEOUT = 120_000;

test("scan flow: a new scan lands back on the same history entry", async ({ page }) => {
  test.setTimeout(TEST_TIMEOUT);
  await page.goto("/");

  await page.getByRole("link", { name: "Scan a repo with GitHub" }).first().click();
  await expect(page).toHaveURL("/sign-in");

  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveURL("/auth/callback");
  await expect(page.getByRole("heading", { name: "Signing you in." })).toBeVisible();

  // The Callback_Screen moves on by itself.
  await expect(page).toHaveURL("/install", { timeout: CALLBACK_WAIT });

  await page.getByRole("button", { name: "Continue to GitHub" }).click();
  await expect(page).toHaveURL("/install?state=installed");

  await page.getByRole("link", { name: "Open the film cabinet" }).click();
  await expect(page).toHaveURL("/repos");

  await page.locator("a.jacket-link", { has: page.locator(".jk-name", { hasText: /^acme\/linkboard$/ }) }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();

  const before = await page.evaluate<number>("history.length");

  await page.getByRole("link", { name: "Scan again" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/scanning");
  await expect(page).toHaveURL("/repo/acme/linkboard", { timeout: SCAN_WAIT });

  expect(await page.evaluate<string>("location.pathname")).toBe("/repo/acme/linkboard");
  expect(await page.evaluate<number>("history.length")).toBe(before);
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
  await expect(page.getByText("1,284 packages read.")).toBeVisible();
});
