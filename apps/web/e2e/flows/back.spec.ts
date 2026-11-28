import type { Page } from "@playwright/test";
import { expect, test } from "./console.js";

// The scan alone takes close to six seconds before it hands back to the result.
const SCAN_WAIT = 20_000;
// The Callback_Screen moves on by itself after 2.6 s.
const CALLBACK_WAIT = 10_000;
// Ten loops, each with a full scan, take well over the default 30 s.
const LOOP_TEST_TIMEOUT = 240_000;
const LOOPS = 10;

type Counts = { canvases: number; views: number; geometries: number; textures: number };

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
  await expect(page).toHaveURL("/install", { timeout: CALLBACK_WAIT });

  await page.getByRole("button", { name: "Continue to GitHub" }).click();
  await expect(page).toHaveURL("/install?state=installed");

  await page.getByRole("link", { name: "Open the film cabinet" }).click();
  await expect(page).toHaveURL("/repos");

  await jacket(page, "acme/linkboard").click();
  await expect(page).toHaveURL("/repo/acme/linkboard");

  await page.getByRole("link", { name: "Scan again" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/scanning");
  await expect(page).toHaveURL("/repo/acme/linkboard", { timeout: SCAN_WAIT });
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

test("Back flow: Back and Forward leave no Dialog open", async ({ page }) => {
  // Start inside the app, so Back stays in it.
  await page.goto("/repos");
  await jacket(page, "acme/legacy-cron").click();
  await expect(page).toHaveURL("/repo/acme/legacy-cron/scanning");

  await page.getByRole("button", { name: "Show how to add one" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(1);

  await page.goBack();
  await expect(page).toHaveURL("/repos");
  await page.goForward();
  await expect(page).toHaveURL("/repo/acme/legacy-cron/scanning");
  await expect(page.getByRole("heading", { name: "acme/legacy-cron", level: 1 })).toBeVisible();

  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

/** Wait until the leaving page has gone and the new page is at rest. */
async function settle(page: Page): Promise<void> {
  await expect(page.locator(".page")).toHaveCount(1);
  // The longest transition ends within 0.7 s; the new screen's films are made
  // after mount, so give them the rest of a second.
  await page.waitForTimeout(1_000);
}

async function counts(page: Page): Promise<Counts> {
  // A string, as in scan.spec.ts, because the e2e config has no DOM types.
  // -1 stands for a missing engine.
  return page.evaluate<Counts>(`({
    canvases: document.querySelectorAll("canvas").length,
    views: window.__lichFilm ? window.__lichFilm.views : -1,
    geometries: window.__lichFilm ? window.__lichFilm.geometries : -1,
    textures: window.__lichFilm ? window.__lichFilm.textures : -1,
  })`);
}

/**
 * One loop through the In_Scope_Routes by following links, signed out at the
 * start and the end: Landing, sign in, callback, install, repos, result,
 * scanning, result, then sign out back to the Landing.
 */
async function loop(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Scan a repo with GitHub" }).first().click();
  await expect(page).toHaveURL("/sign-in");

  await page.getByRole("link", { name: "Sign in with GitHub" }).click();
  await expect(page).toHaveURL("/auth/callback");
  await page.getByRole("link", { name: "choose what Lich may do" }).click();
  await expect(page).toHaveURL("/install");

  await page.getByRole("button", { name: "Continue to GitHub" }).click();
  await expect(page).toHaveURL("/install?state=installed");

  await page.getByRole("link", { name: "Open the film cabinet" }).click();
  await expect(page).toHaveURL("/repos");

  await jacket(page, "acme/linkboard").click();
  await expect(page).toHaveURL("/repo/acme/linkboard");

  await page.getByRole("link", { name: "Scan again" }).click();
  await expect(page).toHaveURL("/repo/acme/linkboard/scanning");
  await expect(page).toHaveURL("/repo/acme/linkboard", { timeout: SCAN_WAIT });

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
  await settle(page);
}

test("Back flow: ten loops leave the same films as one", async ({ page }) => {
  test.setTimeout(LOOP_TEST_TIMEOUT);
  await page.goto("/");
  await settle(page);

  await loop(page);
  const first = await counts(page);
  // The engine must have loaded, or the counts prove nothing.
  expect(first.views).toBeGreaterThan(0);

  for (let i = 1; i < LOOPS; i++) await loop(page);
  const last = await counts(page);

  expect(last.canvases).toBe(first.canvases);
  expect(last.views).toBe(first.views);
  expect(last.geometries).toBe(first.geometries);
  expect(last.textures).toBe(first.textures);
});
