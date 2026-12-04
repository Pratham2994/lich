// The soul path (project guide 5.2 step 9). When a Lich revive pull request is merged in a public
// repo, the soul it recorded goes to the afterlife as a pull request of its own. There
// check-revival.yml replays it against the revival, so every later fix must pass it too. The
// recorder has already redacted anything that looks like a secret. Duplicate calls are not
// trimmed yet, so the file is the soul as recorded.
import { InvalidNameError, originalFromSegment, soulPath, validateSoul } from "@lich/core";
import { afterlifeRepo } from "./afterlife.js";
import type { Deps, Env } from "./env.js";
import { GitHubError, githubGet, githubGetRaw } from "./github.js";
import { appJwt, installationToken, repoInstallationToken } from "./github-app.js";
import { branchSha, commitAndOpenPull, isRecord } from "./pull.js";

export const REVIVE_BRANCH = "lich/revive-";

/** The merged revive pull request a soul can come from, or null for any other event. */
interface MergedRevive {
  owner: string;
  repo: string;
  segment: string;
  pkg: string;
  mergeSha: string;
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
  if (ref === undefined || !ref.startsWith(REVIVE_BRANCH) || owner === undefined || repo === undefined || mergeSha === undefined) {
    return null;
  }
  const segment = ref.slice(REVIVE_BRANCH.length);
  try {
    return { owner, repo, segment, pkg: originalFromSegment(segment), mergeSha };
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
  const opened = await commitAndOpenPull(
    deps,
    {
      repoPath: afterlifePath,
      owner: target.owner,
      branch: `soul/${segment}/${projectId}`,
      defaultBranch,
      baseSha: await branchSha(deps, afterlifePath, defaultBranch, token),
      token,
    },
    [{ path: soulPath(pkg, projectId), content: `${JSON.stringify(soul, null, 2)}\n` }],
    `Add the soul of ${pkg} from ${owner}/${repo}`,
    `The Lich revive pull request for ${pkg} was merged in https://github.com/${owner}/${repo} (commit ${mergeSha}). ` +
      "This adds the soul it recorded, so check-revival.yml replays it against the revival and every later fix must pass it. " +
      "The recorder left out anything that looked like a secret.",
  );
  const body: unknown = await opened.json();
  return isRecord(body) && typeof body.url === "string" ? body.url : null;
}
