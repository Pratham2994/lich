// Ties a committed revival to its proof: the proof is valid and passed, the revival folder still
// has the sha256 the proof names, and package.json points the package at that folder.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { validateProofReport, type ProofReport } from "@lich/core";
import { CliError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { emit, segment } from "../proof-io.js";
import { revivalHash } from "../revival-hash.js";
import type { CommandContext, CommandModule } from "./types.js";

interface Verified {
  package: string;
  ok: boolean;
  lines: string[];
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

function pointsAt(projectDir: string, pkg: string, spec: string): boolean {
  try {
    const manifest = readJson(path.join(projectDir, "package.json")) as Record<string, Record<string, unknown> | undefined>;
    const fields = ["dependencies", "devDependencies", "optionalDependencies", "overrides"] as const;
    return fields.some((f) => manifest[f]?.[pkg] === spec);
  } catch {
    return false;
  }
}

function verifyOne(projectDir: string, proofFile: string): Verified {
  const lines: string[] = [];
  const rel = path.relative(projectDir, proofFile).split(path.sep).join("/");
  let doc: unknown;
  try {
    doc = readJson(proofFile);
  } catch (err) {
    return { package: rel, ok: false, lines: [`${rel}: not valid JSON (${err instanceof Error ? err.message : String(err)})`] };
  }
  const valid = validateProofReport(doc);
  if (!valid.valid) {
    const first = valid.errors[0];
    return { package: rel, ok: false, lines: [`${rel}: not a valid proof report (${first !== undefined ? `${first.pointer} ${first.message}` : "unknown error"})`] };
  }
  const report = doc as ProofReport;
  const pkg = report.package;
  const seg = segment(pkg);
  let ok = true;
  const fail = (line: string) => {
    ok = false;
    lines.push(`  fail: ${line}`);
  };
  const pass = (line: string) => lines.push(`  ok: ${line}`);

  if (path.basename(proofFile) !== `${seg}.json`) fail(`the proof is for ${pkg}, but the file is named ${path.basename(proofFile)}`);
  if (report.verdict === "pass") pass(`verdict pass, ${report.totals.recordedMatched} of ${report.totals.recordedReplayed} recorded calls matched`);
  else fail(`verdict ${report.verdict}`);
  if (report.mutation.status === "run") pass(`sabotage: ${report.mutation.mutantsCaught ?? 0} of ${report.mutation.mutantsRun ?? 0} planted bugs caught`);
  else lines.push("  note: the sabotage check did not run");

  const revival = path.join(projectDir, ".lich", "revivals", seg);
  if (!existsSync(revival)) {
    fail(`.lich/revivals/${seg}/ is missing`);
  } else if (report.fix.sha256 === undefined) {
    fail(`the proof names no sha256 of the revival (written by lich-cli 0.1.2 or earlier), so nothing ties .lich/revivals/${seg}/ to it`);
  } else {
    const actual = revivalHash(revival);
    if (actual === report.fix.sha256) pass(`.lich/revivals/${seg}/ has the sha256 in the proof`);
    else fail(`.lich/revivals/${seg}/ changed after the check: sha256 ${actual}, the proof says ${report.fix.sha256}`);
  }
  const spec = `file:./.lich/revivals/${seg}`;
  if (pointsAt(projectDir, pkg, spec)) pass(`package.json points ${pkg} at ${spec}`);
  else fail(`package.json does not point ${pkg} at ${spec}`);

  return { package: pkg, ok, lines: [`${pkg}: ${ok ? "verified" : "not verified"}`, ...lines] };
}

const command: CommandModule = {
  name: "verify",
  description: "Check a revival's provenance and proof report.",
  args: "[package]",
  options: [],
  run(ctx: CommandContext): Promise<ExitCode> {
    const projectDir = ctx.globals.cwd;
    const proofDir = path.join(projectDir, ".lich", "proof");
    const pkg = ctx.args?.[0];
    let files: string[];
    if (pkg !== undefined) {
      files = [path.join(proofDir, `${segment(pkg)}.json`)];
      if (!existsSync(files[0] ?? "")) {
        throw new CliError(`No proof for ${pkg} in .lich/proof/`, "Run the revive first, or name a package that has a proof", EXIT.usage);
      }
    } else {
      files = existsSync(proofDir)
        ? readdirSync(proofDir).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(proofDir, f))
        : [];
      if (files.length === 0) throw new CliError("No proof reports in .lich/proof/", "Run the revive first", EXIT.usage);
    }
    const results = files.map((f) => verifyOne(projectDir, f));
    const ok = results.every((r) => r.ok);
    emit(ctx, "verify", ok ? "ok" : "failed", results.flatMap((r) => r.lines).join("\n"), results.map((r) => ({ package: r.package, ok: r.ok })));
    return Promise.resolve(ok ? EXIT.ok : EXIT.checkFailed);
  },
};
export default command;
