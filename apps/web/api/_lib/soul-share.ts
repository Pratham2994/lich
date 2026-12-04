// The soul path (project guide 5.2 step 9). When a Lich revive pull request is merged in a public
// repo, the soul it recorded goes to the afterlife as a pull request of its own. There
// check-revival.yml replays it against the revival, so every later fix must pass it too. The
// recorder has already redacted anything that looks like a secret. Duplicate calls are not
// trimmed yet, so the file is the soul as recorded. When the merge also carries a revival the
// afterlife does not hold yet (new, or new code), the same pull request adds it (revival-share.ts),
// so the afterlife can check, merge and publish it with no person in the loop.
import { InvalidNameError, originalFromSegment, revivalHistoryPath, revivalSourceDir, soulPath, validateSoul } from "@lich/core";
import { scan } from "@lich/scanner";
import { afterlifeRepo } from "./afterlife.js";
import type { Deps, Env } from "./env.js";
import { GitHubError, githubGet, githubGetRaw } from "./github.js";
import { appJwt, installationToken, repoInstallationToken } from "./github-app.js";
import { branchSha, commitAndOpenPull, isRecord } from "./pull.js";
import { buildRevival, type RevivalInAfterlife } from "./revival-share.js";

export const REVIVE_BRANCH = "lich/revive-";

