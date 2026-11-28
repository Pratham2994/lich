import { EXIT, type ExitCode } from "./exit-codes.js";

export class CliError extends Error {
  constructor(
    message: string,
    readonly nextStep: string,
    readonly exitCode: ExitCode,
  ) {
    super(message);
  }
}

// Prints a message and a next step instead of a raw stack trace.
export function reportError(err: unknown, verbose: boolean): ExitCode {
  const message = err instanceof Error ? err.message : String(err);
  const nextStep =
    err instanceof CliError ? err.nextStep : "Run the command again with --verbose and report the output.";
  process.stderr.write(`error: ${message}\nNext step: ${nextStep}\n`);
  if (verbose && err instanceof Error && err.stack !== undefined) {
    process.stderr.write(`${err.stack}\n`);
  }
  return err instanceof CliError ? err.exitCode : EXIT.checkFailed;
}
