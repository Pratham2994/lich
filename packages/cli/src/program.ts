import path from "node:path";
import { Command, CommanderError } from "commander";
import pkg from "../package.json" with { type: "json" };
import { commands } from "./commands/index.js";
import type { GlobalOptions } from "./commands/types.js";
import { reportError } from "./errors.js";
import { EXIT, type ExitCode } from "./exit-codes.js";
import { createOutput } from "./output.js";

interface RawGlobals {
  cwd?: string;
  json?: boolean;
  verbose?: boolean;
}

function toGlobals(raw: RawGlobals): GlobalOptions {
  return { cwd: path.resolve(raw.cwd ?? process.cwd()), json: raw.json === true, verbose: raw.verbose === true };
}

export function createProgram(onExit: (code: ExitCode) => void): Command {
  const program = new Command("lich-cli")
    .description("Gives dead npm packages a second life, with proof.")
    .version(pkg.version)
    .option("--cwd <path>", "Run as if started in this folder (default: the current folder)")
    .option("--json", "Print the result as JSON")
    .option("--verbose", "Print extra detail, including stack traces")
    .helpCommand(false)
    // Throw instead of exiting, so main() picks the exit code from EXIT.
    .exitOverride()
    .showHelpAfterError("Run lich-cli --help to see the commands and options.");

  for (const mod of commands) {
    const cmd = program.command(mod.name).description(mod.description);
    for (const opt of mod.options) cmd.option(opt.flags, opt.description);
    if (mod.group === "tools") cmd.helpGroup("For tools:");
    if (mod.args !== undefined) cmd.argument(mod.args);
    cmd.action(async (...actionArgs: unknown[]) => {
      // commander passes the positional values, then the options, then the Command last.
      const self = actionArgs[actionArgs.length - 1] as Command;
      const args = mod.args === undefined ? [] : self.args.slice();
      const { cwd, json, verbose, ...options } = self.optsWithGlobals<RawGlobals & Record<string, unknown>>();
      const globals = toGlobals({ cwd, json, verbose });
      onExit(await mod.run({ globals, options, output: createOutput(globals.json), args }));
    });
  }
  return program;
}

export async function main(argv: readonly string[]): Promise<ExitCode> {
  let code: ExitCode = EXIT.ok;
  const program = createProgram((c) => {
    code = c;
  });
  try {
    await program.parseAsync(argv);
    return code;
  } catch (err) {
    // commander has already printed its own message for these.
    if (err instanceof CommanderError) return err.exitCode === 0 ? EXIT.ok : EXIT.usage;
    return reportError(err, argv.includes("--verbose"));
  }
}
