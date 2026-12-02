/* eslint-disable */
// @ts-nocheck
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
const SCAN_DEMO = fileURLToPath(new URL("../fixtures/scan-demo.json", import.meta.url));
test("probe what moves the package button", async ({ page }) => {
  await page.route("**/api/scan-public", (r) => r.fulfill({ status: 200, contentType: "application/json", path: SCAN_DEMO }));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Public GitHub repo address" }).fill("https://github.com/acme/demo");
  await page.getByRole("button", { name: "Scan a public repo" }).click();
  await page.waitForURL("**/repo/acme/demo", { timeout: 20000 });
  await page.getByRole("link", { name: "Open old-widget" }).click();
  await page.getByRole("radio", { name: "Replace old-widget" }).check();
  await page.waitForTimeout(1500);
  const report = await page.evaluate(async () => {
    const btn = document.querySelector(".flow-next");
    if (!btn) return "no button";
    const chain = [];
    for (let el = btn; el && el !== document.body; el = el.parentElement) chain.push(el);
    const snap = () => chain.map((el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}x${Math.round(r.height)}`; });
    const frames = [];
    for (let i = 0; i < 8; i++) { frames.push(snap()); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); }
    const changed = chain.map((el, i) => ({ el: el.tagName.toLowerCase() + "." + String(el.className).split(" ").slice(0, 3).join("."), vals: [...new Set(frames.map((f) => f[i]))] })).filter((c) => c.vals.length > 1);
    const anims = document.getAnimations().map((a) => `${a.animationName ?? a.constructor.name}@${a.effect?.target?.className ?? "?"}:${a.playState}`).slice(0, 15);
    return JSON.stringify({ btn: frames.map((f) => f[0]), changed: changed.slice(0, 6), anims, scrollY: [window.scrollY], html: document.documentElement.scrollHeight });
  });
  console.log("PROBE", report);
});
