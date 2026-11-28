// The Installer. It gets each tarball from the Tarball_Cache or the Registry, checks it against
// its integrity tokens, extracts it with a small tar reader of its own, and lays out the
// Work_Folder:
//
//   <Work_Folder>/node_modules/<dep>       every reached pin, extracted once, shared by both sides
//   <Work_Folder>/old/node_modules/<name>  the old tarball
//   <Work_Folder>/new/node_modules/<name>  the copy of the New_Dir
//
// Node looks a dependency up from either side through <Work_Folder>/node_modules, so both sides
// load each dependency from the same checked files. Nothing is installed with npm, so no install
// script runs, and every request runs here in the parent process.
import { createHash, randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { isValidPackageName } from "@lich/core";
import type { SoulDocument } from "@lich/core";
import { CheckError } from "./errors.js";
import type { DependencyPin, InstalledSides, OldPackage, SideFolder } from "./protocol.js";

const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const FETCH_TIMEOUT_MS = 30_000;
// Bounds a gzip bomb. The largest real npm tarballs unpack to well under this.
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
const BLOCK = 512;
const TOKEN = /^(sha1|sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/u;

type PackageJson = Readonly<Record<string, unknown>>;
type Side = "old" | "new";

interface PinnedVersion {
  readonly version: string;
  readonly tokens: readonly string[];
}

interface InstallContext {
  readonly dependencyFolder: string;
  readonly pins: ReadonlyMap<string, PinnedVersion>;
  readonly tarballCache: string | undefined;
  readonly registry: string;
  // One promise per pin name, so a pin is fetched and extracted once, even when two walks (such
  // as two prepareNewSide calls from an Extension) reach it at the same time.
  readonly installed: Map<string, Promise<PackageJson>>;
}

// prepareNewSide needs the pins and the cache of the check, and InstalledSides has no field for
// them, so they are kept here against the object that prepareSides returned.
const contexts = new WeakMap<InstalledSides, InstallContext>();

export async function prepareSides(
  pkg: OldPackage,
  newDir: string,
  souls: readonly SoulDocument[],
): Promise<InstalledSides> {
  const pins = groupPins(pkg.pins);
  const source = resolve(newDir);
  const found = await readSidePackage(source);
  // The New_Dir's own dependencies are known now, so a missing pin fails before any download.
  for (const dependency of dependencyNames(found.packageJson)) {
    if (!pins.has(dependency)) throw missingPin(dependency, found.name, "new");
  }

  // The permission model checks real paths, and the temporary folder can sit behind a link.
  const workFolder = await realpath(await mkdtemp(join(tmpdir(), "lich-check-")));
  try {
    const context: InstallContext = {
      dependencyFolder: join(workFolder, "node_modules"),
      pins,
      tarballCache: pkg.tarballCache,
      registry: pkg.registry ?? DEFAULT_REGISTRY,
      installed: new Map(),
    };
    await mkdir(context.dependencyFolder);

    const oldFolder = join(workFolder, "old");
    const oldPackageFolder = under(join(oldFolder, "node_modules"), pkg.name);
    const oldTokens = [...new Set(souls.map((soul) => soul.integrity))];
    const oldBytes = await getCheckedTarball(context, pkg.name, pkg.version, oldTokens);
    await extract(oldBytes, oldPackageFolder, pkg.name, pkg.version);
    // A tarball with no readable package.json still loads through index.js, with no dependencies.
    const oldJson = (await readJsonObject(join(oldPackageFolder, "package.json"))) ?? {};
    await installTree(context, "old", pkg.name, oldJson);

    const newFolder = join(workFolder, "new");
    await copyFolder(source, under(join(newFolder, "node_modules"), found.name));
    await installTree(context, "new", found.name, found.packageJson);

    const sides: InstalledSides = {
      workFolder,
      dependencyFolder: context.dependencyFolder,
      old: { folder: oldFolder, name: pkg.name, version: pkg.version, packageJson: oldJson },
      new: { folder: newFolder, name: found.name, version: found.version, packageJson: found.packageJson },
    };
    contexts.set(sides, context);
    return sides;
  } catch (error) {
    // The caller never learns the path of a Work_Folder that failed half way, so it goes here.
    await rm(workFolder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
}

// Copies another folder, such as a mutant, into a fresh side folder of the same Work_Folder, with
// the same checks as the New_Dir. Its dependencies come from the same pins and shared folder.
export async function prepareNewSide(sides: InstalledSides, dir: string): Promise<SideFolder> {
  const context = contexts.get(sides);
  if (context === undefined) {
    throw new Error("prepareNewSide needs the InstalledSides object that prepareSides returned");
  }
  const source = resolve(dir);
  const found = await readSidePackage(source);
  const folder = await mkdtemp(join(sides.workFolder, "new-"));
  await copyFolder(source, under(join(folder, "node_modules"), found.name));
  await installTree(context, "new", found.name, found.packageJson);
  return { folder, name: found.name, version: found.version, packageJson: found.packageJson };
}

// ---------------------------------------------------------------------------------------------
// Pins and the dependency walk

function groupPins(pins: readonly DependencyPin[]): Map<string, PinnedVersion> {
  const grouped = new Map<string, { version: string; tokens: string[] }>();
  for (const pin of pins) {
    const known = grouped.get(pin.name);
    if (known === undefined) {
      grouped.set(pin.name, { version: pin.version, tokens: [pin.integrity] });
    } else if (known.version !== pin.version) {
      throw new CheckError(
        "pin-conflict",
        `the pins hold two versions of ${pin.name}: ${known.version} and ${pin.version}`,
      );
    } else if (!known.tokens.includes(pin.integrity)) {
      known.tokens.push(pin.integrity);
    }
  }
  return grouped;
}

function missingPin(dependency: string, neededBy: string, side: Side): CheckError {
  return new CheckError(
    "missing-pin",
    `${dependency} has no pin, and ${neededBy} on the ${side} side depends on it`,
  );
}

function dependencyNames(packageJson: PackageJson): string[] {
  const dependencies = packageJson["dependencies"];
  if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies)) return [];
  return Object.keys(dependencies);
}

// Follows `dependencies` from one side's package through every extracted dependency, so the whole
// tree is covered. Each walk keeps its own seen set, and the shared promises keep the work single.
async function installTree(
  context: InstallContext,
  side: Side,
  rootName: string,
  rootJson: PackageJson,
): Promise<void> {
  const seen = new Set<string>();
  const queue = [{ name: rootName, packageJson: rootJson }];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const dependency of dependencyNames(next.packageJson)) {
      if (seen.has(dependency)) continue;
      seen.add(dependency);
      const packageJson = await installPin(context, dependency, next.name, side);
      queue.push({ name: dependency, packageJson });
    }
  }
}

