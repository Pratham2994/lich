// The `npm` Data_Source: abbreviated documents for deprecation, full documents for the last
// release date and the repository URL.
import { REASON_KINDS_BY_SOURCE } from "@lich/core";
import type { DeprecatedVersion, NotCheckedEntry } from "@lich/core";
import { getJson, limit } from "./http.js";
import type { PackageState, ScanContext, SourceResult } from "./state.js";

const REGISTRY = "https://registry.npmjs.org/";
const ABBREVIATED = "application/vnd.npm.install-v1+json";
const FULL = "application/json";

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

// Own-property read, so a key such as "__proto__" or "constructor" never reaches Object.prototype.
const own = (obj: Json, key: string): unknown => (Object.hasOwn(obj, key) ? obj[key] : undefined);

// The registry wants the slash in a scoped name escaped, but not the leading "@".
export function registryUrl(name: string): string {
  if (name.startsWith("@")) {
    const slash = name.indexOf("/");
    if (slash > 1) {
      const scope = encodeURIComponent(name.slice(1, slash));
      return `${REGISTRY}@${scope}%2F${encodeURIComponent(name.slice(slash + 1))}`;
    }
  }
  return REGISTRY + encodeURIComponent(name);
}

const notCheckedEntry = (name: string): NotCheckedEntry => ({
  package: name,
  source: "npm",
  reasonKinds: [...REASON_KINDS_BY_SOURCE.npm],
});

// Both passes can fail for one name; it still gets a single Not_Checked_Entry.
function markFailed(state: PackageState, notChecked: NotCheckedEntry[]): void {
  if (state.npmFailed) return;
  state.npmFailed = true;
  notChecked.push(notCheckedEntry(state.name));
}

async function fetchAll(
  states: PackageState[],
  ctx: ScanContext,
  accept: string,
  onDocument: (state: PackageState, doc: Json) => void,
): Promise<{ succeeded: number; notChecked: NotCheckedEntry[] }> {
  const run = limit(ctx.npmConcurrency);
  const results = await Promise.all(
    states.map((state) =>
      run(() => getJson(ctx.fetch, registryUrl(state.name), { headers: { Accept: accept } }, ctx.timeoutMs)),
    ),
  );
  // Applied after every request settles and in input order, so the output does not depend on
  // which response arrived first.
  const notChecked: NotCheckedEntry[] = [];
  let succeeded = 0;
  results.forEach((res, i) => {
    const state = states[i];
    if (!state) return;
    if (res.ok && isObject(res.data)) {
      succeeded++;
      onDocument(state, res.data);
    } else {
      markFailed(state, notChecked);
    }
  });
  return { succeeded, notChecked };
}

function applyDeprecated(state: PackageState, doc: Json): void {
  const versions = own(doc, "versions");
  if (!isObject(versions)) return;
  const distTags = own(doc, "dist-tags");
  const latest = isObject(distTags) ? own(distTags, "latest") : undefined;
  if (typeof latest === "string") {
    state.latest = latest;
    const manifest = own(versions, latest);
    const message = isObject(manifest) ? own(manifest, "deprecated") : undefined;
    state.latestDeprecated = typeof message === "string" && message !== "";
  }
  const deprecated: DeprecatedVersion[] = [];
  for (const version of state.versions) {
    const manifest = own(versions, version);
    if (!isObject(manifest)) continue;
    const message = own(manifest, "deprecated");
    // npm clears a deprecation by setting an empty message, so only a non-empty one counts.
    if (typeof message === "string" && message !== "") deprecated.push({ version, message });
  }
  if (deprecated.length > 0) state.reasons.push({ kind: "deprecated", versions: deprecated });
}

// Abbreviated pass over every name. The source fails as a whole only when every request fails.
export async function npmAbbreviated(states: PackageState[], ctx: ScanContext): Promise<SourceResult> {
  const { succeeded, notChecked } = await fetchAll(states, ctx, ABBREVIATED, applyDeprecated);
  return { answered: states.length === 0 || succeeded > 0, notChecked };
}

