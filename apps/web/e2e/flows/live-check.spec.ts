import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test as failureTest, type Page } from "@playwright/test";
import { expect, test } from "./console.js";

const ME = fileURLToPath(new URL("../fixtures/me.json", import.meta.url));
const REPOS = fileURLToPath(new URL("../fixtures/repos.json", import.meta.url));
const SCAN_DEMO = fileURLToPath(new URL("../fixtures/scan-demo.json", import.meta.url));

const PR_URL = "https://github.com/acme/demo/pull/7";
const INSTALL_URL = "https://github.com/apps/lich-test/installations/new";

// A laptop revive pull request: no Lich run, a passing proof report on its head.
function checkAnswer(state: "open" | "merged", afterlife: string | null): string {
  return JSON.stringify({
    pull: { number: 7, url: PR_URL, branch: "lich/revive-url-regex", state, openedAt: "2026-12-03T18:00:00Z" },
    run: null,
    waitsFor: null,
    proof: { verdict: "pass", matched: 14, replayed: 14 },
    afterlife,
  });
}

// The demo scan with its one dead package swapped for url-regex 5.0.0, with no revival yet.
function scanWithUrlRegex(): string {
  const scan = JSON.parse(readFileSync(SCAN_DEMO, "utf8")) as { dead: Record<string, unknown>[] };
  const entry = scan.dead[0] ?? {};
  scan.dead = [{ ...entry, name: "url-regex", versions: ["5.0.0"], revival: { exists: false } }];
  return JSON.stringify(scan);
}

async function signedIn(page: Page): Promise<void> {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", path: ME }));
  await page.route("**/api/repos", (route) => route.fulfill({ status: 200, contentType: "application/json", path: REPOS }));
  await page.route("**/api/scan", (route) => route.fulfill({ status: 200, contentType: "application/json", body: scanWithUrlRegex() }));
  await page.goto("/repo/acme/demo");
  await expect(page).toHaveURL("/repo/acme/demo", { timeout: 20_000 });
}

// The check passed while the page was open; the pull request is then merged on GitHub. Coming
// back to the tab reads it again, and the page moves on to the merged state and the afterlife.
test("the live check sees a merge made on GitHub and leads to the afterlife", async ({ page }) => {
  let state: "open" | "merged" = "open";
  await page.route("**/api/revive?*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: checkAnswer(state, state === "merged" ? "shared" : null) }),
  );
  await signedIn(page);
  await page.goto("/repo/acme/demo/url-regex/live?pr=7");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("url-regex is breathing.");
  await expect(page.getByRole("link", { name: "Review the change on GitHub" })).toBeVisible();

  state = "merged";
  // A string, since the flows are typed without the DOM.
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("url-regex is revived.");
  await expect(page.getByText("Pull request #7 is merged, so the revival is in your main branch. 14 of 14 recorded calls matched.")).toBeVisible();
  await expect(page.getByText("Its soul and the fix go to the afterlife")).toBeVisible();
  await expect(page.getByRole("link", { name: "See the afterlife" })).toHaveAttribute("href", "/afterlife");
  await expect(page.locator('.flow-steps li[aria-current="step"]')).toContainText("5");
  await expect(page.getByRole("link", { name: "Review the change on GitHub" })).toHaveCount(0);
});

test("a merged revive in a private repo says its soul stays with the owner", async ({ page }) => {
  await page.route("**/api/revive?*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: checkAnswer("merged", "private") }));
  await signedIn(page);
  await page.goto("/repo/acme/demo/url-regex/live?pr=7");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("url-regex is revived.");
  await expect(page.getByText("acme/demo is private, so its soul stays with you and is not shared.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open it on GitHub" })).toHaveAttribute("href", PR_URL);
});

// An install made before the app asked for Actions and Checks: the page says what to accept
// and links to GitHub, without the theme title. The 403 is a deliberate network error, so this
// flow skips the console check.
failureTest("an install without the new permissions gets a plain message and a GitHub button", async ({ page }) => {
  await page.route("**/api/revive?*", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: "The Lich app needs read access to Actions and Checks on this repo.",
        nextStep: `Open GitHub, accept the new permissions for the Lich app, then try again: ${INSTALL_URL}`,
      }),
    }),
  );
  await signedIn(page);
  await page.goto("/repo/acme/demo/url-regex/live?pr=7");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lich needs one more permission.");
  await expect(
    page.getByText("The Lich app needs read access to Actions and Checks on this repo. Open GitHub, accept the new permissions for the Lich app, then try again."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open GitHub" })).toHaveAttribute("href", INSTALL_URL);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});
