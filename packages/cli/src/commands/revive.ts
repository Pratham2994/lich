import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { ProofReport } from "@lich/core";
import { openCase, runCaseCheck, summaryLine } from "../case.js";
import { CliError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { NEXT_NODE_LINE } from "../mcp/tools.js";
import { segment } from "../proof-io.js";
import { copyTemplates } from "../templates.js";
import { vendorRevival } from "../vendor.js";
import type { CommandContext, CommandModule } from "./types.js";

const PASS_NEXT =
  "Next: point package.json overrides at the revival and open a pull request. A later Lich step does this for you.";

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function onPath(name: string): string | undefined {
  const dirs = (process.env["PATH"] ?? "").split(path.delimiter).filter((d) => d !== "");
  const exts =
    process.platform === "win32" ? ["", ...(process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";")] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

function findKiroBin(): string {
  const fromEnv = process.env["LICH_KIRO_BIN"];
  if (fromEnv !== undefined && fromEnv !== "" && isFile(fromEnv)) return path.resolve(fromEnv);
  const found = onPath("kiro-cli");
  if (found !== undefined) return found;
  throw new CliError("Kiro CLI not found", "Install Kiro CLI from kiro.dev, or set LICH_KIRO_BIN", EXIT.usage);
}

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

const command: CommandModule = {
  name: "revive",
  description: "Fix a dead package and check the fix against its soul.",
  args: "<package>",
  options: [
    {
      flags: "--vendor",
      description: "After a passing check, put the revival, its proof and the override in this project (for CI)",
    },
  ],
  async run(ctx: CommandContext): Promise<ExitCode> {
    const projectDir = ctx.globals.cwd;
    const pkg = ctx.args?.[0] ?? "";
    const seg = segment(pkg);
    const kiroBin = findKiroBin();

    if (!existsSync(path.join(projectDir, ".kiro", "agents", "surgeon.json"))) {
      for (const f of copyTemplates(projectDir, false)) say(`${f.status} ${f.path}`);
    }

    const opened = await openCase(projectDir, pkg);
    say(`Opened the case for ${pkg}: ${opened.calls} recorded calls.`);
    say(`Advisory IDs: ${opened.advisoryIds.length > 0 ? opened.advisoryIds.join(", ") : "none"}`);
    say(`Revival folder: ${opened.revival}`);
    say(`Spec: ${opened.spec}`);
    for (const w of opened.warnings) say(`Warning: ${w}`);

    // The key reaches Kiro only through the inherited environment, never through an argument.
    const prompt = `Fix ${pkg} as described in .kiro/specs/revive-${seg}/. Edit only .lich/cases/${seg}/revival/.`;
    const kiroArgs = ["chat", "--agent", "surgeon", "--agent-engine", "v3"];
    if (process.env["KIRO_API_KEY"] !== undefined && process.env["KIRO_API_KEY"] !== "") kiroArgs.push("--no-interactive");
    kiroArgs.push(prompt);
    const isScript = /\.(?:js|mjs|cjs)$/.test(kiroBin);
    // A .cmd or .bat file on Windows only starts through a shell, which needs each argument quoted.
    const shell = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(kiroBin);
    const quote = (a: string): string => (shell ? `"${a.replace(/"/g, '""')}"` : a);
    const cmd = isScript ? process.execPath : quote(kiroBin);
    const args = (isScript ? [kiroBin, ...kiroArgs] : kiroArgs).map(quote);
    // With a shell the arguments go in the one command string (Node 24 warns, DEP0190, otherwise).
    const kiro = shell
      ? spawnSync([cmd, ...args].join(" "), { cwd: projectDir, stdio: "inherit", env: process.env, shell })
      : spawnSync(cmd, args, { cwd: projectDir, stdio: "inherit", env: process.env });
    if (kiro.error !== undefined) {
      throw new CliError(`Kiro CLI did not start: ${kiro.error.message}`, "Check the Kiro CLI install, or set LICH_KIRO_BIN", EXIT.usage);
    }
    if (kiro.status !== 0) say(`Kiro CLI exited with code ${kiro.status ?? "none"}. Checking the revival anyway.`);

    const res = await runCaseCheck(projectDir, pkg);
    const report = JSON.parse(readFileSync(res.reportPath, "utf8")) as ProofReport;
    if (res.pass) {
      say(`Report: ${res.reportPath}`);
      say(summaryLine(report));
      if (ctx.options["vendor"] === true) {
        for (const line of vendorRevival(projectDir, pkg, path.resolve(projectDir, opened.revival), res.reportPath)) say(line);
      } else {
        say(PASS_NEXT);
      }
      return EXIT.ok;
    }
    say(summaryLine(report));
    const f = res.shortestFailing;
    if (f !== null) {
      say("Shortest failing example:");
      say(`input: ${JSON.stringify(f.input)}`);
      say(`old: ${JSON.stringify(f.oldOutcome)}`);
      say(`new: ${JSON.stringify(f.newOutcome)}`);
    }
    if (res.nextNodeMissing) say(NEXT_NODE_LINE);
    say(`Report: ${res.reportPath}`);
    return EXIT.checkFailed;
  },
};
export default command;
