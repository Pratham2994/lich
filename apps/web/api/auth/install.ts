import { readEnv, type Deps } from "../_lib/env.js";
import { errorResponse, methodNotAllowed, redirect } from "../_lib/http.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

export function createInstall(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    // Async so every route has the same shape, even though install awaits nothing.
    // eslint-disable-next-line @typescript-eslint/require-await
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      try {
        const env = readEnv(deps.env);
        // After the install GitHub sends the user to the callback, which signs them in.
        return redirect(
          `https://github.com/apps/${encodeURIComponent(env.appSlug)}/installations/new`,
          [],
        );
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createInstall({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
