import { expect, test } from "@playwright/test";

test("the home page shows Lich", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Lich", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Lich");
});
