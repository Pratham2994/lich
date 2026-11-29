import { expect, test } from "./console.js";

test("revive flow: result to package to revive to proof, and browser Back from proof", async ({ page }) => {
  await page.goto("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
  const fixes = page.getByRole("group", { name: "Fixes for url-regex" });
  await fixes.getByRole("link", { name: "Revive url-regex" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex?pick=revive");

  // The package screen: Revive is one of the three fixes and leads to the revive screen.
  await page.getByRole("link", { name: "Revive url-regex" }).first().click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex/revive");
  await expect(page.getByRole("heading", { name: "No revival yet." })).toBeVisible();

  await page.getByRole("link", { name: "Watch the check" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex/live");

  await page.getByRole("link", { name: "Read the proof report" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex/proof");
  await expect(page.getByRole("heading", { name: "Same answers. Except the bug." })).toBeVisible();
  await expect(page.getByText("12,408 of 12,408").first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex/live");
  await page.goForward();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex/proof");
});
