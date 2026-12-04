import semver from "semver";
import type { DependencyParent, PackageState } from "./state.js";

export interface InstalledPair {
  name: string;
  version: string;
}

export type ParsedPackage = Pick<PackageState, "name" | "versions" | "direct" | "path" | "pathsByVersion" | "copies" | "dev" | "requiredBy" | "rootRange" | "rootAliases">;

// One installed copy as a graph node: `dev` is npm's own mark (installed only for development),
// `ranges` the version range it asks for each of its dependencies.
interface GraphNode extends InstalledPair {
  installedAs: string;
  dev: boolean;
  local?: boolean;
  ranges: Record<string, string>;
}

interface GraphEdge {
  target: number;
  dependency: string;
}

export interface ParsedLockfile {
  lockfileVersion: string;
  installed: InstalledPair[];
  packages: Map<string, ParsedPackage>;
}

// Both lockfile shapes reduce to this graph, so direct flags and paths are computed one way.
interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[][];
  roots: number[];
  rootRanges: Record<string, string>; // what the project itself asks for each direct name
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
  const manifest = packageJsonText === undefined ? undefined : manifestOf(packageJsonText);
  const rootDeps = manifest === undefined ? undefined : depNames(manifest, ROOT_DEP_FIELDS);
  let graph: Graph;
  if (version === 1) graph = graphFromV1(doc, rootDeps);
  else if (version === 2 || version === 3) graph = graphFromPackages(doc, rootDeps);
  else throw new Error(`lockfile version ${String(version)} is not supported`);
  if (manifest !== undefined) graph.rootRanges = depRanges(manifest, ROOT_DEP_FIELDS);
  return summarise(String(version), graph);
}

// The project's own package.json is the only record of what it asked for, so when the caller
// passes it, it decides the direct names for every lockfile version (design, Decision 17).
function manifestOf(text: string): Json {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("package.json is not valid JSON");
  }
  if (!isObject(doc)) throw new Error("package.json is not valid JSON");
  return doc;
}

