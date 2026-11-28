import type { ExitCode } from "../exit-codes.js";
import type { Output } from "../output.js";

export interface OptionSpec {
  // commander syntax, for example "--package <name>"
  flags: string;
  description: string;
}

export interface GlobalOptions {
  // Absolute path, resolved with path.resolve.
  cwd: string;
  json: boolean;
  verbose: boolean;
}

export interface CommandContext {
  globals: GlobalOptions;
  options: Record<string, unknown>;
  output: Output;
}

export interface CommandModule {
  name: string;
  description: string;
  options: readonly OptionSpec[];
  // Commands for tools rather than people, listed under their own help heading.
  group?: "tools";
  run(ctx: CommandContext): Promise<ExitCode>;
}
