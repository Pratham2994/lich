// The Lich MCP tools. They call the same case functions as the commands and never import a
// command module. Answers carry only result fields, never soul calls or the environment.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { attackEntries as entriesOf, attackInputs as inputsOf } from "@lich/checker";
import type { AdvisoryAttack, AttackMap, JsonValue } from "@lich/checker";
import { testExitWarning } from "@lich/recorder";
import { caseReport, openCase, runCaseCheck, type CaseCheck } from "../case.js";
import { CliError } from "../errors.js";
import { EXIT } from "../exit-codes.js";
import { NEXT_NODE_STEP } from "../next-node.js";
import { casePaths } from "../proof-io.js";
import { vendorRevival } from "../vendor.js";

export interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const LINE_LIMIT = 500;

export const NEXT_NODE_LINE = `The node-versions check did not run: no other Node major was found. Next: ${NEXT_NODE_STEP}`;

const PACKAGE_PROP = { type: "string", description: "npm name of the dead package, for example url-regex" } as const;

export const TOOLS = [
  {
    name: "open_case",
    description:
      "Open a Lich case for a dead package: record the soul if missing, unpack the old version into the revival folder and write the fix spec.",
    inputSchema: {
      type: "object",
      properties: {
        package: PACKAGE_PROP,
        attackInputs: {
          type: "object",
          description:
            "Inputs that trigger each advisory, keyed by advisory ID. Either a list of input strings, or { inputs, entries } where each entry gives the arguments for the package's main export that build the vulnerable value, for example { args: [{ strict: false }] }",
          additionalProperties: {
            oneOf: [
              { type: "array", items: { type: "string" } },
              {
                type: "object",
                properties: {
                  inputs: { type: "array", items: { type: "string" } },
                  entries: {
                    type: "array",
                    items: { type: "object", properties: { args: { type: "array" } }, required: ["args"] },
                  },
                },
                required: ["inputs", "entries"],
              },
            ],
          },
        },
      },
      required: ["package"],
    },
  },
  {
    name: "check",
    description: "Check the revival folder against the soul with the Lich checker. The checker decides whether the fix passes.",
    inputSchema: { type: "object", properties: { package: PACKAGE_PROP }, required: ["package"] },
  },
  {
    name: "report",
    description: "Show the proof report summary and the diff of the revival against the old version. Closes the case when the check passed.",
    inputSchema: { type: "object", properties: { package: PACKAGE_PROP }, required: ["package"] },
  },
  {
    name: "record",
    description: "Run the project's tests again and record a new soul for the package.",
    inputSchema: { type: "object", properties: { package: PACKAGE_PROP }, required: ["package"] },
  },
  {
    name: "install",
    description:
      "After a passing check, put the revival in this project: the fixed copy in .lich/revivals/, the proof in .lich/proof/, and package.json pointing the package at it.",
    inputSchema: { type: "object", properties: { package: PACKAGE_PROP }, required: ["package"] },
  },
] as const;

function text(body: string): ToolResult {
  return { content: [{ type: "text", text: body }] };
}

function toolError(body: string): ToolResult {
  return { isError: true, content: [{ type: "text", text: body }] };
}

function argError(name: string, problem: string): ToolResult {
  return toolError(`Argument ${name}: ${problem}`);
}

function cut(value: string): string {
  return value.length <= LINE_LIMIT ? value : `${value.slice(0, LINE_LIMIT)}...`;
}

function readPackage(args: Record<string, unknown>): string | ToolResult {
  const pkg = args["package"];
  if (pkg === undefined) return argError("package", "missing");
  if (typeof pkg !== "string") return argError("package", "must be a string");
  if (!NPM_NAME.test(pkg)) return argError("package", `${JSON.stringify(cut(pkg))} is not a valid npm package name`);
  return pkg;
}

function readAttackInputs(value: unknown): AttackMap | undefined | ToolResult {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return argError("attackInputs", "must be an object of advisory IDs to arrays of strings");
  }
  const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((i) => typeof i === "string");
  const map: Record<string, AdvisoryAttack> = {};
  for (const [id, attack] of Object.entries(value as Record<string, unknown>)) {
    if (isStrings(attack)) {
      map[id] = attack;
      continue;
    }
    const obj = typeof attack === "object" && attack !== null && !Array.isArray(attack) ? (attack as Record<string, unknown>) : undefined;
    const entries = obj?.["entries"];
    const entriesOk =
      Array.isArray(entries) &&
      entries.every((e) => typeof e === "object" && e !== null && !Array.isArray(e) && Array.isArray((e as Record<string, unknown>)["args"]));
    if (obj === undefined || !isStrings(obj["inputs"]) || !entriesOk) {
      return argError("attackInputs", `${JSON.stringify(cut(id))} must be an array of strings or { inputs, entries }`);
    }
    map[id] = {
      inputs: obj["inputs"],
      entries: (entries as Record<string, unknown>[]).map((e) => ({ args: e["args"] as JsonValue[] })),
    };
  }
  return map;
}

function isResult(value: unknown): value is ToolResult {
  return typeof value === "object" && value !== null && "content" in value;
}

