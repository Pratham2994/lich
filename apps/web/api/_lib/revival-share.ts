// The revival path. A merged Lich revive pull request carries the revival itself
// (`.lich/revivals/<seg>/`), its proof report and its attack inputs. They go to the afterlife in the
// same pull request as the soul, laid out the way check-revival.yml expects, so the afterlife can
// replay, merge and publish it with no person in the loop. This file only builds the files; the
// webhook reads them from GitHub and opens the pull request.
import {
  revivalDir,
  revivalHistoryPath,
  revivalName,
  revivalProofReportPath,
  revivalSourceDir,
  revivalSpecPath,
  validateProofReport,
} from "@lich/core";

export interface FileOut {
  path: string;
  content: string;
}

export interface RevivalFromProject {
  pkg: string;
  segment: string;
  owner: string;
  repo: string;
  mergeSha: string;
  // Path inside `.lich/revivals/<seg>/` -> text.
  source: Map<string, string>;
  proofText: string;
  attacksText?: string;
  pinsText: string;
  // The Kiro spec, when the revive committed `.kiro/specs/revive-<seg>/`.
  spec?: { bugfix: string; design: string; tasks: string };
  // Dead reasons from a scan of the project before the revive (scan format).
  deadReasons: unknown[];
}

export interface RevivalInAfterlife {
  version: string;
  // Path inside `revivals/<seg>/source/` -> text.
  source: Map<string, string>;
  historyText?: string;
}

