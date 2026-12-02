import { readEnv, type Deps, type Env } from "./_lib/env.js";
import { GitHubError, githubGet, githubGetRaw } from "./_lib/github.js";
import { repoInstallationToken } from "./_lib/github-app.js";
import { clearCookie, errorResponse, methodNotAllowed } from "./_lib/http.js";
import {
  GITHUB_FAILED,
  missingLockfile,
  runScan,
  SERVER_ERROR,
  validRepoName,
} from "./_lib/scan-run.js";
import { loadSession, SESSION_COOKIE } from "./_lib/session.js";

const SIGNED_OUT = {
  error: "You are not signed in.",
  nextStep: "Sign in with GitHub at /api/auth/login.",
};

const SIGN_IN_AGAIN = {
  error: "Your GitHub sign-in has ended.",
  nextStep: "Sign in again at /api/auth/login.",
};

const BAD_BODY = {
  error: "The request body must be JSON with a GitHub owner and repo name.",
  nextStep: 'Send { "owner": "...", "repo": "..." }.',
};

function cannotSee(env: Env): { error: string; nextStep: string } {
  return {
    error: "Lich cannot see this repo.",
    nextStep: `Install the Lich GitHub App on it: https://github.com/apps/${encodeURIComponent(env.appSlug)}/installations/new`,
  };
}

async function readNames(
  request: Request,
): Promise<{ owner: string; repo: string } | undefined> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const { owner, repo } = body as Record<string, unknown>;
  if (
    typeof owner !== "string" ||
    typeof repo !== "string" ||
    !validRepoName(owner, repo)
  ) {
    return undefined;
  }
  return { owner, repo };
}

export function createScan(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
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
        // GitHub refresh tokens work once, so a refreshed cookie must reach
        // the browser on every answer from here on.
        const withCookie = (response: Response): Response => {
          if (loaded.setCookie !== undefined) {
            response.headers.append("Set-Cookie", loaded.setCookie);
          }
          return response;
        };

        const names = await readNames(request);
        if (names === undefined) {
          return withCookie(errorResponse(400, BAD_BODY));
        }
        const { owner, repo } = names;
        const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

        let lockfileText: string | undefined;
        let packageJsonText: string | undefined;
        let installToken: string;
        try {
          await githubGet<unknown>(deps, repoPath, loaded.session.token);
          installToken = await repoInstallationToken(deps, env, owner, repo);
          lockfileText = await githubGetRaw(
            deps,
            `${repoPath}/contents/package-lock.json`,
            installToken,
          );
          if (lockfileText !== undefined) {
            packageJsonText = await githubGetRaw(
              deps,
              `${repoPath}/contents/package.json`,
              installToken,
            );
          }
          if (lockfileText === undefined) {
            const listing = await githubGet<unknown>(deps, `${repoPath}/contents`, installToken).catch((error: unknown) => {
              if (error instanceof GitHubError && (error.status === 404 || error.status === 409)) return [];
              throw error;
            });
            return withCookie(errorResponse(422, missingLockfile(listing)));
          }
        } catch (error) {
          if (error instanceof GitHubError && (error.status === 403 || error.status === 404)) {
            return withCookie(errorResponse(error.status, cannotSee(env)));
          }
          if (error instanceof GitHubError && error.status === 401) {
            // The user token is dead. Clear the cookie instead of resending it.
            return errorResponse(401, SIGN_IN_AGAIN, {
              "Set-Cookie": clearCookie(SESSION_COOKIE),
            });
          }
          if (error instanceof GitHubError || error instanceof TypeError) {
            return withCookie(errorResponse(502, GITHUB_FAILED));
          }
          throw error;
        }
        const input: Parameters<typeof runScan>[2] = {
          lockfileText,
          // The packages' own repos are read with the scan token, as the public scan reads them;
          // the repo's token can only read the repo itself.
          githubToken: env.scanToken ?? installToken,
        };
        if (packageJsonText !== undefined) {
          input.packageJsonText = packageJsonText;
        }
        return withCookie(await runScan(deps, env, input));
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createScan({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
