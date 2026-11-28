// Scripts take every duration and GSAP ease from the motion tokens in
// styles/tokens.css, so a timing lives in one place for CSS and script alike.
// The :root rules are read once, on first use, after the stylesheets load.

type MotionTokens = { durations: Map<string, number>; eases: Map<string, string> };

let cache: MotionTokens | null = null;

function rootRules(): CSSStyleRule[] {
  const rules: CSSStyleRule[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      // A cross-origin sheet (a font host, say) cannot be read and holds no tokens.
      continue;
    }
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule && rule.selectorText === ":root") rules.push(rule);
    }
  }
  return rules;
}

function read(): MotionTokens {
  if (cache) return cache;
  const durations = new Map<string, number>();
  const eases = new Map<string, string>();
  for (const rule of rootRules()) {
    for (const name of Array.from(rule.style)) {
      const value = rule.style.getPropertyValue(name).trim();
      if (name.startsWith("--dur-")) {
        // tokens.css writes ms, but the build's CSS minifier rewrites a value
        // to seconds where that is shorter (100ms becomes .1s), so both are read.
        const match = /^(\d*\.?\d+)(ms|s)$/.exec(value);
        if (!match?.[1]) throw new Error(`Motion token ${name} must be in ms or s, got "${value}"`);
        const amount = Number(match[1]);
        // Every token is a whole number of ms; rounding drops the float error of .14 * 1000.
        durations.set(name, match[2] === "s" ? Math.round(amount * 1000) : amount);
      } else if (name.startsWith("--ease-js-")) {
        eases.set(name, value);
      }
    }
  }
  if (durations.size === 0) throw new Error("No --dur-* tokens found: is styles/tokens.css loaded?");
  cache = { durations, eases };
  return cache;
}

/** A `--dur-*` token in milliseconds, for timers. */
export function ms(name: string): number {
  const value = read().durations.get(name);
  if (value === undefined) throw new Error(`Unknown duration token ${name}`);
  return value;
}

/** A `--dur-*` token in seconds, for GSAP. */
export function sec(name: string): number {
  return ms(name) / 1000;
}

/** A `--ease-js-*` token: a GSAP ease name such as "expo.out" or "steps(28)". */
export function ease(name: string): string {
  const value = read().eases.get(name);
  if (value === undefined) throw new Error(`Unknown ease token ${name}`);
  return value;
}
