import { fileURLToPath } from "node:url";
import { expect, test } from "./console.js";

const SCAN_DEMO = fileURLToPath(new URL("../fixtures/scan-demo.json", import.meta.url));

test("public scan flow: a pasted address scans and shows real data without a stamp", async ({ page }) => {
  let body = "";
  await page.route("**/api/scan-public", async (route) => {
    body = route.request().postData() ?? "";
    await route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO });
  });

  await page.goto("/");
  await page.getByRole("textbox", { name: "Public GitHub repo address" }).fill("https://github.com/acme/demo");
  await page.getByRole("button", { name: "Scan a public repo" }).click();

  await expect(page).toHaveURL("/repo/acme/demo/scanning");
  await expect(page).toHaveURL("/repo/acme/demo", { timeout: 20_000 });

  expect(JSON.parse(body)).toEqual({ url: "https://github.com/acme/demo" });
  await expect(page.getByRole("heading", { name: "One fracture." })).toBeVisible();
  await expect(page.getByText("87 packages read.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open old-widget" })).toBeVisible();
  await expect(page.getByText("Sample data")).toHaveCount(0);

  await page.getByRole("link", { name: "Open old-widget" }).click();
  await expect(page).toHaveURL("/repo/acme/demo/old-widget");
  await expect(page.getByRole("heading", { level: 1, name: "old-widget 2.1.0" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Revive old-widget" })).toBeVisible();
  await expect(page.getByText(/not found/i)).toHaveCount(0);

  // Signing in from a fix popup comes back to that popup.
  await page.getByRole("radio", { name: "Replace old-widget" }).check();
  await page.getByRole("button", { name: "Replace old-widget", exact: true }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Sign in to open it" }).click();
  await expect(page).toHaveURL("/sign-in?to=%2Frepo%2Facme%2Fdemo%2Fold-widget%3Ffix%3Dreplace");
  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveURL("/repo/acme/demo/old-widget?fix=replace");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Open the pull request" })).toBeVisible();
});
