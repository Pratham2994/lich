import type { Page } from "@playwright/test";
import { expect, test } from "./console.js";

/** The jacket on the Repos_Screen for one repo. */
function jacket(page: Page, name: string) {
  return page.locator("a.jacket-link", { has: page.locator(".jk-name", { hasText: new RegExp(`^${name}$`) }) });
}

/** The scan flow: from the Landing to the acme/linkboard result after "Scan again". */
async function walkScanFlow(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("link", { name: "Scan a repo with GitHub" }).first().click();
  await expect(page).toHaveURL("/sign-in");
  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveURL("/auth/callback");
  await expect(page).toHaveURL("/install");
  await page.getByRole("button", { name: "Continue to GitHub" }).click();
  await expect(page).toHaveURL("/install?state=installed");
  await page.getByRole("link", { name: "Open the film cabinet" }).click();
  await expect(page).toHaveURL("/repos");
  await jacket(page, "acme/linkboard").click();
  await expect(page).toHaveURL("/repo/acme/linkboard");
  await page.getByRole("link", { name: "Scan again" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/scanning");
  await expect(page).toHaveURL("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
}

test("Back flow: Back and Forward walk the scan flow in order", async ({ page }) => {
  await walkScanFlow(page);

  await page.goBack();
  await expect(page).toHaveURL("/repos");
  await page.goBack();
  await expect(page).toHaveURL("/install?state=installed");
  await page.goBack();
  await expect(page).toHaveURL("/sign-in");
  await page.goBack();
  await expect(page).toHaveURL("/");

  await page.goForward();
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();
});
