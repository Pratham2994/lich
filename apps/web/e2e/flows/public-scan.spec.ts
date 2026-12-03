import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ScanResult } from "@lich/core";
import { test as failureTest } from "@playwright/test";
import { expect, test } from "./console.js";

const SCAN_DEMO = fileURLToPath(new URL("../fixtures/scan-demo.json", import.meta.url));

test("a clean scan still shows the Forecast watch list as scores", async ({ page }) => {
  const fixture = JSON.parse(readFileSync(SCAN_DEMO, "utf8")) as ScanResult;
  await page.route("**/api/scan-public", (route) =>
    route.fulfill({
      json: { ...fixture, dead: [], watch: [{ name: "quiet-widget", version: "1.2.0", probability: 0.88 }] },
    }),
  );

  await page.goto("/repo/acme/forecast");
  await expect(page.getByRole("heading", { name: "Clean film." })).toBeVisible();
  const watch = page.getByRole("region", { name: "Watch", exact: true });
  await expect(watch.getByText("quiet-widget", { exact: true })).toBeVisible();
  await expect(watch.getByText("Score 88/100", { exact: true })).toBeVisible();
});

test("an incomplete public scan warns about coverage and retries on reload", async ({ page }) => {
  const complete = JSON.parse(readFileSync(SCAN_DEMO, "utf8")) as ScanResult;
  const incomplete = {
    ...complete,
    dead: [],
    sources: complete.sources.map((source) =>
      source.source === "advisories" ? { ...source, answered: false } : source,
    ),
  };
  let scans = 0;
  await page.route("**/api/scan-public", (route) =>
    route.fulfill({ json: ++scans === 1 ? incomplete : complete }),
  );

  await page.goto("/");
  await page.getByRole("textbox", { name: "Public GitHub repo address" }).fill("https://github.com/acme/partial");
  await page.getByRole("button", { name: "Scan a public repo" }).click();
  await expect(page.getByRole("heading", { name: "Scan incomplete." })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("OSV did not answer.", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Clean film." })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "One fracture." })).toBeVisible({ timeout: 30_000 });
  expect(scans).toBe(2);
  await page.reload();
  await expect(page.getByRole("heading", { name: "One fracture." })).toBeVisible();
  expect(scans).toBe(2);
});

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
  await page.getByRole("button", { name: "More about old-widget" }).click();
  await expect(page.getByText("This score reflects deprecated on npm.")).toBeVisible();

  await page.getByRole("region", { name: "Plan", exact: true }).getByRole("link", { name: "Open old-widget" }).click();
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

// This flow deliberately receives network errors before checking the recovery screen.
failureTest("signed-in home offers your repos and preserves public scan failures", async ({ page }) => {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ json: { signedIn: true, login: "acme" } }),
  );
  await page.route("**/api/scan", (route) =>
    route.fulfill({ status: 404, json: { error: "Lich cannot see this repo.", nextStep: "Install the app." } }),
  );
  await page.route("**/api/scan-public", (route) => {
    const body = route.request().postDataJSON() as { url: string };
    return body.url.endsWith("/broken")
      ? route.fulfill({
          status: 500,
          json: { error: "Lich could not finish the scan.", nextStep: "Try again later." },
        })
      : route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO });
  });

  await page.goto("/");
  await expect(page.getByRole("link", { name: "Your repos", exact: true })).toHaveAttribute("href", "/repos");
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toHaveCount(0);
  const field = page.getByRole("textbox", { name: "Public GitHub repo address" });
  await field.fill("https://github.com/acme/broken");
  await page.getByRole("button", { name: "Scan a public repo" }).click();
  await expect(page.getByRole("heading", { name: "Lich could not finish the scan." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Install the GitHub App" })).toHaveCount(0);
  const breadcrumb = page.getByRole("navigation", { name: "Where you are" });
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText("Scan");
  await expect(breadcrumb.getByText("Lockfile pending")).toHaveCount(0);

  await page.goto("/");
  await field.fill("https://github.com/acme-company-for-integration-testing/fixture-with-a-long-repository-name-for-the-report");
  await page.getByRole("button", { name: "Scan a public repo" }).click();
  await expect(page.getByRole("heading", { name: "One fracture." })).toBeVisible({ timeout: 30_000 });
  const scanAgain = page.getByRole("link", { name: "Scan again" });
  const report = page.getByRole("region", { name: "One fracture." });
  const scanDate = report.getByText(/Last scanned/);
  for (const width of [1440, 1024, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => {
      const [button, sheet, date] = await Promise.all([scanAgain.boundingBox(), report.boundingBox(), scanDate.boundingBox()]);
      return button !== null && sheet !== null && date !== null &&
        button.x + button.width <= sheet.x + sheet.width &&
        (button.x + button.width <= date.x || button.y + button.height <= date.y);
    }, { message: `Scan again fits the report at ${width}px` }).toBe(true);
  }
});
