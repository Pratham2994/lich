// Lich guard: a PreToolUse hook for write and shell tools.
// While a Lich case is open, it blocks any call that writes to the proof: souls, reports,
// the checker, tests and case files. Exit code 2 blocks the call and sends stderr to the agent.
// It imports only node: modules, because it is copied into user projects with no install step.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const PATH_KEYS = ['path', 'file_path', 'filePath', 'targetFile', 'sourcePath', 'destinationPath'];
const PROTECTED_PREFIXES = [
  ['.lich/souls', 'souls are protected'],
  ['.lich/reports', 'reports are protected'],
  ['packages/checker', 'the checker is protected'],
  ['node_modules/@lich', 'the installed Lich packages are protected'],
];
// Removing either folder would delete every case file, including the open marker.
const PROTECTED_FOLDERS = ['.lich', '.lich/cases'];

function readEvent() {
  let raw;
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    return null;
  }
  try {
    const event = JSON.parse(raw);
    return event !== null && typeof event === 'object' && !Array.isArray(event) ? event : null;
  } catch {
    return null;
  }
}

function openCases(root) {
  try {
    return readdirSync(path.join(root, '.lich', 'cases'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(path.join(root, '.lich', 'cases', entry.name, 'open')))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

// Reverses the case folder name: every character other than a-z, 0-9 and - is written as _hhhh.
function packageOf(seg) {
  return seg.replace(/_([0-9a-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function commandTokens(command) {
  return command
    .split(/[\s;|&<>()`=]+/)
    .map((token) => token.replace(/["']/g, ''))
    .filter((token) => /[/\\.]/.test(token));
}

// A shell command blocks only when it may write a protected path. Commands that only read
// (cat, grep, Get-Content, git diff, node --test, npm test) may name one; a redirect into it
// still counts as a write. Any other command fails closed, as before.
const READ_ONLY = new Set([
  'cat', 'type', 'more', 'less', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'findstr', 'ls', 'dir', 'tree',
  'wc', 'diff', 'cmp', 'file', 'stat', 'echo', 'printf', 'pwd', 'cd', 'jq', 'sha256sum', 'shasum', 'md5sum',
  'get-content', 'gc', 'get-childitem', 'gci', 'select-string', 'sls', 'get-item', 'gi', 'test-path',
  'resolve-path', 'get-filehash', 'measure-object', 'write-output', 'write-host',
]);
const GIT_READ = new Set(['diff', 'log', 'show', 'status', 'blame', 'grep', 'ls-files', 'rev-parse', 'cat-file']);
const TEST_RUNNERS = new Set(['vitest', 'jest', 'mocha', 'ava', 'tap']);
const FIND_WRITES = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprintf', '-fls']);
const INLINE_CODE = new Set(['-e', '--eval', '-p', '--print']);
// `> file`, `>> file`, `2> file`, `>| file`; `2>&1` has no file and is skipped.
const REDIRECT = /\d?>>?\|?\s*("[^"]*"|'[^']*'|[^\s;|&<>"']+)/g;

function words(text) {
  return (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, ''));
}

function isReadOnly(ws) {
  let i = 0;
  while (i < ws.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i])) i += 1;
  const args = ws.slice(i + 1);
  const name = (ws[i] ?? '').split(/[/\\]/).pop().toLowerCase().replace(/\.(exe|cmd)$/, '');
  if (name === 'sed') return !args.some((a) => a === '--in-place' || /^-[a-z]*i/.test(a));
  if (name === 'find') return !args.some((a) => FIND_WRITES.has(a));
  if (name === 'git') return GIT_READ.has(args[0] ?? '');
  if (name === 'node') return args.includes('--test') && !args.some((a) => INLINE_CODE.has(a));
  if (name === 'npm' || name === 'pnpm' || name === 'yarn') {
    return args[0] === 'test' || args[0] === 't' || (args[0] === 'run' && args[1] === 'test');
  }
  if (name === 'npx') return TEST_RUNNERS.has(args.find((a) => !a.startsWith('-')) ?? '');
  return READ_ONLY.has(name) || TEST_RUNNERS.has(name);
}

function shellTargets(command) {
  const targets = [];
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    for (const match of segment.matchAll(REDIRECT)) targets.push(match[1].replace(/^["']|["']$/g, ''));
    const rest = segment.replace(REDIRECT, ' ');
    const ws = words(rest);
    if (isReadOnly(ws)) continue;
    // Bare names count too, so `rm -rf test` blocks like `rm -rf test/`.
    targets.push(...commandTokens(rest), ...ws.slice(1).filter((w) => !w.startsWith('-') && !/[=()`]/.test(w)));
  }
  return targets;
}

function targetsOf(input) {
  if (input === null || typeof input !== 'object') return [];
  const targets = [];
  for (const key of PATH_KEYS) {
    if (typeof input[key] === 'string' && input[key] !== '') targets.push(input[key]);
  }
  if (Array.isArray(input.paths)) {
    for (const item of input.paths) if (typeof item === 'string' && item !== '') targets.push(item);
  }
  if (typeof input.command === 'string') targets.push(...shellTargets(input.command));
  return targets;
}

// realpathSync needs an existing path, so resolve the deepest ancestor that exists
// and add the rest. This also covers files that a write is about to create.
function realPath(absolute) {
  const rest = [];
  let current = absolute;
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return absolute;
    rest.unshift(path.basename(current));
    current = parent;
  }
  try {
    return path.join(realpathSync(current), ...rest);
  } catch {
    return absolute;
  }
}

function protectedRule(rel, cases) {
  const r = process.platform === 'win32' ? rel.toLowerCase() : rel;
  for (const [prefix, rule] of PROTECTED_PREFIXES) {
    if (r === prefix || r.startsWith(`${prefix}/`)) return rule;
  }
  // The project's tests and the recorder run the installed copy, so it stays as it was recorded.
  for (const seg of cases) {
    const prefix = `node_modules/${packageOf(seg)}`;
    if (r === prefix || r.startsWith(`${prefix}/`)) return 'the installed package of an open case is protected';
  }
  if (PROTECTED_FOLDERS.includes(r)) return 'case files are protected';
  const segments = r.split('/');
  if (segments.some((s) => s === 'test' || s === 'tests' || s === '__tests__')) return 'test files are protected';
  if (/\.(test|spec)\.[^/]+$/.test(segments[segments.length - 1])) return 'test files are protected';
  const inCase = /^\.lich\/cases\/[^/]+(?:\/(.*))?$/.exec(r);
  if (inCase && !(inCase[1] ?? '').startsWith('revival/')) return 'case files are protected';
  return null;
}

// The open-case lookup needs the event's cwd, so stdin is read first. When stdin is not
// valid JSON, process.cwd() stands in for the cwd: with no open case there, the guard
// stays out of the way, and with one open it fails closed.
const event = readEvent();
const root = typeof event?.cwd === 'string' && event.cwd !== '' ? event.cwd : process.cwd();
const cases = openCases(root);
if (cases.length === 0) process.exit(0);

if (event === null) {
  console.error('guard: the hook input is not valid JSON');
  process.exit(2);
}

let realRoot = path.resolve(root);
try {
  realRoot = realpathSync(realRoot);
} catch {
  // An unreadable root keeps its resolved form.
}

for (const target of targetsOf(event.tool_input)) {
  const absolute = realPath(path.resolve(root, target.replace(/\\/g, '/')));
  const relative = path.relative(realRoot, absolute);
  // Paths outside the project are left to the agent permissions.
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (relative === '' || outside) continue;
  const rel = relative.split(path.sep).join('/');
  const rule = protectedRule(rel, cases);
  if (rule === null) continue;
  const closing = cases
    .map((seg) => `To close it, delete .lich/cases/${seg}/open, or pass the check and call report.`)
    .join(' ');
  console.error(`guard: blocked ${rel}: ${rule}. A Lich case is open. ${closing}`);
  process.exit(2);
}

process.exit(0);
