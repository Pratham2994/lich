import { expect, test } from "./console.js";

test("revive flow: result, package, plan popup, live, proof, then Back and Forward", async ({ page }) => {
  // Five screens with their transitions run past the default 30 s on a CI runner.
  test.setTimeout(60_000);
  await page.goto("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
  const fixes = page.getByRole("group", { name: "Fixes for url-regex" });
  await fixes.getByRole("link", { name: "Revive url-regex" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex?pick=revive");

  // url-regex already has a revival, so Revive opens the plan popup, as in X.
  await page.getByRole("button", { name: "Revive url-regex", exact: true }).first().click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex?fix=revive");
  await page.getByRole("button", { name: "Open the pull request" }).click();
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

// The revive screen is for packages with no revival. This one has one, so
// its address leads to the popup instead of saying "No revival yet".
test("the revive address of a package with a revival opens the plan popup", async ({ page }) => {
  await page.goto("/repo/acme/linkboard/url-regex/revive");
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex?fix=revive");
  await expect(page.getByText("No revival yet.")).toHaveCount(0);
});
