import { expect, test } from "./console.js";

test("scan flow: a new scan lands back on the same history entry", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("link", { name: "Scan a repo with GitHub" }).first().click();
  await expect(page).toHaveURL("/sign-in");

  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveURL("/auth/callback");

  // The Callback_Screen moves on by itself after a short delay, and the next screen loads
  // lazily, which can pass the default 5 s on a slow CI runner.
  await expect(page).toHaveURL("/install", { timeout: 20_000 });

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
  // The scan finishes by itself; the same slow-runner margin applies.
  await expect(page).toHaveURL("/repo/acme/linkboard", { timeout: 20_000 });

  expect(await page.evaluate<string>("location.pathname")).toBe("/repo/acme/linkboard");
  expect(await page.evaluate<number>("history.length")).toBe(before);
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
  await expect(page.getByText("1,284 packages read.")).toBeVisible();
});
