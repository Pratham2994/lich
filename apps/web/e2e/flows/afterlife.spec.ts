import { expect, test } from "./console.js";

test("afterlife flow: landing, catalogue, one revival, back, and an unknown path", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "See every revival" }).click();
  await expect(page).toHaveURL("/afterlife");
  await expect(page.getByRole("heading", { name: "The afterlife." })).toBeVisible();
  await expect(page.getByText("6 revivals protect 38 projects, checked against 88,882 recorded calls.")).toBeVisible();

  await page.locator('a.ar-link[href="/afterlife/url-regex"]').click();
  await expect(page).toHaveURL("/afterlife/url-regex");
  await expect(page.locator("h1.rv-title")).toContainText("@lich-afterlife/url-regex");
  await expect(page.locator(".dr-num")).toHaveText("61,240");
  await expect(page.locator(".dr-of")).toHaveText("of 61,240 calls match");

  await page.getByRole("link", { name: "All revivals" }).click();
  await expect(page).toHaveURL("/afterlife");
  await page.goBack();
  await expect(page).toHaveURL("/afterlife/url-regex");

  await page.goto("/no-such-page");
  await expect(page.getByRole("heading", { name: "No such patient." })).toBeVisible();
});

// Until the first real revival is published the catalogue is empty: the wall
// says so in one line and hangs the sample afterlife, stamped, whose films open.
test("the afterlife with no real revivals hangs the sample films and says so", async ({ page }) => {
  await page.goto("/afterlife?state=empty");
  await expect(page.getByText("0 real revivals yet.")).toBeVisible();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.locator('a.ar-link[href="/afterlife/trim"]').click();
  await expect(page).toHaveURL("/afterlife/trim");
  await expect(page.locator("h1.rv-title")).toContainText("@lich-afterlife/trim");
});
