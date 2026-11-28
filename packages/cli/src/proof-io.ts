import { join } from "node:path";
import { catalogueEntryPath } from "@lich/core";
import type { CommandContext } from "./commands/types.js";
import type { CommandResult } from "./output.js";

// Same rule as the recorder: catalogueEntryPath(pkg) is "catalogue/entries/<segment>.json".
function segment(pkg: string): string {
  return catalogueEntryPath(pkg).slice("catalogue/entries/".length, -".json".length);
}

export function soulFile(projectDir: string, pkg: string): string {
  return join(projectDir, ".lich", "souls", `${segment(pkg)}.soul.json`);
}

export function reportFile(projectDir: string, pkg: string): string {
  return join(projectDir, ".lich", "reports", `${segment(pkg)}.json`);
}

// In --json mode stdout carries only the raw value, as one line.
export function emit(
  ctx: CommandContext,
  command: string,
  status: CommandResult["status"],
  human: string,
  raw: unknown,
): void {
  if (ctx.globals.json) {
    process.stdout.write(`${JSON.stringify(raw)}\n`);
    return;
  }
  ctx.output.result({ command, status, message: human });
}

export function progress(ctx: CommandContext, line: string): void {
  if (ctx.globals.verbose) process.stderr.write(`${line}\n`);
}
