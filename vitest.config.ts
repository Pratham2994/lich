import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    resolve: {
      conditions: ["@lich/source", "module", "node", "development|production"],
    },
  },
  test: {
    include: ["{packages,apps,actions}/*/test/**/*.test.ts"],
  },
});