async function installPin(
  context: InstallContext,
  name: string,
  neededBy: string,
  side: Side,
): Promise<PackageJson> {
  const pin = context.pins.get(name);
  if (pin === undefined) throw missingPin(name, neededBy, side);
  let installed = context.installed.get(name);
  if (installed === undefined) {
    installed = (async () => {
      const folder = under(context.dependencyFolder, name);
      const bytes = await getCheckedTarball(context, name, pin.version, pin.tokens);
      await extract(bytes, folder, name, pin.version);
      return (await readJsonObject(join(folder, "package.json"))) ?? {};
    })();
    context.installed.set(name, installed);
  }
  return installed;
}

// ---------------------------------------------------------------------------------------------
// Getting and checking a tarball

// The Tarball_Cache copies the registry's URL path, <name>/-/<base>-<version>.tgz, where <base> is
// the name without its scope.
function tarballSegments(name: string, version: string): string[] {
  const base = name.slice(name.lastIndexOf("/") + 1);
  return [...name.split("/"), "-", `${base}-${version}.tgz`];
}

async function getCheckedTarball(
  context: InstallContext,
  name: string,
  version: string,
  tokens: readonly string[],
): Promise<Buffer> {
  const segments = tarballSegments(name, version);
  const cacheFile = context.tarballCache === undefined ? undefined : join(context.tarballCache, ...segments);
  if (cacheFile !== undefined) {
    const cached = await readFile(cacheFile).catch(() => undefined);
    if (cached !== undefined) {
      checkIntegrity(cached, name, version, tokens);
      return cached;
    }
  }
  const url = `${context.registry.replace(/\/+$/u, "")}/${segments.join("/")}`;
  const cacheNote = cacheFile === undefined ? "no Tarball_Cache was given" : "it is not in the Tarball_Cache";
  const bytes = await download(url, name, version, cacheNote);
  checkIntegrity(bytes, name, version, tokens);
  if (cacheFile !== undefined) await storeInCache(cacheFile, bytes);
  return bytes;
}

