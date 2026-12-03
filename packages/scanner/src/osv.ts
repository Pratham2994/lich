// The `advisories` Data_Source: OSV batch queries, then one record fetch per unique advisory id.
import semver from "semver";
import type { Advisory, NotCheckedEntry } from "@lich/core";
import { getJson, limit } from "./http.js";
import type { AdvisoryEvidence, PackageState, ScanContext, SourceResult } from "./state.js";

const QUERYBATCH_URL = "https://api.osv.dev/v1/querybatch";
const VULN_URL = "https://api.osv.dev/v1/vulns/";
const BATCH_SIZE = 1000;
// OSV has no published per-client limit; a small cap keeps a big tree from opening hundreds of
// sockets at once.
const RECORD_CONCURRENCY = 8;

type Json = Record<string, unknown>;

interface Pair {
  name: string;
  version: string;
}

interface OsvEvent {
  type: "introduced" | "fixed" | "last_affected";
  version: string;
}

interface Interval {
  introduced: string;
  end?: { version: string; type: Exclude<OsvEvent["type"], "introduced"> | "limit" };
}

interface AdvisoryBounds extends AdvisoryEvidence {
  intervals: Interval[];
  listed: string[];
}

// Adds one `advisory` reason to each affected state. Nothing is written to the states unless the
// whole source answered, so a failed batch never leaves half the advisories behind.
export async function checkAdvisories(
  states: Map<string, PackageState>,
  ctx: ScanContext,
): Promise<SourceResult> {
  const pairs: Pair[] = [];
  for (const state of states.values()) {
    for (const version of state.versions) pairs.push({ name: state.name, version });
  }

  const idsByPair = await queryAll(pairs, ctx);
  if (!idsByPair) return { answered: false, notChecked: [] };

  // id -> name -> affected installed versions
  const affected = new Map<string, Map<string, string[]>>();
  pairs.forEach((pair, i) => {
    for (const id of idsByPair[i] ?? []) {
      let byName = affected.get(id);
      if (!byName) affected.set(id, (byName = new Map<string, string[]>()));
      const versions = byName.get(pair.name) ?? [];
      versions.push(pair.version);
      byName.set(pair.name, versions);
    }
  });

  const run = limit(RECORD_CONCURRENCY);
  const ids = [...affected.keys()];
  const records = await Promise.all(
    ids.map((id) =>
      run(() => getJson(ctx.fetch, VULN_URL + encodeURIComponent(id), undefined, ctx.timeoutMs)),
    ),
  );

  const advisoriesByName = new Map<string, Advisory[]>();
  const failedNames = new Set<string>();
  ids.forEach((id, i) => {
    const res = records[i];
    const byName = affected.get(id);
    if (!res || !byName) return;
    if (!res.ok || !isObject(res.data)) {
      for (const name of byName.keys()) failedNames.add(name);
      return;
    }
    const record = res.data;
    if (typeof record.withdrawn === "string" && record.withdrawn !== "") return;
    for (const [name, versions] of byName) {
      const state = states.get(name);
      if (!state) continue;
      state.advisoriesByVersion ??= new Map();
      const bounds = boundsFor(record, name);
      (state.advisoryEvidence ??= []).push(bounds);
      const byVersion = new Map(versions.map((version) => [version, toAdvisory(id, record, bounds, version)]));
      for (const [version, advisory] of byVersion) {
        const evidence = state.advisoriesByVersion.get(version) ?? [];
        evidence.push(advisory);
        state.advisoriesByVersion.set(version, evidence);
      }
      const highest = versions.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b));
      const summary = byVersion.get(highest);
      if (!summary) continue;
      const list = advisoriesByName.get(name) ?? [];
      const ranges = new Set([...byVersion.values()].map((advisory) => advisory.range).filter(Boolean));
      list.push({
        ...summary,
        range: [...ranges].join(" || "),
        fixed: [...byVersion.values()].some((advisory) => advisory.fixed === "none") ? "none" : summary.fixed,
      });
      advisoriesByName.set(name, list);
    }
  });

  for (const [name, advisories] of advisoriesByName) {
    advisories.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    states.get(name)?.reasons.push({ kind: "advisory", advisories });
  }

  const notChecked: NotCheckedEntry[] = [...failedNames].sort().map((name) => ({
    package: name,
    source: "advisories",
    reasonKinds: ["advisory"],
  }));
  return { answered: true, notChecked };
}

