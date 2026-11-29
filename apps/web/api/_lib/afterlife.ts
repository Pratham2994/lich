import {
  catalogueIndexPath,
  revivalDir,
  validateCatalogueIndex,
} from "@lich/core";
import type { RevivalLookup } from "@lich/scanner";
import { ConfigError, type Deps, type Env } from "./env.js";
import { githubGetRaw } from "./github.js";
import { repoInstallationToken } from "./github-app.js";

export class CatalogueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogueError";
  }
}

export function afterlifeRepo(env: Env): { owner: string; repo: string } {
  const parts = env.afterlifeRepo?.split("/");
  if (parts === undefined || parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ConfigError("AFTERLIFE_REPO must be owner/repo");
  }
  return { owner: parts[0], repo: parts[1] };
}

/** Reads one JSON file from the afterlife repo. A missing file gives undefined. */
export async function readCatalogueFile(
  deps: Deps,
  env: Env,
  path: string,
): Promise<unknown> {
  const { owner, repo } = afterlifeRepo(env);
  const token = await repoInstallationToken(deps, env, owner, repo);
  const filePath = path.split("/").map(encodeURIComponent).join("/");
  const text = await githubGetRaw(
    deps,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}`,
    token,
  );
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CatalogueError("The catalogue file is not valid JSON");
  }
}

/** Reads one file from the afterlife repo as text. A missing file gives undefined. */
export async function readAfterlifeText(
  deps: Deps,
  env: Env,
  path: string,
): Promise<string | undefined> {
  const { owner, repo } = afterlifeRepo(env);
  const token = await repoInstallationToken(deps, env, owner, repo);
  const filePath = path.split("/").map(encodeURIComponent).join("/");
  return githubGetRaw(
    deps,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}`,
    token,
  );
}

/** The attack file sits beside the proof report for the same version, so the path rules stay in core. */
export function attackPath(pkg: string, version: string): string {
  return `${revivalDir(pkg)}attacks/${version}.json`;
}

const NO_REVIVAL: RevivalLookup = () => ({ exists: false });

/** Never throws: any failure reading the index means no package has a revival. */
export async function revivalLookup(
  deps: Deps,
  env: Env,
): Promise<RevivalLookup> {
  try {
    const index = await readCatalogueFile(deps, env, catalogueIndexPath());
    if (index === undefined || !validateCatalogueIndex(index).valid) {
      return NO_REVIVAL;
    }
    const alive = new Map<string, string>();
    const items = (index as { items: unknown }).items;
    if (Array.isArray(items)) {
      for (const item of items as Array<Record<string, unknown>>) {
        if (
          item.alive === true &&
          typeof item.original === "string" &&
          typeof item.revival === "string"
        ) {
          alive.set(item.original, item.revival);
        }
      }
    }
    return (name) => {
      const revival = alive.get(name);
      return revival === undefined
        ? { exists: false }
        : { exists: true, name: revival };
    };
  } catch {
    return NO_REVIVAL;
  }
}
