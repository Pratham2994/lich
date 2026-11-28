// Runs the root typecheck and lint scripts and reports failures.
// Only the tail of each log is printed, to keep the agent's context small.
// The checks are skipped when no file under packages/ or apps/ changed since
// the last clean run, so turns that only touch specs or notes stop quickly.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const TAIL_LINES = 40;
const CODE_DIRS = ['packages', 'apps'];

function git(args) {
  const run = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : null;
}

// A fingerprint of the code: the commit plus every uncommitted change under the code folders.
function codeState() {
  const parts = [
    git(['rev-parse', 'HEAD']),
    git(['diff', 'HEAD', '--', ...CODE_DIRS]),
    git(['ls-files', '--others', '--exclude-standard', '--', ...CODE_DIRS]),
  ];
  if (parts.some((p) => p === null)) return null;
  return createHash('sha256').update(parts.join('\0')).digest('hex');
}

const stateFile = path.join(
  tmpdir(),
  'lich-stop-checks',
  `${createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16)}.txt`,
);
const state = codeState();
let last = null;
try {
  last = readFileSync(stateFile, 'utf8');
} catch {
  // First run in this folder.
}
if (state !== null && state === last) {
  console.log('No code changes since the last check, so typecheck and lint were skipped.');
  process.exit(0);
}

const failures = [];
for (const script of ['typecheck', 'lint']) {
  const run = spawnSync(`npm run ${script}`, { shell: true, encoding: 'utf8' });
  if (run.status === 0) {
    console.log(`npm run ${script}: passed`);
    continue;
  }
  const log = `${run.stdout ?? ''}${run.stderr ?? ''}`.trimEnd().split('\n');
  const tail = log.slice(-TAIL_LINES).join('\n');
  const omitted = log.length - TAIL_LINES;
  failures.push(
    `npm run ${script}: failed (exit ${run.status})\n${omitted > 0 ? `... ${omitted} earlier lines omitted\n` : ''}${tail}`,
  );
}

// Only a clean run is remembered, so a failure is reported again on the next stop.
if (state !== null && failures.length === 0) {
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, state);
}

if (failures.length > 0) {
  console.error(failures.join('\n\n'));
  process.exit(1);
}
