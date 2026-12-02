export interface ErrorBody {
  error: string;
  nextStep: string;
  code?: string;
}

// The api tsconfig has no DOM lib, so HeadersInit is not a global name here.
type HeadersInit = ConstructorParameters<typeof Headers>[0];

export function errorResponse(
  status: number,
  body: ErrorBody,
  headers?: HeadersInit,
): Response {
  return Response.json(body, { status, headers });
}

// Matches health.ts: an empty body with the Allow header.
export function methodNotAllowed(allow: "GET" | "POST" | "GET, POST"): Response {
  return new Response(null, { status: 405, headers: { Allow: allow } });
}

// Callers pass only fixed targets (GitHub addresses, /repos or /api/auth/login),
// never a value read from the request, so this cannot become an open redirect.
export function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location });
  // Each cookie needs its own Set-Cookie header; joining them would break parsing.
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 302, headers });
}

// The __Host- cookie prefix requires Secure and Path=/ with no Domain, so
// these flags are fixed for every cookie.
const COOKIE_FLAGS = "HttpOnly; Secure; SameSite=Lax; Path=/";

export function serialiseCookie(
  name: string,
  value: string,
  maxAge?: number,
): string {
  const parts = [`${name}=${value}`];
  if (maxAge !== undefined) {
    parts.push(`Max-Age=${Math.floor(maxAge)}`);
  }
  parts.push(COOKIE_FLAGS);
  return parts.join("; ");
}

export function clearCookie(name: string): string {
  return serialiseCookie(name, "", 0);
}

export function readCookie(
  request: Request,
  name: string,
): string | undefined {
  const header = request.headers.get("Cookie");
  if (header === null) {
    return undefined;
  }
  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index === -1) {
      continue;
    }
    if (pair.slice(0, index).trim() === name) {
      return pair.slice(index + 1).trim();
    }
  }
  return undefined;
}
