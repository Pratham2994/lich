import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    resolve: {
      conditions: ["@lich/source", "module", "node", "development|production"],
    },
  },
  test: {
    include: ["{packages,apps,actions}/*/test/**/*.test.ts"],
    // The 1,000-run property tests and the 100,000-level depth tests take 1 to 3 seconds
    // alone and went past the 5-second default when the test files ran in parallel.
    testTimeout: 30_000,
    // Builds `@lich/core` and `@lich/recorder` and runs `npm ci` in each recorder fixture, once
    // before the suite. A first run on a clean checkout downloads every fixture's packages, so the
    // limit is generous.
    globalSetup: ["packages/recorder/test/global-setup.ts"],
    hookTimeout: 600_000,
  },
});
