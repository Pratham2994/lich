import { expect, test } from "./console.js";

test("tour flow: the landing shows no sample, and How it works opens the tour", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Try the sample" })).toHaveCount(0);
  await expect(page.getByText("Sample data")).toHaveCount(0);
  await expect(page.getByText("Patient acme/linkboard")).toHaveCount(0);

  await page.goto("/how-it-works");
  await page.locator(".hw-intro").getByRole("link", { name: "Take the tour" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard");
  await expect(page.getByRole("heading", { name: "Three fractures." })).toBeVisible();

  // The short address works on a direct load too.
  await page.goto("/tour");
  await expect(page).toHaveURL("/repo/acme/linkboard");
});
