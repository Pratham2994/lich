import { expect, test } from "./console.js";

test("revive flow: Revive on url-regex opens its detail and the way back", async ({ page }) => {
  await page.goto("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();

  const fixes = page.getByRole("group", { name: "Fixes for url-regex" });
  await fixes.getByRole("link", { name: "Revive url-regex" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex?pick=revive");

  expect(await page.evaluate<string>("location.pathname")).toBe("/repo/acme/linkboard/url-regex");
  expect(await page.evaluate<string | null>("new URLSearchParams(location.search).get('pick')")).toBe("revive");
  await expect(page.getByRole("heading", { name: "Package detail: being built." })).toBeVisible();

  await page.getByRole("link", { name: "Back to the acme/linkboard film" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
});
