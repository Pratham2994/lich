// Lich audit: a PostToolUse hook for every tool.
// While a Lich case is open, it appends one line per tool call to .lich/cases/<seg>/audit.jsonl.
// It records only paths, a cut shell command or a package name, so file contents and tokens
// never reach the log. It always exits 0: a broken log must never block the agent.
// It imports only node: modules, because it is copied into user projects with no install step.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PATH_KEYS = ['path', 'file_path', 'filePath', 'targetFile', 'sourcePath', 'destinationPath'];
const COMMAND_LIMIT = 200;

function openCases(root) {
  try {
    return readdirSync(path.join(root, '.lich', 'cases'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(path.join(root, '.lich', 'cases', entry.name, 'open')))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function commandTokens(command) {
  return command
    .split(/[\s;|&<>()`=]+/)
    .map((token) => token.replace(/["']/g, ''))
    .filter((token) => /[/\\.]/.test(token));
}

// Pairs of [key, path], so the summary can show which field named each path.
function pathEntries(input) {
  const entries = [];
  for (const key of PATH_KEYS) {
    if (typeof input[key] === 'string' && input[key] !== '') entries.push([key, input[key]]);
  }
  if (Array.isArray(input.paths)) {
    for (const item of input.paths) if (typeof item === 'string' && item !== '') entries.push(['paths', item]);
  }
  return entries;
}

function summary(tool, input, entries) {
  if (tool.startsWith('mcp_')) return typeof input.package === 'string' ? `package=${input.package}` : '';
  if (typeof input.command === 'string') return input.command.slice(0, COMMAND_LIMIT);
  return entries.map(([key, value]) => `${key}=${value}`).join(' ');
}

function succeeded(response) {
  if (response === null || typeof response !== 'object') return true;
  if (response.success === false || response.isError === true) return false;
  return response.error === undefined || response.error === null;
}

function caseFor(root, targets, cases) {
  for (const target of targets) {
    const rel = path.relative(path.resolve(root), path.resolve(root, target.replace(/\\/g, '/')));
    const match = /^\.lich\/cases\/([^/]+)\//.exec(rel.split(path.sep).join('/'));
    if (match) return match[1];
  }
  return cases.length === 1 ? cases[0] : null;
}

try {
  // stdin comes first because the event carries the cwd that the case lookup needs.
  const event = JSON.parse(readFileSync(0, 'utf8'));
  const root = typeof event?.cwd === 'string' && event.cwd !== '' ? event.cwd : process.cwd();
  const cases = openCases(root);
  if (cases.length > 0) {
    const tool = typeof event.tool_name === 'string' ? event.tool_name : '';
    const input = event.tool_input !== null && typeof event.tool_input === 'object' ? event.tool_input : {};
    const entries = pathEntries(input);
    const targets = entries.map(([, value]) => value);
    if (typeof input.command === 'string') targets.push(...commandTokens(input.command));
    const seg = caseFor(root, targets, cases);
    if (seg !== null) {
      const line = JSON.stringify({
        time: new Date().toISOString(),
        tool,
        input: summary(tool, input, entries),
        ok: succeeded(event.tool_response),
      });
      appendFileSync(path.join(root, '.lich', 'cases', seg, 'audit.jsonl'), `${line}\n`);
    }
  }
} catch {
  // Bad input or an unwritable log is ignored, so the tool call is never blocked.
}

process.exit(0);
