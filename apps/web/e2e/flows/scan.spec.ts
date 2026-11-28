import { expect, test } from "./console.js";

// The scan alone takes close to six seconds before it hands back to the result.
const SCAN_WAIT = 20_000;

test("scan flow: a new scan lands back on the same history entry", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("link", { name: "Scan a repo with GitHub" }).first().click();
  await expect(page).toHaveURL("/sign-in");

  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveURL("/auth/callback");
  await expect(page.getByRole("heading", { name: "Signing you in." })).toBeVisible();

  // The Callback_Screen moves on by itself.
  await expect(page).toHaveURL("/install", { timeout: 10_000 });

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
