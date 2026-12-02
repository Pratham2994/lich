import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { FilmView } from "../../film/view";
import { skeletonTree } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { DeadView, ScanFacts } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { SampleStamp } from "../../shell/SampleStamp";
import { Clips } from "../../ui/Film";
import { CloseIcon } from "../../ui/icons";
import { PencilCircle } from "../../ui/Pencil";
import { classes } from "../../ui/classes";

// The film on the lightbox, left of the report. A fine pointer reads each
// bone's name as it moves; a click on a broken one finds its row in the
// report. On touch a tap shows the name for a moment, and a tap on a broken
// bone finds it with the click that follows. On a phone the film is a small
// strip pinned above the report, and a tap opens it to full size.

// url-regex is the widest break, so X gives it the larger ring.
const RING_WIDE = { rx: 40, ry: 32 };
const RING = { rx: 32, ry: 26 };
// A film with many findings draws smaller rings, so neighbours on the spine and ribs do not overlap.
const RING_SMALL = { rx: 22, ry: 18 };
const MANY_FINDINGS = 8;
// Thin ribs are hard to hit, so a miss is tried again this far to each side.
const TOLERANCE_FINE = 6;
const TOLERANCE_TOUCH = 12;
// The tip sits below and right of the pointer, and flips to the left past
// this share of the film's width so it stays on the film.
const TIP_DX = 16;
const TIP_DY = 14;
const TIP_FLIP_AT = 0.55;
const STAMP_TILT = -6;

// Each rib's parent vertebra, so the tip can say "child of express".
const PARENT: ReadonlyMap<string, string> = new Map(
  skeletonTree().thoracic.flatMap((v) => v.children.map((child) => [child, v.name] as const)),
);
// The skull carries the sample project's name; on any film it stands for the patient.
const SKULL = skeletonTree().root;

// A ring's drawn box leaves room for its wobble; the part that counts as a hit is this share of
// its width and height, measured from the middle.
const RING_HIT = 0.4;

/**
 * The finding whose ring is under the point, nearest first. A real scan places its findings on
 * bones that carry other names, so the ring, not the bone, says which finding it is.
 */
function ringAt(film: HTMLElement, x: number, y: number): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const el of film.querySelectorAll<HTMLElement>(".rs-marks .mark[data-id]")) {
    const r = el.querySelector(".pencil-circle")?.getBoundingClientRect();
    if (!r || r.width === 0) continue;
    const dx = (x - (r.left + r.width / 2)) / (r.width * RING_HIT);
    const dy = (y - (r.top + r.height / 2)) / (r.height * RING_HIT);
    const d = dx * dx + dy * dy;
    if (d <= 1 && d < bestD) {
      bestD = d;
      best = el.dataset["id"] ?? null;
    }
  }
  return best;
}

// The large-monitor root zoom. The film's box is measured in zoomed pixels,
// but the tip is placed in the film's own CSS pixels.
function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

type Props = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  markRef: (id: string, el: HTMLDivElement | null) => void;
  view: FilmView | null;
  dead: readonly DeadView[];
  /** "acme/linkboard" */
  patient: string;
  /** True for the Sample_Patient, which carries the Sample_Stamp. */
  sample: boolean;
  /** Brings a finding's row into view in the report. */
  onPick: (id: string) => void;
  active: string | null;
  setActive: (id: string | null) => void;
  touch: boolean;
  /** The film is still developing: no marks, and nothing to point at yet. */
  loading: boolean;
  /** What the scan read, for the film's foot. Left out while it develops. */
  facts: ScanFacts | undefined;
  /** Phone: the film is a pinned strip until opened. */
  phone: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
};

/** The scan facts along the film's foot, only those the scan result gives. */
function factsLine(f: ScanFacts): string[] {
  const asked = f.answered.length + f.silent.length;
  const parts = [f.lockfile, `${formatNumber(f.packages)} packages`];
  if (asked > 0) {
    parts.push(
      f.silent.length === 0
        ? `${f.answered.length} of ${asked} sources answered`
        : `${f.answered.length} of ${asked} answered, ${f.silent.join(" and ")} did not`,
    );
  }
  if (f.notChecked > 0) parts.push(`${formatNumber(f.notChecked)} not fully checked`);
  return parts;
}

