import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import type { AdvisoryAttack, AttackMap, DependencyPin, JsonValue } from "@lich/checker";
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

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((s) => typeof s === "string");
}

function isAdvisoryAttack(value: unknown): boolean {
  if (isStringList(value)) return true;
  return (
    isRecord(value) &&
    isStringList(value["inputs"]) &&
    Array.isArray(value["entries"]) &&
    value["entries"].every((e) => isRecord(e) && Array.isArray(e["args"]))
  );
}

export function readAttacks(file: string): AttackMap {
  const next =
    'Pass a JSON object of advisory ids to either a list of attack inputs or { "inputs": [...], "entries": [{ "args": [...] }] } with --attack';
  const doc = readJson(file, "--attack", next);
  if (!isRecord(doc) || !Object.values(doc).every(isAdvisoryAttack)) {
    throw new CliError(
      `--attack file ${file} is not an object of advisory ids to string lists or { inputs, entries } objects`,
      next,
      EXIT.usage,
    );
  }
  // JSON.parse gives only plain JSON values, so `args` is taken as it is once it is a list.
  // Object.fromEntries keeps an id such as __proto__ as an own key instead of a prototype.
  return Object.fromEntries(
    Object.entries(doc).map(([id, value]): [string, AdvisoryAttack] => {
      if (isStringList(value)) return [id, [...value]];
      const attack = value as { inputs: string[]; entries: { args: JsonValue[] }[] };
      return [id, { inputs: [...attack.inputs], entries: attack.entries.map((e) => ({ args: e.args })) }];
    }),
  );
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
