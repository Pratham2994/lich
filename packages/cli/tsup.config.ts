import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "tsup";

// Files the bundled recorder and checker load at run time. They sit next to dist/bin.js.
const RUNTIME_FILES = [
  "../recorder/dist/register.cjs",
  "../recorder/dist/jest-setup.cjs",
  "../checker/dist/worker.cjs",
  "../checker/dist/guard.cjs",
];

export default defineConfig((options) => {
  const outDir = options.outDir ?? "dist";
  return {
    entry: { bin: "src/bin.ts" },
    format: ["esm"],
    platform: "node",
    target: "node22",
    outDir,
    clean: true,
    // Users install one package, so the internal packages and commander go into the bundle.
    noExternal: [/^@lich\//, "commander"],
    esbuildOptions(esbuild) {
      // Resolve @lich/* to their TypeScript source, so the build does not need their dist folders.
      esbuild.conditions = ["@lich/source"];
    },
    onSuccess() {
      mkdirSync(outDir, { recursive: true });
      for (const rel of RUNTIME_FILES) {
        const from = path.resolve(rel);
        if (!existsSync(from)) throw new Error(`Missing build file ${rel}. Build @lich/recorder and @lich/checker first.`);
        copyFileSync(from, path.join(outDir, path.basename(from)));
      }
      return Promise.resolve();
    },
  };
});
