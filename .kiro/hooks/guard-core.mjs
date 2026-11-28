// Two modes, because a PreToolUse event does not carry the user's prompt.
//   record: runs on UserPromptSubmit and saves whether the prompt names core.
//   check:  runs on PreToolUse and blocks writes to packages/core/** unless it does.
// Exit code 2 blocks the tool call and sends stderr to the agent.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const mode = process.argv[2];
const MESSAGE =
  'Blocked: packages/core changes need the other teammate\'s review. ' +
  'Name "core" in your prompt to allow the write, then open the pull request for review.';

let event = {};
try {
  event = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  // An empty or odd payload is handled below. USER_PROMPT may still be set.
}

const session = String(event.session_id ?? 'default').replace(/[^\w-]/g, '_');
const flagFile = path.join(tmpdir(), 'lich-core-guard', `${session}.json`);

function namesCore(prompt) {
  return /\bcore\b/i.test(prompt);
}

if (mode === 'record') {
  const prompt = String(event.prompt ?? event.user_prompt ?? process.env.USER_PROMPT ?? '');
  mkdirSync(path.dirname(flagFile), { recursive: true });
  writeFileSync(flagFile, JSON.stringify({ allowCore: namesCore(prompt) }));
  process.exit(0);
}

if (mode === 'check') {
  const input = event.tool_input ?? {};
  const targets = [input.path, input.file_path, input.filePath, ...(Array.isArray(input.paths) ? input.paths : [])]
    .filter((p) => typeof p === 'string' && p.length > 0);

  const root = path.resolve(event.cwd ?? process.cwd());
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const inCore = targets.some((target) => {
    const rel = fold(path.relative(root, path.resolve(root, target))).split(path.sep).join('/');
    return rel === 'packages/core' || rel.startsWith('packages/core/');
  });
  if (!inCore) process.exit(0);

  // No record means no prompt was seen, so the write stays blocked.
  try {
    if (JSON.parse(readFileSync(flagFile, 'utf8')).allowCore === true) process.exit(0);
  } catch {
    // Missing or unreadable record: fall through to the block.
  }

  console.error(MESSAGE);
  process.exit(2);
}

console.error('guard-core: first argument must be "record" or "check".');
process.exit(1);
