// Environment, lockfile integrity, CI source and Recorder_Info for the soul header. The Jest setup
// file bundles this module as CommonJS, so it must not use `import.meta`, top-level await,
// `node:module` or `process.getBuiltinModule`.
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { RecorderInfo, SoulEnvironment, SoulSource } from "@lich/core";

// Read at the moment the Target_Copy loads, so each Test_Process reports its own values and the
// merge can compare them (14.1, 14.3).
export function processEnvironment(): SoulEnvironment {
  const options = Intl.DateTimeFormat().resolvedOptions();
  return {
    node: process.versions.node,
    platform: process.platform,
    locale: options.locale,
    timeZone: options.timeZone,
  };
}

export type TargetIntegrity =
  | { readonly integrity: string }
  | { readonly missing: string }
  | {
      // The lockfile describes a different install than the Target_Copy holds, so its hash
      // cannot vouch for the recorded files (14.6).
      readonly versionMismatch: string;
      readonly lockfileVersion: string;
      readonly installedVersion: string;
    };

// Strongest first, as Requirement 14.4 orders them.
const ALGORITHMS = ["sha512", "sha384", "sha256", "sha1"] as const;

// `targetCopyDir` is the Target_Copy's package folder. It defaults to the top-level install,
// which is where npm puts a direct dependency; `run.ts` passes the resolved folder so a nested
// copy reads its own lockfile entry.
export function targetIntegrity(
  projectDir: string,
  target: string,
  version: string,
  targetCopyDir: string = join(projectDir, "node_modules", target),
): TargetIntegrity {
  const lockPath = join(projectDir, "package-lock.json");
  let text: string;
  try {
    text = readFileSync(lockPath, "utf8");
  } catch {
    return { missing: `No package-lock.json in ${projectDir}.` };
  }

  let lock: unknown;
  try {
    lock = JSON.parse(text);
  } catch {
    return { missing: `${lockPath} is not valid JSON.` };
  }

  const packages = isRecord(lock) ? lock.packages : undefined;
  if (!isRecord(packages)) {
    return { missing: `${lockPath} has no "packages" section (lockfileVersion 2 or later is needed).` };
  }

  // Lockfile keys are relative to the project and always use forward slashes, on Windows too.
  const key = relative(projectDir, targetCopyDir).split(sep).join("/");
  const entry = packages[key];
  if (!isRecord(entry)) {
    return { missing: `${lockPath} has no entry "${key}" for ${target}.` };
  }

  if (typeof entry.version === "string" && entry.version !== version) {
    return {
      versionMismatch: `${lockPath} entry "${key}" has version ${entry.version}, but the installed ${target} has version ${version}.`,
      lockfileVersion: entry.version,
      installedVersion: version,
    };
  }

  // A `file:`, linked or git dependency has no `integrity`, and its files cannot be tied to a
  // registry tarball, so it stays unprovable (14.5).
  if (typeof entry.integrity !== "string" || entry.integrity.trim() === "") {
    const how = entry.link === true ? " (it is a linked package)" : "";
    return { missing: `${lockPath} entry "${key}" for ${target} has no integrity field${how}.` };
  }

  const token = strongestToken(entry.integrity);
  if (token === undefined) {
    return { missing: `${lockPath} entry "${key}" for ${target} has no sha512, sha384, sha256 or sha1 hash.` };
  }
  return { integrity: token };
}

// An SRI field may list several tokens; the soul keeps exactly one (14.4). Any `?options` suffix
// is dropped, because the core validator accepts only the bare token.
function strongestToken(field: string): string | undefined {
  const tokens = field
    .trim()
    .split(/\s+/u)
    .map((token) => token.split("?")[0] ?? "");
  for (const algorithm of ALGORITHMS) {
    const found = tokens.find((token) => token.startsWith(`${algorithm}-`));
    if (found !== undefined) return found;
  }
  return undefined;
}

// The core validator requires repo, commit and runId when the kind is "ci", so a missing variable
// is left out and the validator names it, rather than being filled with a made-up value (14.7).
export function soulSource(): SoulSource {
  if (process.env.GITHUB_ACTIONS !== "true") return { kind: "local" };
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: commit, GITHUB_RUN_ID: runId } = process.env;
  return {
    kind: "ci",
    ...(repo === undefined ? {} : { repo }),
    ...(commit === undefined ? {} : { commit }),
    ...(runId === undefined ? {} : { runId }),
  };
}

// Takes the Recorder's package folder because the bundled Jest setup file cannot find its own
// location with `import.meta` (14.10).
export function recorderInfo(packageDir: string): RecorderInfo {
  const manifest: unknown = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  if (!isRecord(manifest) || typeof manifest.name !== "string" || typeof manifest.version !== "string") {
    throw new Error(`${join(packageDir, "package.json")} has no string "name" and "version".`);
  }
  return { name: manifest.name, version: manifest.version };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
