import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useStage } from "../../film/room/useStage";
import { formatNumber } from "../../lib/format";
import { NARROW, PHONE, SHORT, useMedia, useReducedMotion } from "../../shell/hooks";
import { PencilCircle } from "../../ui/Pencil";
import { Darkroom, type DarkroomOpts } from "./scene";
import { playMarks, playPlate, settlePlate, type PlatePhase, type PlateRun } from "./timeline";
import "./proof.css";

// The plate on a page: the 3D darkroom, the count that runs as the films slide
// into line, and the pencil marks drawn over the scene.

export type { PlateRun };

type PlateFrame = { readonly current: { fx: number; fy: number } };

export function usePlate(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  opts: Pick<DarkroomOpts, "plate" | "tray">,
  frame: PlateFrame,
  run: PlateRun | null,
) {
  const reduced = useReducedMotion();
  const { plate, tray } = opts;
  const room = useStage(
    canvasRef,
    (stage) => new Darkroom(stage, { plate, tray, reduced, frame: () => frame.current }),
    reduced,
    [plate, tray],
  );
  const [count, setCount] = useState(0);
  const [phase, setPhase] = useState<PlatePhase>("wait");
  const running = run !== null;
  const total = run?.total ?? 0;
  const stopAt = run?.stopAt ?? 0;
  const fail = run?.fail ?? false;

  useEffect(() => {
    if (!room || !running) return;
    const current: PlateRun = { total, stopAt, fail };
    const hooks = { onCount: setCount, onPhase: setPhase };
    if (reduced) {
      settlePlate(room, current, hooks);
      return;
    }
    const tl = playPlate(room, current, hooks);
    return () => {
      tl.kill();
    };
  }, [room, running, total, stopAt, fail, reduced]);

  return { room, count, phase };
}

// Pencil marks that follow points of the 3D plate.
export function PlateMarks({ room, show, fail, note }: { room: Darkroom | null; show: boolean; fail: boolean; note: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  // the plate is small in its phone box: a smaller pencil ring
  const k = useMedia(PHONE) ? RING_PHONE : 1;
  useLayoutEffect(() => {
    if (!room || !show) return;
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const p = room.markPoint();
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
    };
    // Under reduced motion the plate stands still: place the marks once, and
    // again only when the window changes size.
    if (reduced) {
      place();
      window.addEventListener("resize", place);
      return () => window.removeEventListener("resize", place);
    }
    let raf = 0;
    const tick = () => {
      place();
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [room, show, reduced]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!show || !el || reduced) return;
    const ctx = playMarks(el);
    return () => ctx.revert();
  }, [show, reduced]);
  if (!show) return null;
  return (
    <div className={`dr-mark ${fail ? "is-fail" : ""}`} ref={ref} aria-hidden="true">
      <div className="dr-mark-in">
        <PencilCircle rx={(fail ? RING_FAIL.rx : RING_PASS.rx) * k} ry={(fail ? RING_FAIL.ry : RING_PASS.ry) * k} seed={fail ? SEED_FAIL : SEED_PASS} />
        <p className="hand-note">{note}</p>
      </div>
    </div>
  );
}

const RING_PASS = { rx: 70, ry: 54 };
const RING_FAIL = { rx: 86, ry: 66 };
const RING_PHONE = 0.6;
const SEED_PASS = 5;
const SEED_FAIL = 9;

export function Count({ n, total, label }: { n: number; total: number; label: string }) {
  return (
    <p className="dr-count">
      <span className="dr-num">{formatNumber(n)}</span>
      <span className="dr-of">
        of {formatNumber(total)} {label}
      </span>
    </p>
  );
}

export function AttackBars({ before, after, note }: { before: string; after: string; note?: string }) {
  return (
    <dl className="dr-bars">
      <div>
        <dt>Before</dt>
        <dd>
          <span className="dr-bar dr-bar-long" aria-hidden="true">
            <i />
          </span>
          <b>{before}</b>
          {note && <span className="dr-bar-note">{note}</span>}
        </dd>
      </div>
      <div>
        <dt>After</dt>
        <dd>
          <span className="dr-bar dr-bar-short" aria-hidden="true">
            <i />
          </span>
          <b>{after}</b>
        </dd>
      </div>
    </dl>
  );
}

export function Sheet({ title, children, className = "", id }: { title: ReactNode; children: ReactNode; className?: string; id: string }) {
  return (
    <section className={`dr-sheet on-paper ${className}`} aria-labelledby={id}>
      <span className="dr-pin" aria-hidden="true" />
      <h2 className="dr-sheet-h" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}

const SPEC_RULE_WORDS = /^(WHEN|THE)\b/;

export function SpecExcerpt({ path, lines }: { path: string; lines: string[] }) {
  return (
    <figure className="dr-spec">
      <figcaption>
        <code>{path}</code>
      </figcaption>
      <pre tabIndex={0} aria-label={`Excerpt of ${path}`}>
        {lines.map((l, i) => (
          <span key={`${i}:${l}`} className={l.startsWith("##") ? "h" : SPEC_RULE_WORDS.test(l) ? "k" : ""}>
            {l || " "}
            {"\n"}
          </span>
        ))}
      </pre>
    </figure>
  );
}

// The large-monitor root zoom, from --z on :root, or 1.
function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

// Where the plate sits in the hero: over the report column (40 px in from the
// left, 440 px kept clear on the right for the guide, 380 px on short screens,
// as .dr-report in proof.css), a little high, so the report's first sheet can
// be pegged over the bottom edge of the frame.
const COLUMN_LEFT = 40;
const COLUMN_FREE_WIDE = 480;
const COLUMN_FREE_SHORT = 420;
const STACKED_FRAME = { fx: 0.5, fy: 0.42 };
const START_FRAME = { fx: 0.42, fy: 0.37 };
/** --bp-height-920: the plate sits a little higher up to this height. */
const HEIGHT_920 = "(max-height: 920px)";
const LIFT_SHORT = 0.05;
const LIFT_920 = 0.045;

export function usePlateFrame(root: RefObject<HTMLElement | null>, fy = START_FRAME.fy) {
  const ref = useRef({ fx: START_FRAME.fx, fy });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width / rootZoom();
      const short = window.matchMedia(SHORT).matches;
      // phone and tablet: the plate has a box of its own above the report
      if (window.matchMedia(NARROW).matches) ref.current = { ...STACKED_FRAME };
      // short screens: the plate also sits a little higher, so the slip's
      // count is on the first screen (proof.css moves the slip with it)
      else if (short) ref.current = { fx: (COLUMN_LEFT + (w - COLUMN_FREE_SHORT) / 2) / Math.max(1, w), fy: fy - LIFT_SHORT };
      else ref.current = { fx: (COLUMN_LEFT + (w - COLUMN_FREE_WIDE) / 2) / Math.max(1, w), fy: window.matchMedia(HEIGHT_920).matches ? fy - LIFT_920 : fy };
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [root, fy]);
  return ref;
}
