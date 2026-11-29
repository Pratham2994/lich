import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";

const BLOCK = 512;
// Bounds a gzip bomb. Real npm tarballs unpack to far less.
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
const PACK_TIMEOUT_MS = 120_000;
// The name and version reach a shell, so only these characters are let through.
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const TOKEN = /^(sha512|sha384|sha256)-([A-Za-z0-9+/]+={0,2})$/;

function usage(message: string, next: string): CliError {
  return new CliError(message, next, EXIT.usage);
}

function fromCache(pkg: string, version: string): Buffer | undefined {
  const cache = process.env["LICH_TARBALL_CACHE"];
  if (cache === undefined || cache === "") return undefined;
  const base = pkg.slice(pkg.lastIndexOf("/") + 1);
  const file = path.join(cache, ...pkg.split("/"), "-", `${base}-${version}.tgz`);
  return existsSync(file) ? readFileSync(file) : undefined;
}

function fromNpm(pkg: string, version: string): Buffer {
  if (!NPM_NAME.test(pkg)) throw usage(`${pkg} is not a valid npm package name`, "Check the package name");
  if (!SEMVER.test(version)) {
    throw usage(`${version} is not a valid version of ${pkg}`, "Check package-lock.json, then run `npm ci`");
  }
  const dir = mkdtempSync(path.join(tmpdir(), "lich-pack-"));
  try {
    // shell: true lets npm.cmd start on Windows. The folder is quoted because it can hold spaces.
    const result = spawnSync(`npm pack ${pkg}@${version} --pack-destination "${dir}" --json`, {
      shell: true,
      encoding: "utf8",
      timeout: PACK_TIMEOUT_MS,
    });
    if (result.error !== undefined || result.status !== 0) {
      const why = result.error?.message ?? result.stderr.trim().split("\n").pop() ?? "";
      throw usage(`npm pack ${pkg}@${version} failed: ${why}`, "Check your network and npm login, then try again");
    }
    let filename: unknown;
    try {
      const parsed: unknown = JSON.parse(result.stdout);
      filename = Array.isArray(parsed) ? (parsed[0] as Record<string, unknown> | undefined)?.["filename"] : undefined;
    } catch {
      filename = undefined;
    }
    if (typeof filename !== "string") {
      throw usage(`npm pack ${pkg}@${version} gave no tarball name`, "Run again with --verbose");
    }
    return readFileSync(path.join(dir, path.basename(filename)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function integrityMatches(bytes: Buffer, integrity: string): boolean {
  for (const token of integrity.trim().split(/\s+/)) {
    const match = TOKEN.exec(token);
    if (match === null) continue;
    const [, algo, digest] = match as unknown as [string, string, string];
    if (createHash(algo).update(bytes).digest("base64") === digest) return true;
  }
  return false;
}

// Reads the old tarball from LICH_TARBALL_CACHE, or else from npm, and checks it against the lockfile.
export function fetchTarball(pkg: string, version: string, integrity: string): Promise<Buffer> {
  try {
    const bytes = fromCache(pkg, version) ?? fromNpm(pkg, version);
    if (!integrityMatches(bytes, integrity)) {
      throw usage(`Integrity of ${pkg}@${version} does not match package-lock.json`, "Run `npm ci` and try again");
    }
    return Promise.resolve(bytes);
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }
}

interface Entry {
  segments: string[];
  kind: "file" | "folder";
  data: Buffer;
  executable: boolean;
}

export interface UnpackResult {
  // Entries that are neither files nor folders, such as links, which are left out.
  skipped: number;
}

function cString(buffer: Buffer, start: number, length: number): string {
  const field = buffer.subarray(start, start + length);
  const nul = field.indexOf(0);
  return field.toString("utf8", 0, nul < 0 ? field.length : nul);
}

function octal(header: Buffer, start: number, length: number): number | undefined {
  const text = header.toString("latin1", start, start + length).replace(/\0.*$/s, "").trim();
  if (text === "") return 0;
  return /^[0-7]+$/.test(text) ? parseInt(text, 8) : undefined;
}

// Each pax record is "<length> <key>=<value>\n".
function paxPath(data: Buffer): string | undefined {
  let found: string | undefined;
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space < 0) break;
    const length = Number(data.toString("latin1", offset, space));
    if (!Number.isInteger(length) || length <= 0) break;
    const record = data.toString("utf8", space + 1, offset + length - 1);
    if (record.startsWith("path=")) found = record.slice("path=".length);
    offset += length;
  }
  return found;
}

function ustarName(header: Buffer): string {
  const name = cString(header, 0, 100);
  if (header.toString("latin1", 257, 263) !== "ustar\0") return name;
  const prefix = cString(header, 345, 155);
  return prefix === "" ? name : `${prefix}/${name}`;
}

function bad(entry: string, why: string): CliError {
  return usage(`The tarball has an unsafe entry ${JSON.stringify(entry)}: ${why}`, "Check the package on npm");
}

function safeSegments(name: string): string[] {
  if (name.includes("\\")) throw bad(name, "its path holds a backslash");
  if (name.startsWith("/")) throw bad(name, "its path is absolute");
  if (/^[A-Za-z]:/.test(name)) throw bad(name, "its path starts with a drive letter");
  const parts = name.split("/");
  if (parts.includes("..")) throw bad(name, "its path has a '..' segment");
  // npm puts everything under one top folder, usually package/.
  return parts.slice(1).filter((part) => part !== "" && part !== ".");
}

function readEntries(tgz: Buffer): { entries: Entry[]; skipped: number } {
  let tar: Buffer;
  try {
    tar = gunzipSync(tgz, { maxOutputLength: MAX_UNPACKED_BYTES });
  } catch (err) {
    throw usage(`The tarball cannot be unpacked: ${err instanceof Error ? err.message : String(err)}`, "Run `npm ci` and try again");
  }
  const entries: Entry[] = [];
  let skipped = 0;
  let longName: string | undefined;
  let pax: string | undefined;
  let offset = 0;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    if (size === undefined) throw bad(cString(header, 0, 100), "its size field cannot be read");
    const start = offset + BLOCK;
    if (start + size > tar.length) throw bad(cString(header, 0, 100), "its data runs past the end");
    const data = tar.subarray(start, start + size);
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
    const type = String.fromCharCode(header[156] ?? 0);
    if (type === "x") {
      pax = paxPath(data) ?? pax;
      continue;
    }
    if (type === "g") continue;
    if (type === "L") {
      longName = cString(data, 0, data.length);
      continue;
    }
    const name = pax ?? longName ?? ustarName(header);
    pax = undefined;
    longName = undefined;
    if (type !== "0" && type !== "\0" && type !== "5") {
      skipped += 1;
      continue;
    }
    const segments = safeSegments(name);
    if (segments.length === 0) continue;
    const mode = octal(header, 100, 8) ?? 0;
    entries.push({ segments, kind: type === "5" ? "folder" : "file", data, executable: (mode & 0o100) !== 0 });
  }
  return { entries, skipped };
}

// Every entry is read and checked before the first write, so an unsafe tarball writes nothing.
export function unpackTarball(tgz: Buffer, dest: string): UnpackResult {
  const { entries, skipped } = readEntries(tgz);
  const root = path.resolve(dest);
  const targets = entries.map((entry) => {
    const target = path.resolve(root, ...entry.segments);
    const rel = path.relative(root, target);
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw bad(entry.segments.join("/"), "it lands outside the destination");
    }
    return { entry, target };
  });
  mkdirSync(root, { recursive: true });
  for (const { entry, target } of targets) {
    if (entry.kind === "folder") {
      mkdirSync(target, { recursive: true });
      continue;
    }
    const mode = entry.executable ? 0o755 : 0o644;
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, entry.data, { mode });
    // The umask can strip bits from the mode given to writeFileSync.
    chmodSync(target, mode);
  }
  return { skipped };
}
