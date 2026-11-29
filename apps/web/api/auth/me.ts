import { readEnv, type Deps } from "../_lib/env.js";
import { clearCookie, errorResponse, methodNotAllowed } from "../_lib/http.js";
import { loadSession, SESSION_COOKIE } from "../_lib/session.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

// Being signed out is an answer, not an error: a 401 here showed as a red console error on every
// page a signed-out visitor opened. Other routes still answer 401 when they need a session.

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
          return Response.json({ signedIn: false }, { status: 200, headers: { "Cache-Control": "no-store" } });
        }
        if ("refreshFailed" in loaded) {
          // The GitHub session ended: signed out, and the dead cookie goes.
          return Response.json(
            { signedIn: false },
            { status: 200, headers: { "Cache-Control": "no-store", "Set-Cookie": clearCookie(SESSION_COOKIE) } },
          );
        }
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (loaded.setCookie !== undefined) {
          headers.append("Set-Cookie", loaded.setCookie);
        }
        // Only the public profile goes out; the token stays in the sealed cookie.
        return Response.json(
          {
            signedIn: true,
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