function graphFromPackages(doc: Json, rootDeps?: string[]): Graph {
  const packages = doc.packages;
  if (!isObject(packages)) throw new Error("lockfile is missing its packages table");
  const rootEntry = isObject(packages[""]) ? packages[""] : {};
  const hasWorkspaces = Array.isArray(rootEntry.workspaces) || isObject(rootEntry.workspaces);
  const index = new Map<string, number>();
  const keys: string[] = [];
  const nodes: GraphNode[] = [];
  const links = new Map<string, string>();
  const localNames = new Map<string, string>();
  const workspaces = new Set<string>();
  for (const [key, entry] of Object.entries(packages)) {
    if (!isObject(entry) || entry.link !== true || typeof entry.resolved !== "string") continue;
    const location = entry.resolved.replace(/^\.\//, "");
    if (location === "" || !isObject(packages[location])) continue;
    const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    links.set(key, location);
    localNames.set(location, name);
    if (hasWorkspaces && key === `node_modules/${name}` && !location.startsWith("../")) workspaces.add(location);
  }

  for (const [key, entry] of Object.entries(packages)) {
    const localName = localNames.get(key);
    if (key === "" || !isObject(entry) || entry.link === true) continue;
    if (localName === undefined && (!key.includes("node_modules/") || typeof entry.version !== "string")) continue;
    const folderName = localName ?? key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const name = typeof entry.name === "string" ? entry.name : folderName;
    index.set(key, nodes.length);
    keys.push(key);
    nodes.push({
      name,
      installedAs: folderName,
      version: typeof entry.version === "string" ? entry.version : "",
      dev: entry.dev === true,
      ...(localName === undefined ? {} : { local: true }),
      // npm installs the devDependencies of a workspace and of any local folder a `file:` link
      // points at (a revival in .lich/revivals, for example), so they are edges there too.
      ranges: depRanges(
        entry,
        workspaces.has(key) || (localName !== undefined && !key.includes("node_modules/")) ? ROOT_DEP_FIELDS : CHILD_DEP_FIELDS,
      ),
    });
  }

  // Resolve a symlink at its installed name, then follow dependencies from its real location.
  for (const [key, location] of links) {
    const target = index.get(location);
    if (target !== undefined) index.set(key, target);
  }

  // Node looks in <from>/node_modules/<dep>, then in each enclosing node_modules folder up to the root.
  const resolve = (from: string, dep: string): number | undefined => {
    let base = from;
    for (;;) {
      const hit = base.endsWith("/node_modules") || base === "node_modules"
        ? undefined
        : index.get(base === "" ? `node_modules/${dep}` : `${base}/node_modules/${dep}`);
      if (hit !== undefined) return hit;
      if (base === "") return undefined;
      const cut = base.lastIndexOf("/");
      base = cut === -1 ? "" : base.slice(0, cut);
    }
  };

  const edges = keys.map((key, node) =>
    Object.keys(nodes[node]?.ranges ?? {}).flatMap((dependency) => {
      const target = resolve(key, dependency);
      return target === undefined ? [] : [{ target, dependency }];
    }),
  );

  const roots = (rootDeps ?? depNames(rootEntry, ROOT_DEP_FIELDS))
    .map((dep) => resolve("", dep))
    .filter((n): n is number => n !== undefined);
  for (const location of workspaces) {
    const root = index.get(location);
    if (root !== undefined) roots.push(root);
  }
  return { nodes, edges, roots, rootRanges: depRanges(rootEntry, ROOT_DEP_FIELDS) };
}

function graphFromV1(doc: Json, rootDeps?: string[]): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[][] = [];
  const topLevel: number[] = [];
  const pending: { node: number; entry: Json; scopes: Map<string, number>[] }[] = [];

  // Returns the scope map for one `dependencies` object, so children can resolve against it.
  const addScope = (deps: Json, parents: Map<string, number>[], top: boolean): Map<string, number> => {
    const scope = new Map<string, number>();
    const chain = [scope, ...parents];
    for (const [folderName, entry] of Object.entries(deps)) {
      if (!isObject(entry) || typeof entry.version !== "string") continue;
      const node = nodes.length;
      nodes.push({
        ...v1Pair(folderName, entry.version),
        installedAs: folderName,
        dev: entry.dev === true,
        ranges: isObject(entry.requires) ? stringValues(entry.requires) : {},
      });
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
      edges[node]?.push({ target, dependency: dep });
      required.add(target);
    }
  }

  // Version 1 has no root manifest, so without package.json direct means "nothing else
  // requires it" (design, Decision 17). Names absent from the lockfile are not installed.
  const roots = rootDeps
    ? rootDeps.map((dep) => topScope.get(dep)).filter((n): n is number => n !== undefined)
    : topLevel.filter((n) => !required.has(n));
  return { nodes, edges, roots, rootRanges: {} };
}

