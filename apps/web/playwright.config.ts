import { defineConfig, devices } from "@playwright/test";

const url = "http://localhost:4173";

export default defineConfig({
  testDir: "e2e/flows",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Each flow walks several screens with WebGL scenes on a shared CI runner, which runs past the default 30 s.
  timeout: 60_000,
  // The first screen of a run loads its chunk and scene cold, which can take longer than 5 s there.
  expect: { timeout: 15_000 },
  // The films render on software WebGL, and parallel workers slow the scan past its wait.
  workers: 1,
  reporter: "list",
  use: { baseURL: url },
  projects: [
    {
      name: "chromium",
      // The Desktop size of the UI spec, larger than the device preset's 1280x720.
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        // The app then shows its still states, so no test waits on an animation.
        reducedMotion: "reduce",
        // WebGL runs on Chromium's software renderer, SwiftShader, as it does
        // on CI machines without a GPU. A real GPU driver logs its own
        // performance warnings to the console, which the console check counts.
        launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
      },
    },
  ],
  webServer: {
    // The flow tests walk the sample paths, so the build is a sample site.
    command: "npm run build && npm run preview",
    env: { VITE_SAMPLE_SITE: "1" },
    url,
    reuseExistingServer: !process.env.CI,
  },
});