// Returns the advisory ids for each pair, index for index, or undefined when the source failed
// as a whole.
async function queryAll(pairs: Pair[], ctx: ScanContext): Promise<string[][] | undefined> {
  const out: string[][] = [];
  for (let start = 0; start < pairs.length; start += BATCH_SIZE) {
    const batch = pairs.slice(start, start + BATCH_SIZE);
    const results = await postBatch(batch.map((p) => query(p)), ctx);
    if (!results) return undefined;
    for (let i = 0; i < batch.length; i++) {
      const pair = batch[i];
      const first = results[i];
      if (!pair || !first) return undefined;
      const ids = await followPages(pair, first, ctx);
      if (!ids) return undefined;
      out.push(ids);
    }
  }
  return out;
}

// A result with a page token holds only part of the list, so that one package is asked again
// until OSV stops sending a token.
async function followPages(
  pair: Pair,
  first: PageResult,
  ctx: ScanContext,
): Promise<string[] | undefined> {
  const ids = new Set(first.ids);
  const seen = new Set<string>();
  let token = first.nextPageToken;
  while (token !== undefined) {
    // A repeated token would loop forever, so it counts as a bad answer.
    if (seen.has(token)) return undefined;
    seen.add(token);
    const results = await postBatch([query(pair, token)], ctx);
    const page = results?.[0];
    if (!page) return undefined;
    for (const id of page.ids) ids.add(id);
    token = page.nextPageToken;
  }
  return [...ids];
}

function query(pair: Pair, pageToken?: string): Json {
  const q: Json = { package: { ecosystem: "npm", name: pair.name }, version: pair.version };
  if (pageToken !== undefined) q.page_token = pageToken;
  return q;
}

interface PageResult {
  ids: string[];
  nextPageToken?: string;
}

// Undefined when the request fails or the answer does not line up with the queries, since a
// shifted `results` list would pin advisories on the wrong packages.
async function postBatch(queries: Json[], ctx: ScanContext): Promise<PageResult[] | undefined> {
  const res = await getJson(
    ctx.fetch,
    QUERYBATCH_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries }),
    },
    ctx.timeoutMs,
  );
  if (!res.ok || !isObject(res.data)) return undefined;
  const results = res.data.results;
  if (!Array.isArray(results) || results.length !== queries.length) return undefined;

  const out: PageResult[] = [];
  for (const result of results) {
    if (!isObject(result)) return undefined;
    const vulns = result.vulns ?? [];
    if (!Array.isArray(vulns)) return undefined;
    const ids: string[] = [];
    for (const v of vulns) {
      if (!isObject(v) || typeof v.id !== "string" || v.id === "") return undefined;
      ids.push(v.id);
    }
    const token = result.next_page_token;
    out.push(
      typeof token === "string" && token !== "" ? { ids, nextPageToken: token } : { ids },
    );
  }
  return out;
}

function toAdvisory(id: string, record: Json, bounds: AdvisoryBounds, version: string): Advisory {
  const aliases = Array.isArray(record.aliases)
    ? record.aliases.filter((a): a is string => typeof a === "string")
    : [];
  const { range, fixed } = rangeFor(bounds, version);
  return { id, aliases, severity: severityOf(record), range, fixed };
}

// Decision 11: the database's own label first, then a CVSS vector, and never an empty string.
function severityOf(record: Json): string {
  const db = record.database_specific;
  if (isObject(db) && typeof db.severity === "string" && db.severity !== "") return db.severity;
  if (Array.isArray(record.severity)) {
    const scores = record.severity.filter(isObject);
    const cvss =
      scores.find((s) => typeof s.type === "string" && s.type.startsWith("CVSS")) ?? scores[0];
    if (cvss && typeof cvss.score === "string" && cvss.score !== "") return cvss.score;
  }
  return "unknown";
}

function boundsFor(record: Json, name: string): AdvisoryBounds {
  const entries = Array.isArray(record.affected) ? record.affected.filter(isObject) : [];
  // One advisory often has one `affected` block per release line (undici: 4 to 6.29.1, 7 to
  // 7.30.1, 8 to 8.12.2), so every block for the package counts, not only the first.
  const mine = entries.filter((a) => {
    const pkg = a.package;
    return isObject(pkg) && pkg.ecosystem === "npm" && pkg.name === name;
  });
  const intervals = mine
    .flatMap((entry) => (Array.isArray(entry.ranges) ? entry.ranges.filter(isObject) : []))
    .filter((r) => r.type === "SEMVER" || r.type === "ECOSYSTEM")
    .flatMap((range) => intervalsOf(eventsOf(range), limitOf(range)));

  const listed = mine.flatMap((entry) =>
    Array.isArray(entry.versions) ? entry.versions.filter((v): v is string => typeof v === "string") : [],
  );
  const fixedVersions = intervals
    .flatMap(({ end }) => end?.type === "fixed" ? [end.version] : [])
    .sort(semver.compare);
  const affects = (version: string): boolean =>
    listed.includes(version) || intervals.some((interval) => contains(interval, version));
  const allowsAffectedVersion = (range: string, minimum: string): boolean => {
    if (listed.some((version) => semver.satisfies(version, range) && semver.gte(version, minimum))) return true;
    return new semver.Range(range).set.some((comparators) => {
      const allowed = `${comparators.map(({ value }) => value).join(" ")} >=${minimum}`;
      return intervals.some((interval) => semver.intersects(allowed, rangeText(interval)));
    });
  };
  return { intervals, listed, fixedVersions, affects, allowsAffectedVersion };
}

