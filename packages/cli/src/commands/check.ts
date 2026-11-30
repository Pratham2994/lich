import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { check, extensionsFor, type CheckResult } from "@lich/checker";
import { checkErrorToCli, loadSoul, mismatchMessage, summaryLine, writeReport } from "../case.js";
import { nextNodePath, readAttacks, readPins } from "../check-inputs.js";
import { findNextNode } from "../next-node.js";
import { CliError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { readLockfile } from "../lockfile.js";
import { plantBugs } from "../sabotage.js";
import { emit, progress, reportFile, soulFile } from "../proof-io.js";
import type { CommandContext, CommandModule } from "./types.js";

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function parseCredits(value: unknown): number {
  if (value === undefined) return 0;
  const n = typeof value === "string" ? (value.trim() === "" ? Number.NaN : Number(value)) : Number.NaN;
  if (!Number.isFinite(n) || n < 0) {
    throw new CliError(
      `--ai-credits must be a number of 0 or more, got ${typeof value === "string" ? value : JSON.stringify(value)}`,
      "Pass a number such as --ai-credits 3",
      EXIT.usage,
    );
  }
  return n;
}


// A timing as a person reads it: one decimal under 10 ms, whole numbers above.
function ms(n: number): string {
  return n < 10 ? n.toFixed(1) : String(Math.round(n));
}

const command: CommandModule = {
  name: "check",
  description: "Replay a soul against the old and new versions and write the proof report.",
  args: "<package>",
  options: [
    { flags: "--new <dir>", description: "Folder holding the new version of the package" },
    { flags: "--soul <files...>", description: "Soul files to replay (default: the recorded soul)" },
    { flags: "--ai-credits <n>", description: "AI credits the revival used (default 0)" },
    { flags: "--tarball-cache <dir>", description: "Folder of cached npm tarballs" },
    { flags: "--pins <file>", description: "JSON list of { name, version, integrity } to use instead of the lockfile" },
    { flags: "--attack <file>", description: "JSON object of advisory ids to attack inputs" },
    { flags: "--next-node <path>", description: "Node binary of the next major version, to replay on it" },
    {
      flags: "--sabotage",
      description: "After a pass, plant small bugs in the new version one at a time and count how many the check catches",
    },
  ],
  async run(ctx: CommandContext): Promise<ExitCode> {
    const { globals, options } = ctx;
    const pkg = ctx.args?.[0] ?? "";
    const projectDir = globals.cwd;

    const newOpt = options["new"];
    if (typeof newOpt !== "string" || newOpt === "") {
      throw new CliError("Usage: lich-cli check <package> --new <dir>", "Pass the folder with --new", EXIT.usage);
    }
    const newDir = path.resolve(projectDir, newOpt);
    if (!isDirectory(newDir)) {
      throw new CliError(`--new ${newDir} is not a folder`, "Check the --new folder", EXIT.usage);
    }
    const aiCredits = parseCredits(options["aiCredits"]);

    const soulOpt = options["soul"];
    const soulPaths =
      Array.isArray(soulOpt) && soulOpt.length > 0
        ? soulOpt.map((s) => path.resolve(projectDir, String(s)))
        : [soulFile(projectDir, pkg)];
    const souls = soulPaths.map((p) => loadSoul(p, pkg));

    const cacheOpt = options["tarballCache"];
    const tarballCache = typeof cacheOpt === "string" ? path.resolve(projectDir, cacheOpt) : undefined;

    const pinsOpt = options["pins"];
    const attackOpt = options["attack"];
    const nextNodeOpt = options["nextNode"];
    const attacks = typeof attackOpt === "string" ? readAttacks(path.resolve(projectDir, attackOpt)) : undefined;
    // Without --next-node, the other Node major is found as doctor and the Power find it
    // (LICH_NEXT_NODE, then nvm, fnm, Volta or Homebrew), so a plain check can pass.
    const nextNode =
      typeof nextNodeOpt === "string" ? await nextNodePath(path.resolve(projectDir, nextNodeOpt)) : findNextNode()?.path;
    const locked =
      typeof pinsOpt === "string"
        ? { version: souls[0]?.version ?? "", pins: readPins(path.resolve(projectDir, pinsOpt)) }
        : readLockfile(projectDir, pkg);
    progress(ctx, `project: ${projectDir}`);
    progress(ctx, `new: ${newDir}`);
    progress(ctx, `souls: ${soulPaths.join(", ")}`);
    progress(ctx, `pins: ${locked.pins.length}`);

    progress(ctx, "check: start");
    let result: CheckResult;
    try {
      result = await check({
        souls,
        oldPackage: {
          name: pkg,
          version: locked.version,
          pins: locked.pins,
          ...(tarballCache !== undefined ? { tarballCache } : {}),
        },
        newDir,
        aiCredits,
        extensions: extensionsFor({
          ...(attacks !== undefined ? { attacks } : {}),
          ...(nextNode !== undefined ? { nextNode } : {}),
        }),
      });
    } catch (err) {
      throw checkErrorToCli(err);
    }
    progress(ctx, "check: end");

    if (result.kind === "environment-mismatch") {
      if (globals.json) emit(ctx, "check", "failed", "", result);
      throw new CliError(mismatchMessage(result), "Record again on this machine", EXIT.usage);
    }

    const reportPath = reportFile(projectDir, pkg);
    writeReport(reportPath, result.report);

    const good = passed(result);
    const lines = [summaryLine(result.report)];
    for (const adv of result.report.advisories) {
      (adv.attackTimings ?? []).forEach((t, i) => {
        const len = t.input.t === "string" ? t.input.v.length : 0;
        lines.push(`${adv.advisoryId} attack input ${i + 1} (${len} chars): old ${ms(t.oldMs)} ms, new ${ms(t.newMs)} ms`);
      });
    }
    if (result.firstDifference !== undefined) {
      lines.push(`First difference: soul ${result.firstDifference.soulChecksum}, call ${result.firstDifference.call}`);
    }
    lines.push(`Report: ${reportPath}`);
    lines.push(`AI credits: ${aiCredits}`);

    if (good && options["sabotage"] === true) {
      // The same check, on copies of the new version that each hold one planted bug.
      const mainFile = entryFile(newDir);
      const bugs = plantBugs(readFileSync(path.join(newDir, mainFile), "utf8"));
      const results: { line: number; what: string; caught: boolean }[] = [];
      for (const bug of bugs) {
        const copy = mkdtempSync(path.join(tmpdir(), "lich-sabotage-"));
        try {
          cpSync(newDir, copy, { recursive: true });
          writeFileSync(path.join(copy, mainFile), bug.source);
          progress(ctx, `sabotage: line ${bug.line}, ${bug.what}`);
          let caught = true;
          try {
            const r = await check({
              souls,
              oldPackage: { name: pkg, version: locked.version, pins: locked.pins, ...(tarballCache !== undefined ? { tarballCache } : {}) },
              newDir: copy,
              aiCredits,
              extensions: extensionsFor({ ...(attacks !== undefined ? { attacks } : {}), ...(nextNode !== undefined ? { nextNode } : {}) }),
            });
            caught = r.kind === "environment-mismatch" ? true : !passed(r);
          } catch {
            // A copy the checker cannot even run is a caught bug.
          }
          results.push({ line: bug.line, what: bug.what, caught });
        } finally {
          rmSync(copy, { recursive: true, force: true });
        }
      }
      const caught = results.filter((r) => r.caught).length;
      const sabotagePath = reportPath.replace(/\.json$/, ".sabotage.json");
      writeFileSync(sabotagePath, `${JSON.stringify({ file: mainFile, planted: results.length, caught, bugs: results }, null, 2)}\n`);
      lines.push(`Sabotage: ${caught} of ${results.length} planted bugs caught (${sabotagePath})`);
      for (const r of results.filter((x) => !x.caught)) lines.push(`  not caught: line ${r.line}, ${r.what}`);
    }

    emit(ctx, "check", good ? "ok" : "failed", lines.join("\n"), result);
    return good ? EXIT.ok : EXIT.checkFailed;
  },
};

/**
 * A run passes when every recorded call matched and no safety check or advisory failed, so CI
 * that reads only the exit code never passes an unsafe revival. A check that could not run does not.
 */
function passed(result: CheckResult): boolean {
  if (result.kind === "environment-mismatch") return false;
  const { recordedMatched, recordedReplayed } = result.report.totals;
  const failedCheck =
    result.report.safety.some((c) => c.status === "fail") || result.report.advisories.some((a) => a.status === "fail");
  return recordedReplayed > 0 && recordedMatched === recordedReplayed && !failedCheck;
}

/** The new version's main file, from its package.json, relative to the folder. */
function entryFile(dir: string): string {
  try {
    const main = (JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { main?: unknown }).main;
    if (typeof main === "string" && main !== "") return path.extname(main) === "" ? `${main}.js` : main;
  } catch {
    // No readable package.json: npm's own default applies.
  }
  return "index.js";
}

export default command;
