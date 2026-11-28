// Runs the root typecheck and lint scripts and reports failures.
// Only the tail of each log is printed, to keep the agent's context small.
import { spawnSync } from 'node:child_process';

const TAIL_LINES = 40;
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

if (failures.length > 0) {
  console.error(failures.join('\n\n'));
  process.exit(1);
}
