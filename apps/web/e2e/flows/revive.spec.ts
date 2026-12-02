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
  await page.getByRole("button", { name: "Revive url-regex", exact: true }).click();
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

// The revive screen is one order in three states. This package has a revival, so the order is
// its one pull request, and opening it leads to the live check.
test("the revive address of a package with a revival shows the revival's order", async ({ page }) => {
  await page.goto("/repo/acme/linkboard/url-regex/revive");
  await expect(page.getByRole("heading", { name: "A revival exists." })).toBeVisible();
  await expect(page.getByText("No revival yet.")).toHaveCount(0);
  await page.getByRole("button", { name: "Open the pull request" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex/live");
});

// The live check is a recorded run: the visitor can skip it, and once it has
// ended a reload opens on the result instead of running it again.
test.describe("the live check with motion on", () => {
  test.use({ reducedMotion: "no-preference" });

  test("skips to the result, and a reload keeps the result", async ({ page }) => {
    // With motion on the morgue renders every frame on software WebGL, which a
    // busy CI runner makes slow.
    test.setTimeout(120_000);
    await page.goto("/repo/acme/linkboard/url-regex/live");
    await expect(page.getByRole("heading", { name: "Reviving url-regex." })).toBeVisible();
    await page.getByRole("button", { name: "Skip to the result" }).click();
    await expect(page.getByRole("heading", { name: "url-regex is breathing." })).toBeVisible();
    await expect(page.getByText("12,408 of 12,408 calls match. Merge when ready.")).toBeVisible();
    await expect(page.getByRole("link", { name: "See the soul" })).toBeVisible();

    // The skip is kept for this tab, so a reload opens on the result.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "url-regex is breathing." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Skip to the result" })).toHaveCount(0);
  });
});

// Only the sample package with a revival has a recorded run. Another one
// says no check is running, and never borrows url-regex's numbers.
test("the live check of a package with no revival says no check is running", async ({ page }) => {
  await page.goto("/repo/acme/linkboard/request/live");
  await expect(page.getByRole("heading", { name: "No check running." })).toBeVisible();
  await expect(page.getByText("@lich-afterlife/request")).toHaveCount(0);
});

// A popup opened from the page is a step in history: Back closes it and stays
// on the page, and Forward opens it again.
test("Back closes the fix popup instead of leaving the package", async ({ page }) => {
  await page.goto("/repo/acme/linkboard/url-regex");
  await page.getByRole("button", { name: "Revive url-regex", exact: true }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex?fix=revive");
  await expect(page.getByRole("dialog")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goForward();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL("/repo/acme/linkboard/url-regex");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
