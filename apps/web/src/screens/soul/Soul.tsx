import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStage } from "../../film/room/useStage";
import { soulFor } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { DeadView, RepoView, SoulCall, SoulView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { repoPath } from "../../router";
import { useGuide, type Mood, useScanHome } from "../../shell/app-state";
import { useFailToast, useScan } from "../../shell/data";
import { NARROW, TOUCH, useMedia, useReducedMotion, useScreenHeading, useWait } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { classes } from "../../ui/classes";
import { Arrow, SearchIcon } from "../../ui/icons";
import { NotFound } from "../not-found";
import { download } from "../package/parts";
import { NoProof } from "../proof/NoProof";
import { Seance, type Stop } from "./scene";
import { playLedger } from "./timeline";
import "./soul.css";

// 3.11 The soul: the séance table. The recorded calls sit on the left as a
// ledger; picking one makes the planchette spell it on the board, then glide
// to the answer. When idle the planchette drifts a little after the cursor,
// and once, if nobody asks anything for long enough, it spells HELLO.

type State = "loading" | "empty" | "mocked" | "ai-tests" | null;

// The board sits in the free space right of the ledger. These are X's frames.
const STACKED_FRAME = { fx: 0.5, fy: 0.56 };
const TALL_FRAME = { fx: 0.5, fy: 0.42 };
const WIDE_ASPECT = 1.2;
const WIDE_FY = 0.55;
const WIDE_FX_MAX = 0.7;
const START_FRAME = { fx: 0.64, fy: 0.5 };
// How far above the page top the board may be before a pick scrolls it back.
const SCROLL_BACK_AFTER = -40;
// X's skeleton rows while the ledger loads.
const LOADING_ROWS = 7;
const EMPTY_ROWS = 6;
const HELLO = "HELLO";
const ROW_KEYS = [0, 1, 2, 3, 4, 5, 6];
// A touch drift stays on the board: these are the share of the scene it may reach.
const WANDER_X = { from: 0.2, span: 0.6 };
const WANDER_Y = { from: 0.35, span: 0.5 };

export function Soul({ route }: ScreenProps) {
  const pkg = route.params.pkg ?? "";
  const read = useScan(route);
  useFailToast(read);
  if (read.status === "loading") return null;
  const scan = read.status === "ready" ? read.value : null;
  const dead = scan?.dead.find((d) => d.id === pkg);
  if (scan === null || dead === undefined) return <NotFound />;
  // The sample soul belongs to the sample package only. A real package has
  // none recorded here, so it shows the empty ledger.
  const soul = dead.sample ? soulFor(pkg) : null;
  // A sample package with no recorded soul gets the same empty state as a missing proof.
  if (dead.sample && soul === null) return <NoProof repo={scan.repo} f={dead} what="soul" />;
  const q = route.state;
  const asked: State = q === "loading" || q === "empty" || q === "mocked" || q === "ai-tests" ? q : null;
  const state: State = soul === null ? "empty" : asked;
  return <Table key={route.key + (state ?? "")} repo={scan.repo} dead={dead} soul={soul} state={state} />;
}

// The ledger's kinds, in the order the kind sort lists them.
type Kind = "call" | "read" | "throws";
const KINDS: readonly Kind[] = ["call", "read", "throws"];
const KIND_LABEL: Record<Kind, string> = { call: "call", read: "property read", throws: "throws" };
const kindOf = (c: SoulCall): Kind => (c.answer.kind === "throws" ? "throws" : c.what);

type Sort = "count" | "kind";
const SORTS: { id: Sort; label: string }[] = [
  { id: "count", label: "Most often" },
  { id: "kind", label: "By kind" },
];
const ORDER: Record<Sort, (a: SoulCall, b: SoulCall) => number> = {
  count: (a, b) => b.count - a.count,
  kind: (a, b) => KINDS.indexOf(kindOf(a)) - KINDS.indexOf(kindOf(b)) || b.count - a.count,
};

const KB = 1024;
function sizeText(bytes: number): string {
  return bytes < KB ? `${bytes} bytes` : `${(bytes / KB).toFixed(1)} KB`;
}

/** The soul as a file: its facts and every call shape with its count and recorded examples. */
function soulFile(soul: SoulView, repo: RepoView): string {
  const file = {
    package: soul.pkg,
    version: soul.version,
    repo: repo.slug,
    run: soul.run,
    recorded: soul.recorded,
    node: soul.node,
    calls: soul.calls,
    tests: soul.tests,
    files: soul.files,
    inputs: soul.inputs,
    ledger: soul.ledger.map((c) => ({
      call: c.name,
      kind: kindOf(c),
      count: c.count,
      recorded: [{ example: c.example, result: c.result }, ...(c.more ?? [])],
    })),
  };
  return JSON.stringify(file, null, 2) + "\n";
}

function stopsFor(c: SoulCall): { word: Stop[]; answer: Stop[]; said: string } {
  const word = c.spell.split("");
  const a = c.answer;
  if (a.kind === "yes") return { word, answer: ["YES"], said: "YES" };
  if (a.kind === "no") return { word, answer: ["NO"], said: "NO" };
  if (a.kind === "throws") return { word, answer: ["THROWS"], said: "THROWS" };
  return { word, answer: a.spell.split(""), said: a.spell };
}

type Phase = "idle" | "word" | "answer" | "done" | "hello";

function Table({ repo, dead, soul, state }: { repo: RepoView; dead: DeadView; soul: SoulView | null; state: State }) {
  const home = useScanHome();
  const reduced = useReducedMotion();
  const touch = useMedia(TOUCH);
  const root = useRef<HTMLElement>(null);
  const ledgerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<{ fx: number; fy: number }>(START_FRAME);
  const [picked, setPicked] = useState<string | null>(null);
  const [word, setWord] = useState("");
  const [said, setSaid] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [sort, setSort] = useState<Sort>("count");
  const [q, setQ] = useState("");
  const lastAct = useRef(performance.now());
  const helloed = useRef(false);
  const helloTimer = useRef<number | null>(null);
  const loading = state === "loading";
  const empty = state === "empty";
  const heading = useScreenHeading(state);
  const wait = useWait(loading);
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(dead.id)}`;
  const ledger = soul?.ledger ?? [];
  const total = ledger.reduce((n, c) => n + c.count, 0);
  const first = ledger[0];
  const needle = q.trim().toLowerCase();
  const rows = ledger
    .filter((c) => needle === "" || `${c.name} ${c.example} ${c.note} ${KIND_LABEL[kindOf(c)]}`.toLowerCase().includes(needle))
    .sort(ORDER[sort]);
  const file = useMemo(() => {
    const text = soul === null ? "" : soulFile(soul, repo);
    return { text, size: sizeText(new Blob([text]).size) };
  }, [soul, repo]);

  let note: string;
  let mood: Mood;
  if (loading) {
    note = wait === "long" ? `Reading ${formatNumber(soul?.calls ?? 0)} calls.` : "Lighting the candles.";
    mood = "loading";
  } else if (empty) {
    note = "Nobody here to ask yet. Run lich.yml first.";
    mood = "empty";
  } else if (state === "mocked") {
    note = "Your mocks did the talking. Check the pile.";
    mood = "error";
  } else if (phase === "hello") {
    note = "That was not me.";
    mood = "idle";
  } else {
    note = "I only answer what your tests asked.";
    mood = "idle";
  }
  useGuide(note, mood, "br");

  // The board sits in the free space right of the ledger. The slate follows it
  // through --sc-fx, so the render never reads the ref.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const l = ledgerRef.current?.getBoundingClientRect();
      const right = l ? l.right - r.left : 0;
      const wide = r.width / Math.max(1, window.innerHeight) > WIDE_ASPECT;
      // phone and tablet: the board is a scene of its own above the ledger
      const stacked = window.matchMedia(NARROW).matches;
      fxRef.current = stacked
        ? STACKED_FRAME
        : wide
          ? { fx: Math.min(WIDE_FX_MAX, (right + (r.width - right) / 2) / r.width), fy: WIDE_FY }
          : TALL_FRAME;
      el.style.setProperty("--sc-fx", `${fxRef.current.fx * 100}%`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const seance = useStage(
    canvasRef,
    (stage) => new Seance(stage, { reduced, lit: !empty, frame: () => fxRef.current }),
    reduced,
    [empty],
  );

  const ask = useCallback(
    (c: SoulCall, fromLedger = false) => {
      if (!seance) return;
      lastAct.current = performance.now();
      // stacked layout: the board is above the ledger, so bring it into view
      if (fromLedger && window.matchMedia(NARROW).matches) {
        const top = root.current?.getBoundingClientRect().top ?? 0;
        if (top < SCROLL_BACK_AFTER) window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      }
      const s = stopsFor(c);
      setPicked(c.id);
      setWord("");
      setSaid("");
      setPhase("word");
      const all = [...s.word, ...s.answer];
      seance.spell(
        all,
        (i) => {
          if (i < s.word.length) setWord(c.spell.slice(0, i + 1));
          else {
            setPhase("answer");
            const k = i - s.word.length;
            setSaid(s.answer.length === 1 ? s.said : s.said.slice(0, k + 1));
          }
        },
        () => setPhase("done"),
      );
    },
    [seance, reduced],
  );

  // First visit: the board answers the busiest call on its own, so the room explains itself.
  useEffect(() => {
    if (!seance || empty || loading || first === undefined) return;
    if (reduced) {
      ask(first);
      return;
    }
    const t = window.setTimeout(() => ask(first), ms("--dur-soul-first-ask"));
    return () => window.clearTimeout(t);
  }, [seance, empty, loading, reduced, ask, first]);

  // The scare: idle long enough, the planchette spells HELLO by itself, once.
  useEffect(() => {
    if (!seance || empty || loading || reduced) return;
    const idleFor = ms("--dur-soul-idle-hello");
    const id = window.setInterval(() => {
      if (helloed.current || seance.busy) return;
      if (document.hidden) return;
      if (performance.now() - lastAct.current < idleFor) return;
      helloed.current = true;
      seance.gust();
      setPicked(null);
      setWord("");
      setSaid("");
      setPhase("hello");
      seance.spell(
        HELLO.split(""),
        (i) => setWord(HELLO.slice(0, i + 1)),
        () => {
          helloTimer.current = window.setTimeout(() => seance.returnToRest(), ms("--dur-soul-hello-rest"));
        },
      );
    }, ms("--dur-soul-hello-poll"));
    return () => {
      window.clearInterval(id);
      if (helloTimer.current !== null) window.clearTimeout(helloTimer.current);
      helloTimer.current = null;
    };
  }, [seance, empty, loading, reduced]);

  // With no mouse to follow, the idle planchette wanders a little on its own,
  // and a tap on the table draws it towards the tap. It never leaves the board.
  useEffect(() => {
    if (!seance || !touch || empty || loading || reduced) return;
    const id = window.setInterval(() => {
      const el = sceneRef.current;
      if (!el || seance.busy || document.hidden) return;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0) return;
      seance.pointer(
        r.left + r.width * (WANDER_X.from + Math.random() * WANDER_X.span),
        r.top + r.height * (WANDER_Y.from + Math.random() * WANDER_Y.span),
      );
    }, ms("--dur-soul-wander"));
    return () => window.clearInterval(id);
  }, [seance, touch, empty, loading, reduced]);

  useEffect(() => {
    const poke = () => {
      lastAct.current = performance.now();
    };
    window.addEventListener("keydown", poke);
    window.addEventListener("pointerdown", poke);
    return () => {
      window.removeEventListener("keydown", poke);
      window.removeEventListener("pointerdown", poke);
    };
  }, []);

  // The ledger is written in, line by line. Reduced motion shows it as it rests.
  useLayoutEffect(() => {
    if (reduced || !ledgerRef.current) return;
    const ctx = playLedger(ledgerRef.current);
    return () => ctx.revert();
  }, [reduced, loading]);

  const call = ledger.find((c) => c.id === picked) ?? null;
  const hello = phase === "hello";

  return (
    <main className={`seance ${empty ? "is-empty" : ""}`} id="main" tabIndex={-1} ref={root}>
      <div
        className="sc-scene"
        ref={sceneRef}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" || reduced) return;
          seance?.pointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") return;
          lastAct.current = performance.now();
          seance?.pointer(e.clientX, e.clientY);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") seance?.pointer(null, null);
        }}
      >
        <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
      </div>
      <p className="sr-only">
        {empty
          ? "A dark table with a talking board and three unlit candles. The planchette rests in the middle."
          : `Picture of a talking board that spells each recorded call into ${dead.id} and its answer.`}
      </p>
      {repo.sample && <SampleStamp className="sc-stamp" tilt={4} />}

      {!empty && !loading && (
        <div className="sc-slate" style={{ left: "var(--sc-fx, 64%)" }} aria-live="polite">
          <p className="mono-label">{hello ? "Nobody asked" : call ? "The board spells" : "Pick a call to ask the board"}</p>
          <p className="sc-word">
            <span className="hand-note">{word || (hello ? "" : " ")}</span>
            {said && (
              <>
                <svg className="sc-arrow" viewBox="0 0 40 16" aria-hidden="true">
                  <path d="M2 9 C 12 6, 24 11, 34 8 M27 3 L35 8 L28 13" />
                </svg>
                <span className="hand-note sc-said">{said}</span>
              </>
            )}
          </p>
          {call && phase === "done" && (
            <p className="sc-exact">
              <code>{call.example}</code>
              <span aria-hidden="true"> → </span>
              <span className="sr-only"> returned </span>
              <code className={call.answer.kind === "throws" ? "sc-throw" : ""}>{call.result}</code>
            </p>
          )}
        </div>
      )}

      <div className="sc-ledger" ref={ledgerRef}>
        <section className="sl-book on-paper" aria-labelledby="sl-h">
          <span className="sl-margin" aria-hidden="true" />
          {/* the soul is recorded during the check, so step 4 is current here; the proof is step 5 */}
          <StepLine step={5} links={{ 1: home.href, 2: resultPath, 3: base, 4: `${base}/live` }} />
          <header className="sl-head">
            <p className="mono-label">
              Soul ledger · {repo.slug}
              {soul && ` · run ${soul.run}`}
            </p>
            <h1 className="sl-title" id="sl-h" tabIndex={-1} ref={heading}>
              {empty ? (
                <>Nothing recorded yet.</>
              ) : loading ? (
                <>Lighting the candles.</>
              ) : (
                <>
                  The soul of {dead.id} <span className="sl-ver">{dead.version}</span>
                </>
              )}
            </h1>
          </header>

          {empty ? (
            <div className="sl-empty">
              <p>
                The soul is recorded when <code>lich.yml</code> runs in your CI. Each call your tests make into{" "}
                <code>{dead.id}</code> is written here: what was called, how often, and one example.
              </p>
              <div className="flow-nav">
                <WayBack href={base} label={`Back to ${dead.id}`} inRow />
                <a className="btn btn-primary btn-big flow-next" href={`${base}/live`}>
                  Watch lich.yml run
                  <Arrow />
                </a>
              </div>
              <ol className="sl-blank" aria-hidden="true">
                {ROW_KEYS.slice(0, EMPTY_ROWS).map((i) => (
                  <li key={i} />
                ))}
              </ol>
            </div>
          ) : loading ? (
            <ol className="sl-blank is-loading" aria-busy="true" aria-label="Reading the recorded calls">
              {ROW_KEYS.slice(0, LOADING_ROWS).map((i) => (
                <li key={i}>
                  <span className="blank-film">
                    <span className="scanbar" />
                  </span>
                </li>
              ))}
            </ol>
          ) : soul === null ? null : (
            <>
              <p className="sl-lede">
                Every call your tests made into <code>{dead.id}</code>, with what it answered. A fixed copy must give the
                same answers.
              </p>
              <dl className="sl-counts">
                <div>
                  <dt>Calls</dt>
                  <dd>{formatNumber(soul.calls)}</dd>
                </div>
                <div>
                  <dt>From</dt>
                  <dd>
                    {soul.tests} tests, {soul.files} files
                  </dd>
                </div>
                <div>
                  <dt>Inputs</dt>
                  <dd>{formatNumber(soul.inputs)} distinct</dd>
                </div>
                <div>
                  <dt>Node</dt>
                  <dd>{soul.node}</dd>
                </div>
              </dl>

              {state === "mocked" && (
                <div className="sl-flag is-red" role="note">
                  <b>Your tests mock this package</b>
                  <p>
                    <code>jest.mock(&apos;url-regex&apos;)</code> in 3 test files. Those calls recorded the mock&rsquo;s answers, not
                    url-regex&rsquo;s, so the check used the shared pile from 14 projects instead.
                  </p>
                </div>
              )}
              {state === "ai-tests" && (
                <div className="sl-flag" role="note">
                  <b>Partly AI-written tests</b>
                  <p>
                    Two call sites had no tests, so Kiro wrote {soul.aiTests} of the {soul.tests} before recording. They are marked in
                    the pull request. Read them before you trust their calls.
                  </p>
                </div>
              )}

              <h2 className="sl-sub">
                <span>Recorded calls</span>
                <span>Times</span>
              </h2>
              <p className="sl-hint">Pick a call. The board spells what it answered.</p>
              <div className="sl-tools">
                <label className="sl-search">
                  <SearchIcon />
                  <span className="sr-only">Search the recorded calls</span>
                  <input
                    type="search"
                    value={q}
                    placeholder="Find a call"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setQ(e.target.value)}
                  />
                </label>
                <div className="sl-sort" role="radiogroup" aria-label="Order of the calls">
                  {SORTS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={sort === s.id}
                      className={classes("sl-sort-btn", sort === s.id && "on")}
                      onClick={() => setSort(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              {rows.length === 0 ? (
                <p className="sl-none" role="status">
                  No recorded call matches &ldquo;{q.trim()}&rdquo;.{" "}
                  <button type="button" className="sl-clear" onClick={() => setQ("")}>
                    Show every call
                  </button>
                </p>
              ) : (
                <ul className="sl-list">
                  {rows.map((c) => {
                    const on = c.id === picked;
                    const kind = kindOf(c);
                    const seen = [{ example: c.example, result: c.result }, ...(c.more ?? [])];
                    return (
                      <li key={c.id} className={`sl-row ${on ? "on" : ""}`}>
                        <button
                          type="button"
                          className="sl-btn"
                          aria-pressed={on}
                          aria-expanded={on}
                          onClick={() => ask(c, true)}
                          disabled={!seance}
                        >
                          <svg className="sl-tick" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M4 13 l5 6 l11 -15" pathLength={1} />
                          </svg>
                          <code className="sl-name">{c.name}</code>
                          <span className={classes("sl-what", kind === "throws" && "is-throw")}>{KIND_LABEL[kind]}</span>
                          <span className="sl-count">{formatNumber(c.count)}</span>
                        </button>
                        {on && (
                          <div className="sl-card">
                            <p className="sl-card-why">{c.note}</p>
                            <p className="sl-card-share">
                              {formatNumber(c.count)} of {formatNumber(total)} recorded calls,{" "}
                              {Math.max(1, Math.round((c.count / Math.max(1, total)) * 100))}%
                              {c.count / Math.max(1, total) < 0.01 ? " or less" : ""}.
                            </p>
                            <ol className="sl-seen" aria-label={`Recorded examples of ${c.name}`}>
                              {seen.map((s) => (
                                <li key={s.example}>
                                  <span className="sl-seen-k">In</span>
                                  <code>{s.example}</code>
                                  <span className="sl-seen-k">{kind === "throws" ? "Threw" : "Out"}</span>
                                  <code className={kind === "throws" ? "sl-throw" : undefined}>{s.result}</code>
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="sl-foot">
                Recorded {soul.recorded} by <code>lich.yml</code>. Total {formatNumber(total)}.
              </p>
              <div className="sl-file">
                <button
                  type="button"
                  className="btn btn-ghost sl-file-btn"
                  onClick={() => download("soul.json", file.text)}
                >
                  Download soul.json <span className="sl-file-size">{file.size}</span>
                </button>
                <p className="sl-file-note">
                  Every call shape with its count and recorded examples. Secrets are redacted before a soul is saved:
                  tokens, keys and passwords in URLs. Paths, emails and test data stay, since the proof replays them.
                </p>
              </div>
              {/* After the calls, held at the foot of the ledger while it scrolls, so it never sits mid-list. */}
              <div className="flow-nav sl-nav">
                <WayBack href={base} label={`Back to ${dead.id}`} inRow />
                <a className="btn btn-primary btn-big flow-next" href={`${base}/proof`}>
                  See the proof
                  <Arrow />
                </a>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
