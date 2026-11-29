import { test as base, expect } from "@playwright/test";

// The app must log no console error or warning on any screen, so every flow
// collects them and fails at the end if there was one. There is no filter
// list: one is added only for exact messages a CI run shows.
export const test = base.extend<{ consoleCheck: void }>({
  consoleCheck: [
    async ({ page }, use) => {
      const messages: string[] = [];
      page.on("console", (msg) => {
        const type = msg.type();
        // Chromium's own WebGL performance note on slower GPUs, not an app message.
        if (msg.text().includes("GPU stall due to ReadPixels")) return;
        if (type === "error" || type === "warning") {
          const at = msg.location();
          messages.push(`${type}: ${msg.text()} (${at.url}:${at.lineNumber})`);
        }
      });
      // An uncaught error shows in the console as an error too.
      page.on("pageerror", (err) => {
        messages.push(`pageerror: ${err.message}`);
      });
      await use();
      expect(messages).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
