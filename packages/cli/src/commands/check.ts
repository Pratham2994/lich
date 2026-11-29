import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { check, CheckError, extensionsFor, type CheckResult } from "@lich/checker";
import { validateSoul, type SoulDocument } from "@lich/core";
import { nextNodePath, readAttacks, readPins } from "../check-inputs.js";
import { CliError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { readLockfile } from "../lockfile.js";
import { emit, progress, reportFile, soulFile } from "../proof-io.js";
import type { CommandContext, CommandModule } from "./types.js";

const CHECK_NEXT_STEP: Record<string, string> = {
  "fetch-failed": "Check the network, or pass --tarball-cache",
  "integrity-mismatch": "Run `npm ci` and record again",
  "package-mismatch": "Record again with `lich-cli record <package>`",
  "checksum-mismatch": "Record again with `lich-cli record <package>`",
  "bad-new-dir": "Check the --new folder",
};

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

function loadSoul(file: string, pkg: string): SoulDocument {
  if (!existsSync(file)) {
    throw new CliError(`The soul file ${file} does not exist`, `Run \`lich-cli record ${pkg}\``, EXIT.usage);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new CliError(
      `${file} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      `Record again with \`lich-cli record ${pkg}\``,
      EXIT.usage,
    );
  }
  const res = validateSoul(doc);
  if (!res.valid) {
    const first = res.errors[0];
    const detail = first === undefined ? "unknown error" : `${first.pointer || "/"}: ${first.message}`;
    throw new CliError(`${file} is not a valid soul: ${detail}`, `Record again with \`lich-cli record ${pkg}\``, EXIT.usage);
  }
  return doc as SoulDocument;
}

function mismatchMessage(result: Extract<CheckResult, { kind: "environment-mismatch" }>): string {
  if (result.fields !== undefined && result.fields.length > 0) {
    const lines = result.fields.map((f) => `${f.field}: recorded ${f.recorded}, live ${f.live}`);
    return `The live environment differs from the recording. ${lines.join("; ")}`;
  }
  if (result.call !== undefined) {
    const limit = result.call.limitReached !== undefined ? `, limit reached: ${result.call.limitReached}` : "";
    return `The old version did not behave as recorded at call ${result.call.position}${limit}`;
  }
  return "The old version did not behave as recorded";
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
    const nextNode =
      typeof nextNodeOpt === "string" ? await nextNodePath(path.resolve(projectDir, nextNodeOpt)) : undefined;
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
      if (err instanceof CheckError) {
        throw new CliError(
          `${err.code}: ${err.message}`,
          CHECK_NEXT_STEP[err.code] ?? "Run again with --verbose and report the output",
          EXIT.usage,
        );
      }
      throw err;
    }
    progress(ctx, "check: end");

    if (result.kind === "environment-mismatch") {
      if (globals.json) emit(ctx, "check", "failed", "", result);
      throw new CliError(mismatchMessage(result), "Record again on this machine", EXIT.usage);
    }

    const reportPath = reportFile(projectDir, pkg);
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(result.report, null, 2)}\n`, "utf8");

    const { recordedMatched, recordedReplayed } = result.report.totals;
    // A safety check or an advisory that failed makes the run fail, so CI that reads only the exit
    // code never passes an unsafe revival. A check that could not run does not.
    const failedCheck =
      result.report.safety.some((c) => c.status === "fail") || result.report.advisories.some((a) => a.status === "fail");
    const good = recordedReplayed > 0 && recordedMatched === recordedReplayed && !failedCheck;
    const verdict = result.report.verdict;
    const notRun = result.report.safety.filter((c) => c.status === "not run").map((c) => c.name);
    const note = notRun.length > 0 ? ` (not run: ${notRun.join(", ")})` : "";
    const lines = [`${recordedMatched} of ${recordedReplayed} calls match. Verdict: ${verdict}${note}`];
    for (const adv of result.report.advisories) {
      (adv.attackTimings ?? []).forEach((t, i) => {
        const len = t.input.t === "string" ? t.input.v.length : 0;
        lines.push(`${adv.advisoryId} attack input ${i + 1} (${len} chars): old ${t.oldMs} ms, new ${t.newMs} ms`);
      });
    }
    if (result.firstDifference !== undefined) {
      lines.push(`First difference: soul ${result.firstDifference.soulChecksum}, call ${result.firstDifference.call}`);
    }
    lines.push(`Report: ${reportPath}`);
    lines.push(`AI credits: ${aiCredits}`);

    emit(ctx, "check", good ? "ok" : "failed", lines.join("\n"), result);
    return good ? EXIT.ok : EXIT.checkFailed;
  },
};

export default command;
