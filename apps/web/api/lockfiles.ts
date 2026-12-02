import { readEnv, type Deps } from "./_lib/env.js";
import { GitHubError, githubGet } from "./_lib/github.js";
import { clearCookie, errorResponse, methodNotAllowed } from "./_lib/http.js";
import { validRepoName } from "./_lib/scan-run.js";
import { loadSession, SESSION_COOKIE } from "./_lib/session.js";

// Which lockfile each repo has at its root, so the film cabinet recommends only
// repos Lich can scan. One small root listing per repo, read with the user's own
// token, never the lockfile itself.

/** "npm": package-lock.json, the one Lich reads. "other": yarn or pnpm only. "none": no lockfile. "unknown": GitHub did not say. */
export type LockKind = "npm" | "other" | "none" | "unknown";

/** At most this many repos per request, and this many GitHub calls at once. */
const MAX_REPOS = 100;
const AT_ONCE = 8;

const SIGNED_OUT = {
  error: "You are not signed in.",
  nextStep: "Sign in with GitHub at /api/auth/login.",
};

const SIGN_IN_AGAIN = {
  error: "Your GitHub sign-in has ended.",
  nextStep: "Sign in again at /api/auth/login.",
};

const BAD_QUERY = {
  error: "The repos query must list owner/name pairs, separated by commas.",
  nextStep: "Send ?repos=owner/name,owner/name.",
};

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

function readRepos(url: URL): { owner: string; name: string }[] | undefined {
  const raw = url.searchParams.get("repos");
  if (raw === null || raw === "") return undefined;
  const pairs = raw.split(",").map((slug) => {
    const [owner = "", name = "", extra] = slug.split("/");
    return extra === undefined && validRepoName(owner, name) ? { owner, name } : undefined;
  });
  if (pairs.length > MAX_REPOS || pairs.some((p) => p === undefined)) return undefined;
  return pairs as { owner: string; name: string }[];
}

function kindOf(listing: unknown): LockKind {
  if (!Array.isArray(listing)) return "unknown";
  const names = new Set(listing.map((item) => (typeof item === "object" && item !== null ? (item as { name?: unknown }).name : undefined)));
  if (names.has("package-lock.json")) return "npm";
  if (names.has("yarn.lock") || names.has("pnpm-lock.yaml")) return "other";
  return "none";
}

export function createLockfiles(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      try {
        const env = readEnv(deps.env);
        const loaded = await loadSession(request, deps, env);
        if ("signedOut" in loaded) {
          return errorResponse(401, SIGNED_OUT);
        }
        if ("refreshFailed" in loaded) {
          return errorResponse(401, SIGN_IN_AGAIN, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
        }
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (loaded.setCookie !== undefined) headers.append("Set-Cookie", loaded.setCookie);

        const repos = readRepos(new URL(request.url));
        if (repos === undefined) {
          return errorResponse(400, BAD_QUERY, Object.fromEntries(headers));
        }

        const kinds: Record<string, LockKind> = {};
        let dead = false;
        const queue = [...repos];
        const worker = async (): Promise<void> => {
          for (let next = queue.shift(); next !== undefined && !dead; next = queue.shift()) {
            const slug = `${next.owner}/${next.name}`;
            try {
              const listing = await githubGet<unknown>(
                deps,
                `/repos/${encodeURIComponent(next.owner)}/${encodeURIComponent(next.name)}/contents/`,
                loaded.session.token,
              );
              kinds[slug] = kindOf(listing);
            } catch (error) {
              // An empty repo answers 404 for its root: it has no lockfile.
              if (error instanceof GitHubError && error.status === 404) kinds[slug] = "none";
              else if (error instanceof GitHubError && error.status === 401) dead = true;
              else kinds[slug] = "unknown";
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, repos.length) }, worker));
        if (dead) {
          return errorResponse(401, SIGN_IN_AGAIN, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
        }
        return Response.json({ kinds }, { status: 200, headers });
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createLockfiles({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
