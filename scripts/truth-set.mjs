// The truth set: real repos whose every finding was checked by hand once, with the group and
// step it should get (fixtures/truth-set/labels.json). This scans each repo live and prints
// every difference, so a rule change that misjudges a real package shows up before it ships.
// Live npm and OSV data move on, so a difference can also mean a package changed: read it.
//
// Usage: npm run build && node scripts/truth-set.mjs   (needs GITHUB_TOKEN or `gh auth login`)
/* global fetch */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { scan } from "../packages/scanner/dist/index.js";

const labels = JSON.parse(readFileSync(new URL("../fixtures/truth-set/labels.json", import.meta.url), "utf8"));
const token = process.env.GITHUB_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();

async function file(repo, path) {
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json" },
  });
  return res.ok ? res.text() : undefined;
}

let differences = 0;
for (const [repo, expected] of Object.entries(labels)) {
  const lockfile = await file(repo, "package-lock.json");
  if (lockfile === undefined) {
    console.log(`${repo}: no package-lock.json`);
    differences++;
    continue;
  }
  const result = await scan(lockfile, { packageJsonText: await file(repo, "package.json"), githubToken: token, validate: true });
  const got = new Map(result.dead.map((d) => [d.name, { tier: d.tier, step: d.recommended.fix }]));
  const lines = [];
  for (const [name, want] of Object.entries(expected)) {
    const have = got.get(name);
    if (!have) lines.push(`  ${name}: expected ${want.tier} / ${want.step}, not found`);
    else if (have.tier !== want.tier || have.step !== want.step) {
      lines.push(`  ${name}: expected ${want.tier} / ${want.step}, got ${have.tier} / ${have.step}`);
    }
  }
  for (const [name, have] of got) {
    if (!(name in expected)) lines.push(`  ${name}: new finding ${have.tier} / ${have.step}`);
  }
  differences += lines.length;
  console.log(`${repo}: ${result.dead.length} findings, ${lines.length === 0 ? "all match" : `${lines.length} differ`}`);
  for (const l of lines) console.log(l);
}
process.exitCode = differences === 0 ? 0 : 1;
