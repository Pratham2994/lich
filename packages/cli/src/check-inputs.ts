import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import type { AttackMap, DependencyPin } from "@lich/checker";
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";

const VERSION_TIMEOUT_MS = 10_000;
const run = promisify(execFile);

function readJson(file: string, flag: string, next: string): unknown {
  if (!existsSync(file)) {
    throw new CliError(`${flag} file ${file} does not exist`, next, EXIT.usage);
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new CliError(
      `${flag} file ${file} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      next,
      EXIT.usage,
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readPins(file: string): DependencyPin[] {
  const next = "Pass a JSON list of { name, version, integrity } with --pins";
  const doc = readJson(file, "--pins", next);
  const ok =
    Array.isArray(doc) &&
    doc.every(
      (p) =>
        isRecord(p) &&
        typeof p["name"] === "string" &&
        typeof p["version"] === "string" &&
        typeof p["integrity"] === "string",
    );
  if (!ok) {
    throw new CliError(`--pins file ${file} is not a list of { name, version, integrity }`, next, EXIT.usage);
  }
  return (doc as Record<string, string>[]).map((p) => ({
    name: p["name"] as string,
    version: p["version"] as string,
    integrity: p["integrity"] as string,
  }));
}

export function readAttacks(file: string): AttackMap {
  const next = "Pass a JSON object of advisory ids to lists of attack inputs with --attack";
  const doc = readJson(file, "--attack", next);
  const ok =
    isRecord(doc) && Object.values(doc).every((v) => Array.isArray(v) && v.every((s) => typeof s === "string"));
  if (!ok) {
    throw new CliError(`--attack file ${file} is not an object of advisory ids to string lists`, next, EXIT.usage);
  }
  return doc as AttackMap;
}

export async function nextNodePath(path: string): Promise<string> {
  const next = "Pass the path of a Node binary of another major version with --next-node";
  let stdout: string;
  try {
    ({ stdout } = await run(path, ["--version"], { timeout: VERSION_TIMEOUT_MS }));
  } catch (err) {
    throw new CliError(
      `--next-node ${path} did not run: ${err instanceof Error ? err.message : "unknown error"}`,
      next,
      EXIT.usage,
    );
  }
  const match = /^v(\d+)\.\d+\.\d+$/.exec(stdout.trim());
  if (match === null) {
    throw new CliError(`--next-node ${path} printed "${stdout.trim()}", not a version like v24.0.0`, next, EXIT.usage);
  }
  const currentMajor = process.versions.node.split(".")[0];
  if (match[1] === currentMajor) {
    throw new CliError(`--next-node ${path} is Node ${match[1]}, the same major version as this Node`, next, EXIT.usage);
  }
  return path;
}
