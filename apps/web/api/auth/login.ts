import { readEnv, type Deps } from "../_lib/env.js";
import {
  errorResponse,
  methodNotAllowed,
  redirect,
  serialiseCookie,
} from "../_lib/http.js";
import { newState, RETURN_COOKIE, returnPath, STATE_COOKIE } from "../_lib/session.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

const AUTHORISE_URL = "https://github.com/login/oauth/authorize";
// Ten minutes is long enough to finish sign-in on GitHub and short enough to limit replay.
const STATE_MAX_AGE = 600;

export function createLogin(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    // Async so every route has the same shape, even though login awaits nothing.
    // eslint-disable-next-line @typescript-eslint/require-await
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      try {
        const env = readEnv(deps.env);
        const state = newState();
        const query = new URLSearchParams({
          client_id: env.clientId,
          redirect_uri: `${env.baseUrl}/api/auth/callback`,
          state,
        });
        const cookies = [serialiseCookie(STATE_COOKIE, state, STATE_MAX_AGE)];
        // A login with no `to` (the one after an app install) keeps the page asked for before it.
        const to = returnPath(new URL(request.url).searchParams.get("to"));
        if (to !== undefined) cookies.push(serialiseCookie(RETURN_COOKIE, encodeURIComponent(to), STATE_MAX_AGE));
        return redirect(`${AUTHORISE_URL}?${query.toString()}`, cookies);
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createLogin({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
