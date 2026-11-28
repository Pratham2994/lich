import semver from "semver";
import type { PackageState } from "./state.js";

export interface InstalledPair {
  name: string;
  version: string;
}

export type ParsedPackage = Pick<PackageState, "name" | "versions" | "direct" | "path">;

export interface ParsedLockfile {
  lockfileVersion: string;
  installed: InstalledPair[];
  packages: Map<string, ParsedPackage>;
}

// Both lockfile shapes reduce to this graph, so direct flags and paths are computed one way.
interface Graph {
  nodes: InstalledPair[];
  edges: number[][];
  roots: number[];
}

type Json = Record<string, unknown>;

const ROOT_DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

// devDependencies of a non-root package are never installed, so they are not edges.
const CHILD_DEP_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"] as const;

export function parseLockfile(text: string, packageJsonText?: string): ParsedLockfile {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("lockfile is not valid JSON");
  }
  if (!isObject(doc)) throw new Error("lockfile is not valid JSON");
  const version = doc.lockfileVersion;
  const rootDeps = packageJsonText === undefined ? undefined : manifestDeps(packageJsonText);
  let graph: Graph;
  if (version === 1) graph = graphFromV1(doc, rootDeps);
  else if (version === 2 || version === 3) graph = graphFromPackages(doc, rootDeps);
  else throw new Error(`lockfile version ${String(version)} is not supported`);
  return summarise(String(version), graph);
}

// The project's own package.json is the only record of what it asked for, so when the caller
// passes it, it decides the direct names for every lockfile version (design, Decision 17).
function manifestDeps(text: string): string[] {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("package.json is not valid JSON");
  }
  if (!isObject(doc)) throw new Error("package.json is not valid JSON");
  return depNames(doc, ROOT_DEP_FIELDS);
}

function graphFromPackages(doc: Json, rootDeps?: string[]): Graph {
  const packages = isObject(doc.packages) ? doc.packages : {};
  const index = new Map<string, number>();
  const keys: string[] = [];
  const nodes: InstalledPair[] = [];
  for (const [key, entry] of Object.entries(packages)) {
    if (key === "" || !key.includes("node_modules/") || !isObject(entry)) continue;
    if (entry.link === true || typeof entry.version !== "string") continue;
    const folderName = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const name = typeof entry.name === "string" ? entry.name : folderName;
    index.set(key, nodes.length);
    keys.push(key);
    nodes.push({ name, version: entry.version });
  }

  // Node looks in <from>/node_modules/<dep>, then in each enclosing node_modules folder up to the root.
  const resolve = (from: string, dep: string): number | undefined => {
    let base = from;
    for (;;) {
      const hit = index.get(base === "" ? `node_modules/${dep}` : `${base}/node_modules/${dep}`);
      if (hit !== undefined) return hit;
      if (base === "") return undefined;
      const cut = base.lastIndexOf("/node_modules/");
      base = cut === -1 ? "" : base.slice(0, cut);
    }
  };

  const edges = keys.map((key) => {
    const entry = packages[key] as Json;
    return depNames(entry, CHILD_DEP_FIELDS)
      .map((dep) => resolve(key, dep))
      .filter((n): n is number => n !== undefined);
  });

  const rootEntry = isObject(packages[""]) ? packages[""] : {};
  const roots = (rootDeps ?? depNames(rootEntry, ROOT_DEP_FIELDS))
    .map((dep) => resolve("", dep))
    .filter((n): n is number => n !== undefined);
  return { nodes, edges, roots };
}

