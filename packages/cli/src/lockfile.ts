import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DependencyPin } from "@lich/checker";
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";

export interface LockedOld {
  version: string;
  // The lockfile's integrity value for the package itself; absent for linked or local installs.
  integrity?: string;
  pins: DependencyPin[];
}

const MARK = "node_modules/";
const NEXT_STEP = "Run `npm install`";

function fail(message: string): never {
  throw new CliError(message, NEXT_STEP, EXIT.usage);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Reads the version and integrity of the package and the pins of everything else from package-lock.json.
export function readLockfile(projectDir: string, pkg: string): LockedOld {
  const file = join(projectDir, "package-lock.json");
  if (!existsSync(file)) fail(`No package-lock.json in ${projectDir}`);

  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fail(`${file} is not valid JSON`);
  }

  const version = isRecord(doc) ? doc["lockfileVersion"] : undefined;
  const packages = isRecord(doc) ? doc["packages"] : undefined;
  if (!isRecord(packages) || typeof version !== "number" || version < 2) {
    return fail(`${file} has no "packages" map (lockfileVersion 2 or higher is needed)`);
  }

  const ownKey = `${MARK}${pkg}`;
  const own = packages[ownKey];
  if (!isRecord(own) || typeof own["version"] !== "string") {
    return fail(`${file} has no entry for ${pkg}`);
  }

  const pins: DependencyPin[] = [];
  const seen = new Set<string>();
  for (const [key, entry] of Object.entries(packages)) {
    if (key === ownKey || !key.includes(MARK) || !isRecord(entry)) continue;
    const pinVersion = entry["version"];
    const integrity = entry["integrity"];
    if (typeof pinVersion !== "string" || typeof integrity !== "string") continue;
    const name = key.slice(key.lastIndexOf(MARK) + MARK.length);
    const id = `${name}@${pinVersion}`;
    if (seen.has(id)) continue;
    seen.add(id);
    pins.push({ name, version: pinVersion, integrity });
  }

  const ownIntegrity = own["integrity"];
  return {
    version: own["version"],
    ...(typeof ownIntegrity === "string" ? { integrity: ownIntegrity } : {}),
    pins,
  };
}
