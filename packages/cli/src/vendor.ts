// Puts a checked revival into the user's project. Shared by `lich-cli revive --vendor` and the
// Power's `install` tool, so the laptop path and the CI path end in the same files.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pointPackageAt } from "./json-edit.js";
import { segment } from "./proof-io.js";
import { revivalHash } from "./revival-hash.js";

// The recorder's first .gitignore hides all of .lich. A revive commits the revival, its proof and
// the soul (the merged pull request sends the soul to the afterlife), and the attack inputs the
// Lich check on the pull request replays, so those are tracked and the work files (cases,
// reports, recordings) stay out of git.
const RECORDER_GITIGNORE = "*\n";
const REVIVE_GITIGNORE = [
  "# Lich work files stay out of git. A revive commits the revival, its proof, the attack inputs and the soul.",
  "*",
  "!.gitignore",
  "!.gitattributes",
  "!souls/",
  "!souls/**",
  "!proof/",
  "!proof/**",
  "!attacks/",
  "!attacks/**",
  "!revivals/",
  "!revivals/**",
  "revivals/**/node_modules/",
  "",
].join("\n");

// Only these scripts run when npm installs a folder dependency for the project; the rest (test,
// build, lint) are the original package's own, and `prepare` would try to build it without its
// devDependencies.
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"];

/**
 * The revival's package.json as the project installs it: npm also installs the devDependencies of
 * a `file:` folder, so they are dropped (url-regex's test tools alone added 757 packages to the
 * project's lockfile), and only the install scripts are kept.
 */
function trimRevivalManifest(dest: string): void {
  const manifestPath = path.join(dest, "package.json");
  if (!existsSync(manifestPath)) return;
  const text = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(text) as Record<string, unknown>;
  delete manifest["devDependencies"];
  const scripts = manifest["scripts"] as Record<string, unknown> | undefined;
  if (scripts !== undefined) {
    const kept = Object.fromEntries(Object.entries(scripts).filter(([name]) => INSTALL_SCRIPTS.includes(name)));
    if (Object.keys(kept).length > 0) manifest["scripts"] = kept;
    else delete manifest["scripts"];
  }
  const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? "  ";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(manifestPath, JSON.stringify(manifest, null, indent).replace(/\n/g, eol) + eol);
}

// Git leaves these bytes as they are on every platform, so the revival keeps the hash in its proof
// and a Windows checkout prints no line-ending warnings.
const GITATTRIBUTES = "# Lich files keep their exact bytes: the proof holds the revival's sha256.\n* -text\n";

function keepLichBytes(projectDir: string): void {
  const file = path.join(projectDir, ".lich", ".gitattributes");
  if (!existsSync(file)) writeFileSync(file, GITATTRIBUTES);
}

/** Tracks the revival, the proof and the soul, unless the project already wrote its own rules. */
function trackRevivalFiles(projectDir: string): void {
  const file = path.join(projectDir, ".lich", ".gitignore");
  const current = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (current === undefined || current.replace(/\r\n/g, "\n") === RECORDER_GITIGNORE) writeFileSync(file, REVIVE_GITIGNORE);
}

/**
 * Puts a checked revival into the project itself, for a pull request (made in CI by `revive --vendor`, or on a laptop by the Power's `install` tool): the fixed copy in
 * .lich/revivals/<segment>/, the proof report in .lich/proof/<segment>.json, and package.json
 * pointing the package at the copy (an override, and the direct entry when there is one).
 */
export function vendorRevival(projectDir: string, pkg: string, revival: string, reportPath: string, attacksPath?: string): string[] {
  const seg = segment(pkg);
  const dest = path.join(projectDir, ".lich", "revivals", seg);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(revival, dest, { recursive: true });
  trimRevivalManifest(dest);
  const proof = path.join(projectDir, ".lich", "proof", `${seg}.json`);
  mkdirSync(path.dirname(proof), { recursive: true });
  // The proof names the hash of the revival as installed here, which `lich-cli verify` checks.
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { fix?: Record<string, unknown> };
  report.fix = { ...report.fix, sha256: revivalHash(dest) };
  writeFileSync(proof, `${JSON.stringify(report, null, 2)}\n`);
  // The Lich check on the pull request replays the same attack inputs from .lich/attacks/.
  const hasAttacks = attacksPath !== undefined && existsSync(attacksPath);
  if (hasAttacks) {
    const attacks = path.join(projectDir, ".lich", "attacks", `${seg}.json`);
    mkdirSync(path.dirname(attacks), { recursive: true });
    copyFileSync(attacksPath, attacks);
  }
  trackRevivalFiles(projectDir);
  keepLichBytes(projectDir);

  const manifestPath = path.join(projectDir, "package.json");
  const spec = `file:./.lich/revivals/${seg}`;
  // npm only takes an override for a direct dependency when the direct entry says the same.
  writeFileSync(manifestPath, pointPackageAt(readFileSync(manifestPath, "utf8"), pkg, spec));
  return [
    `Revival copied to .lich/revivals/${seg}/`,
    `Proof report copied to .lich/proof/${seg}.json`,
    ...(hasAttacks ? [`Attack inputs copied to .lich/attacks/${seg}.json`] : []),
    `package.json now points ${pkg} at ${spec}`,
    `Commit .lich/.gitignore, .lich/.gitattributes, .lich/revivals/${seg}/, .lich/proof/${seg}.json${hasAttacks ? `, .lich/attacks/${seg}.json` : ""} the Kiro spec .kiro/specs/revive-${seg}/ and .lich/souls/${seg}.soul.json with package.json and package-lock.json: the merged pull request sends the soul and the revival to the afterlife`,
  ];
}