/** The merged revive pull request a soul can come from, or null for any other event. */
interface MergedRevive {
  owner: string;
  repo: string;
  segment: string;
  pkg: string;
  mergeSha: string;
  // The base branch commit the revive pull request was made against: the project before the revive.
  baseSha?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Reads a `pull_request` event. Only a merged Lich revive branch of a public repo counts. */
export function mergedRevive(event: string | null, payload: unknown): MergedRevive | null {
  if (event !== "pull_request" || !isRecord(payload) || payload.action !== "closed") return null;
  const pull = payload.pull_request;
  const repository = payload.repository;
  if (!isRecord(pull) || pull.merged !== true || !isRecord(repository) || repository.private !== false) return null;
  const head = isRecord(pull.head) ? pull.head : undefined;
  const headRepo = head !== undefined && isRecord(head.repo) ? head.repo : undefined;
  // A fork's branch is not Lich's branch, whatever it is called.
  if (headRepo === undefined || headRepo.full_name !== repository.full_name) return null;
  const ref = str(head?.ref);
  const owner = isRecord(repository.owner) ? str(repository.owner.login) : undefined;
  const repo = str(repository.name);
  const mergeSha = str(pull.merge_commit_sha);
  const base = isRecord(pull.base) ? pull.base : undefined;
  const baseSha = str(base?.sha);
  if (ref === undefined || !ref.startsWith(REVIVE_BRANCH) || owner === undefined || repo === undefined || mergeSha === undefined) {
    return null;
  }
  const segment = ref.slice(REVIVE_BRANCH.length);
  try {
    return { owner, repo, segment, pkg: originalFromSegment(segment), mergeSha, ...(baseSha !== undefined ? { baseSha } : {}) };
  } catch (error) {
    if (error instanceof InvalidNameError) return null;
    throw error;
  }
}

/** The project id a soul is filed under in the afterlife: owner and repo, in the allowed characters. */
export function projectIdOf(owner: string, repo: string): string {
  return `${owner}--${repo}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 128);
}

/**
 * Opens the afterlife pull request that adds the merged revive's soul. Returns its URL, or null
 * when the merge carried no soul (a revive that runs Kiro in CI records it later) or the soul is
 * not valid for this package.
 */
export async function shareSoul(deps: Deps, env: Env, merged: MergedRevive): Promise<string | null> {
  const { owner, repo, segment, pkg, mergeSha } = merged;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const readToken = await repoInstallationToken(deps, env, owner, repo);
  const text = await githubGetRaw(
    deps,
    `${repoPath}/contents/.lich/souls/${encodeURIComponent(segment)}.soul.json?ref=${encodeURIComponent(mergeSha)}`,
    readToken,
  );
  if (text === undefined) return null;
  let soul: unknown;
  try {
    soul = JSON.parse(text);
  } catch {
    return null;
  }
  if (!validateSoul(soul).valid || !isRecord(soul) || soul.package !== pkg) return null;

  const target = afterlifeRepo(env);
  const afterlifePath = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
  const installation = await githubGet<unknown>(deps, `${afterlifePath}/installation`, appJwt(env, deps.now()));
  const installationId = isRecord(installation) ? installation.id : undefined;
  if (typeof installationId !== "number") throw new GitHubError(200);
  const token = await installationToken(deps, env, installationId, {
    repositories: [target.repo],
    permissions: { metadata: "read", contents: "write", pull_requests: "write" },
  });
  const info = await githubGet<unknown>(deps, afterlifePath, token);
  const defaultBranch = isRecord(info) ? str(info.default_branch) : undefined;
  if (defaultBranch === undefined) throw new GitHubError(200);
  const projectId = projectIdOf(owner, repo);
  const afterlifeSha = await branchSha(deps, afterlifePath, defaultBranch, token);
  // The revival goes along when the merge carries one the afterlife does not hold yet. Any
  // failure here leaves the soul pull request as it was before.
  const revival = await revivalFiles(deps, merged, readToken, afterlifePath, afterlifeSha, token, target).catch(() => null);
  const soulFile = { path: soulPath(pkg, projectId), content: `${JSON.stringify(soul, null, 2)}\n` };
  const from = `The Lich revive pull request for ${pkg} was merged in https://github.com/${owner}/${repo} (commit ${mergeSha}). `;
  const opened = await commitAndOpenPull(
    deps,
    {
      repoPath: afterlifePath,
      owner: target.owner,
      branch: `soul/${segment}/${projectId}`,
      defaultBranch,
      baseSha: afterlifeSha,
      token,
    },
    revival === null ? [soulFile] : [soulFile, ...revival.files],
    revival === null ? `Add the soul of ${pkg} from ${owner}/${repo}` : `Revive ${pkg} as ${revival.summary.split(":")[0]} with its soul from ${owner}/${repo}`,
    revival === null
      ? from +
          "This adds the soul it recorded, so check-revival.yml replays it against the revival and every later fix must pass it. " +
          "The recorder left out anything that looked like a secret."
      : from +
          `This adds the revival (${revival.summary}) with its source, proof report, pins, attack inputs, spec and history, ` +
          "and the soul it recorded. check-revival.yml replays every soul against it; when every check passes, the afterlife merges " +
          "this pull request and publishes the package to npm. The recorder left out anything that looked like a secret.",
  );
  const body: unknown = await opened.json();
  return isRecord(body) && typeof body.url === "string" ? body.url : null;
}

const MAX_REVIVAL_FILES = 200;

const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function lockPins(lockText: string, pkg: string): string | undefined {
  // The same pins as lich-cli's open_case: every locked package except the dead one itself.
  let doc: unknown;
  try {
    doc = JSON.parse(lockText);
  } catch {
    return undefined;
  }
  const packages = isRecord(doc) ? doc.packages : undefined;
  if (!isRecord(packages)) return undefined;
  const mark = "node_modules/";
  const own = `${mark}${pkg}`;
  const pins: Array<{ name: string; version: string; integrity: string }> = [];
  const seen = new Set<string>();
  for (const [key, entry] of Object.entries(packages)) {
    if (key === own || !key.includes(mark) || !isRecord(entry)) continue;
    const version = entry.version;
    const integrity = entry.integrity;
    if (typeof version !== "string" || typeof integrity !== "string") continue;
    const name = key.slice(key.lastIndexOf(mark) + mark.length);
    if (seen.has(`${name}@${version}`)) continue;
    seen.add(`${name}@${version}`);
    pins.push({ name, version, integrity });
  }
  return `${JSON.stringify(pins, null, 2)}\n`;
}

async function treeFiles(deps: Deps, repoPath: string, sha: string, prefix: string, token: string): Promise<string[]> {
  const tree = await githubGet<unknown>(deps, `${repoPath}/git/trees/${encodeURIComponent(sha)}?recursive=1`, token);
  const entries = isRecord(tree) && Array.isArray(tree.tree) ? tree.tree.filter(isRecord) : [];
  return entries
    .filter((e) => e.type === "blob" && typeof e.path === "string" && e.path.startsWith(prefix))
    .map((e) => (e.path as string).slice(prefix.length));
}

async function readAll(deps: Deps, repoPath: string, sha: string, prefix: string, names: string[], token: string): Promise<Map<string, string> | null> {
  const texts = await Promise.all(
    names.map((name) =>
      githubGetRaw(deps, `${repoPath}/contents/${encodePath(prefix + name)}?ref=${encodeURIComponent(sha)}`, token),
    ),
  );
  const out = new Map<string, string>();
  for (let i = 0; i < names.length; i++) {
    const text = texts[i];
    if (text === undefined) return null;
    out.set(names[i] as string, text);
  }
  return out;
}

/** Reads the revival, proof, attack inputs, spec, pins and dead reasons, and builds the afterlife files. */
async function revivalFiles(
  deps: Deps,
  merged: MergedRevive,
  readToken: string,
  afterlifePath: string,
  afterlifeSha: string,
  afterlifeToken: string,
  target: { owner: string; repo: string },
) {
  const { owner, repo, segment, pkg, mergeSha, baseSha } = merged;
  if (baseSha === undefined) return null;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const at = (file: string, sha: string) => githubGetRaw(deps, `${repoPath}/contents/${encodePath(file)}?ref=${encodeURIComponent(sha)}`, readToken);

  const revivalPrefix = `.lich/revivals/${segment}/`;
  const names = await treeFiles(deps, repoPath, mergeSha, revivalPrefix, readToken);
  if (names.length === 0 || names.length > MAX_REVIVAL_FILES || !names.includes("package.json")) return null;
  const [source, proofText, attacksText, bugfix, design, tasks, lockText, packageJsonText] = await Promise.all([
    readAll(deps, repoPath, mergeSha, revivalPrefix, names, readToken),
    at(`.lich/proof/${segment}.json`, mergeSha),
    at(`.lich/attacks/${segment}.json`, mergeSha),
    at(`.kiro/specs/revive-${segment}/bugfix.md`, mergeSha),
    at(`.kiro/specs/revive-${segment}/design.md`, mergeSha),
    at(`.kiro/specs/revive-${segment}/tasks.md`, mergeSha),
    at("package-lock.json", baseSha),
    at("package.json", baseSha),
  ]);
  if (source === null || proofText === undefined || lockText === undefined) return null;
  const pinsText = lockPins(lockText, pkg);
  if (pinsText === undefined) return null;

  // The dead reasons as the scanner states them for the project before the revive.
  let deadReasons: unknown[] = [];
  try {
    const result = await scan(lockText, { fetch: deps.fetch, now: new Date(deps.now()), ...(packageJsonText !== undefined ? { packageJsonText } : {}) });
    const entry = result.dead.find((d) => d.name === pkg);
    if (entry !== undefined) deadReasons = entry.reasons;
  } catch {
    deadReasons = [];
  }

  // What the afterlife holds already, if anything.
  const sourceDir = revivalSourceDir(pkg);
  let existing: RevivalInAfterlife | undefined;
  const heldNames = await treeFiles(deps, afterlifePath, afterlifeSha, sourceDir, afterlifeToken);
  if (heldNames.includes("package.json")) {
    const held = await readAll(deps, afterlifePath, afterlifeSha, sourceDir, heldNames, afterlifeToken);
    const manifest = parseJson(held?.get("package.json"));
    const historyText = await githubGetRaw(
      deps,
      `${afterlifePath}/contents/${encodePath(revivalHistoryPath(pkg))}?ref=${encodeURIComponent(afterlifeSha)}`,
      afterlifeToken,
    );
    if (held === null || !isRecord(manifest) || typeof manifest.version !== "string") return null;
    existing = { version: manifest.version, source: held, ...(historyText !== undefined ? { historyText } : {}) };
  }

  return buildRevival(
    {
      pkg,
      segment,
      owner,
      repo,
      mergeSha,
      source,
      proofText,
      ...(attacksText !== undefined ? { attacksText } : {}),
      pinsText,
      ...(bugfix !== undefined && design !== undefined && tasks !== undefined ? { spec: { bugfix, design, tasks } } : {}),
      deadReasons,
    },
    existing,
    target,
  );
}