// The recorder runs the project's tests with inherited stdio, and stdout here is the MCP channel.
// So recording runs in a child `lich-cli record --json`, whose output all goes to our stderr. The
// child calls the same recorder code as `lich-cli record`.
function recordInChild(projectDir: string, pkg: string): Promise<{ soul: string; calls: number; exitCode: number }> {
  // The bundle is one file, so this is dist/bin.js.
  const bin = fileURLToPath(import.meta.url);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, "record", pkg, "--cwd", projectDir, "--json"], {
      cwd: projectDir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      process.stderr.write(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
      process.stderr.write(chunk);
    });
    child.once("error", (e) => reject(new CliError(`lich-cli record did not start: ${e.message}`, "Run `lich-cli record` in a terminal", EXIT.usage)));
    child.once("close", (code) => {
      // The JSON result is the last stdout line that parses; the tests may print before it.
      for (const line of out.split("\n").reverse()) {
        try {
          const doc = JSON.parse(line) as { soulPath?: unknown; calls?: unknown; exitCode?: unknown };
          if (code === 0 && typeof doc.soulPath === "string" && typeof doc.calls === "number" && typeof doc.exitCode === "number") {
            resolve({ soul: doc.soulPath, calls: doc.calls, exitCode: doc.exitCode });
            return;
          }
        } catch {
          // not the result line
        }
      }
      const msg = /^error: (.*)$/m.exec(err)?.[1] ?? `lich-cli record exited with code ${code ?? "none"}`;
      const next = /^Next step: (.*)$/m.exec(err)?.[1] ?? `Run \`lich-cli record ${pkg}\` in a terminal`;
      reject(new CliError(msg, next, EXIT.usage));
    });
  });
}

function checkText(res: CaseCheck): string {
  const lines = [`Verdict: ${res.verdict}`, `${res.matched} of ${res.replayed} calls match`];
  const f = res.shortestFailing;
  if (f !== null) {
    lines.push("Shortest failing example:");
    lines.push(`input: ${cut(JSON.stringify(f.input))}`);
    lines.push(`old: ${cut(JSON.stringify(f.oldOutcome))}`);
    lines.push(`new: ${cut(JSON.stringify(f.newOutcome))}`);
  }
  if (res.nextNodeMissing) lines.push(NEXT_NODE_LINE);
  lines.push(`Report: ${res.reportPath}`);
  return lines.join("\n");
}

async function run(projectDir: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const pkg = readPackage(args);
  if (isResult(pkg)) return pkg;
  switch (name) {
    case "open_case": {
      const attackInputs = readAttackInputs(args["attackInputs"]);
      if (isResult(attackInputs)) return attackInputs;
      // Recorded here first, so openCase never runs the tests in this process.
      if (!existsSync(casePaths(projectDir, pkg).soul)) await recordInChild(projectDir, pkg);
      const res = await openCase(projectDir, pkg, attackInputs);
      const lines = [
        `Opened the case for ${pkg}: ${res.calls} recorded calls.`,
        `Advisory IDs: ${res.advisoryIds.length > 0 ? res.advisoryIds.join(", ") : "none"}`,
        `Revival folder${res.revivalKept ? " (kept from before)" : ""}: ${res.revival}`,
        `Pins: ${res.pins}`,
        `Attacks: ${res.attacks ?? "none"}`,
        `Spec: ${res.spec}`,
        ...res.warnings.map((w) => `Warning: ${w}`),
      ];
      return text(lines.join("\n"));
    }
    case "check":
      return text(checkText(await runCaseCheck(projectDir, pkg)));
    case "report": {
      const res = await caseReport(projectDir, pkg);
      const attackLines = Object.entries(res.attackInputs).flatMap(([id, attack]) => [
        ...inputsOf(attack).map((i) => `${id}: ${cut(JSON.stringify(i))}`),
        ...entriesOf(attack).map((e) => `${id}: entry ${cut(JSON.stringify(e.args))}`),
      ]);
      const lines = [
        res.summary,
        `Audit log lines: ${res.auditLines}`,
        `AI credits: ${res.aiCredits}`,
        `Attack inputs (${res.attackSource}):`,
        ...(attackLines.length > 0 ? attackLines : ["none"]),
        res.closed ? "The check passed, so the case is now closed." : "The case stays open until the check passes.",
        "Diff:",
        res.diff === "" ? "(no differences)" : res.diff,
      ];
      return text(lines.join("\n"));
    }
    case "record": {
      const res = await recordInChild(projectDir, pkg);
      const lines = [`Recorded ${res.calls} calls into ${res.soul}`];
      if (res.exitCode !== 0) lines.push(`Warning: ${testExitWarning(res.exitCode)}`);
      return text(lines.join("\n"));
    }
    case "install": {
      // Only a revival the checker passed goes into the project.
      const paths = casePaths(projectDir, pkg);
      if (!existsSync(paths.report)) return toolError(`No proof report for ${pkg} yet.\nNext step: call check until it passes.`);
      const report = JSON.parse(readFileSync(paths.report, "utf8")) as { verdict?: string };
      if (report.verdict !== "pass") {
        return toolError(`The last check of ${pkg} did not pass.\nNext step: fix the revival and call check again.`);
      }
      const lines = vendorRevival(projectDir, pkg, paths.revival, paths.report);
      lines.push("Next: run npm install, commit on a new branch and open a pull request. lich.yml checks it on every pull request.");
      return text(lines.join("\n"));
    }
    default:
      return toolError(`Unknown tool ${name}`);
  }
}

// A CliError becomes a tool error with its next step, so one bad call never stops the server.
export async function callTool(projectDir: string, name: string, args: Record<string, unknown> | undefined): Promise<ToolResult> {
  try {
    return await run(projectDir, name, args ?? {});
  } catch (err) {
    if (err instanceof CliError) return toolError(`${err.message}\nNext step: ${err.nextStep}`);
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`lich mcp: ${name} failed: ${err instanceof Error && err.stack !== undefined ? err.stack : message}\n`);
    return toolError(`${message}\nNext step: run the tool again, and report the server log if it fails again`);
  }
}
