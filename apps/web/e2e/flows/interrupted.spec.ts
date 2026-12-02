import type { Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { expect, test } from "./console.js";

const ME = fileURLToPath(new URL("../fixtures/me.json", import.meta.url));
const REPOS = fileURLToPath(new URL("../fixtures/repos.json", import.meta.url));
const SCAN_DEMO = fileURLToPath(new URL("../fixtures/scan-demo.json", import.meta.url));

const PULL = { url: "https://github.com/acme/demo/pull/8", number: 8, created: true };
const LIVE = "/repo/acme/demo/old-widget/live?pr=8";

/** Signed in as octo-tester, with acme/demo in the cabinet and its demo scan. */
async function signedIn(page: Page): Promise<void> {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", path: ME }));
  await page.route("**/api/repos", (route) => route.fulfill({ status: 200, contentType: "application/json", path: REPOS }));
}

/** A gate a held route waits on, so a test can act while the request runs. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/** From the old-widget package, the in-app way to the "Kiro in your CI" page, so the page load stays. */
async function toCiPage(page: Page): Promise<void> {
  await page.getByRole("radio", { name: "Revive old-widget" }).check();
  await page.getByRole("button", { name: "Revive old-widget", exact: true }).click();
  await page.getByRole("tab", { name: /Kiro in your CI/ }).click();
  await expect(page).toHaveURL("/repo/acme/demo/old-widget/revive?path=ci");
}

// A double click on "Open the pull request" sends one request, and the pull
// request it opened is still there when the visitor comes back to the screen.
test("a double click opens one pull request, and coming back shows it", async ({ page }) => {
  await signedIn(page);
  await page.route("**/api/scan", (route) => route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO }));
  let sent = 0;
  await page.route("**/api/revive", async (route) => {
    sent += 1;
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PULL) });
  });

  await page.goto("/repo/acme/demo/old-widget");
  await toCiPage(page);
  await page.getByLabel("I added KIRO_API_KEY to acme/demo").check();
  await page.getByRole("button", { name: "Open the pull request" }).dblclick();
  await expect(page.getByRole("link", { name: "Watch the check" })).toHaveAttribute("href", LIVE);
  expect(sent).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL("/repo/acme/demo/old-widget");
  await toCiPage(page);
  await expect(page.getByRole("link", { name: "Watch the check" })).toHaveAttribute("href", LIVE);
  expect(sent).toBe(1);
});

// Back while the pull request is opening: GitHub opens it anyway, so a toast
// on the screen the visitor went to says so and links to it.
test("Back while the pull request opens still says it opened, with the link", async ({ page }) => {
  await signedIn(page);
  await page.route("**/api/scan", (route) => route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO }));
  const answer = gate();
  let sent = 0;
  await page.route("**/api/revive", async (route) => {
    sent += 1;
    await answer.wait;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PULL) });
  });

  await page.goto("/repo/acme/demo/old-widget");
  await toCiPage(page);
  await page.getByLabel("I added KIRO_API_KEY to acme/demo").check();
  await page.getByRole("button", { name: "Open the pull request" }).click();
  await expect(page.getByRole("button", { name: "Opening the pull request" })).toBeDisabled();
  await page.goBack();
  await expect(page).toHaveURL("/repo/acme/demo/old-widget");
  answer.open();

  await expect(page.locator(".toast-text", { hasText: "Pull request #8 is open in acme/demo." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", PULL.url);
  expect(sent).toBe(1);
});

// The session ended in another tab: back on this tab, the app asks again and
// shows the visitor as signed out, before the next action fails on it.
test("a session ended in another tab shows as signed out when the tab is back", async ({ page }) => {
  let signedInNow = true;
  await page.route("**/api/auth/me", (route) =>
    signedInNow
      ? route.fulfill({ status: 200, contentType: "application/json", path: ME })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) }),
  );
  await page.route("**/api/repos", (route) => route.fulfill({ status: 200, contentType: "application/json", path: REPOS }));

  await page.goto("/repos");
  await expect(page.locator("a.jacket-link .jk-name", { hasText: /^acme\/demo$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Account" })).toBeVisible();

  signedInNow = false;
  // Past the two seconds between checks, then the tab comes back.
  await page.waitForTimeout(2100);
  await page.evaluate("window.dispatchEvent(new Event(\"focus\"))");
  await expect(page.locator(".toast-text", { hasText: "Your GitHub session ended. Sign in again to go on." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Account" })).toHaveCount(0);
});

// Back in the middle of a scan: the scan goes on out of sight, and a toast
// says how it went, with a link to the film.
test("Back in the middle of a scan says how the scan went, with a link to the film", async ({ page }) => {
  await signedIn(page);
  const scan = gate();
  await page.route("**/api/scan", async (route) => {
    await scan.wait;
    await route.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO });
  });

  await page.goto("/repos");
  // The scan request has gone out before Back, so there is a scan to report on.
  const asked = page.waitForRequest("**/api/scan");
  await page.locator("a.jacket-link", { has: page.locator(".jk-name", { hasText: /^acme\/demo$/ }) }).click();
  await expect(page).toHaveURL("/repo/acme/demo/scanning");
  await asked;
  await page.goBack();
  await expect(page).toHaveURL("/repos");
  scan.open();

  const toast = page.getByRole("listitem").filter({ has: page.locator(".toast-text", { hasText: "acme/demo: 1 fracture found." }) });
  await expect(toast).toBeVisible({ timeout: 20_000 });
  await toast.getByRole("link", { name: "See the film" }).click();
  await expect(page).toHaveURL("/repo/acme/demo");
});
