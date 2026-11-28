import { defineConfig } from "tsup";

export default defineConfig({
  entry: { bin: "src/bin.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  // Users install one package, so the internal packages and commander go into the bundle.
  noExternal: [/^@lich\//, "commander"],
  esbuildOptions(options) {
    // Resolve @lich/* to their TypeScript source, so the build does not need their dist folders.
    options.conditions = ["@lich/source"];
  },
});
