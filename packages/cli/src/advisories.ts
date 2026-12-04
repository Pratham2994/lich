// Advisory facts for the investigator: the soul names no advisory, so the Power's `advisories`
// tool asks OSV (the same advisory data the scanner's cross-check agrees with) for this package
// and the installed version. One request, no token.
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";

const OSV_QUERY = "https://api.osv.dev/v1/query";
const TIMEOUT_MS = 15_000;
const DETAILS_LIMIT = 2000;
const REFERENCE_LIMIT = 5;

export interface AdvisoryFacts {
  id: string;
  aliases: string[];
  summary: string;
  details: string;
  cwes: string[];
  severity: string; // the GitHub review's level, lower case, or "unknown"
  ranges: string[];
  fixed: string; // the first fixed version, or "none"
  references: string[];
}

interface OsvEvent {
  introduced?: string;
  fixed?: string;
  last_affected?: string;
}

interface OsvVuln {
  id?: unknown;
  aliases?: unknown;
  summary?: unknown;
  details?: unknown;
  database_specific?: { cwe_ids?: unknown; severity?: unknown };
  affected?: { package?: { name?: unknown; ecosystem?: unknown }; ranges?: { events?: OsvEvent[] }[] }[];
  references?: { url?: unknown }[];
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

function rangeText(events: OsvEvent[]): string {
  const from = events.find((e) => e.introduced !== undefined)?.introduced ?? "0";
  const fixed = events.find((e) => e.fixed !== undefined)?.fixed;
  const last = events.find((e) => e.last_affected !== undefined)?.last_affected;
  if (fixed !== undefined) return `>=${from} <${fixed} (fixed in ${fixed})`;
  if (last !== undefined) return `>=${from} <=${last} (no fixed version)`;
  return `>=${from} (no fixed version)`;
}

export function toFacts(pkg: string, vuln: OsvVuln): AdvisoryFacts | undefined {
  if (typeof vuln.id !== "string") return undefined;
  const details = typeof vuln.details === "string" ? vuln.details.trim() : "";
  const affected = (vuln.affected ?? []).filter((a) => a.package?.name === pkg && a.package.ecosystem === "npm");
  const events = affected.flatMap((a) => (a.ranges ?? []).flatMap((r) => r.events ?? []));
  const severity = vuln.database_specific?.severity;
  return {
    id: vuln.id,
    aliases: strings(vuln.aliases),
    summary: typeof vuln.summary === "string" ? vuln.summary : "",
    details: details.length <= DETAILS_LIMIT ? details : `${details.slice(0, DETAILS_LIMIT)}...`,
    cwes: strings(vuln.database_specific?.cwe_ids),
    severity: typeof severity === "string" && severity !== "" ? severity.toLowerCase() : "unknown",
    ranges: affected.flatMap((a) => (a.ranges ?? []).map((r) => rangeText(r.events ?? []))),
    references: (vuln.references ?? [])
      .map((r) => r.url)
      .filter((u): u is string => typeof u === "string")
      .slice(0, REFERENCE_LIMIT),
    fixed: events.find((e) => e.fixed !== undefined)?.fixed ?? "none",
  };
}

export async function fetchAdvisories(pkg: string, version: string): Promise<AdvisoryFacts[]> {
  let res: Response;
  try {
    res = await fetch(OSV_QUERY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ package: { name: pkg, ecosystem: "npm" }, version }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new CliError(
      `The advisory lookup at api.osv.dev failed: ${err instanceof Error ? err.message : String(err)}`,
      "Check the network and call advisories again",
      EXIT.usage,
    );
  }
  if (!res.ok) {
    throw new CliError(`The advisory lookup at api.osv.dev answered ${res.status}`, "Call advisories again later", EXIT.usage);
  }
  const body = (await res.json()) as { vulns?: OsvVuln[] };
  return (body.vulns ?? []).flatMap((v) => toFacts(pkg, v) ?? []);
}

export function advisoriesText(pkg: string, version: string, facts: AdvisoryFacts[]): string {
  if (facts.length === 0) return `OSV lists no advisory for ${pkg}@${version}.`;
  const lines = [`${facts.length} advisor${facts.length === 1 ? "y" : "ies"} for ${pkg}@${version} (source: OSV):`];
  for (const f of facts) {
    lines.push("");
    lines.push(`${f.id}${f.aliases.length > 0 ? ` (${f.aliases.join(", ")})` : ""}: ${f.summary || "no summary"}`);
    if (f.severity !== "unknown") lines.push(`Severity: ${f.severity}`);
    if (f.cwes.length > 0) lines.push(`Weakness: ${f.cwes.join(", ")}`);
    if (f.ranges.length > 0) lines.push(`Affected: ${f.ranges.join("; ")}`);
    if (f.details !== "") lines.push(`Details: ${f.details}`);
    for (const url of f.references) lines.push(`Link: ${url}`);
  }
  lines.push("");
  lines.push("Key attack inputs for open_case by these IDs.");
  return lines.join("\n");
}
