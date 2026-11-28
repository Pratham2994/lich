// Saves the real answers the scanner gets for `fixtures/scan-project` into
// `test/fixtures/responses.json`, which the end-to-end test serves through its Fake_Fetch.
// Run by hand, once, after building the scanner (the script imports `dist`):
//   npx tsc -b packages/scanner/tsconfig.build.json
//   GITHUB_TOKEN=... node --experimental-strip-types packages/scanner/scripts/save-responses.ts
//
// The file holds `now` (the fixed scan time the test must reuse) and `responses`, a map from
// request key to `{ status, body }`. The key is `METHOD URL`, followed by a newline and the
// request body when the request has one. The GitHub token travels only in a request header,
// and headers are never saved.
import { readFileSync, writeFileSync } from "node:fs";
import type { ScanResult } from "@lich/core";
import { scan } from "@lich/scanner";

const NOW = "2026-11-28T00:00:00.000Z";

const ROOT = new URL("../../../", import.meta.url);
const LOCKFILES = ["fixtures/scan-project/v1/package-lock.json", "fixtures/scan-project/v3/package-lock.json"];
const OUT = new URL("packages/scanner/test/fixtures/responses.json", ROOT);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (obj: Json, key: string): unknown => (Object.hasOwn(obj, key) ? obj[key] : undefined);

interface Saved {
  status: number;
  body: unknown; // null for a status outside 200 to 299, which the scanner never reads
}

// npm sends the abbreviated and the full document from the same URL, told apart only by the
// Accept header. Both are kept here and merged into one trimmed body per URL at the end.
interface Recorded {
  key: string;
  url: string;
  accept: string;
  status: number;
  body: unknown;
}

function requestKey(method: string, url: string, body: string): string {
  return body === "" ? `${method} ${url}` : `${method} ${url}\n${body}`;
}

function headerOf(init: RequestInit | undefined, name: string): string {
  const headers = new Headers(init?.headers);
  return headers.get(name) ?? "";
}

function recordingFetch(recorded: Recorded[]): typeof globalThis.fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (init?.body !== undefined && init.body !== null && typeof init.body !== "string") {
      throw new Error(`request body for ${url} is not a string`);
    }
    const res = await fetch(input, init);
    const text = await res.text();
    let body: unknown = null;
    if (res.status >= 200 && res.status <= 299) body = JSON.parse(text) as unknown;
    recorded.push({
      key: requestKey(method, url, init?.body ?? ""),
      url,
      accept: headerOf(init, "accept"),
      status: res.status,
      body,
    });
    return new Response(text, { status: res.status, headers: { "Content-Type": "application/json" } });
  };
}

// Installed versions per name, taken from the dead entries. A name that is not dead has no
// deprecated installed version, so its trimmed document needs no versions at all.
function installedVersions(results: ScanResult[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const result of results) {
    for (const entry of result.dead) {
      const set = out.get(entry.name) ?? new Set<string>();
      for (const v of entry.versions) set.add(v);
      out.set(entry.name, set);
    }
  }
  return out;
}

function npmName(url: string): string {
  return decodeURIComponent(url.slice("https://registry.npmjs.org/".length));
}

function trimAbbreviated(doc: unknown, installed: Set<string> | undefined): Json {
  const versions: Json = {};
  const all = isObject(doc) ? own(doc, "versions") : undefined;
  if (isObject(all) && installed) {
    for (const v of [...installed].sort()) {
      const manifest = own(all, v);
      const message = isObject(manifest) ? own(manifest, "deprecated") : undefined;
      if (typeof message === "string") versions[v] = { deprecated: message };
    }
  }
  return { versions };
}

function trimFull(doc: unknown): Json {
  if (!isObject(doc)) return {};
  const out: Json = {};
  const distTags = own(doc, "dist-tags");
  const latest = isObject(distTags) ? own(distTags, "latest") : undefined;
  if (typeof latest === "string") {
    out["dist-tags"] = { latest };
    const time = own(doc, "time");
    const released = isObject(time) ? own(time, latest) : undefined;
    if (typeof released === "string") out.time = { [latest]: released };
  }
  const repository = own(doc, "repository");
  if (typeof repository === "string") out.repository = repository;
  else if (isObject(repository)) {
    const repo: Json = { url: own(repository, "url") };
    const directory = own(repository, "directory");
    if (typeof directory === "string") repo.directory = directory;
    out.repository = repo;
  }
  return out;
}

function trimQueryBatch(doc: unknown): Json {
  const results = isObject(doc) && Array.isArray(doc.results) ? doc.results : [];
  return {
    results: results.map((r: unknown) => {
      if (!isObject(r)) return r;
      const out: Json = {};
      if (Array.isArray(r.vulns)) {
        out.vulns = r.vulns.map((v: unknown) => (isObject(v) ? { id: v.id } : v));
      }
      if (typeof r.next_page_token === "string") out.next_page_token = r.next_page_token;
      return out;
    }),
  };
}