function graphFromV1(doc: Json, rootDeps?: string[]): Graph {
  const nodes: InstalledPair[] = [];
  const edges: number[][] = [];
  const topLevel: number[] = [];
  const pending: { node: number; entry: Json; scopes: Map<string, number>[] }[] = [];

  // Returns the scope map for one `dependencies` object, so children can resolve against it.
  const addScope = (deps: Json, parents: Map<string, number>[], top: boolean): Map<string, number> => {
    const scope = new Map<string, number>();
    const chain = [scope, ...parents];
    for (const [folderName, entry] of Object.entries(deps)) {
      if (!isObject(entry) || typeof entry.version !== "string") continue;
      const node = nodes.length;
      nodes.push(v1Pair(folderName, entry.version));
      edges.push([]);
      scope.set(folderName, node);
      if (top) topLevel.push(node);
      pending.push({ node, entry, scopes: chain });
    }
    return scope;
  };

  const topScope = addScope(isObject(doc.dependencies) ? doc.dependencies : {}, [], true);
  // Scopes are built before resolving, because a `requires` can name a sibling listed later.
  const resolvable: { node: number; entry: Json; chain: Map<string, number>[] }[] = [];
  for (let i = 0; i < pending.length; i++) {
    const item = pending[i] as (typeof pending)[number];
    const own = isObject(item.entry.dependencies)
      ? addScope(item.entry.dependencies, item.scopes, false)
      : new Map<string, number>();
    resolvable.push({ node: item.node, entry: item.entry, chain: [own, ...item.scopes] });
  }

  const required = new Set<number>();
  for (const { node, entry, chain } of resolvable) {
    const requires = isObject(entry.requires) ? Object.keys(entry.requires) : [];
    for (const dep of requires) {
      const target = lookup(chain, dep);
      if (target === undefined || target === node) continue;
      (edges[node] as number[]).push(target);
      required.add(target);
    }
  }

  // Version 1 has no root manifest, so without package.json direct means "nothing else
  // requires it" (design, Decision 17). Names absent from the lockfile are not installed.
  const roots = rootDeps
    ? rootDeps.map((dep) => topScope.get(dep)).filter((n): n is number => n !== undefined)
    : topLevel.filter((n) => !required.has(n));
  return { nodes, edges, roots };
}

function summarise(lockfileVersion: string, graph: Graph): ParsedLockfile {
  const installed: InstalledPair[] = [];
  const seenPairs = new Set<string>();
  const versions = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    const pairKey = `${node.name}@${node.version}`;
    if (!seenPairs.has(pairKey)) {
      seenPairs.add(pairKey);
      installed.push({ name: node.name, version: node.version });
    }
    let set = versions.get(node.name);
    if (!set) versions.set(node.name, (set = new Set()));
    set.add(node.version);
  }

  const directNames = new Set(graph.roots.map((n) => (graph.nodes[n] as InstalledPair).name));

  // Breadth-first from the direct packages, so the first path found to a name is a shortest one.
  const paths = new Map<string, string[]>();
  const visited = new Set<number>();
  const queue: { node: number; path: string[] }[] = [];
  for (const root of graph.roots) {
    if (visited.has(root)) continue;
    visited.add(root);
    queue.push({ node: root, path: [(graph.nodes[root] as InstalledPair).name] });
  }
  for (let i = 0; i < queue.length; i++) {
    const { node, path } = queue[i] as (typeof queue)[number];
    const name = (graph.nodes[node] as InstalledPair).name;
    if (!paths.has(name)) paths.set(name, path);
    for (const next of graph.edges[node] ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push({ node: next, path: [...path, (graph.nodes[next] as InstalledPair).name] });
    }
  }

  const packages = new Map<string, ParsedPackage>();
  for (const [name, set] of versions) {
    const direct = directNames.has(name);
    const entry: ParsedPackage = { name, versions: [...set].sort(compareVersions), direct };
    const path = paths.get(name);
    if (!direct && path) entry.path = path;
    packages.set(name, entry);
  }
  return { lockfileVersion, installed, packages };
}

// Version 1 records an alias as "npm:<real-name>@<version>", where version 3 uses a `name` field.
function v1Pair(folderName: string, version: string): InstalledPair {
  if (version.startsWith("npm:")) {
    const spec = version.slice("npm:".length);
    const at = spec.lastIndexOf("@");
    if (at > 0) return { name: spec.slice(0, at), version: spec.slice(at + 1) };
  }
  return { name: folderName, version };
}

function lookup(chain: Map<string, number>[], dep: string): number | undefined {
  for (const scope of chain) {
    const hit = scope.get(dep);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function depNames(entry: Json, fields: readonly string[]): string[] {
  const names = new Set<string>();
  for (const field of fields) {
    const deps = entry[field];
    if (isObject(deps)) for (const dep of Object.keys(deps)) names.add(dep);
  }
  return [...names];
}

// Git and file versions are not semver, so they fall back to text order after the semver ones.
function compareVersions(a: string, b: string): number {
  const va = semver.valid(a);
  const vb = semver.valid(b);
  if (va && vb) return semver.compare(va, vb);
  if (va) return -1;
  if (vb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
