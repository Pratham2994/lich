import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";

export type TemplateStatus = "created" | "unchanged" | "kept" | "overwritten";

export interface TemplateFile {
  // Relative to the Project_Dir, with "/" separators on every platform.
  path: string;
  status: TemplateStatus;
}

// Template folder under dist/templates, and the project folder it is copied to.
const TARGETS: readonly { from: string; to: string; only?: RegExp }[] = [
  { from: "agents", to: ".kiro/agents", only: /\.json$/ },
  { from: "hooks", to: ".kiro/hooks" },
  { from: "workflows", to: ".kiro/workflows" },
];

// The build copies packages/lich-power/templates next to the bundle, so this works from an npm install.
export function templatesDir(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "templates");
}

// Copies the Power templates into projectDir. Used by `init` and by `revive` when the agents are missing.
export function copyTemplates(projectDir: string, force: boolean): TemplateFile[] {
  const root = templatesDir();
  if (!existsSync(root)) {
    throw new CliError(`The Lich templates are missing from ${root}`, "Build lich-cli again with `npm run build`", EXIT.notBuilt);
  }
  const files: TemplateFile[] = [];
  for (const target of TARGETS) {
    const fromDir = path.join(root, target.from);
    const names = readdirSync(fromDir, { withFileTypes: true })
      .filter((e) => e.isFile() && (target.only === undefined || target.only.test(e.name)))
      .map((e) => e.name)
      .sort();
    const toDir = path.join(projectDir, ...target.to.split("/"));
    for (const name of names) {
      const from = path.join(fromDir, name);
      const to = path.join(toDir, name);
      let status: TemplateStatus;
      if (!existsSync(to)) {
        status = "created";
      } else if (readFileSync(from).equals(readFileSync(to))) {
        status = "unchanged";
      } else {
        status = force ? "overwritten" : "kept";
      }
      if (status === "created" || status === "overwritten") {
        mkdirSync(toDir, { recursive: true });
        copyFileSync(from, to);
      }
      files.push({ path: `${target.to}/${name}`, status });
    }
  }
  return files;
}
