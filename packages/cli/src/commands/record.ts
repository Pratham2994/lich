import type { RecordResult } from "@lich/recorder";
import { assertCaseNotOpen, assertInstalled, notWrittenError, recordProject } from "../case.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { emit, progress } from "../proof-io.js";
import type { CommandContext, CommandModule } from "./types.js";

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

    assertCaseNotOpen(projectDir, target);
    assertInstalled(projectDir, target);

    progress(ctx, "recording: start");
    const result = await recordProject(projectDir, target, cmd);
    progress(ctx, "recording: end");

    // The test command can leave stdout on a partial line.
    if (globals.json && (result.soulPath !== undefined || result.notWritten !== undefined)) process.stdout.write("\n");

    if (result.soulPath !== undefined) {
      emit(ctx, "record", "ok", humanLines(target, { ...result, soulPath: result.soulPath }), result);
      return EXIT.ok;
    }

    if (result.notWritten !== undefined && globals.json) emit(ctx, "record", "failed", "", result);
    throw notWrittenError(result);
  },
};

export default command;