// OSV already matched this version. Keep the finding when only an explicit version or an
// unrecognised range matched. A fix from another interval does not establish a fix for it.
function rangeFor(
  { intervals, listed, fixedVersions, affects }: AdvisoryBounds,
  version: string,
): { range: string; fixed: string } {
  const matching = intervals.filter((iv) => contains(iv, version));
  if (matching.length === 0) {
    const range = listed.length > 0 && (intervals.length === 0 || listed.includes(version))
      ? listed.join(" || ")
      : intervals.map(rangeText).join(" || ");
    return { range, fixed: "none" };
  }
  const range = matching.map(rangeText).join(" || ");
  const ends = matching.flatMap(({ end }) => end?.type === "fixed" ? [end.version] : []);
  const minimum = ends.length === matching.length ? ends.sort(semver.rcompare)[0] : undefined;
  const fixed = minimum === undefined
    ? undefined
    : fixedVersions.find((fix) => semver.gte(fix, minimum) && !affects(fix));
  return { range, fixed: fixed ?? "none" };
}

function eventsOf(range: Json): OsvEvent[] {
  const events: OsvEvent[] = [];
  if (!Array.isArray(range.events)) return events;
  for (const e of range.events) {
    if (!isObject(e)) continue;
    for (const type of ["introduced", "fixed", "last_affected"] as const) {
      const v = e[type];
      if (typeof v === "string" && ((type === "introduced" && v === "0") || semver.valid(v))) {
        events.push({ type, version: v });
      }
    }
  }
  return events;
}

// The OSV schema evaluates events in version order, not in the order they are listed.
function intervalsOf(events: OsvEvent[], limit: string | undefined): Interval[] {
  const sorted = [...events].sort((a, b) => compareEventVersions(a.version, b.version));
  const out: Interval[] = [];
  let open: string | undefined;
  for (const e of sorted) {
    if (e.type === "introduced") {
      open ??= e.version;
    } else if (open !== undefined) {
      out.push({ introduced: open, end: { version: e.version, type: e.type } });
      open = undefined;
    }
  }
  if (open !== undefined) out.push({ introduced: open });
  if (limit === undefined) return out;
  return out.flatMap((interval): Interval[] => {
    if (compareEventVersions(interval.introduced, limit) >= 0) return [];
    const { end } = interval;
    if (end && (semver.lt(end.version, limit) || (end.type === "fixed" && semver.eq(end.version, limit)))) {
      return [interval];
    }
    return [{ introduced: interval.introduced, end: { version: limit, type: "limit" } }];
  });
}

function limitOf(range: Json): string | undefined {
  const limits = Array.isArray(range.events)
    ? range.events.flatMap((event) => isObject(event) && typeof event.limit === "string" ? [event.limit] : [])
    : [];
  // A version is before the limits if it is below any of them. "*" means no upper bound.
  return limits.includes("*") ? undefined : limits.filter((v) => semver.valid(v) !== null).sort(semver.rcompare)[0];
}

function contains(iv: Interval, version: string): boolean {
  if (!semver.valid(version)) return false;
  if (iv.introduced !== "0" && semver.lt(version, iv.introduced)) return false;
  if (!iv.end) return true;
  return iv.end.type === "last_affected" ? semver.lte(version, iv.end.version) : semver.lt(version, iv.end.version);
}

function rangeText(iv: Interval): string {
  const start = `>=${iv.introduced}`;
  if (!iv.end) return start;
  return `${start} ${iv.end.type === "last_affected" ? "<=" : "<"}${iv.end.version}`;
}

// "0" is OSV's marker for "every version", which semver does not parse.
function compareEventVersions(a: string, b: string): number {
  if (a === "0" || b === "0") return a === b ? 0 : a === "0" ? -1 : 1;
  return semver.compare(a, b);
}

// Git and file versions are not semver, so they rank below every semver version and are ordered
// as text among themselves; the highest pick then prefers a version the ranges can be checked on.
function compareVersions(a: string, b: string): number {
  const va = semver.valid(a);
  const vb = semver.valid(b);
  if (va && vb) return semver.compare(va, vb);
  if (va) return 1;
  if (vb) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
