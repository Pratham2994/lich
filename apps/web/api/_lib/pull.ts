// Opening a pull request through the Git Data API: one commit on Lich's own branch, then the
// pull request, or the one already open. The revive route and the soul webhook both use it.
import type { Deps } from "./env.js";
import { GitHubError, githubGet, githubSend } from "./github.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A branch name may hold `/`, which GitHub reads as part of the ref path, so
// each part is encoded on its own and the slashes stay.
export function refPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

export async function branchSha(
  deps: Deps,
  repoPath: string,
  branch: string,
  token: string,
): Promise<string> {
  const ref = await githubGet<unknown>(
    deps,
    `${repoPath}/git/ref/heads/${refPath(branch)}`,
    token,
  );
  const object = isRecord(ref) ? ref.object : undefined;
  const sha = isRecord(object) ? object.sha : undefined;
  if (typeof sha !== "string" || sha === "") {
    throw new GitHubError(200);
  }
  return sha;
}

export async function findOpenPull(
  deps: Deps,
  repoPath: string,
  owner: string,
  branch: string,
  token: string,
): Promise<{ url: string; number: number } | undefined> {
  const query = new URLSearchParams({
    state: "open",
    head: `${owner}:${branch}`,
  });
  const list = await githubGet<unknown>(
    deps,
    `${repoPath}/pulls?${query.toString()}`,
    token,
  );
  if (!Array.isArray(list)) {
    throw new GitHubError(200);
  }
  const first: unknown = list[0];
  if (first === undefined) {
    return undefined;
  }
  return pullAnswer(first);
}

export function pullAnswer(pull: unknown): { url: string; number: number } {
  if (
    !isRecord(pull) ||
    typeof pull.html_url !== "string" ||
    typeof pull.number !== "number"
  ) {
    throw new GitHubError(200);
  }
  return { url: pull.html_url, number: pull.number };
}

export function answer(
  pull: { url: string; number: number },
  created: boolean,
): Response {
  return Response.json(
    { url: pull.url, number: pull.number, created },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export interface PullTarget {
  repoPath: string;
  owner: string;
  branch: string;
  defaultBranch: string;
  baseSha: string;
  token: string;
}

/** One commit on Lich's branch with these files, then the pull request, or the one already open. */
export async function commitAndOpenPull(
  deps: Deps,
  target: PullTarget,
  files: Array<{ path: string; content: string }>,
  title: string,
  body: string,
): Promise<Response> {
  const { repoPath, owner, branch, defaultBranch, baseSha, token } = target;
  let branchHead: string | undefined;
  try {
    branchHead = await branchSha(deps, repoPath, branch, token);
  } catch (error) {
    if (!(error instanceof GitHubError && error.status === 404)) {
      throw error;
    }
  }
  const tree: Array<{ path: string; mode: string; type: string; sha: string }> =
    [];
  for (const file of files) {
    const blob = await githubSend<unknown>(
      deps,
      "POST",
      `${repoPath}/git/blobs`,
      token,
      { content: file.content, encoding: "utf-8" },
    );
    tree.push({
      path: file.path,
      mode: "100644",
      type: "blob",
      sha: shaOf(blob),
    });
  }
  const parent = branchHead ?? baseSha;
  const newTree = await githubSend<unknown>(
    deps,
    "POST",
    `${repoPath}/git/trees`,
    token,
    { base_tree: parent, tree },
  );
  const commit = await githubSend<unknown>(
    deps,
    "POST",
    `${repoPath}/git/commits`,
    token,
    { message: title, tree: shaOf(newTree), parents: [parent] },
  );
  const commitSha = shaOf(commit);
  if (branchHead === undefined) {
    await githubSend<unknown>(deps, "POST", `${repoPath}/git/refs`, token, {
      ref: `refs/heads/${branch}`,
      sha: commitSha,
    });
  } else {
    // Lich never rewrites history, even on its own branch.
    await githubSend<unknown>(
      deps,
      "PATCH",
      `${repoPath}/git/refs/heads/${refPath(branch)}`,
      token,
      { sha: commitSha, force: false },
    );
  }

  try {
    const pull = await githubSend<unknown>(
      deps,
      "POST",
      `${repoPath}/pulls`,
      token,
      {
        title,
        head: branch,
        base: defaultBranch,
        body,
      },
    );
    return answer(pullAnswer(pull), true);
  } catch (error) {
    // A pull request opened by a second click in the meantime gives 422.
    if (error instanceof GitHubError && error.status === 422) {
      const raced = await findOpenPull(deps, repoPath, owner, branch, token);
      if (raced !== undefined) {
        return answer(raced, false);
      }
    }
    throw error;
  }
}

export function shaOf(value: unknown): string {
  const sha = isRecord(value) ? value.sha : undefined;
  if (typeof sha !== "string" || sha === "") {
    throw new GitHubError(200);
  }
  return sha;
}