async function download(url: string, name: string, version: string, cacheNote: string): Promise<Buffer> {
  let reason: string;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    // Frees the connection, since the body is never read.
    await response.body?.cancel().catch(() => undefined);
    reason = `the Registry answered HTTP ${response.status}`;
  } catch (error) {
    reason = `the Registry request failed: ${describe(error)}`;
  }
  throw new CheckError("fetch-failed", `cannot get the tarball of ${name}@${version}: ${cacheNote}, and ${reason}`);
}

// Best effort: the proof never depends on the cache, so a cache folder that cannot be written
// must not fail a check. The temporary file and the rename keep a half-written tarball out.
async function storeInCache(file: string, bytes: Buffer): Promise<void> {
  const temporary = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, file);
  } catch {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function checkIntegrity(bytes: Buffer, name: string, version: string, tokens: readonly string[]): void {
  // Without a token the bytes would go unchecked, so that is refused rather than passed.
  if (tokens.length === 0) {
    throw new CheckError("bad-input", `there is no integrity token for ${name}@${version}`);
  }
  for (const token of tokens) {
    const match = TOKEN.exec(token);
    if (match === null) {
      throw new CheckError(
        "bad-input",
        `the integrity token for ${name}@${version} is not one sha1, sha256, sha384 or sha512 token`,
      );
    }
    const algorithm = match[1] as string;
    const digest = match[2] as string;
    if (createHash(algorithm).update(bytes).digest("base64") !== digest) {
      throw new CheckError(
        "integrity-mismatch",
        `the tarball of ${name}@${version} does not match its ${algorithm} integrity token`,
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The tar reader. It reads every entry and checks it before anything is written, so an unsafe
// tarball writes nothing. A tar library would skip a bad entry and extract the rest.

interface TarEntry {
  readonly segments: readonly string[]; // the path below the dropped top folder
  readonly kind: "file" | "folder";
  readonly data: Buffer;
}

const TYPE_NAMES: Readonly<Record<string, string>> = {
  "1": "a hard link",
  "2": "a symbolic link",
  "3": "a character device",
  "4": "a block device",
  "6": "a FIFO",
  "7": "a contiguous file",
  K: "a GNU long link name",
};

async function extract(bytes: Buffer, root: string, name: string, version: string): Promise<void> {
  const entries = readTarball(bytes, name, version);
  await mkdir(root, { recursive: true });
  for (const entry of entries) {
    const target = join(root, ...entry.segments);
    if (entry.kind === "folder") {
      await mkdir(target, { recursive: true });
    } else {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, entry.data);
    }
  }
}

function readTarball(bytes: Buffer, name: string, version: string): TarEntry[] {
  const unsafe = (entry: string, why: string): CheckError =>
    new CheckError(
      "unsafe-tarball",
      `the tarball of ${name}@${version} has an unsafe entry ${JSON.stringify(entry)}: ${why}`,
    );

  let tar: Buffer;
  try {
    tar = gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED_BYTES });
  } catch (error) {
    throw new CheckError("unsafe-tarball", `the tarball of ${name}@${version} cannot be unpacked: ${describe(error)}`);
  }

  const entries: TarEntry[] = [];
  let paxPath: string | undefined;
  let paxSize: number | undefined;
  let longName: string | undefined;
  let offset = 0;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const headerName = cString(header, 0, 100);
    const recordedSum = octal(header, 148, 8);
    if (recordedSum === undefined || !checksumMatches(header, recordedSum)) {
      throw unsafe(headerName, "its header checksum is wrong");
    }
    const headerSize = octal(header, 124, 12);
    if (headerSize === undefined) throw unsafe(headerName, "its size field cannot be read");

    const type = String.fromCharCode(header[156] ?? 0);
    const meta = type === "x" || type === "g" || type === "L";
    // A pax size applies to the entry after the pax header, never to another header.
    const size = meta ? headerSize : (paxSize ?? headerSize);
    const start = offset + BLOCK;
    const end = start + size;
    if (end > tar.length) throw unsafe(headerName, "its data runs past the end of the archive");
    const data = tar.subarray(start, end);
    offset = start + Math.ceil(size / BLOCK) * BLOCK;

    if (type === "x") {
      const records = parsePax(data);
      if (records === undefined) throw unsafe(headerName, "its pax header cannot be read");
      const path = records.get("path");
      if (path !== undefined) paxPath = path;
      const sizeText = records.get("size");
      if (sizeText !== undefined) {
        if (!/^[0-9]+$/u.test(sizeText)) throw unsafe(headerName, "its pax size cannot be read");
        paxSize = Number(sizeText);
      }
      continue;
    }
    if (type === "g") continue;
    if (type === "L") {
      longName = cString(data, 0, data.length);
      continue;
    }

    const path = paxPath ?? longName ?? ustarPath(header);
    paxPath = undefined;
    paxSize = undefined;
    longName = undefined;
    if (type !== "0" && type !== "\0" && type !== "5") {
      const what = TYPE_NAMES[type] ?? `an entry of type ${JSON.stringify(type)}`;
      throw unsafe(path, `it is ${what}, which the Installer never extracts`);
    }
    const segments = safeSegments(path, unsafe);
    // The top folder itself, such as `package/`, has nothing left once its segment is dropped.
    if (segments.length === 0) continue;
    entries.push({ segments, kind: type === "5" ? "folder" : "file", data });
  }

  // A file whose path another entry uses as a folder would fail half way through the writes.
  const files = new Set<string>();
  const folders = new Set<string>();
  for (const entry of entries) {
    (entry.kind === "file" ? files : folders).add(entry.segments.join("/"));
    for (let length = 1; length < entry.segments.length; length += 1) {
      folders.add(entry.segments.slice(0, length).join("/"));
    }
  }
  for (const file of files) {
    if (folders.has(file)) throw unsafe(file, "a file and a folder share this path");
  }

  // Two spellings of one path differ only in letter case. A case-insensitive file system, such as
  // the default on Windows and macOS, would write both entries to one place, so the result would
  // depend on the machine. A folder that a path implies counts too (`Lib/a.js` and `lib/b.js`).
  const spellings = new Map<string, string>();
  for (const path of [...files, ...folders]) {
    const key = path.toLowerCase();
    const first = spellings.get(key);
    if (first === undefined) {
      spellings.set(key, path);
    } else if (first !== path) {
      throw unsafe(path, `its path differs only in letter case from ${JSON.stringify(first)}`);
    }
  }
  return entries;
}

// Drops the first segment, because npm tarballs put everything under one top folder. Both `/` and
// `\` count as separators, so a path made on Windows cannot hide a `..` segment.
function safeSegments(path: string, unsafe: (entry: string, why: string) => CheckError): string[] {
  if (path.includes("\0")) throw unsafe(path, "its path holds a NUL character");
  if (/^[\\/]/u.test(path)) throw unsafe(path, "its path is absolute");
  if (/^[A-Za-z]:/u.test(path)) throw unsafe(path, "its path starts with a drive letter");
  const parts = path.split(/[\\/]/u);
  if (parts.includes("..")) throw unsafe(path, "its path has a '..' segment");
  const segments = parts.slice(1).filter((part) => part !== "" && part !== ".");
  if (segments[0] !== undefined && /^[A-Za-z]:/u.test(segments[0])) {
    throw unsafe(path, "its path starts with a drive letter");
  }
  return segments;
}

// Only the POSIX ustar magic has a prefix field. The old GNU format keeps other data there.
function ustarPath(header: Buffer): string {
  const name = cString(header, 0, 100);
  if (header.toString("latin1", 257, 263) !== "ustar\0") return name;
  const prefix = cString(header, 345, 155);
  return prefix === "" ? name : `${prefix}/${name}`;
}

function cString(buffer: Buffer, start: number, length: number): string {
  const field = buffer.subarray(start, start + length);
  const nul = field.indexOf(0);
  return field.toString("utf8", 0, nul < 0 ? field.length : nul);
}

// An octal number field, padded with spaces or NULs. Undefined when it holds anything else, such
// as the base-256 form, which only sizes past 8 GB need.
function octal(header: Buffer, start: number, length: number): number | undefined {
  const text = header.toString("latin1", start, start + length).replace(/\0.*$/su, "").trim();
  if (text === "") return 0;
  return /^[0-7]+$/u.test(text) ? parseInt(text, 8) : undefined;
}

// The sum of the header bytes with the checksum field read as spaces. Some old writers summed
// signed bytes, so either sum is accepted.
function checksumMatches(header: Buffer, recorded: number): boolean {
  let unsigned = 0;
  let signed = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    const byte = index >= 148 && index < 156 ? 0x20 : (header[index] ?? 0);
    unsigned += byte;
    signed += byte > 127 ? byte - 256 : byte;
  }
  return recorded === unsigned || recorded === signed;
}

