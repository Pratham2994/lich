import { timingSafeEqual } from "node:crypto";

import { ConfigError, readEnv, type Deps } from "../_lib/env.js";
import { exchangeCode, githubGet, type TokenAnswer } from "../_lib/github.js";
import {
  clearCookie,
  errorResponse,
  methodNotAllowed,
  readCookie,
  redirect,
} from "../_lib/http.js";
import {
  STATE_COOKIE,
  cookieKey,
  sessionCookie,
  sessionFromTokens,
  type GitHubUser,
} from "../_lib/session.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

const BAD_REQUEST = {
  error: "The sign-in answer from GitHub is missing a part or does not match.",
  nextStep: "Sign in again at /api/auth/login.",
};

const GITHUB_FAILED = {
  error: "GitHub did not complete the sign-in.",
  nextStep: "Try again later, or sign in again at /api/auth/login.",
};

function stateMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on unequal lengths, and length alone reveals nothing secret.
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

function toUser(body: unknown): GitHubUser | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.login !== "string" ||
    record.login === "" ||
    typeof record.avatar_url !== "string"
  ) {
    return undefined;
  }
  return { login: record.login, avatar_url: record.avatar_url };
}

export function createCallback(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      // The state is single use, so every answer past the method check clears it.
      const clearState = clearCookie(STATE_COOKIE);
      try {
        const env = readEnv(deps.env);
        const query = new URL(request.url).searchParams;
        const code = query.get("code");
        const state = query.get("state");
        const expected = readCookie(request, STATE_COOKIE);
        const stateOk =
          state !== null &&
          expected !== undefined &&
          expected !== "" &&
          stateMatches(state, expected);
        // An error answer never bounces, so a cancelled authorisation cannot loop.
        if (!query.has("error") && !stateOk && query.has("setup_action")) {
          // GitHub sends the user here after installing the app, with no state.
          // The code is never exchanged; a fresh login brings back a code with our state.
          return redirect("/api/auth/login", [clearState]);
        }
        if (query.has("error") || !stateOk || code === null || code === "") {
          return errorResponse(400, BAD_REQUEST, { "Set-Cookie": clearState });
        }

        let tokens: TokenAnswer;
        let user: GitHubUser | undefined;
        try {
          tokens = await exchangeCode(deps, env, code);
          user = toUser(
            await githubGet<unknown>(deps, "/user", tokens.access_token),
          );
        } catch {
          // GitHubError carries only a status, and fetch errors are dropped, so no token or code leaks.
          return errorResponse(502, GITHUB_FAILED, { "Set-Cookie": clearState });
        }
        if (user === undefined) {
          return errorResponse(502, GITHUB_FAILED, { "Set-Cookie": clearState });
        }

        const session = sessionFromTokens(tokens, user, deps.now());
        const cookie = sessionCookie(
          session,
          cookieKey(env.cookieSecret),
          tokens.refresh_token_expires_in,
        );
        return redirect("/repos", [clearState, cookie]);
      } catch (error) {
        // A config error sets no cookie, matching the design's error table.
        if (error instanceof ConfigError) {
          return errorResponse(500, SERVER_ERROR);
        }
        return errorResponse(500, SERVER_ERROR, { "Set-Cookie": clearState });
      }
    },
  };
}

export default createCallback({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
