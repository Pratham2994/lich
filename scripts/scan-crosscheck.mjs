// Scan correctness check: scans every case in fixtures/scan-corpus/repos.json with Lich, then asks
// independent sources the same questions and prints every disagreement.
//
//   installed versions  read again from the lockfile, by code that shares nothing with the scanner
//   advisories          npm audit on the same package.json and lockfile (GitHub's advisory data)
//   fixed-in versions   GitHub's advisory database: the first patched version for the installed copy
//   deprecated          the npm registry entry for each installed version, for every installed package
//   archived            the GitHub API for each repo Lich calls archived
//   paths               each step of a reported path must depend on the next one in the lockfile
//
// Usage: npm run build && node scripts/scan-crosscheck.mjs [filter]   (needs `gh auth login` or GITHUB_TOKEN)
// Writes the full report to scan-crosscheck-report.json in the working folder.
/* global fetch, setTimeout */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import semver from "semver";
import { scan } from "../packages/scanner/dist/index.js";

const corpusDir = new URL("../fixtures/scan-corpus/", import.meta.url);
const corpus = JSON.parse(readFileSync(new URL("repos.json", corpusDir), "utf8"));
const token = process.env.GITHUB_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
const filter = process.argv[2];
const isWin = process.platform === "win32";
// npm is a .cmd file on Windows and needs a shell there; the arguments are fixed strings.
process.removeAllListeners("warning");

// ---------- network ----------

