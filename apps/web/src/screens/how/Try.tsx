import { useEffect, useRef, useState } from "react";
import { ms } from "../../motion/tokens";
import { useReducedMotion } from "../../shell/hooks";
import { CopyBox } from "../package/parts";
import { PublicScan } from "../landing/PublicScan";

// One thing to try on each floor, so the page shows each step instead of only
// telling it. Every value here is from the url-regex example the rest of the
// page describes.

/** B1: a real scan of any public repo, the same box as on the front page. */
export function TryScan() {
  return (
    <div className="hw-try">
      <p className="mono-label">Try it: scan a public repo</p>
      <PublicScan />
    </div>
  );
}

type Fix = { id: string; pkg: string; label: string; lines: readonly { sign: "+" | "-" | " "; text: string }[]; note: string };

const FIXES: readonly Fix[] = [
  {
    id: "remove",
    pkg: "left-pad",
    label: "Remove left-pad",
    lines: [
      { sign: "-", text: 'const leftPad = require("left-pad");' },
      { sign: "-", text: "leftPad(id, 6, '0')" },
      { sign: "+", text: "id.padStart(6, '0')" },
    ],
    note: "One call, and the language has it built in.",
  },
  {
    id: "replace",
    pkg: "request",
    label: "Replace request",
    lines: [
      { sign: "-", text: '"request": "^2.88.2"' },
      { sign: "+", text: '"undici": "^8.12.2"' },
    ],
    note: "A maintained package does the same job. Kiro moves the calls.",
  },
  {
    id: "revive",
    pkg: "url-regex",
    label: "Revive url-regex",
    lines: [
      { sign: " ", text: '"overrides": {' },
      { sign: "+", text: '  "url-regex": "npm:@lich-afterlife/url-regex@1.0.0"' },
      { sign: " ", text: "}" },
    ],
    note: "No code changes. The fixed copy takes the old name.",
  },
];

/** B2: the three fixes, each showing the change it makes. */
export function TryFix() {
  const [at, setAt] = useState(2);
  const fix = FIXES[at] ?? FIXES[0]!;
  return (
    <div className="hw-try">
      <p className="mono-label">Try it: pick a fix</p>
      <div className="hw-try-pick" role="group" aria-label="Fixes">
        {FIXES.map((f, i) => (
          <button key={f.id} type="button" className={i === at ? "btn btn-small btn-primary" : "btn btn-small btn-ghost"} aria-pressed={i === at} onClick={() => setAt(i)}>
            {f.label}
          </button>
        ))}
      </div>
      <pre className="hw-diff" aria-live="polite">
        {fix.lines.map((l, i) => (
          <span key={`${fix.id}-${i}`} className={l.sign === "+" ? "add" : l.sign === "-" ? "del" : undefined}>
            {`${l.sign} ${l.text}`}
          </span>
        ))}
      </pre>
      <p className="hw-try-note">{fix.note}</p>
    </div>
  );
}

const CALLS = [
  { call: "urlRegex().test('https://acme.io/b/42')", result: "true" },
  { call: "urlRegex({ exact: true }).test('acme.io')", result: "true" },
] as const;

/** B3: two calls recorded into a tiny soul, one line at a time. */
export function TrySoul() {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(0);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  const record = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (reduced) {
      setShown(CALLS.length);
      return;
    }
    setShown(0);
    const step = (n: number) => {
      setShown(n);
      if (n < CALLS.length) timer.current = window.setTimeout(() => step(n + 1), ms("--dur-how-try-step"));
    };
    timer.current = window.setTimeout(() => step(1), ms("--dur-how-try-step"));
  };
  return (
    <div className="hw-try">
      <p className="mono-label">Try it: record a soul of two calls</p>
      <button type="button" className="btn btn-small btn-primary" onClick={record}>
        {shown === 0 ? "Run the tests" : "Run them again"}
      </button>
      <pre className="hw-diff hw-soul" aria-live="polite">
        <span>{"{ \"package\": \"url-regex\", \"calls\": ["}</span>
        {CALLS.slice(0, shown).map((c) => (
          <span key={c.call} className="add">{`  { "call": "${c.call}", "result": ${c.result} },`}</span>
        ))}
        <span>{"] }"}</span>
      </pre>
    </div>
  );
}

/** B4: the attack input against the old copy and the fixed one. */
export function TryProof() {
  const reduced = useReducedMotion();
  const [run, setRun] = useState<"idle" | "running" | "done">("idle");
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  const start = () => {
    if (run === "running") return;
    setRun("running");
    timer.current = window.setTimeout(() => setRun("done"), reduced ? 0 : ms("--dur-how-try-attack"));
  };
  return (
    <div className="hw-try">
      <p className="mono-label">Try it: send the attack input</p>
      <button type="button" className="btn btn-small btn-primary" onClick={start} disabled={run === "running"} aria-busy={run === "running"}>
        {run === "running" ? "Waiting on the old copy" : run === "done" ? "Send it again" : "Send 'a'.repeat(50000) + '@'"}
      </button>
      <dl className={`hw-race is-${run}`} aria-live="polite">
        <div>
          <dt>url-regex 5.0.0</dt>
          <dd>
            <span className="bar old" />
            <b>{run === "done" ? "over 10 s, stopped" : run === "running" ? "still running" : ""}</b>
          </dd>
        </div>
        <div>
          <dt>Fixed copy</dt>
          <dd>
            <span className="bar new" />
            <b>{run === "idle" ? "" : "2 ms"}</b>
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** B5: the one line that installs the revival. */
export function TryShare() {
  return (
    <div className="hw-try">
      <p className="mono-label">Try it: install the revival</p>
      <CopyBox text="npm pkg set overrides.url-regex=npm:@lich-afterlife/url-regex@1.0.0" label="Install command" />
      <p className="hw-try-note">Run it in a project that uses url-regex, then npm install. Your code stays the same.</p>
    </div>
  );
}