function applyFull(state: PackageState, doc: Json): void {
  const distTags = own(doc, "dist-tags");
  const time = own(doc, "time");
  const latest = isObject(distTags) ? own(distTags, "latest") : undefined;
  // `time.modified` changes on any metadata edit, so only the latest release's date counts.
  if (typeof latest === "string" && isObject(time)) {
    const released = own(time, latest);
    if (typeof released === "string" && !Number.isNaN(Date.parse(released))) state.lastRelease = released;
  }
  const repo = parseRepository(own(doc, "repository"));
  if (repo) state.repo = repo;
  // The release history and maintainers feed Forecast.
  if (isObject(time)) {
    const releases: { version: string; at: string }[] = [];
    for (const [version, at] of Object.entries(time)) {
      if (version === "created" || version === "modified" || typeof at !== "string") continue;
      releases.push({ version, at });
    }
    state.releases = releases;
    const created = own(time, "created");
    if (typeof created === "string") state.created = created;
  }
  const maintainers = own(doc, "maintainers");
  if (Array.isArray(maintainers)) state.maintainers = maintainers.length;
}

// Full pass over the names the caller chose. Its failures are per name only, so the source's
// answered status comes from the abbreviated pass.
// Every published version of one package with the ranges it asks for, oldest first, from the
// abbreviated document. Undefined when npm does not answer.
export async function npmVersionRanges(
  name: string,
  ctx: ScanContext,
): Promise<{ version: string; ranges: Record<string, string> }[] | undefined> {
  const res = await getJson(ctx.fetch, registryUrl(name), { headers: { Accept: ABBREVIATED } }, ctx.timeoutMs);
  if (!res.ok || !isObject(res.data)) return undefined;
  const versions = own(res.data, "versions");
  if (!isObject(versions)) return undefined;
  const out: { version: string; ranges: Record<string, string> }[] = [];
  for (const [version, manifest] of Object.entries(versions)) {
    if (!isObject(manifest)) continue;
    const ranges: Record<string, string> = {};
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      const deps = own(manifest, field);
      if (!isObject(deps)) continue;
      for (const [dep, range] of Object.entries(deps)) if (typeof range === "string" && !(dep in ranges)) ranges[dep] = range;
    }
    out.push({ version, ranges });
  }
  return out;
}

export async function npmFull(states: PackageState[], ctx: ScanContext): Promise<SourceResult> {
  const { notChecked } = await fetchAll(states, ctx, FULL, applyFull);
  return { answered: true, notChecked };
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

function githubRepo(owner: string, rawName: string): { owner: string; name: string; url: string } | undefined {
  const name = rawName.endsWith(".git") ? rawName.slice(0, -4) : rawName;
  if (!SEGMENT.test(owner) || !SEGMENT.test(name) || name === "." || name === "..") return undefined;
  return { owner, name, url: `https://github.com/${owner}/${name}` };
}

// Returns undefined for any repository that is not on GitHub, since only GitHub is queried.
export function parseRepository(field: unknown): PackageState["repo"] {
  let raw: unknown = field;
  let directory: string | undefined;
  if (isObject(field)) {
    raw = own(field, "url");
    const dir = own(field, "directory");
    if (typeof dir === "string" && dir !== "") directory = dir;
  }
  if (typeof raw !== "string") return undefined;
  let s = raw.trim().replace(/^git\+/, "");
  // A "#ref" names a branch or commit, which is not part of the repo.
  const hash = s.indexOf("#");
  if (hash !== -1) s = s.slice(0, hash);

  let path: string | undefined;
  const scp = /^git@github\.com:(.+)$/i.exec(s);
  const url = /^(?:https?|git|ssh):\/\/(?:[^@/]+@)?(?:www\.)?github\.com(?::\d+)?\/(.+)$/i.exec(s);
  if (scp) path = scp[1];
  else if (url) path = url[1];
  else if (s.startsWith("github:")) path = s.slice("github:".length);
  else if (!s.includes(":")) path = s; // owner/repo shorthand; other hosts always carry a colon
  if (path === undefined) return undefined;

  const parts = path.split("/").filter((p) => p !== "");
  // The shorthand must be exactly owner/repo; a URL may carry more, such as /tree/main.
  if (parts.length < 2 || (path === s && parts.length !== 2)) return undefined;
  const repo = githubRepo(parts[0] ?? "", parts[1] ?? "");
  if (!repo) return undefined;
  return directory === undefined ? repo : { ...repo, directory };
}
