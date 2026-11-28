import { defineConfig } from "vitest/config";

// This file stops the inner Vitest from walking up to the repo's root config.
// The pool is left unset because the end-to-end test passes it on the command line.
export default defineConfig({
  test: {
    include: ["test/**/*.test.js"],
  },
});
