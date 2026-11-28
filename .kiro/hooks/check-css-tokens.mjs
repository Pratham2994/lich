// PreToolUse hook on the write tool. Blocks (exit 2) new text that holds raw colours or
// raw durations when the target is a CSS file under apps/web/src.
// The rule is in .kiro/steering/ui.md ("Design tokens"): colours and motion
// come from custom properties. Custom-property definitions and @media or
// @container lines are the only places a raw value may appear.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const DURATION = /(?<![\w.#])\d*\.?\d+(?:ms|s)\b(?![\w-])/i;

let event = {};
try {
  event = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  // An empty or odd payload has no target, so the hook allows it.
}
const input = event.tool_input ?? {};
const file = [input.path, input.file_path, input.filePath].find((p) => typeof p === 'string' && p.length > 0);
// A full write carries the whole file. An edit carries only the replacement text.
const pieces = [input.text, input.content, input.file_text, input.newStr, input.new_str, input.newText]
  .filter((t) => typeof t === 'string');
if (Array.isArray(input.edits)) {
  for (const e of input.edits) {
    for (const t of [e?.newStr, e?.new_str, e?.newText, e?.text]) if (typeof t === 'string') pieces.push(t);
  }
}
// Blank out comments but keep newlines, so line numbers stay right.
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function scan(text) {
  const findings = [];
  // 'definition' = inside a multi-line custom-property definition (skipped).
  // 'declaration' = inside a multi-line ordinary declaration (checked).
  let continuing = null;
  stripComments(text)
    .split('\n')
    .forEach((line, i) => {
      const trimmed = line.trim();
      const ends = trimmed.includes(';') || trimmed.includes('}');
      let value;

      if (continuing) {
        value = trimmed;
        if (ends) {
          const kind = continuing;
          continuing = null;
          if (kind === 'definition') return;
        } else if (continuing === 'definition') {
          return;
        }
      } else if (/^--[\w-]+\s*:/.test(trimmed)) {
        if (!ends) continuing = 'definition';
        return;
      } else if (/^@(media|container)\b/.test(trimmed)) {
        return;
      } else {
        // Only text after the first colon is a value, so selectors such as #cafe are not colours.
        const colon = trimmed.indexOf(':');
        if (colon === -1 || trimmed.endsWith('{')) return;
        value = trimmed.slice(colon + 1);
        if (!ends) continuing = 'declaration';
      }

      // Drop var(--x) and url(...) so names such as --space-2s or url(#a) do not match.
      value = value.replace(/var\([^)]*\)/g, '').replace(/url\([^)]*\)/g, '');
      const colour = value.match(COLOUR);
      if (colour) findings.push({ line: i + 1, kind: 'colour', text: colour[0], source: trimmed });
      const duration = value.match(DURATION);
      if (duration) findings.push({ line: i + 1, kind: 'duration', text: duration[0], source: trimmed });
    });
  return findings;
}

const root = path.resolve(event.cwd ?? process.cwd());
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const rel = file ? fold(path.relative(root, path.resolve(root, file))).split(path.sep).join('/') : '';
if (!rel.startsWith('apps/web/src/') || !rel.endsWith('.css') || pieces.length === 0) process.exit(0);
const findings = pieces.flatMap((piece) => scan(piece));
// Clean text prints nothing. Exit code 2 blocks the write and sends stderr to the agent.
if (findings.length > 0) {
  console.error(`${file}: ${findings.length} raw value(s). Use a design token (custom property) instead.`);
  for (const f of findings) {
    console.error(`  line ${f.line}: raw ${f.kind} "${f.text}" in: ${f.source}`);
  }
  process.exit(2);
}