export function Lightbox({
  canvasRef,
  markRef,
  view,
  dead,
  patient,
  sample,
  onPick,
  active,
  setActive,
  touch,
  loading,
  facts,
  phone,
  open,
  setOpen,
}: Props) {
  const filmRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const tipTimer = useRef(0);
  const [tip, setTip] = useState<string | null>(null);

  useEffect(() => () => window.clearTimeout(tipTimer.current), []);

  const tipDead = tip !== null && dead.some((d) => d.id === tip);
  const pinned = phone && !open;

  const pickAt = (e: PointerEvent<HTMLDivElement>, tolerance: number) => {
    const film = filmRef.current;
    if (!view || !film || loading || pinned) return;
    let pkg = ringAt(film, e.clientX, e.clientY) ?? view.pick(e.clientX, e.clientY);
    for (const [dx, dy] of [
      [0, -tolerance],
      [0, tolerance],
      [-tolerance, 0],
      [tolerance, 0],
    ] as const) {
      if (pkg) break;
      pkg = view.pick(e.clientX + dx, e.clientY + dy);
    }
    if (pkg === SKULL) pkg = patient;
    // A real scan's bones still carry the sample's names, so only its rings and skull have one to show.
    else if (!sample && pkg !== null && !dead.some((d) => d.id === pkg)) pkg = null;
    const r = film.getBoundingClientRect();
    const t = tipRef.current;
    if (t) {
      const zoom = rootZoom();
      const x = (e.clientX - r.left) / zoom + TIP_DX;
      const y = (e.clientY - r.top) / zoom + TIP_DY;
      t.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      t.classList.toggle("flip", e.clientX - r.left > r.width * TIP_FLIP_AT);
    }
    setTip(pkg);
    setActive(pkg);
  };

  const clear = () => {
    setTip(null);
    setActive(null);
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    pickAt(e, TOLERANCE_TOUCH);
    window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(clear, ms("--dur-result-tip"));
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    pickAt(e, TOLERANCE_FINE);
  };

  const onLeave = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") clear();
  };

  const onClick = () => {
    if (pinned || tip === null || !tipDead) return;
    onPick(tip);
    // On a phone the open film covers the report, so it closes to show the row.
    if (phone) setOpen(false);
  };

  // The open film on a phone closes with Escape, as a dialog does.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  const finding = tip === null ? undefined : dead.find((d) => d.id === tip);
  const parent = tip === null ? undefined : PARENT.get(tip);
  const where =
    tip === patient
      ? "the project"
      : finding !== undefined
        ? finding.direct || finding.parent === null
          ? "direct dependency"
          : `via ${finding.parent}`
        : parent !== undefined
          ? `child of ${parent}`
          : "direct dependency";

  return (
    <section
      className={classes("rs-film-col", pinned && "is-pinned", phone && open && "is-open")}
      aria-label={`Film of ${patient}`}
    >
      <div className="panel rs-panel">
        <Clips />
        {/* The film is a picture to point at. Every package it shows a
            name for is also a link in the report, so keyboards use those. */}
        <div
          className={classes("film rs-film", tipDead && "is-pointing")}
          ref={filmRef}
          onPointerMove={onMove}
          onPointerDown={onDown}
          onPointerLeave={onLeave}
          onClick={onClick}
        >
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          {!loading && (
            <div className={classes("marks rs-marks", dead.length > MANY_FINDINGS && "is-many")} aria-hidden="true">
              {dead.map((d, i) => {
                const ring = dead.length > MANY_FINDINGS ? RING_SMALL : d.id === "url-regex" ? RING_WIDE : RING;
                return (
                  <div
                    key={d.id}
                    className={classes("mark", `mark-${d.id}`, !sample && "is-auto", active === d.id && "is-active")}
                    data-id={d.id}
                    ref={(el) => markRef(d.id, el)}
                  >
                    <PencilCircle rx={ring.rx} ry={ring.ry} seed={i * 5 + 2} />
                    <span className="mark-letter">{d.letter}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className={classes("bone-tip", tip !== null && "on")} ref={tipRef} aria-hidden="true">
            {tip !== null && (
              <>
                <b>{tip}</b>
                <span>
                  {where}
                  {tipDead ? (touch ? " · finding it in the report" : " · click to find it in the report") : ""}
                </span>
              </>
            )}
          </div>
          <span className="edge edge-top" aria-hidden="true">
            <span>Patient {patient}</span>
            <span>{loading ? "Developing" : pinned ? "Tap to open" : touch ? "Tap a ring" : sample ? "Hover a bone" : "Hover a ring"}</span>
          </span>
          {/* What the scan read, so the film says what stands behind it. */}
          {!loading && facts !== undefined && (
            <p className="edge rs-facts">
              {factsLine(facts).map((part) => (
                <span key={part}>{part}</span>
              ))}
            </p>
          )}
          <span className="lead lead-r" aria-hidden="true">
            R
          </span>
          <span className="lead lead-l" aria-hidden="true">
            L
          </span>
          {sample && <SampleStamp className="rs-stamp" tilt={STAMP_TILT} />}
          {/* The pinned strip is one button: a tap opens the film, it does not pick a bone. */}
          {pinned && (
            <button type="button" className="rs-film-open" onClick={() => setOpen(true)}>
              <span className="sr-only">Open the film</span>
            </button>
          )}
          {phone && open && (
            <button type="button" className="rs-film-close" onClick={() => setOpen(false)} aria-label="Close the film">
              <CloseIcon />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