export interface BuiltRevival {
  version: string;
  files: FileOut[];
  summary: string;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// A number or string as text; anything else as a question mark.
function txt(value: unknown): string {
  return typeof value === "number" || typeof value === "string" ? String(value) : "?";
}

export function nextPatch(version: string): string | null {
  const m = SEMVER.exec(version);
  return m === null ? null : `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

/** The package.json published to npm: the revival's own manifest under the afterlife name. */
function publishedManifest(
  original: Record<string, unknown>,
  pkg: string,
  version: string,
  oldVersion: string,
  fixed: string[],
  afterlife: { owner: string; repo: string },
): string {
  const out: Record<string, unknown> = { ...original };
  delete out.devDependencies;
  delete out.scripts;
  delete out.publishConfig;
  delete out.private;
  out.name = revivalName(pkg);
  out.version = version;
  const what = fixed.length > 0 ? `${fixed.join(", ")} fixed` : "fixed";
  out.description = `${pkg} ${oldVersion} with ${what}, proven against the calls real projects make. Revived by Lich.`;
  out.repository = {
    type: "git",
    url: `git+https://github.com/${afterlife.owner}/${afterlife.repo}.git`,
    directory: revivalSourceDir(pkg).replace(/\/$/, ""),
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Everything but package.json, plus the dependencies, decides whether the code changed. */
function sameCode(a: Map<string, string>, b: Map<string, string>): boolean {
  const norm = (text: string): string => text.replace(/\r\n/g, "\n");
  const code = (m: Map<string, string>): string[] =>
    [...m.keys()].filter((k) => k !== "package.json").sort();
  const ka = code(a);
  const kb = code(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  if (ka.some((k) => norm(a.get(k) ?? "") !== norm(b.get(k) ?? ""))) return false;
  const deps = (m: Map<string, string>): string => {
    const pj = parse(m.get("package.json"));
    return JSON.stringify(isRecord(pj) ? (pj.dependencies ?? {}) : {});
  };
  return deps(a) === deps(b);
}

/** The spec Lich writes when the revive did not commit the Kiro spec. */
function specFromProof(
  pkg: string,
  oldVersion: string,
  proof: Record<string, unknown>,
  fromRepo: string,
): { bugfix: string; design: string; tasks: string } {
  const totals = isRecord(proof.totals) ? proof.totals : {};
  const advisories = Array.isArray(proof.advisories) ? proof.advisories.filter(isRecord) : [];
  const lines = advisories.map((a) => {
    const timings = Array.isArray(a.attackTimings) ? a.attackTimings.filter(isRecord) : [];
    const slow = timings.map((t) => `${txt(t.oldMs)} ms before, ${txt(t.newMs)} ms after`).join("; ");
    return `- ${txt(a.advisoryId)}: ${txt(a.attackInputsSafe)} of ${txt(a.attackInputsRun)} attack inputs safe${slow ? ` (${slow})` : ""}`;
  });
  const note = `Lich wrote this spec from the proof report, because the revive in ${fromRepo} did not commit its Kiro spec.`;
  const bugfix = [
    `# Bugfix: ${pkg} ${oldVersion}`,
    "",
    note,
    "",
    "## What was wrong",
    "",
    ...(lines.length > 0 ? lines : ["- No advisory listed in the proof report."]),
    "",
    "## What must stay the same",
    "",
    `Every recorded call gives the same answer: ${txt(totals.recordedMatched)} of ${txt(totals.recordedReplayed)} matched.`,
    "",
  ].join("\n");
  const design = [
    `# Design: ${pkg} revival`,
    "",
    note,
    "",
    `The fix is the source in \`source/\`. The proof report in \`proof/\` holds the diff against ${pkg} ${oldVersion} and the result of every replayed call.`,
    "",
  ].join("\n");
  const tasks = [
    `# Tasks: ${pkg} revival`,
    "",
    note,
    "",
    "- [x] Record the soul of the project",
    "- [x] Write the smallest fix",
    "- [x] Replay every recorded call and every attack input",
    "",
  ].join("\n");
  return { bugfix, design, tasks };
}

/**
 * Builds the afterlife files for a revival, or null when there is nothing to add: the proof does
 * not pass, the revival has no package.json, or the afterlife already holds the same code.
 */
export function buildRevival(
  src: RevivalFromProject,
  existing: RevivalInAfterlife | undefined,
  afterlife: { owner: string; repo: string },
): BuiltRevival | null {
  const proof = parse(src.proofText);
  if (!isRecord(proof) || proof.package !== src.pkg || proof.verdict !== "pass") return null;
  if (validateProofReport(proof).errors.length > 0) return null;
  const manifest = parse(src.source.get("package.json"));
  if (!isRecord(manifest)) return null;
  if (existing !== undefined && sameCode(src.source, existing.source)) return null;

  const version = existing === undefined ? "1.0.0" : nextPatch(existing.version);
  if (version === null) return null;
  const oldVersion = typeof proof.oldVersion === "string" ? proof.oldVersion : "?";
  const advisories = Array.isArray(proof.advisories) ? proof.advisories.filter(isRecord) : [];
  const fixed = advisories.map((a) => txt(a.advisoryId));
  const totals = isRecord(proof.totals) ? proof.totals : {};
  const matched = `${txt(totals.recordedMatched)} of ${txt(totals.recordedReplayed)} recorded calls match`;
  const fromRepo = `${src.owner}/${src.repo}`;

  const files: FileOut[] = [];
  const sourceDir = revivalSourceDir(src.pkg);
  for (const [rel, text] of [...src.source.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (rel === "package.json") continue;
    files.push({ path: sourceDir + rel, content: text });
  }
  files.push({
    path: `${sourceDir}package.json`,
    content: publishedManifest(manifest, src.pkg, version, oldVersion, fixed, afterlife),
  });
  files.push({ path: revivalProofReportPath(src.pkg, version), content: src.proofText });
  files.push({ path: `${revivalDir(src.pkg)}pins/${version}.json`, content: src.pinsText });
  if (src.attacksText !== undefined) {
    files.push({ path: `${revivalDir(src.pkg)}attacks/${version}.json`, content: src.attacksText });
  }
  const written = specFromProof(src.pkg, oldVersion, proof, fromRepo);
  const bugfix = src.spec?.bugfix ?? written.bugfix;
  const design = src.spec?.design ?? written.design;
  const tasks = src.spec?.tasks ?? written.tasks;
  const specDir = revivalSpecPath(src.pkg);
  files.push({ path: `${specDir}bugfix.md`, content: bugfix });
  files.push({ path: `${specDir}design.md`, content: design });
  files.push({ path: `${specDir}tasks.md`, content: tasks });

  const history = parse(existing?.historyText);
  const versions: unknown[] = isRecord(history) && Array.isArray(history.versions) ? (history.versions as unknown[]).slice() : [];
  const fixesText =
    `${fixed.length > 0 ? `Fixes ${fixed.join(", ")}. ` : ""}${matched}. ` +
    `Revived by Kiro with the Lich Power in ${fromRepo} (commit ${src.mergeSha.slice(0, 7)}).`;
  versions.push({ version, fixes: fixesText });
  const deadReasons =
    src.deadReasons.length > 0
      ? src.deadReasons
      : isRecord(history) && Array.isArray(history.deadReasons)
        ? history.deadReasons
        : [];
  files.push({ path: revivalHistoryPath(src.pkg), content: `${JSON.stringify({ versions, deadReasons }, null, 2)}\n` });

  return {
    version,
    files,
    summary: `${revivalName(src.pkg)} ${version}: ${fixed.length > 0 ? `${fixed.join(", ")} fixed, ` : ""}${matched}`,
  };
}
