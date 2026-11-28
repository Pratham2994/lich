import { readEnv, type Deps } from "../_lib/env.js";
import { clearCookie, errorResponse, methodNotAllowed } from "../_lib/http.js";
import { SESSION_COOKIE } from "../_lib/session.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

const BAD_ORIGIN = {
  error: "The sign-out request did not come from this site.",
  nextStep: "Sign out from the Lich website.",
};

export function createLogout(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    // Async so every route has the same shape, although nothing here awaits.
    // eslint-disable-next-line @typescript-eslint/require-await
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
      }
      try {
        const env = readEnv(deps.env);
        // An exact Origin match blocks cross-site sign-out without a CSRF token.
        if (request.headers.get("Origin") !== env.baseUrl) {
          return errorResponse(403, BAD_ORIGIN);
        }
        return new Response(null, {
          status: 204,
          headers: { "Set-Cookie": clearCookie(SESSION_COOKIE) },
        });
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createLogout({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
