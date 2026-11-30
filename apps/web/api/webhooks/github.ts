import { createHmac, timingSafeEqual } from "node:crypto";

import { readEnv, type Deps } from "../_lib/env.js";
import { errorResponse, methodNotAllowed } from "../_lib/http.js";
import { mergedRevive, shareSoul } from "../_lib/soul-share.js";

const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

const BAD_SIGNATURE = {
  error: "The webhook signature is missing or wrong.",
  nextStep: "Send the request from GitHub with the app's webhook secret.",
};

function signatureMatches(
  secret: string,
  body: string,
  header: string | null,
): boolean {
  if (header === null) {
    return false;
  }
  const expected = Buffer.from(
    "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
  );
  const given = Buffer.from(header);
  // timingSafeEqual throws on unequal lengths, and length alone reveals nothing secret.
  if (given.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(given, expected);
}

export function createWebhook(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
      }
      try {
        const env = readEnv(deps.env);
        // The signature covers the exact bytes, so the body must not be parsed first.
        const body = await request.text();
        const header = request.headers.get("X-Hub-Signature-256");
        if (!signatureMatches(env.webhookSecret, body, header)) {
          return errorResponse(401, BAD_SIGNATURE);
        }
        // A merged revive pull request in a public repo sends its soul to the afterlife. Every
        // other signed event is accepted and dropped.
        let payload: unknown;
        try {
          payload = JSON.parse(body);
        } catch {
          return new Response(null, { status: 204 });
        }
        const merged = mergedRevive(request.headers.get("X-GitHub-Event"), payload);
        if (merged === null) return new Response(null, { status: 204 });
        const url = await shareSoul(deps, env, merged);
        return Response.json({ soulPull: url }, { status: 200 });
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createWebhook({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
