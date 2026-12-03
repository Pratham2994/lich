// The Recording_Hook's wiring into module loading: the CommonJS `_compile` patch, the ESM
// `resolve` and `load` hooks, and the `_load` watch. It runs inside each Test_Process, loaded by
// `register.cjs` through `require(esm)`. The Jest setup file does not bundle it, so it may use
// `node:module`. Importing this module installs nothing; `install` does.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { initSync, parse } from "es-module-lexer";
import { processEnvironment } from "./env.js";
import { configureRecording, writeNotProvable } from "./recording.js";
import { wrapNamespace } from "./wrap.js";
import { appendEvent, configureWriter } from "./writer.js";

export type ModuleShape = "commonjs" | "module";

export interface InstallOptions {
  readonly target: string; // the Target's package name
  readonly targetPath: string; // the resolved Target_Copy entry, or its package.json
  readonly soulDir: string;
}

// The parts of Node's CommonJS loader the patches use. They are internal, so @types/node does not
// declare them.
interface CompilingModule {
  exports: unknown;
}
type CompileFunction = (this: CompilingModule, content: string, filename: string, ...rest: unknown[]) => unknown;
interface ModuleInternals {
  prototype: { _compile: CompileFunction };
  _load: (this: unknown, ...args: unknown[]) => unknown;
  _resolveFilename: (request: string, parent: unknown, isMain: boolean) => string;
}

// What the generated ESM wrapper module reaches through `globalThis`. A second import path to
// `wrap.ts` could load another copy with its own per-thread state, so the wrapper uses the copy
// `install` already holds.
interface HookRegistry {
  wrap(key: string, namespace: object, subpath?: string): unknown;
  done(wrapperNamespace: object): void;
}

const REGISTRY = Symbol.for("lich.recorder.hooks");
// Added to the Target_Copy's URL so the `load` hook knows to generate the wrapper module.
const WRAPPER_MARK = "?lich-recorder-wrapper";

// Windows paths compare without case, and a drive letter may come in either case.
function caseKey(text: string): string {
  return process.platform === "win32" ? text.toLowerCase() : text;
}

function pathKey(path: string): string {
  return caseKey(resolve(path));
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function readManifest(path: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

// The nearest package.json decides `type`, as in Node, even one in a sub-folder of the package.
function nearestManifest(from: string): { readonly dir: string; readonly manifest: Record<string, unknown> } | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const file = join(dir, "package.json");
    if (existsSync(file)) {
      const manifest = readManifest(file);
      if (manifest !== undefined) return { dir, manifest };
    }
    if (dirname(dir) === dir) return undefined;
  }
}

// The package root is the first folder up whose package.json carries the Target's name, so a
// nested package.json that only sets `type` is not taken for the root.
function packageRoot(entryPath: string, target: string): string {
  const start = dirname(entryPath);
  for (let dir = start; ; dir = dirname(dir)) {
    if (readManifest(join(dir, "package.json"))?.name === target) return dir;
    if (dirname(dir) === dir) break;
  }
  return nearestManifest(start)?.dir ?? start;
}

function fileShape(file: string): ModuleShape {
  const ext = extname(file).toLowerCase();
  if (ext === ".mjs") return "module";
  if (ext === ".cjs") return "commonjs";
  return nearestManifest(dirname(file))?.manifest.type === "module" ? "module" : "commonjs";
}

const IMPORT_CONDITIONS = ["node", "import", "module", "default"];

