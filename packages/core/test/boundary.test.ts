// Checks the package boundary of @lich/core (Requirements 1.1 to 1.5, 12.1, 27.10).
// This file must not import `src` statically: the first test snapshots global state,
// then imports `../src/index.js` for the first time.
import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const coreDir = fileURLToPath(new URL("..", import.meta.url));
const srcDir = join(coreDir, "src");
const entry = join(srcDir, "index.ts");

const FORBIDDEN = new Set(["fs", "net", "http", "https", "child_process", "worker_threads"]);
// Node resolves `exports` with these conditions for an ESM import.
const CONDITIONS = new Set(["import", "node", "default"]);
const BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));

interface Edge {
  specifier: string;
  // Imported binding names, or "*" for a namespace, default or side-effect import.
  names: string[];
}

interface BuiltinUse {
  file: string;
  module: string;
  names: string[];
}

const parse = (file: string): ts.SourceFile =>
  ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

const show = (file: string): string => relative(coreDir, file).split(sep).join("/");

// Every import and re-export that survives compilation. `import type` and
// `export type` are erased; with verbatimModuleSyntax, any other import stays.
const staticEdges = (source: ts.SourceFile): Edge[] => {
  const edges: Edge[] = [];
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) continue;
      const names: string[] = [];
      if (clause === undefined || clause.name !== undefined) names.push("*");
      const bindings = clause?.namedBindings;
      if (bindings !== undefined) {
        if (ts.isNamespaceImport(bindings)) names.push("*");
        else for (const el of bindings.elements) names.push((el.propertyName ?? el.name).text);
      }
      edges.push({ specifier: node.moduleSpecifier.text, names });
    } else if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const clause = node.exportClause;
      const names =
        clause !== undefined && ts.isNamedExports(clause)
          ? clause.elements.map((el) => (el.propertyName ?? el.name).text)
          : ["*"];
      edges.push({ specifier: node.moduleSpecifier.text, names });
    }
  }
  // A literal require() in a dependency file is followed too.
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require" &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0]!)
    ) {
      edges.push({ specifier: node.arguments[0].text, names: ["*"] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edges;
};

const resolveExports = (target: unknown, subpath: string): string | undefined => {
  if (typeof target === "string") return target;
  if (Array.isArray(target)) {
    for (const item of target) {
      const found = resolveExports(item, subpath);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (target === null || typeof target !== "object") return undefined;
  const map = target as Record<string, unknown>;
  const keys = Object.keys(map);
  if (keys.some((key) => key.startsWith("."))) {
    if (subpath in map) return resolveExports(map[subpath], subpath);
    for (const key of keys) {
      const star = key.indexOf("*");
      if (star === -1) continue;
      const before = key.slice(0, star);
      const after = key.slice(star + 1);
      if (subpath.startsWith(before) && subpath.endsWith(after) && subpath.length >= key.length - 1) {
        const middle = subpath.slice(before.length, subpath.length - after.length);
        const found = resolveExports(map[key], subpath);
        return found?.replaceAll("*", middle);
      }
    }
    return undefined;
  }
  for (const key of keys) {
    if (CONDITIONS.has(key)) {
      const found = resolveExports(map[key], subpath);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const resolveBare = (specifier: string, fromFile: string): string => {
  const parts = specifier.split("/");
  const nameLength = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, nameLength).join("/");
  const rest = parts.slice(nameLength).join("/");
  const subpath = rest === "" ? "." : `./${rest}`;
  let dir = dirname(fromFile);
  for (;;) {
    const pkgDir = join(dir, "node_modules", name);
    const pkgFile = join(pkgDir, "package.json");
    if (existsSync(pkgFile)) {
      const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as {
        exports?: unknown;
        main?: string;
      };
      let target: string | undefined;
      if (pkg.exports !== undefined) {
        const exportsMap =
          typeof pkg.exports === "string" ||
          Array.isArray(pkg.exports) ||
          !Object.keys(pkg.exports as object).some((key) => key.startsWith("."))
            ? { ".": pkg.exports }
            : pkg.exports;
        target = resolveExports(exportsMap, subpath);
      } else {
        target = subpath === "." ? (pkg.main ?? "index.js") : subpath;
      }
      if (target === undefined) throw new Error(`${specifier} is not exported (from ${fromFile})`);
      return resolve(pkgDir, target);
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Cannot find package ${name} (from ${fromFile})`);
    dir = parent;
  }
};

const resolveSpecifier = (specifier: string, fromFile: string): string => {
  if (specifier.startsWith(".")) {
    const target = resolve(dirname(fromFile), specifier);
    // Source files under src import "./x.js", which TypeScript maps to "./x.ts".
    if (fromFile.startsWith(srcDir + sep) && target.endsWith(".js")) {
      const tsFile = `${target.slice(0, -3)}.ts`;
      if (existsSync(tsFile)) return tsFile;
    }
    return target;
  }
  return resolveBare(specifier, fromFile);
};

const builtinName = (specifier: string): string | undefined => {
  if (specifier.startsWith("node:")) return specifier.slice(5).split("/")[0];
  const base = specifier.split("/")[0]!;
  return BUILTINS.has(base) ? base : undefined;
};

// Iterative walk, so a deep import graph cannot overflow the stack.
const walk = (): { files: string[]; builtins: BuiltinUse[] } => {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  const builtins: BuiltinUse[] = [];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (!existsSync(file)) throw new Error(`Missing file ${file}`);
    for (const edge of staticEdges(parse(file))) {
      const module = builtinName(edge.specifier);
      if (module !== undefined) {
        builtins.push({ file: show(file), module, names: edge.names });
        continue;
      }
      const next = resolveSpecifier(edge.specifier, file);
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return { files: [...seen].map(show).sort(), builtins };
};

const srcFiles = (): string[] =>
  ts.sys
    .readDirectory(srcDir, [".ts"])
    .map((file) => resolve(file))
    .sort();

describe("importing the Public_API", () => {
  // Runs first: nothing in this file has loaded src before this point.
  test("leaves globalThis, Object.prototype and process.env unchanged", async () => {
    const globalKeys = Reflect.ownKeys(globalThis);
    const protoNames = Object.getOwnPropertyNames(Object.prototype);
    const envNames = Object.getOwnPropertyNames(process.env);
    const envValues = { ...process.env };

    const core = (await import("../src/index.js")) as Record<string, unknown>;
    expect(Object.keys(core).length).toBeGreaterThan(0);

    expect(Reflect.ownKeys(globalThis)).toEqual(globalKeys);
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(protoNames);
    expect(Object.getOwnPropertyNames(process.env)).toEqual(envNames);
    expect({ ...process.env }).toEqual(envValues);
  });
});

describe("the static import graph from src/index.ts", () => {
  const { files, builtins } = walk();

  test("reaches the src files and the installed typebox files", () => {
    expect(files).toContain("src/index.ts");
    expect(files).toContain("src/checksum.ts");
    expect(files).toContain("src/tagged.ts");
    expect(files.some((file) => file.includes("node_modules/typebox/"))).toBe(true);
  });

  test("imports no file system, network, process or thread module", () => {
    const bad = builtins.filter((use) => FORBIDDEN.has(use.module));
    expect(bad).toEqual([]);
  });

  test("imports no Node built-in module, from src or from typebox (D7)", () => {
    expect(builtins).toEqual([]);
  });
});

describe("the src files", () => {
  // 27.16, Requirements 1.13 and 1.14: every module under src runs in a browser.
  test("import no node:* module and name no Buffer or process global", () => {
    const found: string[] = [];
    const globalNames = new Set(["Buffer", "process"]);
    const globalObjects = new Set(["globalThis", "global", "window", "self"]);
    for (const file of srcFiles()) {
      const source = parse(file);
      const at = (node: ts.Node, what: string): void => {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        found.push(`${show(file)}:${String(line)}: ${what}`);
      };
      const visit = (node: ts.Node): void => {
        // Type-only imports count too: a browser build should not depend on Node's types.
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
          const module = builtinName(node.moduleSpecifier.text);
          if (module !== undefined) at(node, `imports ${node.moduleSpecifier.text}`);
        }
        if (ts.isIdentifier(node) && globalNames.has(node.text)) {
          const parent = node.parent;
          // `x.Buffer` and `{ Buffer: 1 }` name a property, not the global, unless `x` is the global object.
          const isMemberName =
            (ts.isPropertyAccessExpression(parent) && parent.name === node &&
              !(ts.isIdentifier(parent.expression) && globalObjects.has(parent.expression.text))) ||
            (ts.isPropertyAssignment(parent) && parent.name === node) ||
            (ts.isPropertySignature(parent) && parent.name === node);
          if (!isMemberName) at(node, `names the ${node.text} global`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(found).toEqual([]);
  });

  test("hold no eval, new Function, dynamic import or typebox/compile", () => {
    const found: string[] = [];
    for (const file of srcFiles()) {
      const text = readFileSync(file, "utf8");
      if (text.includes("typebox/compile")) found.push(`${show(file)}: typebox/compile`);
      const source = parse(file);
      const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node) && node.text === "eval") {
          found.push(`${show(file)}: eval`);
        }
        if (
          (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "Function"
        ) {
          found.push(`${show(file)}: Function constructor`);
        }
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          found.push(`${show(file)}: dynamic import`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(srcFiles().length).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });
});

describe("packages/core/package.json", () => {
  const pkg = JSON.parse(readFileSync(join(coreDir, "package.json"), "utf8")) as Record<
    string,
    Record<string, string> | undefined
  >;

  test("has typebox as its only runtime dependency", () => {
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(["typebox"]);
    expect(Object.keys(pkg.peerDependencies ?? {})).toEqual([]);
    expect(Object.keys(pkg.optionalDependencies ?? {})).toEqual([]);
  });

  test("has no @lich/ dependency", () => {
    const fields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
    const names = fields.flatMap((field) => Object.keys(pkg[field] ?? {}));
    expect(names.filter((name) => name.startsWith("@lich/"))).toEqual([]);
  });
});
