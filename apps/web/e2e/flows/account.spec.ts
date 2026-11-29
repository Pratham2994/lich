import { fileURLToPath } from "node:url";
import { expect, test } from "./console.js";

const ME = fileURLToPath(new URL("../fixtures/me.json", import.meta.url));
const REPOS = fileURLToPath(new URL("../fixtures/repos.json", import.meta.url));

test("account flow: a real login shows in the account menu and its repo in the cabinet", async ({ page }) => {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", path: ME }),
  );
  await page.route("**/api/repos", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", path: REPOS }),
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Account" }).click();
  await expect(page.getByRole("group", { name: "Account" }).getByText("octo-tester")).toBeVisible();

  await page.goto("/repos");
  await expect(page.locator("a.jacket-link .jk-name", { hasText: /^acme\/demo$/ })).toBeVisible();
  await expect(page.locator("a.jacket-link")).toHaveCount(1);
});
