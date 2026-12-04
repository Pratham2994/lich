// The Jest setup file. Jest runs each test file in its own module registry, so the `--require`
// preload never reaches the code under test; this file asks Jest's registry to hand the test
// file's code the Wrapped_Value instead (4.3). The build bundles it as CommonJS into
// `dist/jest-setup.cjs`, because Jest's registry cannot `require` an ES module. Jest loads one
// copy per test file, so each test file gets its own Id_Prefix and Process_File from `writer.ts`
// (12.3). It must not use `import.meta`, top-level await, `node:module` or
// `process.getBuiltinModule`: Jest replaces the last two with its own versions.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { processEnvironment } from "./env.js";
import { configureRecording } from "./recording.js";
import { wrapNamespace } from "./wrap.js";
import { appendEvent, configureWriter } from "./writer.js";

// The part of Jest's `jest` object this file uses. Jest passes `jest` to every module it loads
// through its registry, so the Recorder needs no Jest dependency for it.
interface JestObject {
  mock(moduleName: string, factory: () => unknown): unknown;
  requireActual(moduleName: string): unknown;
}
declare const jest: JestObject;

interface TargetCopy {
  readonly dir: string;
  readonly version: string;
}

// The Target_Copy folder is the one that holds the Target's own `package.json`. The entry can sit
// in a subfolder, and a subfolder can hold a `package.json` of its own (often only a `type`
// field), so the walk goes up from the entry until the `name` matches the Target.
function findTargetCopy(entryPath: string, target: string): TargetCopy | undefined {
  let dir = dirname(entryPath);
  for (;;) {
    const manifest = readManifest(join(dir, "package.json"));
    if (manifest !== undefined && manifest.name === target && typeof manifest.version === "string") {
      return { dir, version: manifest.version };
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readManifest(path: string): { name?: unknown; version?: unknown } | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof value === "object" && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

// ---------- sub-paths (bug 27) ----------
// Jest keys a mock by the resolved file, so a mock of `<target>/<sub>` also reaches the package's
// own `require("./<sub>")`. A sub-path is wrapped only when no file the package loads requires it,
// so a call is never credited to the wrong module; such a sub-path stays unrecorded under Jest.

const SOURCE_FILE = /\.(?:c|m)?[jt]sx?$/u;
const SKIP_DIRS = new Set(["node_modules", "coverage", "dist", "build"]);
const FILE_LIMIT = 5000;
const SIZE_LIMIT = 512 * 1024;
const SPECIFIER = /(?:require\s*\(\s*|import\s*\(\s*|from\s*|import\s+)(["'])([^"'\n]+)\1/gu;

function specifiers(file: string): string[] {
  try {
    if (statSync(file).size > SIZE_LIMIT) return [];
    return [...readFileSync(file, "utf8").matchAll(SPECIFIER)].map((m) => m[2] ?? "");
  } catch {
    return [];
  }
}

// The project's own source and test files, without dependencies, dot folders or build output.
function projectFiles(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= FILE_LIMIT) break;
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) projectFiles(full, out);
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

// The file a path inside the Target_Copy names, the way `require` finds it for a package with no
// `exports` map. JSON and native files hold no calls, and a path out of the copy is not the Target.
function fileAt(copyDir: string, p: string): string | undefined {
  for (const candidate of [p, `${p}.js`, `${p}.cjs`, join(p, "index.js"), join(p, "index.cjs")]) {
    if (!isFile(candidate)) continue;
    const inside = candidate.startsWith(`${copyDir}${sep}`) && !candidate.slice(copyDir.length).includes(`${sep}node_modules${sep}`);
    return inside && /\.c?js$/u.test(candidate) ? candidate : undefined;
  }
  return undefined;
}

function subpathOf(request: string, target: string): string | undefined {
  if (!request.startsWith(`${target}/`)) return undefined;
  const rest = request.slice(target.length + 1);
  if (/\.(?:json|node)$/iu.test(rest)) return undefined;
  if (rest.split("/").some((part) => part === "" || part === "." || part === "..")) return undefined;
  return rest;
}

// The sub-path files the app asks for, mapped to the sub-path as written, minus every file that a
// file the package loads (from its entry or from one of those sub-paths) requires itself.
function appSubpaths(projectDir: string, target: string, copyDir: string, entryPath: string): Map<string, string> {
  const wanted = new Map<string, string>();
  for (const file of projectFiles(projectDir)) {
    for (const request of specifiers(file)) {
      const subpath = subpathOf(request, target);
      if (subpath === undefined) continue;
      const found = fileAt(copyDir, join(copyDir, ...subpath.split("/")));
      if (found !== undefined && found !== entryPath && !wanted.has(found)) wanted.set(found, subpath);
    }
  }
  if (wanted.size === 0) return wanted;
  const usedInside = new Set<string>();
  const seen = new Set<string>();
  const queue = [entryPath, ...wanted.keys()];
  while (queue.length > 0) {
    const from = queue.pop();
    if (from === undefined || seen.has(from)) continue;
    seen.add(from);
    for (const request of specifiers(from)) {
      const own = subpathOf(request, target);
      const base: string | undefined = request.startsWith(".") ? resolve(dirname(from), request) : own !== undefined ? join(copyDir, ...own.split("/")) : undefined;
      const to: string | undefined = base === undefined ? undefined : fileAt(copyDir, base);
      if (to === undefined || to === from) continue;
      usedInside.add(to);
      queue.push(to);
    }
  }
  for (const file of usedInside) wanted.delete(file);
  return wanted;
}

function setUp(): void {
  const target = process.env.LICH_RECORDER_TARGET;
  const entryPath = process.env.LICH_RECORDER_TARGET_PATH;
  const soulDir = process.env.LICH_RECORDER_SOUL_DIR;
  // Outside a Recording_Run the file does nothing, as `register.cts` does.
  if (target === undefined || entryPath === undefined || soulDir === undefined) return;
  const copy = findTargetCopy(entryPath, target);
  // Without the folder the caller check cannot run, so the Target is left unwrapped. No `load`
  // event is then written, and the merge reports the Target as mocked rather than guessing.
  if (copy === undefined) return;

  configureWriter(soulDir, target);
  configureRecording({ targetCopyDir: copy.dir });

  let loadWritten = false;
  const wrapped = (file: string, subpath?: string): unknown => {
    // A throw from the Target's own code reaches the test as it would without the Recorder.
    const actual = jest.requireActual(file);
    if (!loadWritten) {
      loadWritten = true;
      try {
        appendEvent({ type: "load", env: processEnvironment(), version: copy.version, path: copy.dir, wrapped: true });
      } catch {
        // The Recorder writes nothing to standard output or standard error (12.6). With no `load`
        // event the merge treats the soul as mocked, so the failure is not hidden.
      }
    }
    return wrapNamespace(actual, [], subpath);
  };

  // An absolute path, so Jest matches it to the module that the test file's `require` resolves.
  // A `jest.mock` of the Target in the test file itself runs later and replaces this factory, so
  // the factory never runs, no `load` event is written and the merge marks the soul as mocked.
  jest.mock(entryPath, () => wrapped(entryPath));
  for (const [file, subpath] of appSubpaths(process.cwd(), target, copy.dir, entryPath)) {
    jest.mock(file, () => wrapped(file, subpath));
  }
}

try {
  setUp();
} catch {
  // A fault in the Recorder must not change the test results (16.1). The test file then gets the
  // real Target, and with no `load` event the merge reports it rather than writing a soul.
}