// Pax records have the form "<length> <key>=<value>\n", where the length counts the whole record.
function parsePax(data: Buffer): Map<string, string> | undefined {
  const records = new Map<string, string>();
  let at = 0;
  while (at < data.length && data[at] !== 0) {
    const space = data.indexOf(0x20, at);
    if (space < 0) return undefined;
    const lengthText = data.toString("latin1", at, space);
    if (!/^[0-9]+$/u.test(lengthText)) return undefined;
    const end = at + Number(lengthText);
    if (end <= space + 1 || end > data.length || data[end - 1] !== 0x0a) return undefined;
    const record = data.toString("utf8", space + 1, end - 1);
    const equals = record.indexOf("=");
    if (equals < 0) return undefined;
    records.set(record.slice(0, equals), record.slice(equals + 1));
    at = end;
  }
  return records;
}

// ---------------------------------------------------------------------------------------------
// Side folders

async function readSidePackage(
  dir: string,
): Promise<{ name: string; version: string; packageJson: PackageJson }> {
  const packageJson = await readJsonObject(join(dir, "package.json"));
  const name = packageJson?.["name"];
  const version = packageJson?.["version"];
  if (packageJson === undefined || typeof name !== "string" || !isValidPackageName(name) || typeof version !== "string") {
    throw new CheckError("bad-new-dir", `${dir} has no package.json with a valid name and a string version`);
  }
  return { name, version, packageJson };
}

// Links are copied as the files they point to, so the side folder holds only plain files inside
// the Side_Process's read list. The folder's own node_modules is left out, so only pinned
// dependencies load.
async function copyFolder(source: string, target: string): Promise<void> {
  const skipped = join(source, "node_modules");
  try {
    await cp(source, target, { recursive: true, dereference: true, filter: (from) => from !== skipped });
  } catch (error) {
    throw new CheckError("bad-new-dir", `cannot copy ${source}: ${describe(error)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

// Scoped names hold a `/`, which becomes a nested folder on every OS.
function under(base: string, name: string): string {
  return join(base, ...name.split("/"));
}

async function readJsonObject(path: string): Promise<PackageJson | undefined> {
  try {
    const value: unknown = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/u, ""));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    return value as PackageJson;
  } catch {
    return undefined;
  }
}

// The first line of an error, with the cause that fetch hides behind "fetch failed".
function describe(error: unknown): string {
  let text = error instanceof Error ? error.message : String(error);
  if (error instanceof Error && error.cause instanceof Error) text += ` (${error.cause.message})`;
  return text.split(/\r?\n/u)[0] ?? "";
}
