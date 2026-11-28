/* global fetch, AbortSignal */
// PreToolUse gate for shell commands. When the command is an npm install, it
// checks each named package and blocks the ones that are dead.
// Exit code 2 blocks the call and sends stderr to the agent. Every failure to
// check (network error, timeout, odd input) allows the command with exit 0.
import { readFileSync } from 'node:fs';

const TIMEOUT_MS = 5000;
const STALE_YEARS = 2;
const INSTALL_WORDS = new Set(['install', 'i', 'add']);
// npm flags that take a separate value, so the value is not a package name.
const FLAGS_WITH_VALUE = new Set([
  '--prefix', '-C', '--workspace', '-w', '--registry', '--tag', '--cache', '--userconfig', '--loglevel',
]);

function readEvent() {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return {};
  }
}

function tokenise(segment) {
  const tokens = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(segment)) !== null) tokens.push(match[1] ?? match[2] ?? match[3]);
  return tokens;
}

// Fixture projects hold dead packages on purpose, so installs into them are allowed.
function inFixtures(dir) {
  return typeof dir === 'string' && /(?:^|[\\/])fixtures(?:[\\/]|$)/i.test(dir);
}

// Returns the package specs named by every npm install in the command,
// leaving out installs that run in or target a fixtures folder.
function installSpecs(command, cwd) {
  const specs = [];
  let dir = cwd;
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const tokens = tokenise(segment);
    if (/^(?:cd|pushd|Set-Location)$/i.test(tokens[0] ?? '') && tokens[1]) dir = tokens[1];
    const npm = tokens.findIndex((t) => /^(?:.*[\\/])?npm(?:\.cmd)?$/i.test(t));
    if (npm === -1 || !INSTALL_WORDS.has(tokens[npm + 1])) continue;
    const rest = tokens.slice(npm + 2);
    const found = [];
    let target = dir;
    for (let i = 0; i < rest.length; i++) {
      const token = rest[i];
      if (token.startsWith('-')) {
        if (token === '--prefix' || token === '-C') target = rest[i + 1];
        else if (token.startsWith('--prefix=')) target = token.slice('--prefix='.length);
        if (FLAGS_WITH_VALUE.has(token)) i++;
        continue;
      }
      found.push(token);
    }
    if (!inFixtures(target)) specs.push(...found);
  }
  return specs;
}

// Returns the version an install spec asks for: an exact version, the highest
// version in the requested major (uuid@3, uuid@^3.4.0, uuid@3.x), or latest.
function requestedVersion(spec, doc) {
  const latest = doc['dist-tags']?.latest;
  const at = spec.indexOf('@', 1);
  const wanted = at === -1 ? '' : spec.slice(at + 1);
  if (wanted === '' || wanted === 'latest') return latest;
  if (doc['dist-tags']?.[wanted]) return doc['dist-tags'][wanted];
  if (doc.versions?.[wanted]) return wanted;
  const major = /^[\^~>=v]*(\d+)/.exec(wanted)?.[1];
  if (major === undefined) return latest;
  const inMajor = Object.keys(doc.versions ?? {})
    .filter((v) => v.split('.')[0] === major && !v.includes('-'))
    .sort((a, b) => {
      const pa = a.split('.').map(Number);
      const pb = b.split('.').map(Number);
      return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
    });
  return inMajor.at(-1) ?? latest;
}

// Returns the bare package name, or null for local paths, git URLs, tarballs and aliases.
function packageName(spec) {
  if (/^(?:[.~/\\]|[a-z]:[\\/]|file:|git[+:@]|https?:|github:|gitlab:|bitbucket:|npm:)/i.test(spec)) return null;
  if (/\.(?:tgz|tar\.gz|tar)$/i.test(spec)) return null;
  const at = spec.indexOf('@', 1);
  const name = at === -1 ? spec : spec.slice(0, at);
  // A slash outside a scope is a GitHub shorthand such as user/repo.
  if (name.includes('/') && !name.startsWith('@')) return null;
  return /^(?:@[\w.~-]+\/)?[\w.~-]+$/.test(name) ? name : null;
}