function trimVuln(doc: unknown): Json {
  if (!isObject(doc)) return {};
  const out: Json = { id: doc.id };
  if (typeof doc.withdrawn === "string") out.withdrawn = doc.withdrawn;
  if (Array.isArray(doc.aliases)) out.aliases = doc.aliases;
  const db = doc.database_specific;
  if (isObject(db) && typeof db.severity === "string") out.database_specific = { severity: db.severity };
  if (Array.isArray(doc.severity)) {
    out.severity = doc.severity.filter(isObject).map((s) => ({ type: s.type, score: s.score }));
  }
  const affected = Array.isArray(doc.affected) ? doc.affected.filter(isObject) : [];
  out.affected = affected
    .filter((a) => isObject(a.package) && a.package.ecosystem === "npm")
    .map((a) => {
      const pkg = a.package as Json;
      const entry: Json = { package: { ecosystem: pkg.ecosystem, name: pkg.name } };
      if (Array.isArray(a.ranges)) {
        entry.ranges = a.ranges.filter(isObject).map((r) => ({ type: r.type, events: r.events }));
      }
      if (Array.isArray(a.versions)) entry.versions = a.versions;
      return entry;
    });
  return out;
}

function trimGraphQL(doc: unknown): Json {
  if (!isObject(doc)) return {};
  const out: Json = {};
  if ("data" in doc) out.data = doc.data;
  if (Array.isArray(doc.errors)) {
    out.errors = doc.errors.filter(isObject).map((e) => ({ type: e.type, path: e.path }));
  }
  return out;
}

function trim(rec: Recorded, installed: Map<string, Set<string>>): unknown {
  if (rec.body === null) return null;
  if (rec.url.startsWith("https://registry.npmjs.org/")) {
    return rec.accept === "application/vnd.npm.install-v1+json"
      ? trimAbbreviated(rec.body, installed.get(npmName(rec.url)))
      : trimFull(rec.body);
  }
  if (rec.url === "https://api.osv.dev/v1/querybatch") return trimQueryBatch(rec.body);
  if (rec.url.startsWith("https://api.osv.dev/v1/vulns/")) return trimVuln(rec.body);
  if (rec.url === "https://api.github.com/graphql") return trimGraphQL(rec.body);
  throw new Error(`no trim rule for ${rec.url}`);
}

function summary(file: string, result: ScanResult): string {
  const lines = [`${file}: ${result.totalPackages} packages`];
  for (const s of result.sources) lines.push(`  source ${s.source}: ${s.answered ? "answered" : "not answered"}`);
  for (const d of result.dead) {
    const kinds = d.reasons.map((r) => r.kind).join(", ");
    lines.push(`  dead ${d.name}@${d.versions.join(",")} [${kinds}] -> ${d.recommended.fix}: ${d.recommended.reason}`);
  }
  for (const n of result.notChecked) lines.push(`  not checked ${n.package} (${n.source})`);
  return lines.join("\n");
}

async function main(): Promise<void> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set");

  const recorded: Recorded[] = [];
  const fetch = recordingFetch(recorded);
  const results: ScanResult[] = [];
  for (const file of LOCKFILES) {
    const text = readFileSync(new URL(file, ROOT), "utf8");
    const result = await scan(text, { fetch, githubToken: token, now: new Date(NOW), validate: true });
    results.push(result);
    console.log(summary(file, result));
  }

  const installed = installedVersions(results);
  const responses = new Map<string, Saved>();
  for (const rec of recorded) {
    const body = trim(rec, installed);
    const prev = responses.get(rec.key);
    if (!prev) {
      responses.set(rec.key, { status: rec.status, body });
      continue;
    }
    if (prev.status !== rec.status) throw new Error(`two statuses for ${rec.key}`);
    // The two npm passes read different fields, so their trimmed bodies merge without overlap.
    // A repeat of any other request is the same question asked by the other lockfile.
    if (isObject(prev.body) && isObject(body) && rec.url.startsWith("https://registry.npmjs.org/")) {
      prev.body = { ...prev.body, ...body };
    }
  }

  const sorted = Object.fromEntries([...responses].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const text = `${JSON.stringify({ now: NOW, responses: sorted }, null, 2)}\n`;
  if (text.includes(token) || /authorization|bearer/i.test(text)) {
    throw new Error("the saved responses would hold the token or an Authorization header");
  }
  writeFileSync(OUT, text);
  console.log(`wrote ${responses.size} responses, ${text.length} bytes`);
}

await main();
