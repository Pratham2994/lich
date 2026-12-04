// The Lich MCP tools. They call the same case functions as the commands and never import a
// command module. Answers carry only result fields, never soul calls or the environment.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { attackEntries as entriesOf, attackInputs as inputsOf } from "@lich/checker";
import type { AdvisoryAttack, AttackMap, JsonValue } from "@lich/checker";
import { testExitWarning } from "@lich/recorder";
import { advisoriesText, fetchAdvisories } from "../advisories.js";
import { caseReport, openCase, runCaseCheck, type CaseCheck } from "../case.js";
import { sabotageLines } from "../sabotage-run.js";
import { CliError } from "../errors.js";
import { EXIT } from "../exit-codes.js";
import { writeLichYml } from "../lich-yml.js";
import { readLockfile } from "../lockfile.js";
import { findNextNode, NEXT_NODE_STEP } from "../next-node.js";
import { casePaths } from "../proof-io.js";
import { copyTemplates } from "../templates.js";
import { vendorRevival } from "../vendor.js";

export interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const LINE_LIMIT = 500;

export const NEXT_NODE_LINE = `The node-versions check did not run: no other Node major was found. Next: ${NEXT_NODE_STEP}, or pass its path as nextNode`;

const PACKAGE_PROP = { type: "string", description: "npm name of the dead package, for example url-regex" } as const;
// Kiro starts a Power's server in the Power's own folder, so every tool takes the project folder.
const PROJECT_PROP = {
  type: "string",
  description: "Absolute path of the open project folder (the workspace root that holds package.json). Always pass it.",
} as const;

