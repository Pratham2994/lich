import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { record, type RecordResult } from "@lich/recorder";
import { CliError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { emit, progress } from "../proof-io.js";
import type { CommandContext, CommandModule } from "./types.js";

function isInstalled(projectDir: string, pkg: string): boolean {
  let dir = projectDir;
  for (;;) {
    if (existsSync(path.join(dir, "node_modules", pkg, "package.json"))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  try {
    createRequire(path.join(projectDir, "package.json")).resolve(`${pkg}/package.json`);
    return true;
  } catch {
    return false;
  }
}

const NEXT_STEP: Record<string, string> = {
  "no-integrity": "Install from a lockfile with `npm ci`",
  "env-mismatch": "Run the tests in one environment",
  "version-mismatch": "Make one version of the package the only one installed",
  "validation-failed": "Report this with --verbose",
  mocked: "Run tests that call the real package",
};

function humanLines(pkg: string, result: RecordResult & { soulPath: string }): string {
  const lines = [`Recorded ${result.calls} calls into ${result.soulPath}`];
  if (result.notProvable > 0) lines.push(`Not provable yet: ${result.notProvable} calls`);
  if (result.mocked) lines.push(`Warning: the tests mocked ${pkg}, so this soul does not count.`);
  if (result.exitCode !== 0) lines.push(`The test command exited with code ${result.exitCode}.`);
  return lines.join("\n");
}

const command: CommandModule = {
  name: "record",
  description: "Run this project's tests and record the soul of a dead package.",
  args: "<package>",
  options: [{ flags: "--command <cmd>", description: "Test command to run (default: the project's npm test)" }],
  async run(ctx: CommandContext): Promise<ExitCode> {
    const { globals, options } = ctx;
    const target = ctx.args?.[0] ?? "";
    const projectDir = globals.cwd;
    const cmd = typeof options["command"] === "string" ? options["command"] : undefined;

    progress(ctx, `project: ${projectDir}`);
    progress(ctx, `package: ${target}`);

    if (!isInstalled(projectDir, target)) {
      throw new CliError(`${target} is not installed in ${projectDir}`, "Run `npm install`", EXIT.usage);
    }

    progress(ctx, "recording: start");
    let result: RecordResult;
    try {
      result = await record({ projectDir, target, ...(cmd !== undefined ? { command: cmd } : {}) });
    } catch (err) {
      throw new CliError(err instanceof Error ? err.message : String(err), "Run again with --verbose", EXIT.usage);
    }
    progress(ctx, "recording: end");

    if (result.soulPath !== undefined) {
      emit(ctx, "record", "ok", humanLines(target, { ...result, soulPath: result.soulPath }), result);
      return EXIT.ok;
    }

    const nw = result.notWritten;
    if (nw !== undefined) {
      if (globals.json) emit(ctx, "record", "failed", "", result);
      throw new CliError(
        `${nw.reason}: ${nw.detail}`,
        NEXT_STEP[nw.reason] ?? "Run again with --verbose",
        EXIT.usage,
      );
    }
    throw new CliError("The recorder wrote no soul and gave no reason", "Run again with --verbose", EXIT.usage);
  },
};

export default command;