// The file `exports` gives for "." under an `import`. Only needed when the entry could not be
// resolved with `require`, which is what an `import`-only `exports` map causes.
function exportsEntry(exportsField: unknown): string | undefined {
  if (typeof exportsField === "string") return exportsField;
  if (Array.isArray(exportsField)) {
    for (const item of exportsField) {
      const found = exportsEntry(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof exportsField !== "object" || exportsField === null) return undefined;
  const map = exportsField as Record<string, unknown>;
  const keys = Object.keys(map);
  if (keys.some((key) => key.startsWith("."))) return exportsEntry(map["."]);
  for (const key of keys) {
    if (IMPORT_CONDITIONS.includes(key)) {
      const found = exportsEntry(map[key]);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

// Decides whether Node runs the Target_Copy as CommonJS or ESM. `entryPath` is the file that
// `require.resolve` gave, or the package's package.json when that failed; then `exports` names
// the file an `import` gets.
export function moduleShape(entryPath: string): ModuleShape {
  if (extname(entryPath).toLowerCase() !== ".json") return fileShape(entryPath);
  const dir = dirname(entryPath);
  const manifest = readManifest(entryPath) ?? {};
  const module = typeof manifest.module === "string" ? manifest.module : undefined;
  const main = typeof manifest.main === "string" ? manifest.main : undefined;
  const entry = exportsEntry(manifest.exports) ?? module ?? main ?? "index.js";
  return fileShape(join(dir, entry));
}

// The export names of an ESM Target file, read from the source on disk with the same lexer for
// every Node version.
interface EsmExports {
  readonly names: readonly string[];
  readonly starFrom: readonly string[];
}

let lexerReady = false;

function lexExports(file: string): EsmExports {
  if (!lexerReady) {
    initSync();
    lexerReady = true;
  }
  const source = readFileSync(file, "utf8");
  const [imports, exports] = parse(source, file);
  const starFrom: string[] = [];
  for (const item of imports) {
    // `export * as ns from` gives a named export, which the lexer lists; only a bare `export *`
    // brings in names the lexer cannot see.
    const statement = source.slice(item.ss, item.se);
    if (item.n !== undefined && /^export\s*\*\s*from/u.test(statement)) starFrom.push(item.n);
  }
  return { names: [...new Set(exports.map((item) => item.n))], starFrom };
}

function wrapperSource(realUrl: string, key: string, lexed: EsmExports, subpath: string | undefined): string {
  const wrapArgs = [JSON.stringify(key), "__lich_real", ...(subpath === undefined ? [] : [JSON.stringify(subpath)])].join(", ");
  const wrapperUrl = `${realUrl}${WRAPPER_MARK}`;
  const lines = [
    `import * as __lich_real from ${JSON.stringify(realUrl)};`,
    // The wrapper's own namespace is what `require(esm)` hands out, so the `_load` watch must
    // know it as the Recorder's value.
    `import * as __lich_self from ${JSON.stringify(wrapperUrl)};`,
    `const __lich_r = globalThis[Symbol.for("lich.recorder.hooks")];`,
    `const __lich_ns = __lich_r === undefined ? __lich_real : __lich_r.wrap(${wrapArgs});`,
  ];
  const exported: string[] = [];
  lexed.names.forEach((name, index) => {
    lines.push(`const __lich_${index} = __lich_ns[${JSON.stringify(name)}];`);
    exported.push(`__lich_${index} as ${JSON.stringify(name)}`);
  });
  if (exported.length > 0) lines.push(`export { ${exported.join(", ")} };`);
  // The names from `export *` still reach the app, unwrapped, so an import of one keeps working.
  // Names exported above take precedence over these, as in any module.
  if (lexed.starFrom.length > 0) lines.push(`export * from ${JSON.stringify(realUrl)};`);
  lines.push(`if (__lich_r !== undefined) __lich_r.done(__lich_self);`);
  return `${lines.join("\n")}\n`;
}

let installed = false;

// Installs the hooks for one Target_Copy in this thread. It configures the writer and the caller
// check, so `register.cjs` needs only this call.
export function install(options: InstallOptions): void {
  if (installed || REGISTRY in globalThis) return;
  installed = true;

  const { target, soulDir } = options;
  const entryPath = realPath(resolve(options.targetPath));
  const copyDir = packageRoot(entryPath, target);
  const copyKey = pathKey(copyDir);
  const entryKey = pathKey(entryPath);
  const version = readManifest(join(copyDir, "package.json"))?.version;
  const shape = moduleShape(entryPath);

  configureWriter(soulDir, target);
  configureRecording({ targetCopyDir: copyDir });

  // `<sep>node_modules<sep><name><sep>`, with a scoped name's slash turned into the separator.
  const marker = caseKey(`${sep}node_modules${sep}${target.split("/").join(sep)}`);
  const nodeModulesPart = `${sep}node_modules${sep}`;

  // A file of the Target_Copy itself: inside its folder and not in a dependency below it.
  const inTargetCopy = (key: string): boolean =>
    key.startsWith(`${copyKey}${sep}`) && !key.slice(copyKey.length).includes(nodeModulesPart);

  // The sub-path of a request for a module inside the Target, such as "v4" for "uuid/v4" (bug 19).
  // A JSON or native addon file holds data, not calls, so it is left alone, and a path that leaves
  // the package is not the Target.
  const subpathOfRequest = (request: unknown): string | undefined => {
    if (typeof request !== "string" || !request.startsWith(`${target}/`)) return undefined;
    const rest = request.slice(target.length + 1);
    if (/\.(?:json|node)$/iu.test(rest)) return undefined;
    if (rest.split("/").some((part) => part === "" || part === "." || part === "..")) return undefined;
    return rest;
  };
  // A request from the Target's own files is the package using itself, not a call by the app.
  const fromTargetCopy = (parentFile: unknown): boolean => typeof parentFile === "string" && inTargetCopy(pathKey(parentFile));
  // CommonJS sub-path modules that an ESM `import` asked for before they ran, so `_compile` wraps them.
  const importedCjs = new Map<string, string>();

  const otherCopies = new Set<string>();
  // Counts a copy at another path once per folder (3.6). Its files are never touched.
  const noteOtherCopy = (file: string): void => {
    const key = pathKey(file);
    const at = key.lastIndexOf(`${marker}${sep}`);
    if (at < 0) return;
    const folderEnd = at + marker.length;
    if (key.slice(folderEnd).includes(nodeModulesPart)) return;
    const folderKey = key.slice(0, folderEnd);
    if (folderKey === copyKey || otherCopies.has(folderKey)) return;
    otherCopies.add(folderKey);
    try {
      appendEvent({ type: "other-copy", path: resolve(file).slice(0, folderEnd) });
    } catch {
      // Nothing may reach standard output or standard error (12.6).
    }
  };

  // One Wrapped_Value per resolved module path (3.7). A module evaluated again, as after a test
  // deletes it from `require.cache`, has new exports, so it gets a new wrapper; handing back the
  // old one would change what the app sees.
  const cache = new Map<string, { readonly original: unknown; readonly wrapped: unknown }>();
  // Every value the Recorder handed out for the Target, for the `_load` watch.
  const handed = new Set<unknown>();
  let loadWritten = false;

  const wrappedFor = (key: string, original: unknown, subpath?: string): unknown => {
    const cached = cache.get(key);
    if (cached !== undefined && cached.original === original) return cached.wrapped;
    const wrapped = wrapNamespace(original, [], subpath);
    cache.set(key, { original, wrapped });
    handed.add(wrapped);
    if (!loadWritten) {
      loadWritten = true;
      try {
        appendEvent({
          type: "load",
          env: processEnvironment(),
          version: typeof version === "string" ? version : "",
          path: copyDir,
          // False when `wrapNamespace` handed back the original, so the merge does not count calls
          // that were never recorded as proof.
          wrapped: wrapped !== original,
        });
      } catch {
        // Nothing may reach standard output or standard error (12.6).
      }
    }
    return wrapped;
  };

  const registry: HookRegistry = {
    wrap: (key, namespace, subpath) => wrappedFor(key, namespace, subpath),
    done: (wrapperNamespace) => {
      handed.add(wrapperNamespace);
      // A module that exports the name "module.exports" makes `require(esm)` return that value.
      const descriptor = Object.getOwnPropertyDescriptor(wrapperNamespace, "module.exports");
      if (descriptor !== undefined) handed.add(descriptor.value);
    },
  };
  // Not enumerable, so a test runner's check for leaked globals does not see it.
  Object.defineProperty(globalThis, REGISTRY, { value: registry, enumerable: false, configurable: false, writable: false });

  const Module = nodeModule.default as unknown as ModuleInternals;

  // CommonJS: after the Target_Copy's main file runs, its importer gets the Wrapped_Value (3.1).
  // Node builds an ESM import's namespace from the replaced `module.exports` (3.2). A `require`
  // of an ESM Target also runs through here, with the module namespace as `module.exports` (3.4).
  const originalCompile = Module.prototype._compile;
  Module.prototype._compile = function compile(this: CompilingModule, content, filename, ...rest) {
    const result = originalCompile.call(this, content, filename, ...rest);
    try {
      const key = pathKey(filename);
      if (key === entryKey) this.exports = wrappedFor(key, this.exports);
      else if (importedCjs.has(key)) this.exports = wrappedFor(key, this.exports, importedCjs.get(key));
      else if (!inTargetCopy(key)) noteOtherCopy(filename);
    } catch {
      // The module has run; a fault here leaves its exports as they are.
    }
    return result;
  };

  // Watches only. A mock library hands the code something other than the Recorder's value, which
  // makes the soul unfit as proof (15.3). The value returned is always the one Node gave.
  const originalLoad = Module._load;
  let mockWritten = false;
  const moduleCache = (Module as unknown as { _cache?: Record<string, { exports: unknown } | undefined> })._cache;

  // A `require("<target>/<subpath>")` from the app gets the Wrapped_Value of that module (bug 19).
  // The package's own files keep the real module. The value is wrapped only when it is the one
  // the module's file produced; a value from anywhere else is a mock of that module.
  const subpathValue = (subpath: string, parent: unknown, isMain: boolean, value: unknown): unknown => {
    if (handed.has(value)) return value;
    const parentFile = (parent as { filename?: unknown } | undefined)?.filename;
    if (fromTargetCopy(parentFile)) return value;
    const file = Module._resolveFilename(`${target}/${subpath}`, parent, isMain);
    const key = pathKey(file);
    if (key === entryKey || !inTargetCopy(key)) return value;
    const entry = moduleCache?.[file];
    if (entry === undefined) {
      // An ESM file loaded through `require(esm)` may have no CommonJS cache entry; that is not a mock.
      if (fileShape(file) === "module") return wrappedFor(key, value, subpath);
      if (!mockWritten) {
        mockWritten = true;
        appendEvent({
          type: "mock",
          detail: `require("${target}/${subpath}") returned a value that ${file} did not produce.`,
        });
      }
      return value;
    }
    return entry.exports === value ? wrappedFor(key, value, subpath) : value;
  };

  Module._load = function load(this: unknown, ...args: unknown[]) {
    const value = Reflect.apply(originalLoad, this, args);
    const subpath = subpathOfRequest(args[0]);
    if (subpath !== undefined) {
      try {
        return subpathValue(subpath, args[1], args[2] === true, value);
      } catch {
        // An unresolvable request cannot be the Target_Copy; the app gets what Node gave.
        return value;
      }
    }
    if (args[0] === target && !mockWritten && !handed.has(value)) {
      try {
        const file = Module._resolveFilename(target, args[1], args[2] === true);
        if (inTargetCopy(pathKey(file))) {
          mockWritten = true;
          appendEvent({
            type: "mock",
            detail: `require("${target}") returned a value that is not the Recorder's wrapper of ${copyDir}.`,
          });
        }
      } catch {
        // An unresolvable request cannot be the Target_Copy.
      }
    }
    return value;
  };

  // ESM: `registerHooks` covers both `import` and `require` of the Target (3.3, 3.4). There is no
  // `module.register` fallback; `record` refuses an ESM Target below Node 22.15.0 (3.5). A CommonJS
  // Target installs the hooks too, so an ESM `import` of one of its sub-paths is recorded.
  const registerHooks = (nodeModule as { registerHooks?: typeof nodeModule.registerHooks }).registerHooks;
  if (registerHooks === undefined && shape !== "module") return;
  if (registerHooks === undefined) {
    writeNotProvable(
      { exportPath: [] },
      "unsupported",
      `Node ${process.versions.node} has no module.registerHooks, so calls on the ESM Target are not recorded`,
    );
    return;
  }

  // Each file the app imports by sub-path, with that sub-path, for the `load` hook's wrapper.
  const subpathOfFile = new Map<string, string>();

  // Lexed once per file. `undefined` marks a file that could not be lexed, which is then loaded
  // unwrapped rather than with a wrapper that might miss a name.
  const lexedFiles = new Map<string, EsmExports | undefined>();
  const lexedFor = (file: string): EsmExports | undefined => {
    const key = pathKey(file);
    if (lexedFiles.has(key)) return lexedFiles.get(key);
    let lexed: EsmExports | undefined;
    try {
      lexed = lexExports(file);
      for (const from of lexed.starFrom) {
        writeNotProvable(
          { exportPath: [] },
          "unsupported",
          `The Target re-exports the names of "${from}" with export *, so calls on those names are not recorded`,
        );
      }
    } catch (error) {
      lexed = undefined;
      writeNotProvable(
        { exportPath: [] },
        "unsupported",
        `The Recorder could not read the export names of ${file}, so calls on the ESM Target are not recorded: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    lexedFiles.set(key, lexed);
    return lexed;
  };

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      try {
        if (!resolved.url.startsWith("file:") || resolved.url.includes(WRAPPER_MARK)) return resolved;
        const file = fileURLToPath(resolved.url);
        const key = pathKey(file);
        if (!inTargetCopy(key)) {
          noteOtherCopy(file);
          return resolved;
        }
        // Only the app's import of the Target, by its name or a sub-path, is redirected. The
        // wrapper and the Target's own files reach the real module by URL or relative path. A
        // `require` is left to the `_compile` and `_load` patches: the CommonJS loader drops the
        // URL's query and would run the wrapper under the real file's URL, where its import of the
        // real module imports itself.
        const subpath = specifier === target || key === entryKey ? undefined : subpathOfRequest(specifier);
        if (specifier !== target && subpath === undefined) return resolved;
        if (context.conditions.includes("require")) return resolved;
        const parentURL = context.parentURL;
        if (subpath !== undefined && parentURL?.startsWith("file:") && fromTargetCopy(fileURLToPath(parentURL))) return resolved;
        const format = resolved.format ?? fileShape(file);
        if (format !== "module") {
          // An ESM import of a CommonJS sub-path module: Node builds the namespace from its
          // `module.exports`, so the wrapper goes there, now if it already ran, else in `_compile`.
          if (subpath !== undefined) {
            const entry = moduleCache?.[file];
            if (entry !== undefined) entry.exports = wrappedFor(key, entry.exports, subpath);
            else importedCjs.set(key, subpath);
          }
          return resolved;
        }
        if (shape !== "module" && subpath === undefined) return resolved;
        if (lexedFor(file) === undefined) return resolved;
        if (subpath !== undefined) subpathOfFile.set(key, subpath);
        return { ...resolved, url: `${resolved.url}${WRAPPER_MARK}`, format: "module", shortCircuit: true };
      } catch {
        return resolved;
      }
    },
    load(url, context, nextLoad) {
      if (!url.endsWith(WRAPPER_MARK)) return nextLoad(url, context);
      const realUrl = url.slice(0, -WRAPPER_MARK.length);
      const file = fileURLToPath(realUrl);
      const lexed = lexedFor(file) ?? { names: [], starFrom: [] };
      return { format: "module", source: wrapperSource(realUrl, file, lexed, subpathOfFile.get(pathKey(file))), shortCircuit: true };
    },
  });
}