// A shared runner drops connections now and then; one dropped request must not end the run.
async function fetchRetry(url, init, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

// ---------- inputs ----------

async function raw(repo, sha, path) {
  const res = await fetchRetry(`https://raw.githubusercontent.com/${repo}/${sha}/${path}`);
  return res.ok ? res.text() : undefined;
}

async function cases() {
  const out = [];
  for (const r of corpus.repos) {
    const id = `${r.repo}@${r.sha.slice(0, 7)}`;
    if (filter && !id.includes(filter)) continue;
    out.push({ id, cases: r.cases, lock: await raw(r.repo, r.sha, "package-lock.json"), pkg: await raw(r.repo, r.sha, "package.json") });
  }
  for (const c of corpus.crafted) {
    if (filter && !c.dir.includes(filter)) continue;
    const dir = new URL(`${c.dir}/`, corpusDir);
    out.push({ id: c.dir, cases: c.cases, lock: readFileSync(new URL("package-lock.json", dir), "utf8"), pkg: readFileSync(new URL("package.json", dir), "utf8") });
  }
  return out;
}

// ---------- independent lockfile reading ----------

/** name -> Set(version), and a dependency map per installed node, read straight from the lockfile. */
function readLock(lockText) {
  const lock = JSON.parse(lockText);
  const versions = new Map();
  const add = (name, version) => {
    if (!versions.has(name)) versions.set(name, new Set());
    versions.get(name).add(version);
  };
  // deps: real package name -> Set of names it may depend on (any version), plus root names.
  const deps = new Map();
  const workspaces = new Set();
  const addDeps = (name, entry, withDev = false) => {
    const set = deps.get(name) ?? new Set();
    const fields = ["dependencies", "optionalDependencies", "peerDependencies", "requires", ...(withDev ? ["devDependencies"] : [])];
    for (const field of fields) {
      const d = entry?.[field];
      if (d && typeof d === "object") for (const k of Object.keys(d)) set.add(k);
    }
    deps.set(name, set);
  };
  const realName = (key, entry) => {
    // An alias installs under one name and is another package: npm writes the real name in "name".
    if (entry && typeof entry.name === "string" && entry.name !== "") return entry.name;
    return key;
  };
  if (lock.packages && typeof lock.packages === "object") {
    // A workspace package lives at its folder ("docs"), keyed without node_modules/, and is linked
    // from node_modules/<name>. Its dependencies, dev ones included, count, and it counts as a
    // root, as the project's own code.
    const folderName = new Map();
    for (const [key, entry] of Object.entries(lock.packages)) {
      const at = key.lastIndexOf("node_modules/");
      if (at !== -1 && entry.link && typeof entry.resolved === "string") folderName.set(entry.resolved, key.slice(at + "node_modules/".length));
    }
    for (const [key, entry] of Object.entries(lock.packages)) {
      if (key === "") continue;
      const at = key.lastIndexOf("node_modules/");
      if (at === -1) {
        const name = typeof entry.name === "string" ? entry.name : folderName.get(key);
        if (name) {
          addDeps(name, entry, true);
          workspaces.add(name);
        }
        continue;
      }
      if (entry.link) continue;
      const installAs = key.slice(at + "node_modules/".length);
      const name = realName(installAs, entry);
      if (typeof entry.version === "string") add(name, entry.version);
      addDeps(name, entry);
      if (installAs !== name) addDeps(installAs, entry);
    }
  } else if (lock.dependencies) {
    const walk = (tree) => {
      for (const [installAs, entry] of Object.entries(tree)) {
        let name = installAs;
        let version = entry.version;
        const alias = /^npm:(@?[^@]+)@(.+)$/.exec(String(version ?? ""));
        if (alias) [, name, version] = alias;
        if (typeof version === "string" && !version.startsWith("file:")) add(name, version);
        addDeps(name, entry);
        if (entry.dependencies) walk(entry.dependencies);
      }
    };
    walk(lock.dependencies);
  }
  return { versions, deps, workspaces, lockfileVersion: lock.lockfileVersion };
}

// ---------- npm audit ----------

function audit(pkgText, lockText) {
  const dir = mkdtempSync(join(tmpdir(), "lich-xc-"));
  try {
    // npm refuses to run when devEngines asks for another npm; the audit needs only the dependencies.
    const manifest = JSON.parse(pkgText ?? "{}");
    delete manifest.devEngines;
    writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
    writeFileSync(join(dir, "package-lock.json"), lockText);
    let out;
    try {
      out = execFileSync("npm", ["audit", "--json", "--package-lock-only"], { cwd: dir, encoding: "utf8", shell: isWin, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      out = e.stdout; // npm audit exits 1 when it finds advisories
    }
    const json = JSON.parse(out || "{}");
    if (json.error) return { error: json.error.summary ?? JSON.stringify(json.error) };
    const found = new Map(); // name -> Map(ghsa -> { range, severity })
    for (const [name, v] of Object.entries(json.vulnerabilities ?? {})) {
      for (const via of v.via ?? []) {
        if (typeof via !== "object") continue;
        const ghsa = /GHSA-[\w-]+/.exec(via.url ?? "")?.[0];
        if (!ghsa) continue;
        const pkgName = via.name ?? name;
        if (!found.has(pkgName)) found.set(pkgName, new Map());
        found.get(pkgName).set(ghsa, { range: via.range, severity: via.severity });
      }
    }
    return { found };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- GitHub and npm lookups, cached ----------

const ghCache = new Map();
async function gh(path) {
  if (ghCache.has(path)) return ghCache.get(path);
  const p = fetchRetry(`https://api.github.com${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } }).then(async (r) => (r.ok ? r.json() : { status: r.status }));
  ghCache.set(path, p);
  return p;
}

const npmCache = new Map();
async function packument(name) {
  if (npmCache.has(name)) return npmCache.get(name);
  const p = fetchRetry(`https://registry.npmjs.org/${name.replace("/", "%2F")}`, { headers: { Accept: "application/vnd.npm.install-v1+json" } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  npmCache.set(name, p);
  return p;
}

async function pool(items, size, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) {
      const item = items[i++];
      out.push(await fn(item));
    }
  }));
  return out;
}

// ---------- the checks ----------

async function check(c) {
  const problems = [];
  const note = (kind, text) => problems.push({ kind, text });
  if (c.lock === undefined) return { id: c.id, problems: [{ kind: "input", text: "no package-lock.json at that commit" }] };

  let result;
  try {
    result = await scan(c.lock, { packageJsonText: c.pkg, githubToken: token, validate: true, npmConcurrency: 16, fetch: (u, i) => fetchRetry(u, i) });
  } catch (e) {
    return { id: c.id, problems: [{ kind: "scan-failed", text: String(e?.message ?? e).slice(0, 300) }] };
  }
  const lock = readLock(c.lock);
  const pkg = JSON.parse(c.pkg ?? "{}");
  // Root names, with an alias ("lodash-old": "npm:lodash@4") counted as the package it installs.
  const rootNames = new Set(
    ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((f) =>
      Object.entries(pkg[f] ?? {}).flatMap(([k, v]) => {
        const alias = /^npm:(@?[^@]+)@/.exec(String(v));
        return alias ? [k, alias[1]] : [k];
      }),
    ),
  );
  // A path may start at a workspace package: it is part of the project, like the root.
  const pathRoots = new Set([...rootNames, ...lock.workspaces]);

  // 1. Package count and installed versions.
  const independentCount = [...lock.versions.values()].reduce((n, s) => n + s.size, 0);
  if (Math.abs(independentCount - result.totalPackages) > Math.max(2, independentCount * 0.02)) {
    note("count", `Lich read ${result.totalPackages} packages, the lockfile holds ${independentCount} name@version pairs`);
  }
  for (const d of result.dead) {
    const have = lock.versions.get(d.name);
    if (!have) {
      note("version", `${d.name}: Lich lists it, but no installed copy has that name`);
      continue;
    }
    const lichSet = new Set(d.versions);
    const missing = [...have].filter((v) => !lichSet.has(v));
    const extra = [...lichSet].filter((v) => !have.has(v));
    if (extra.length) note("version", `${d.name}: Lich says ${extra.join(", ")} is installed; the lockfile has ${[...have].join(", ")}`);
    if (missing.length) note("version-partial", `${d.name}: lockfile also has ${missing.join(", ")}, which Lich does not list`);
    // Direct means the root package.json names it.
    if (d.direct !== rootNames.has(d.name) && rootNames.size > 0) {
      note("direct", `${d.name}: Lich says ${d.direct ? "direct" : "indirect"}, package.json ${rootNames.has(d.name) ? "names it" : "does not name it"}`);
    }
    // 6. Paths: each step depends on the next, and the first step is a root dependency.
    const paths = d.copies?.length ? d.copies.map((x) => ({ version: x.version, path: x.path })) : d.path ? [{ version: d.versions[0], path: d.path }] : [];
    for (const { version, path } of paths) {
      if (path.length === 0) continue;
      if (pathRoots.size > 0 && !pathRoots.has(path[0])) note("path", `${d.name}@${version}: path starts at ${path[0]}, which is neither in package.json nor a workspace`);
      for (let k = 0; k + 1 < path.length; k++) {
        if (!lock.deps.get(path[k])?.has(path[k + 1])) {
          note("path", `${d.name}@${version}: path says ${path[k]} depends on ${path[k + 1]}; no installed ${path[k]} lists it`);
          break;
        }
      }
      if (path[path.length - 1] !== d.name) note("path", `${d.name}@${version}: path ends at ${path[path.length - 1]}`);
    }
  }

  // 2. Advisories against npm audit, both ways.
  const lichHoles = new Map(); // name -> Map(ghsa -> advisory)
  for (const d of result.dead) {
    for (const r of d.reasons) {
      if (r.kind !== "advisory") continue;
      for (const a of r.advisories) {
        const ghsa = [a.id, ...(a.aliases ?? [])].find((x) => x.startsWith("GHSA-"));
        if (!ghsa) continue;
        if (!lichHoles.has(d.name)) lichHoles.set(d.name, new Map());
        lichHoles.get(d.name).set(ghsa, { ...a, versions: d.versions });
      }
    }
  }
  const a = audit(c.pkg, c.lock);
  const advisoriesAnswered = result.sources.find((s) => s.source === "advisories")?.answered;
  if (a.error) note("audit-error", `npm audit failed: ${a.error}`);
  else if (advisoriesAnswered) {
    for (const [name, holes] of a.found) {
      for (const ghsa of holes.keys()) {
        if (!lichHoles.get(name)?.has(ghsa)) note("advisory-missed", `${name}: npm audit reports ${ghsa}, Lich does not`);
      }
    }
    for (const [name, holes] of lichHoles) {
      for (const ghsa of holes.keys()) {
        if (!a.found.get(name)?.has(ghsa)) note("advisory-extra", `${name}: Lich reports ${ghsa}, npm audit does not`);
      }
    }
  }

  // 3. Fixed-in versions against GitHub's advisory database.
  for (const [name, holes] of lichHoles) {
    for (const [ghsa, adv] of holes) {
      const g = await gh(`/advisories/${ghsa}`);
      if (!g?.vulnerabilities) continue;
      const vulns = g.vulnerabilities.filter((v) => v.package?.ecosystem === "npm" && v.package?.name === name);
      for (const version of adv.versions) {
        const hit = vulns.find((v) => {
          try { return semver.satisfies(version, v.vulnerable_version_range.replace(/,\s*/g, " "), { includePrerelease: true }); } catch { return false; }
        });
        if (!hit) continue; // this copy is not in a range GitHub knows; the advisory covers another copy
        const want = hit.first_patched_version ?? "none";
        const lichFixed = adv.fixed ?? "none";
        if (want === "none" && lichFixed !== "none") note("fixed", `${name}@${version} ${ghsa}: Lich says fixed in ${lichFixed}, GitHub has no patched version`);
        else if (want !== "none" && lichFixed === "none") note("fixed", `${name}@${version} ${ghsa}: Lich says no fix, GitHub says fixed in ${want}`);
        else if (want !== "none" && semver.valid(lichFixed) && semver.valid(want) && semver.lt(lichFixed, want)) note("fixed", `${name}@${version} ${ghsa}: Lich says fixed in ${lichFixed}, GitHub's first patched version is ${want}`);
      }
    }
  }

  // 4. Deprecated, for every installed package, both ways.
  const lichDeprecated = new Map();
  for (const d of result.dead) for (const r of d.reasons) if (r.kind === "deprecated") lichDeprecated.set(d.name, new Set(r.versions.map((v) => v.version)));
  const npmAnswered = result.sources.find((s) => s.source === "npm")?.answered;
  if (npmAnswered) {
    await pool([...lock.versions.entries()], 24, async ([name, versions]) => {
      const p = await packument(name);
      if (!p?.versions) return;
      for (const v of versions) {
        const dep = p.versions[v]?.deprecated;
        const lichSays = lichDeprecated.get(name)?.has(v) ?? false;
        if (dep && !lichSays) note("deprecated-missed", `${name}@${v}: npm marks it deprecated, Lich does not`);
        if (!dep && lichSays) note("deprecated-extra", `${name}@${v}: Lich says deprecated, npm does not`);
      }
    });
  }

  // 5. Archived, for every repo Lich calls archived.
  for (const d of result.dead) {
    for (const r of d.reasons) {
      if (r.kind !== "archived") continue;
      const m = /github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:[/#].*)?$/.exec(r.repoUrl ?? "");
      if (!m) continue;
      const g = await gh(`/repos/${m[1]}/${m[2]}`);
      if (g && g.archived === false) note("archived-extra", `${d.name}: Lich says ${m[1]}/${m[2]} is archived, GitHub says it is not`);
    }
  }

  return {
    id: c.id,
    lockfileVersion: lock.lockfileVersion,
    packages: result.totalPackages,
    findings: result.dead.length,
    lichAdvisories: [...lichHoles.values()].reduce((n, m) => n + m.size, 0),
    auditAdvisories: a.found ? [...a.found.values()].reduce((n, m) => n + m.size, 0) : null,
    sourcesSilent: result.sources.filter((s) => !s.answered).map((s) => s.source),
    notChecked: result.notChecked.length,
    problems,
  };
}

// ---------- run ----------

const all = await cases();
const report = [];
for (const c of all) {
  const started = Date.now();
  let r;
  try {
    r = await check(c);
  } catch (e) {
    // One case that cannot be checked is reported, and the run goes on to the next.
    r = { id: c.id, problems: [{ kind: "check-failed", text: String(e?.message ?? e).slice(0, 300) }] };
  }
  r.seconds = Math.round((Date.now() - started) / 1000);
  report.push(r);
  const byKind = {};
  for (const p of r.problems) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
  console.log(`\n${r.id}  v${r.lockfileVersion ?? "?"}  ${r.packages ?? "?"} packages, ${r.findings ?? "?"} findings, advisories Lich ${r.lichAdvisories ?? "?"} / npm audit ${r.auditAdvisories ?? "?"}, ${r.seconds}s`);
  if (r.sourcesSilent?.length) console.log(`  sources that did not answer: ${r.sourcesSilent.join(", ")}`);
  if (r.problems.length === 0) console.log("  all checks agree");
  for (const p of r.problems.slice(0, 25)) console.log(`  [${p.kind}] ${p.text}`);
  if (r.problems.length > 25) console.log(`  ... ${r.problems.length - 25} more (${JSON.stringify(byKind)})`);
}
writeFileSync("scan-crosscheck-report.json", JSON.stringify(report, null, 2));
const total = report.reduce((n, r) => n + r.problems.length, 0);
console.log(`\n${report.length} cases, ${total} disagreements. Full report: scan-crosscheck-report.json`);
process.exitCode = total > 0 ? 1 : 0;
