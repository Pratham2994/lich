// Writes the committed JSON Schema files in `schema/` from the definitions in
// `src/schema-defs.ts` (Requirement 25). Dev only: `tsconfig.build.json` leaves it out.
//
// `#schema-defs` resolves to `src/` for the type checker and to the built `dist/` for Node,
// because Node's type stripping cannot follow the `.js` import specifiers inside `src/`.
import { mkdirSync, writeFileSync } from "node:fs";
import { SCHEMA_FILES, schemaJson } from "#schema-defs";

const outDir = new URL("../schema/", import.meta.url);
mkdirSync(outDir, { recursive: true });
for (const [file, root] of Object.entries(SCHEMA_FILES)) {
  writeFileSync(new URL(file, outDir), schemaJson(root));
}
