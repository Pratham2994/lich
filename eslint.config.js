// @ts-check
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const nodeGlobals = {
  console: "readonly",
  process: "readonly",
  URL: "readonly",
};

export default defineConfig([
  globalIgnores([
    "**/dist/",
    "**/coverage/",
    "**/*.tsbuildinfo",
    "**/test-results/",
    "**/playwright-report/",
    "**/blob-report/",
    "**/playwright/.cache/",
    "**/.vercel/",
    "fixtures/capture/",
    "fixtures/recorder/",
    "fixtures/checker/",
    // These scripts import built output, so a clean checkout cannot type-check them.
    "packages/soul-spec/scripts/",
  ]),
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: "./apps/web/tsconfig.src.json",
      },
    },
  },
  {
    // The scanner also runs in the browser and the Power, so its source must not depend on Node built-ins.
    files: ["packages/scanner/src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "^node:", message: "The scanner source must run outside Node." }] },
      ],
    },
  },
  {
    // soulToSpec reads no file and has no side effects, so its source must not depend on Node built-ins.
    files: ["packages/soul-spec/src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^node:", message: "The soul-spec source must not depend on Node built-ins." },
          ],
        },
      ],
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: nodeGlobals },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { __dirname: "readonly", __filename: "readonly" },
    },
  },
  {
    files: ["**/*.cts"],
    rules: {
      "@typescript-eslint/no-require-imports": ["error", { allowAsImport: true }],
    },
  },
]);