function summarise(lockfileVersion: string, graph: Graph): ParsedLockfile {
  const installed: InstalledPair[] = [];
  const seenPairs = new Set<string>();
  const versions = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    if (node.local) continue;
    const pairKey = `${node.name}@${node.version}`;
    if (!seenPairs.has(pairKey)) {
      seenPairs.add(pairKey);
      installed.push({ name: node.name, version: node.version });
    }
    let set = versions.get(node.name);
    if (!set) versions.set(node.name, (set = new Set()));
    set.add(node.version);
  }

  const directNames = new Set<string>();
  const rootAliases = new Map<string, Set<string>>();
  for (const root of graph.roots) {
    const node = graph.nodes[root];
    if (!node || node.local) continue;
    directNames.add(node.name);
    if (node.installedAs !== node.name) {
      const aliases = rootAliases.get(node.name) ?? new Set<string>();
      aliases.add(node.installedAs);
      rootAliases.set(node.name, aliases);
    }
  }

  // Breadth-first so the first path found to an installed version is a shortest one.
  const paths = new Map<string, Map<string, string[]>>();
  const copies = new Map<string, { version: string; path: string[]; parents: string[] }[]>();
  // Every package that requires each installed copy, not only the one on its shortest path.
  const parentsOf = new Map<number, Set<string>>();
  for (const [from, children] of graph.edges.entries()) {
    const parent = graph.nodes[from] as GraphNode;
    for (const { target } of children) {
      let set = parentsOf.get(target);
      if (!set) parentsOf.set(target, (set = new Set<string>()));
      set.add(parent.name);
    }
  }
  const visited = new Set<number>();
  const queue: { node: number; path: string[] }[] = [];
  for (const root of graph.roots) {
    if (visited.has(root)) continue;
    visited.add(root);
    queue.push({ node: root, path: [(graph.nodes[root] as InstalledPair).name] });
  }
  for (let i = 0; i < queue.length; i++) {
    const { node, path } = queue[i] as (typeof queue)[number];
    const { name, version, local } = graph.nodes[node] as GraphNode;
    if (!local) {
      let byVersion = paths.get(name);
      if (!byVersion) paths.set(name, (byVersion = new Map<string, string[]>()));
      if (!byVersion.has(version)) byVersion.set(version, path);
      let list = copies.get(name);
      if (!list) copies.set(name, (list = []));
      list.push({ version, path, parents: [...(parentsOf.get(node) ?? [])].sort() });
    }
    for (const { target: next } of graph.edges[node] ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push({ node: next, path: [...path, (graph.nodes[next] as InstalledPair).name] });
    }
  }

  // A name is dev only when every installed copy is; one production copy makes it production.
  const dev = new Map<string, boolean>();
  for (const node of graph.nodes) if (!node.local) dev.set(node.name, (dev.get(node.name) ?? true) && node.dev);
  const requiredBy = new Map<string, Map<string, DependencyParent>>();
  for (const [from, children] of graph.edges.entries()) {
    const parent = graph.nodes[from] as GraphNode;
    for (const { target, dependency } of children) {
      const child = graph.nodes[target] as GraphNode;
      if (child.local) continue;
      const range = parent.ranges[dependency];
      if (range === undefined) continue;
      let byParent = requiredBy.get(child.name);
      if (!byParent) requiredBy.set(child.name, (byParent = new Map<string, DependencyParent>()));
      byParent.set(JSON.stringify([parent.name, parent.version, parent.local, dependency, range, child.version]), {
        name: parent.name,
        version: parent.version,
        range,
        dependency,
        installedVersion: child.version,
        ...(parent.local ? { local: true } : {}),
      });
    }
  }

  const packages = new Map<string, ParsedPackage>();
  for (const [name, set] of versions) {
    const direct = directNames.has(name);
    const pathsByVersion = paths.get(name) ?? new Map<string, string[]>();
    const entry: ParsedPackage = {
      name,
      versions: [...set].sort(compareVersions),
      direct,
      pathsByVersion,
      copies: copies.get(name) ?? [],
      dev: dev.get(name) ?? false,
      requiredBy: [...(requiredBy.get(name)?.values() ?? [])],
    };
    const path = pathsByVersion.values().next().value;
    if (!direct && path) entry.path = path;
    const rootRange = graph.rootRanges[name];
    if (direct && rootRange !== undefined) entry.rootRange = rootRange;
    const aliases = rootAliases.get(name);
    if (aliases !== undefined) entry.rootAliases = [...aliases];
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

function stringValues(obj: Json): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) if (typeof value === "string") out[key] = value;
  return out;
}

// The first field that names a dependency wins, in the order the fields are listed.
function depRanges(entry: Json, fields: readonly string[]): Record<string, string> {
  const out = new Map<string, string>();
  for (const field of fields) {
    const deps = entry[field];
    if (!isObject(deps)) continue;
    for (const [dep, range] of Object.entries(deps)) if (typeof range === "string" && !out.has(dep)) out.set(dep, range);
  }
  return Object.fromEntries(out);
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
