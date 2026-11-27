import { defineConfig, devices } from "@playwright/test";

const url = "http://localhost:4173";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  use: { baseURL: url },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run preview",
    url,
    reuseExistingServer: !process.env.CI,
  },
});
