// Bundles the Jest setup file with the runtime modules, `@lich/core` and `typebox` into one
// CommonJS file, because Jest's module registry cannot `require` an ES module.
import { builtinModules } from "node:module";
import { defineConfig } from "rolldown";

export default defineConfig({
  input: "dist/jest-setup.js",
  platform: "node",
  // Node core modules stay as `require` calls, so the bundle gets them from Jest's registry as
  // unbundled code would, and none of their code is copied in.
  external: [...builtinModules, /^node:/],
  output: {
    file: "dist/jest-setup.cjs",
    format: "cjs",
  },
});
