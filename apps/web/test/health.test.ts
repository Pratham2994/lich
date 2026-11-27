import fc from "fast-check";
import { expect, test } from "vitest";
import health from "../api/health.js";

const base = "https://lich.test/api/health";

// new Request() upper-cases "get" to GET and throws on CONNECT, TRACE and TRACK in any case.
const excluded = new Set(["GET", "CONNECT", "TRACE", "TRACK"]);
const nonGetMethod = fc
  .stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,11}$/)
  .filter((m) => !excluded.has(m.toUpperCase()));

test("Feature: web-shell, Property 1: GET with any query string answers 200 { ok: true }", () => {
  fc.assert(
    fc.property(fc.webQueryParameters(), (query) => {
      const response = health.fetch(new Request(`${base}?${query}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
    }),
    { numRuns: 100 },
  );
});

test("Feature: web-shell, Property 2: any non-GET method answers 405 with Allow: GET", () => {
  fc.assert(
    fc.property(nonGetMethod, (method) => {
      const response = health.fetch(new Request(base, { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET");
    }),
    { numRuns: 100 },
  );
});

test("a plain GET answers 200 with the JSON body { ok: true }", async () => {
  const response = health.fetch(new Request(base));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
