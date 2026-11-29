import { copyFileSync, cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { build, defineConfig } from "tsup";

// Self-contained files the bundled recorder and checker load at run time. They sit next to dist/bin.js.
// register.cjs, worker.cjs and guard.cjs require only "./hooks.js" (built above) and "./guard.cjs".
const RUNTIME_FILES = [
  "../recorder/dist/register.cjs",
  "../recorder/dist/jest-setup.cjs",
  "../checker/dist/worker.cjs",
  "../checker/dist/guard.cjs",
];

export default defineConfig((options) => {
  const outDir = options.outDir ?? "dist";
  return {
    // hooks.js is the recorder preload that register.cjs requires. It is bundled with its imports
    // (core and es-module-lexer), so it needs no node_modules at run time.
    entry: { bin: "src/bin.ts", hooks: "../recorder/src/hooks.ts" },
    splitting: false,
    format: ["esm"],
    platform: "node",
    target: "node22",
    outDir,
    clean: true,
    // Users install one package with no dependencies, so everything goes into the bundle.
    noExternal: [/.*/],
    esbuildOptions(esbuild) {
      // Resolve @lich/* to their TypeScript source, so the build does not need their dist folders.
      esbuild.conditions = ["@lich/source"];
    },
    async onSuccess() {
      mkdirSync(outDir, { recursive: true });
      // The Worker loads core.cjs, so an npm install needs no @lich/core or TypeBox folder.
      await build({
        // Without this the nested build loads this file again and calls itself for ever.
        config: false,
        entry: { core: "../core/src/index.ts" },
        format: ["cjs"],
        outExtension: () => ({ js: ".cjs" }),
        platform: "node",
        target: "node22",
        outDir,
        clean: false,
        splitting: false,
        dts: false,
        noExternal: [/.*/],
        esbuildOptions(esbuild) {
          esbuild.conditions = ["@lich/source"];
        },
      });
      for (const rel of RUNTIME_FILES) {
        const from = path.resolve(rel);
        if (!existsSync(from)) throw new Error(`Missing build file ${rel}. Build @lich/recorder and @lich/checker first.`);
        copyFileSync(from, path.join(outDir, path.basename(from)));
      }
      // `lich-cli init` copies these into a project, so they ship inside dist.
      const templates = path.resolve("../lich-power/templates");
      if (!existsSync(templates)) throw new Error("Missing ../lich-power/templates. The Power templates must exist to build lich-cli.");
      cpSync(templates, path.join(outDir, "templates"), { recursive: true });
    },
  };
});
