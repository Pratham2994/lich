// Writes `src/replacements.json` from the pinned `module-replacements` package (Decision 9).
// The upstream manifests total about 440 KB; the trimmed copy keeps only what the scanner reads,
// so the browser bundle stays small. Run by hand after bumping the pinned version:
//   node --experimental-strip-types packages/scanner/scripts/trim-replacements.ts
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

interface UpstreamReplacement {
  id: string;
  type: string;
  replacementModule?: string;
  engines?: { engine: string; minVersion: string }[];
}

interface UpstreamManifest {
  replacements: Record<string, UpstreamReplacement>;
  mappings: Record<string, { type: string; moduleName: string; replacements: string[] }>;
}

interface TrimmedReplacement {
  id: string;
  type: string;
  nodeMin?: string;
  replacementModule?: string;
}

const MANIFESTS = ["native", "micro-utilities", "preferred"] as const;
const TYPES = new Set(["native", "simple", "removal", "documented"]);

const require = createRequire(import.meta.url);
const pkgPath = require.resolve("module-replacements/package.json");
const { version } = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };
const pkgUrl = pathToFileURL(pkgPath);
const manifests = MANIFESTS.map(
  (name) =>
    JSON.parse(readFileSync(new URL(`manifests/${name}.json`, pkgUrl), "utf8")) as UpstreamManifest,
);

const trim = (r: UpstreamReplacement): TrimmedReplacement => {
  if (!TYPES.has(r.type)) throw new Error(`unknown replacement type "${r.type}" for ${r.id}`);
  const out: TrimmedReplacement = { id: r.id, type: r.type };
  // The Node engine matters only for native replacements: it says which Node version has the feature.
  if (r.type === "native") {
    const node = r.engines?.find((e) => e.engine === "nodejs");
    if (node) out.nodeMin = node.minVersion;
  }
  // A documented replacement's name for the reason is its module. Only 5 of 480 differ from
  // the id, so the module is kept only then, and e18e.ts falls back to the id.
  if (r.type === "documented") {
    if (!r.replacementModule) throw new Error(`documented replacement ${r.id} has no module`);
    if (r.replacementModule !== r.id) out.replacementModule = r.replacementModule;
  }
  return out;
};

const modules: Record<string, TrimmedReplacement[]> = {};
for (const manifest of manifests) {
  for (const mapping of Object.values(manifest.mappings)) {
    if (mapping.type !== "module") continue;
    const list = (modules[mapping.moduleName] ??= []);
    for (const id of mapping.replacements) {
      // Mappings may point at an id defined in another manifest, so fall back to the others.
      const r = manifest.replacements[id] ?? manifests.find((m) => m.replacements[id])?.replacements[id];
      if (!r) throw new Error(`${mapping.moduleName} points at unknown replacement ${id}`);
      if (!list.some((x) => x.id === id)) list.push(trim(r));
    }
  }
}

// Sorted keys and one module per line keep the committed file small, stable and easy to diff.
const names = Object.keys(modules).sort();
const lines = names.map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(modules[k])}`);
const text =
  `{\n  "source": "module-replacements",\n  "version": ${JSON.stringify(version)},\n` +
  `  "modules": {\n${lines.join(",\n")}\n  }\n}\n`;
writeFileSync(new URL("../src/replacements.json", import.meta.url), text);
console.log(`wrote ${names.length} modules from module-replacements ${version}`);
