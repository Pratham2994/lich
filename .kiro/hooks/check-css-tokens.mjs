// Reports raw colours and raw durations in a CSS file under apps/web/src.
// The rule is in .kiro/steering/ui.md ("Design tokens"): colours and motion
// come from custom properties. Custom-property definitions and @media or
// @container lines are the only places a raw value may appear.
import { readFileSync } from 'node:fs';

const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const DURATION = /(?<![\w.#])\d*\.?\d+(?:ms|s)\b(?![\w-])/i;

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function pathFromEvent() {
  const arg = process.argv[2];
  if (arg && !arg.includes('{{')) return arg;
  try {
    const event = JSON.parse(readStdin());
    const input = event.tool_input ?? {};
    return event.file_path ?? event.filePath ?? event.path ?? input.path ?? null;
  } catch {
    return null;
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

const file = pathFromEvent();
if (!file) {
  console.error('check-css-tokens: no file path in the hook event.');
  process.exit(1);
}

let text;
try {
  text = readFileSync(file, 'utf8');
} catch (error) {
  console.error(`check-css-tokens: cannot read ${file}: ${error.message}`);
  process.exit(1);
}

const findings = scan(text);
// Clean files print nothing. Only a non-zero exit sends stderr to the agent.
if (findings.length > 0) {
  console.error(`${file}: ${findings.length} raw value(s). Use a design token (custom property) instead.`);
  for (const f of findings) {
    console.error(`  line ${f.line}: raw ${f.kind} "${f.text}" in: ${f.source}`);
  }
  process.exit(1);
}