export const TOOLS = [
  {
    name: "open_case",
    description:
      "Open a Lich case for a dead package: record the soul if missing, unpack the old version into the revival folder and write the fix spec.",
    inputSchema: {
      type: "object",
      properties: {
        project: PROJECT_PROP,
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
    description:
      "Check the revival folder against the soul with the Lich checker. The checker decides whether the fix passes. Attack inputs run here with a time limit per call.",
    inputSchema: {
      type: "object",
      properties: {
        project: PROJECT_PROP,
        package: PACKAGE_PROP,
        nextNode: {
          type: "string",
          description: "Absolute path of a node binary of the other major version (22 or 24), when Lich cannot find one by itself",
        },
        aiCredits: { type: "number", minimum: 0, description: "Kiro credits this revive used so far, when Kiro shows them. Leave it out when unknown." },
        sabotage: {
          type: "boolean",
          description: "After a pass, plant one small bug at a time in the revival and count how many the check catches. The count goes into the proof. Takes one check per planted bug.",
        },
      },
      required: ["package"],
    },
  },
  {
    name: "report",
    description: "Show the proof report summary and the diff of the revival against the old version. Closes the case when the check passed.",
    inputSchema: { type: "object", properties: { project: PROJECT_PROP, package: PACKAGE_PROP }, required: ["package"] },
  },
  {
    name: "record",
    description: "Run the project's tests again and record a new soul for the package.",
    inputSchema: { type: "object", properties: { project: PROJECT_PROP, package: PACKAGE_PROP }, required: ["package"] },
  },
  {
    name: "install",
    description:
      "After a passing check, put the revival in this project: the fixed copy in .lich/revivals/, the proof in .lich/proof/, the attack inputs in .lich/attacks/, package.json pointing the package at it, and .github/workflows/lich.yml to check the pull request.",
    inputSchema: { type: "object", properties: { project: PROJECT_PROP, package: PACKAGE_PROP }, required: ["package"] },
  },
  {
    name: "init",
    description:
      "Set up Lich in the project: copy the Lich agents, hooks and workflow into .kiro/, and say whether a second Node major for the node-versions check was found.",
    inputSchema: { type: "object", properties: { project: PROJECT_PROP } },
  },
  {
    name: "advisories",
    description:
      "Look up the security advisories for the installed version of a package (source: OSV): IDs, summary, weakness, affected versions, details and links. Use the IDs as the keys of attackInputs in open_case.",
    inputSchema: { type: "object", properties: { project: PROJECT_PROP, package: PACKAGE_PROP }, required: ["package"] },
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

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// The project folder: the `project` argument, else the folder the server started in when it is a
// project. Without either, the answer says what to pass instead of failing in the wrong folder.
function readProject(serverDir: string, args: Record<string, unknown>): string | ToolResult {
  const value = args["project"];
  if (value === undefined) {
    if (existsSync(path.join(serverDir, "package.json"))) return serverDir;
    return argError("project", `missing, and the Lich server runs in ${serverDir}, which has no package.json. Pass the absolute path of the open project folder`);
  }
  if (typeof value !== "string" || !path.isAbsolute(value)) return argError("project", "must be the absolute path of the project folder");
  const dir = path.resolve(value);
  if (!isDir(dir)) return argError("project", `${cut(dir)} is not a folder`);
  if (!existsSync(path.join(dir, "package.json"))) return argError("project", `${cut(dir)} has no package.json`);
  return dir;
}

function readNumber(args: Record<string, unknown>, name: string): number | undefined | ToolResult {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return argError(name, "must be a number of 0 or more");
  return value;
}

function readPath(args: Record<string, unknown>, name: string): string | undefined | ToolResult {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !path.isAbsolute(value)) return argError(name, "must be an absolute path");
  return value;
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

const ms = (n: number): string => `${Math.round(n)} ms`;

// Every reason the verdict is not pass, so the next fix aims at the right thing.
function failureLines(res: CaseCheck): string[] {
  const lines: string[] = [];
  for (const a of res.advisories) {
    if (a.status !== "fail") continue;
    lines.push(`Advisory ${a.advisoryId} failed: ${a.attackInputsSafe} of ${a.attackInputsRun} attack inputs safe (the new version must answer each in under 100 ms and not grow exponentially).`);
    for (const t of a.attackTimings ?? []) {
      const input = t.input.t === "string" ? String(t.input.v) : JSON.stringify(t.input);
      lines.push(`  input ${cut(JSON.stringify(input.length > 80 ? `${input.slice(0, 80)}...` : input))} (${input.length} chars): old ${ms(t.oldMs)} (${t.oldGrowth}), new ${ms(t.newMs)} (${t.growth})`);
    }
  }
  for (const c of res.safety) {
    if (c.status === "fail") lines.push(`Safety check ${c.name} failed: ${c.detail}`);
    else if (c.status === "not run" && !(c.name === "node-versions" && res.nextNodeMissing)) lines.push(`Safety check ${c.name} did not run: ${c.detail}`);
  }
  return lines;
}

function checkText(res: CaseCheck): string {
  const verdict = res.nextNodeMissing
    ? `Verdict: ${res.verdict}, only because the node-versions check could not run. Every other check passed.`
    : `Verdict: ${res.verdict}`;
  const lines = [verdict, `${res.matched} of ${res.replayed} calls match`];
  if (res.verdict !== "pass") lines.push(...failureLines(res));
  const f = res.shortestFailing;
  if (f !== null) {
    lines.push("Shortest failing example:");
    lines.push(`input: ${cut(JSON.stringify(f.input))}`);
    lines.push(`old: ${cut(JSON.stringify(f.oldOutcome))}`);
    lines.push(`new: ${cut(JSON.stringify(f.newOutcome))}`);
  }
  if (res.nextNodeMissing) lines.push(NEXT_NODE_LINE);
  if (res.sabotage !== null) lines.push(...sabotageLines(res.sabotage.result, res.sabotage.path));
  else if (res.pass) lines.push("Sabotage check not run. Call check again with sabotage: true to count how many planted bugs the check catches.");
  lines.push(`Report: ${res.reportPath}`);
  return lines.join("\n");
}

function initText(projectDir: string): string {
  const files = copyTemplates(projectDir, false);
  const next = findNextNode();
  return [
    `Lich is set up in ${projectDir}:`,
    ...files.map((f) => `${f.status} ${f.path}`),
    next !== undefined
      ? `Second Node major for the node-versions check: ${next.path}`
      : `No second Node major found, so a check cannot reach pass yet. Next: ${NEXT_NODE_STEP}, or pass its path as nextNode to check. Tell the user before opening the case.`,
    "The install tool adds .github/workflows/lich.yml, which runs the Lich check on the pull request.",
    // Kiro registers agents and workflows when a chat starts, so new ones are not in this chat (bug 34).
    ...(files.some((f) => (f.status === "created" || f.status === "overwritten") && f.path.startsWith(".kiro/agents/"))
      ? ["Kiro reads new agents when a chat starts, so this chat cannot use the investigator and surgeon agents: do their steps yourself, or start a new chat and send the prompt again."]
      : []),
  ].join("\n");
}

async function run(serverDir: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const projectDir = readProject(serverDir, args);
  if (isResult(projectDir)) return projectDir;
  if (name === "init") return text(initText(projectDir));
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
    case "check": {
      const nextNode = readPath(args, "nextNode");
      if (isResult(nextNode)) return nextNode;
      const aiCredits = readNumber(args, "aiCredits");
      if (isResult(aiCredits)) return aiCredits;
      const sabotage = args["sabotage"];
      if (sabotage !== undefined && typeof sabotage !== "boolean") return argError("sabotage", "must be true or false");
      return text(checkText(await runCaseCheck(projectDir, pkg, { nextNode, aiCredits, sabotage })));
    }
    case "advisories": {
      const { version } = readLockfile(projectDir, pkg);
      return text(advisoriesText(pkg, version, await fetchAdvisories(pkg, version)));
    }
    case "report": {
      const res = await caseReport(projectDir, pkg);
      const attackLines = Object.entries(res.attackInputs).flatMap(([id, attack]) => [
        ...inputsOf(attack).map((i) => `${id}: ${cut(JSON.stringify(i))}`),
        ...entriesOf(attack).map((e) => `${id}: entry ${cut(JSON.stringify(e.args))}`),
      ]);
      const lines = [
        res.summary,
        res.auditLines === null
          ? "Audit log: none. Kiro's hooks did not run, so the guard did not protect this case. Trust the folder in Kiro and reload the window before the next revive."
          : `Audit log lines: ${res.auditLines}`,
        `AI credits: ${res.aiCredits ?? "not measured (pass aiCredits to check when Kiro shows the credits used)"}`,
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
      const lines = vendorRevival(projectDir, pkg, paths.revival, paths.report, paths.attacks);
      lines.push(writeLichYml(projectDir, pkg));
      lines.push("Next: run npm install and the tests, then commit on a new branch (with .github/workflows/lich.yml) and open a pull request.");
      return text(lines.join("\n"));
    }
    default:
      return toolError(`Unknown tool ${name}`);
  }
}

// A CliError becomes a tool error with its next step, so one bad call never stops the server.
export async function callTool(serverDir: string, name: string, args: Record<string, unknown> | undefined): Promise<ToolResult> {
  try {
    return await run(serverDir, name, args ?? {});
  } catch (err) {
    if (err instanceof CliError) return toolError(`${err.message}\nNext step: ${err.nextStep}`);
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`lich mcp: ${name} failed: ${err instanceof Error && err.stack !== undefined ? err.stack : message}\n`);
    return toolError(`${message}\nNext step: run the tool again, and report the server log if it fails again`);
  }
}
