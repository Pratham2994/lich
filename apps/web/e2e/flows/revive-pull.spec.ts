import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "./console.js";

const ME = fileURLToPath(new URL("../fixtures/me.json", import.meta.url));
const REPOS = fileURLToPath(new URL("../fixtures/repos.json", import.meta.url));
const SCAN_DEMO = fileURLToPath(new URL("../fixtures/scan-demo.json", import.meta.url));

// The demo scan, with its one dead package swapped for url-regex 5.0.0, which
// has a revival in the afterlife.
function scanWithRevival(): string {
  const scan = JSON.parse(readFileSync(SCAN_DEMO, "utf8")) as { dead: Record<string, unknown>[] };
  const entry = scan.dead[0] ?? {};
  scan.dead = [{ ...entry, name: "url-regex", versions: ["5.0.0"], revival: { exists: true, name: "@lich-afterlife/url-regex" } }];
  return JSON.stringify(scan);
}

// Signed in, a real package with a revival: Lich opens the pull request through
// /api/revive, and the popup then links to it and to its live check.
test("revive with an existing revival opens the pull request and links to its check", async ({ page }) => {
  let sent = "";
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", path: ME }));
  await page.route("**/api/repos", (route) => route.fulfill({ status: 200, contentType: "application/json", path: REPOS }));
  await page.route("**/api/scan", (route) => route.fulfill({ status: 200, contentType: "application/json", body: scanWithRevival() }));
  await page.route("**/api/revive", async (route) => {
    sent = route.request().postData() ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: "https://github.com/acme/demo/pull/7", number: 7, created: true }),
    });
  });

  await page.goto("/repo/acme/demo");
  await expect(page).toHaveURL("/repo/acme/demo", { timeout: 20_000 });
  await page.goto("/repo/acme/demo/url-regex");
  await page.getByRole("radio", { name: "Revive url-regex" }).check();
  await page.getByRole("button", { name: "Revive url-regex", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();

  await page.getByRole("button", { name: "Open the pull request" }).click();
  await expect(page.getByText("Pull request #7 is open in acme/demo.")).toBeVisible();
  expect(JSON.parse(sent)).toEqual({ owner: "acme", repo: "demo", package: "url-regex" });
  await expect(page.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", "https://github.com/acme/demo/pull/7");
  await expect(page.getByRole("link", { name: "Watch the check" })).toHaveAttribute("href", "/repo/acme/demo/url-regex/live?pr=7");
});

// Signed in, a real package with no revival: "Kiro in your CI" opens the pull
// request that adds lich-revive.yml, and the screen links to it and its live check.
test("Kiro in your CI opens the pull request that adds lich-revive.yml", async ({ page }) => {
  let sent = "";
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", path: ME }));
  await page.route("**/api/repos", (route) => route.fulfill({ status: 200, contentType: "application/json", path: REPOS }));
  await page.route("**/api/scan", (route) => route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO }));
  await page.route("**/api/revive", async (route) => {
    sent = route.request().postData() ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: "https://github.com/acme/demo/pull/8", number: 8, created: true }),
    });
  });

  await page.goto("/repo/acme/demo");
  await expect(page).toHaveURL("/repo/acme/demo", { timeout: 20_000 });
  await page.goto("/repo/acme/demo/old-widget/revive?path=ci");
  await page.getByLabel("I added KIRO_API_KEY to acme/demo").check();
  await page.getByRole("button", { name: "Open the pull request" }).click();
  await expect(page.getByText("Pull request #8 is open in acme/demo.")).toBeVisible();
  expect(JSON.parse(sent)).toEqual({ owner: "acme", repo: "demo", package: "old-widget", mode: "ci" });
  await expect(page.getByRole("link", { name: "Watch the check" })).toHaveAttribute("href", "/repo/acme/demo/old-widget/live?pr=8");
});

// Signed in, a Replace the scan names a package for: Lich opens the pull request whose
// lich-fix check lets Kiro move the code, and the popup also gives the laptop prompt.
test("Replace opens the lich-fix pull request, with the Kiro prompt for a laptop", async ({ page }) => {
  let sent = "";
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", path: ME }));
  await page.route("**/api/repos", (route) => route.fulfill({ status: 200, contentType: "application/json", path: REPOS }));
  await page.route("**/api/scan", (route) => route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO }));
  await page.route("**/api/revive", async (route) => {
    sent = route.request().postData() ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: "https://github.com/acme/demo/pull/9", number: 9, created: true }),
    });
  });

  await page.goto("/repo/acme/demo");
  await expect(page).toHaveURL("/repo/acme/demo", { timeout: 20_000 });
  await page.goto("/repo/acme/demo/old-widget");
  await page.getByRole("radio", { name: /^Replace/ }).check();
  await page.getByRole("button", { name: /^Replace/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Or paste this into Kiro on your laptop (free plan):")).toBeVisible();
  await dialog.getByRole("button", { name: "Open the pull request" }).click();
  await expect(dialog.getByText("Pull request #9 is open in acme/demo.")).toBeVisible();
  expect(JSON.parse(sent)).toEqual({ owner: "acme", repo: "demo", package: "old-widget", mode: "fix", fix: { kind: "replace", target: "new-widget" } });
});
