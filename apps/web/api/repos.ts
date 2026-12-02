import { readEnv, type Deps } from "./_lib/env.js";
import { GitHubError, githubGetPages } from "./_lib/github.js";
import { clearCookie, errorResponse, methodNotAllowed } from "./_lib/http.js";
import { createLockfiles } from "./_lib/lockfiles.js";
import { loadSession, SESSION_COOKIE } from "./_lib/session.js";

export interface Repo {
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  installationId: number;
  /** When code was last pushed, as GitHub's ISO time, or null for an empty repo. */
  pushedAt: string | null;
  /** GitHub's main language for the repo, or null when it has none. */
  language: string | null;
  archived: boolean;
}

export interface ReposAnswer {
  repos: Repo[];
  installUrl: string;
}

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

const SIGNED_OUT = {
  error: "You are not signed in.",
  nextStep: "Sign in with GitHub at /api/auth/login.",
};

const SIGN_IN_AGAIN = {
  error: "Your GitHub sign-in has ended.",
  nextStep: "Sign in again at /api/auth/login.",
};

const GITHUB_FAILED = {
  error: "GitHub did not answer as expected.",
  nextStep: "Try again in a few minutes.",
};

/** GitHub answered 2xx but the JSON did not have the fields this route needs. */
class ShapeError extends Error {
  constructor() {
    super("GitHub answer has an unexpected shape");
    this.name = "ShapeError";
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new ShapeError();
  }
  return value as Record<string, unknown>;
}

function listUnder(page: unknown, field: string): unknown[] {
  const items = asRecord(page)[field];
  if (!Array.isArray(items)) {
    throw new ShapeError();
  }
  return items;
}

function pickInstallationIds(page: unknown): number[] {
  return listUnder(page, "installations").map((item) => {
    const id = asRecord(item).id;
    // The id goes into a URL path, so only a positive whole number is safe.
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      throw new ShapeError();
    }
    return id;
  });
}

function text(value: unknown): string {
  if (typeof value !== "string") {
    throw new ShapeError();
  }
  return value;
}

function pickRepos(installationId: number): (page: unknown) => Repo[] {
  return (page) =>
    listUnder(page, "repositories").map((item) => {
      const record = asRecord(item);
      if (typeof record.private !== "boolean") {
        throw new ShapeError();
      }
      return {
        owner: text(asRecord(record.owner).login),
        name: text(record.name),
        fullName: text(record.full_name),
        private: record.private,
        defaultBranch: text(record.default_branch),
        installationId,
        pushedAt: typeof record.pushed_at === "string" ? record.pushed_at : null,
        language: typeof record.language === "string" ? record.language : null,
        archived: record.archived === true,
      };
    });
}

export function createRepos(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      // ?lockfiles=a/b,c/d asks which lockfile each repo has; it shares this function.
      if (new URL(request.url).searchParams.has("lockfiles")) {
        return createLockfiles(deps).fetch(request);
      }
      try {
        const env = readEnv(deps.env);
        const loaded = await loadSession(request, deps, env);
        if ("signedOut" in loaded) {
          return errorResponse(401, SIGNED_OUT);
        }
        if ("refreshFailed" in loaded) {
          return errorResponse(401, SIGN_IN_AGAIN, {
            "Set-Cookie": clearCookie(SESSION_COOKIE),
          });
        }
        const token = loaded.session.token;

        let repos: Repo[];
        try {
          const ids = await githubGetPages(
            deps,
            "/user/installations",
            token,
            pickInstallationIds,
          );
          repos = [];
          for (const id of ids) {
            const found = await githubGetPages(
              deps,
              `/user/installations/${id}/repositories`,
              token,
              pickRepos(id),
            );
            repos.push(...found);
          }
        } catch (error) {
          // A 401 means GitHub no longer accepts the user token, so the session is dead.
          if (error instanceof GitHubError && error.status === 401) {
            return errorResponse(401, SIGN_IN_AGAIN, {
              "Set-Cookie": clearCookie(SESSION_COOKIE),
            });
          }
          // A fetch that throws (TypeError, network failure) is also GitHub failing to answer.
          if (
            error instanceof GitHubError ||
            error instanceof ShapeError ||
            error instanceof TypeError
          ) {
            // GitHub refresh tokens work once, so a refreshed cookie must still
            // reach the browser or the next request cannot refresh.
            const headers =
              loaded.setCookie === undefined
                ? undefined
                : { "Set-Cookie": loaded.setCookie };
            return errorResponse(502, GITHUB_FAILED, headers);
          }
          throw error;
        }

        const answer: ReposAnswer = {
          repos,
          installUrl: `https://github.com/apps/${encodeURIComponent(env.appSlug)}/installations/new`,
        };
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (loaded.setCookie !== undefined) {
          headers.append("Set-Cookie", loaded.setCookie);
        }
        return Response.json(answer, { status: 200, headers });
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createRepos({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
