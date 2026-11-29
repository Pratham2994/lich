import { join, resolve } from "node:path";
import { catalogueEntryPath } from "@lich/core";
import type { CommandContext } from "./commands/types.js";
import type { CommandResult } from "./output.js";

// Same rule as the recorder: catalogueEntryPath(pkg) is "catalogue/entries/<segment>.json".
export function segment(pkg: string): string {
  return catalogueEntryPath(pkg).slice("catalogue/entries/".length, -".json".length);
}

export interface CasePaths {
  dir: string;
  revival: string;
  pins: string;
  attacks: string;
  check: string;
  audit: string;
  open: string;
  spec: string;
  soul: string;
  report: string;
}

// Every file of one revival case, as absolute paths under the project.
export function casePaths(projectDir: string, pkg: string): CasePaths {
  const root = resolve(projectDir);
  const seg = segment(pkg);
  const dir = join(root, ".lich", "cases", seg);
  return {
    dir,
    revival: join(dir, "revival"),
    pins: join(dir, "pins.json"),
    attacks: join(dir, "attacks.json"),
    check: join(dir, "check.json"),
    audit: join(dir, "audit.jsonl"),
    open: join(dir, "open"),
    spec: join(root, ".kiro", "specs", `revive-${seg}`),
    soul: soulFile(root, pkg),
    report: reportFile(root, pkg),
  };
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
