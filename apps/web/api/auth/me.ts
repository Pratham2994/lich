import { readEnv, type Deps } from "../_lib/env.js";
import { clearCookie, errorResponse, methodNotAllowed } from "../_lib/http.js";
import { loadSession, SESSION_COOKIE } from "../_lib/session.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

const SIGNED_OUT = {
  error: "You are not signed in.",
  nextStep: "Sign in at /api/auth/login.",
};

const SESSION_ENDED = {
  error: "Your GitHub session has ended.",
  nextStep: "Sign in again at /api/auth/login.",
};

export function createMe(deps: Deps): {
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
          return errorResponse(401, SESSION_ENDED, {
            "Set-Cookie": clearCookie(SESSION_COOKIE),
          });
        }
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (loaded.setCookie !== undefined) {
          headers.append("Set-Cookie", loaded.setCookie);
        }
        // Only the public profile goes out; the token stays in the sealed cookie.
        return Response.json(
          {
            login: loaded.session.login,
            avatarUrl: loaded.session.avatarUrl,
          },
          { status: 200, headers },
        );
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createMe({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