async function getJson(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

let replacements = {};
try {
  const file = new URL('../../packages/scanner/src/replacements.json', import.meta.url);
  replacements = JSON.parse(readFileSync(file, 'utf8')).modules ?? {};
} catch {
  // No replacement list: the block message just has no suggestion.
}

function suggestion(name) {
  const list = replacements[name];
  if (!Array.isArray(list) || list.length === 0) return '';
  const first = list[0];
  if (first.type === 'native') return `Use the built-in ${first.id} instead.`;
  if (first.type === 'removal') return 'Remove it, the code no longer needs it.';
  if (first.type === 'simple') return `Replace it with a short snippet (${first.id.replace('snippet::', '')}).`;
  const ids = list.filter((r) => r.type !== 'native').map((r) => r.id);
  return `Use ${ids.join(' or ')} instead.`;
}

// Returns the ids of advisories that affect this version and have no fixed version.
async function unfixedAdvisories(name, version) {
  const result = await getJson('https://api.osv.dev/v1/query', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ package: { name, ecosystem: 'npm' }, version }),
  });
  const ids = [];
  for (const vuln of result.vulns ?? []) {
    const affected = (vuln.affected ?? []).filter((a) => a.package?.ecosystem === 'npm' && a.package?.name === name);
    const fixed = affected.some((a) =>
      (a.ranges ?? []).some((r) => (r.events ?? []).some((e) => e.fixed !== undefined)));
    if (affected.length > 0 && !fixed) ids.push(vuln.id);
  }
  return ids;
}

// Deprecation and advisories are read for the requested version; staleness for the package.
async function check(name, spec) {
  const doc = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2F')}`);
  const latest = doc['dist-tags']?.latest;
  if (!latest) return null;
  const version = requestedVersion(spec, doc) ?? latest;
  const deprecated = Boolean(doc.versions?.[version]?.deprecated);
  const released = doc.time?.[latest] ? new Date(doc.time[latest]) : null;
  let advisories = [];
  try {
    advisories = await unfixedAdvisories(name, version);
  } catch {
    // OSV unreachable: judge on the registry data alone.
  }
  const years = released ? (Date.now() - released.getTime()) / (365.25 * 24 * 3600 * 1000) : 0;
  return { version, deprecated, advisories, years, released };
}

async function main() {
  const event = readEvent();
  const command = event.tool_input?.command;
  if (typeof command !== 'string') return 0;
  const seen = new Set();
  const targets = [];
  for (const spec of installSpecs(command, event.cwd)) {
    const name = packageName(spec);
    if (name && !seen.has(name)) {
      seen.add(name);
      targets.push({ name, spec });
    }
  }
  const blocks = [];
  const warnings = [];
  for (const { name, spec } of targets) {
    let info;
    try {
      info = await check(name, spec);
    } catch {
      continue;
    }
    if (!info) continue;
    const reasons = [];
    if (info.deprecated) reasons.push('deprecated');
    if (info.advisories.length > 0) reasons.push(`advisory ${info.advisories.join(', ')}, no fix`);
    if (reasons.length > 0) {
      blocks.push(`Blocked: ${name}@${info.version} is dead (${reasons.join('; ')}). ${suggestion(name)}`.trim());
    } else if (info.years >= STALE_YEARS) {
      const hint = suggestion(name);
      warnings.push(
        `Warning: ${name} has had no release since ${info.released.toISOString().slice(0, 10)} ` +
          `(${info.years.toFixed(1)} years). ${hint}`.trim(),
      );
    }
  }
  if (blocks.length > 0) {
    console.error(blocks.join('\n'));
    return 2;
  }
  for (const warning of warnings) console.log(warning);
  return 0;
}

try {
  process.exit(await main());
} catch {
  process.exit(0);
}
