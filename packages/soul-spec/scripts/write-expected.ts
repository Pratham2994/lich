// Writes the expected spec files in test/fixtures/expected/ from the Fixture_Soul, with the
// same input as the end-to-end test. The test reads the committed files and never runs this.
//
// From the repo root, after `npx tsc -b packages/soul-spec/tsconfig.build.json`:
//   node --experimental-strip-types packages/soul-spec/scripts/write-expected.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { SoulDocument } from "../../core/dist/index.js";
import { soulToSpec } from "../dist/index.js";
import type { SpecFiles } from "../dist/index.js";

const SOUL_FILE = new URL("../test/fixtures/url-regex.soul.json", import.meta.url);
const OUT_DIR = new URL("../test/fixtures/expected/", import.meta.url);

const soul = JSON.parse(readFileSync(SOUL_FILE, "utf8")) as SoulDocument;

const output = soulToSpec({
  packageName: "url-regex",
  revivalDir: "revivals/url-regex/",
  souls: [{ fileName: "souls/url-regex.soul.json", soul }],
  deadReasons: [
    {
      kind: "advisory",
      advisories: [
        { id: "GHSA-v4rh-8p82-6h5w", aliases: ["CVE-2020-7661"], severity: "HIGH", range: ">=0", fixed: "none" },
      ],
    },
  ],
  advisoryDetails: {
    "GHSA-v4rh-8p82-6h5w": {
      summary: "Regular Expression Denial of Service in url-regex",
      cwes: ["CWE-400", "CWE-1333"],
    },
  },
  specId: "00000000-0000-4000-8000-000000000000",
});

if (output.folderName !== "revive-url-regex") throw new Error(`unexpected folder name ${output.folderName}`);

mkdirSync(OUT_DIR, { recursive: true });
for (const name of Object.keys(output.files) as (keyof SpecFiles)[]) {
  writeFileSync(new URL(name, OUT_DIR), output.files[name]);
}
