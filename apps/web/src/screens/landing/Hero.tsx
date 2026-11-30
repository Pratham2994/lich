import { gsap } from "gsap";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useFilm } from "../../film/useFilm";
import type { FilmView, Frame, ScreenPoint } from "../../film/view";
import { deadPackages } from "../../lib/api";
import { ms } from "../../motion/tokens";
import { TOUCH, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { Clips } from "../../ui/Film";
import { GithubMark } from "../../ui/icons";
import { PencilArrow, PencilCircle } from "../../ui/Pencil";
import { PublicScan } from "./PublicScan";
import { blink, dropJaw, playOpening } from "./timeline";
import "./hero.css";

// The first viewport: the X-ray of acme/linkboard on the lightbox, with the
// skin over the bones, and the copy and both buttons on the film. The copy is
// plain markup, so it shows before the engine chunk has loaded. The lens, the
// skull and the touch tour all run from the film's per-frame callback, which
// writes only transforms and custom properties, so a frame never reads layout.

// X's framing by the film's own size.
const FRAME_LANDSCAPE: Frame = { cx: 0.8, cy: 0.53, h: 1.0, wMax: 0.4 };
// Held upright, a phone or tablet draws only in the band above the copy, so the Skeleton fills it.
const FRAME_BAND_SHORT: Frame = { cx: 0.5, cy: 0.52, h: 0.9, wMax: 0.9 };
const FRAME_BAND: Frame = { cx: 0.5, cy: 0.52, h: 0.92, wMax: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.71, cy: 0.53, h: 1.04, wMax: 0.56 };
// These match --bp-landscape and --bp-narrow in hero.css.
const LANDSCAPE_MAX_H = 500;
const NARROW_MAX_W = 1023;
const BAND_SHORT_MAX_H = 330;

function frame(_w: number, h: number): Frame {
  // The screen decides the layout, not the canvas: an upright phone's band is also wider than tall.
  const sw = window.innerWidth;
  const sh = window.innerHeight;
  // Phone landscape: the Skeleton stands at the right, clear of the copy.
  if (sh < LANDSCAPE_MAX_H && sw > sh) return FRAME_LANDSCAPE;
  if (sw <= NARROW_MAX_W) return h < BAND_SHORT_MAX_H ? FRAME_BAND_SHORT : FRAME_BAND;
  return FRAME_WIDE;
}

/** The slow turn of the whole Skeleton. */
const TURN = { base: -0.1, amp: 0.07, speed: 0.22 };

/** Each fracture's pencil ring, in px: [rx, ry]. */
const MARK_SIZE: Record<string, readonly [number, number]> = {
  "url-regex": [46, 37],
  request: [38, 31],
  "left-pad": [35, 29],
};
const MARK_SIZE_OTHER = [36, 30] as const;

/** The touch lens stops a little right of a fracture, so the ring clears its label. */
const TOUR_LEAD_X = 6;
/** Share of the gap the touch lens closes each frame as it glides. */
const TOUR_GLIDE = 0.07;
/** The first pass's band shows the circles until the line is this far under the skull, px. */
const SKULL_PASSED = 24;
/** Per frame: how fast the lens fades in or out, and how closely it follows the pointer. */
const LENS_FADE = 0.2;
const LENS_FOLLOW = 0.45;
/** Lens radius in px: a share of the film height, kept between a floor and a cap. */
const LENS_TOUCH = { min: 58, max: 96, share: 0.1 };
const LENS_FINE = { min: 120, max: 170, share: 0.19 };
/** The lens opens from this share of its radius. */
const LENS_GROW_FROM = 0.4;
const LENS_SHOWN = 0.02;
/** The ring is drawn at a radius of 150 px and scaled to the lens. */
const RING_RADIUS = 150;
const RING_FADE_GAIN = 1.2;
/** A touch lens names a fracture only within this share of its radius. */
const NEAR_SHARE = 0.5;
/** The skull turns towards a pointer up to this far away, px, by up to these angles. */
const LOOK_RANGE = 420;
const LOOK_YAW = 0.55;
const LOOK_PITCH = 0.28;
/** Where the skull looks when it turns to the copy. */
const COPY_YAW = -0.55;
const COPY_PITCH = 0.26;
/** The pointer counts as on the skull within this many px. */
const ON_SKULL_TOUCH = 30;
const ON_SKULL_FINE = 64;
/** Share of the gap the skull's turn closes each frame. */
const SKULL_EASE = 0.025;
/** "Look closer." sits up and to the right of fracture A, px. */
const HINT_DX = 30;
const HINT_DY = -150;
/** The lens counts as used once the pointer is on the right half of the film. */
const LENS_USED_FROM = 0.5;
const OFF = -999;

/**
 * The large-monitor root zoom. Pointer and box positions are in screen
 * pixels, while the film works in CSS pixels, and the two differ by it.
 */
function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

function place(map: Record<string, HTMLElement | null>, points: Record<string, ScreenPoint>): void {
  for (const [id, el] of Object.entries(map)) {
    const p = points[id];
    if (el && p) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** When the touch tour's one round of stops ends. */
function tourEnd(t: { start: number }, stops: number): number {
  return t.start === 0 ? Infinity : t.start + stops * ms("--dur-landing-tour-step") + ms("--dur-landing-tour-settle");
}

export function Hero({ scanHref }: { scanHref: string }) {
  const reduced = useReducedMotion();
  // With no mouse, the lens tours the fractures and the skull on its own.
  const touch = useMedia(TOUCH);
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const film = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marksBox = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  const marks = useRef<Record<string, HTMLDivElement | null>>({});
  const viewRef = useRef<FilmView | null>(null);
  const ctxRef = useRef<gsap.Context | null>(null);
  const [lensUsed, setLensUsed] = useState(false);
  // Read every frame, so they live in refs rather than state.
  const ptr = useRef({ x: OFF, y: OFF, over: false, moved: 0, onCopy: false });
  const lens = useRef({ x: OFF, y: OFF, on: 0, yaw: 0, pitch: 0, blinked: false });
  const tour = useRef({ start: 0, step: -1, manualUntil: 0, tx: 0, ty: 0 });
  // The first pass drops the jaw once; a touch on the film ends the idle look.
  const opening = useRef({ gasped: false, touched: false, rested: false });
  // performance.now() until which the film keeps drawing; anything easing pushes it on.
  const alive = useRef(0);
  // After its one scan the film rests on the annotated frame: bones through the skin, circles on.
  const [rested, setRested] = useState(false);

  const findings = deadPackages();
  const tourStops = [...findings.map((f) => f.id), "skull"];

  // The skull's short timelines join the hero's context, so they are reverted with it.
  const run = (make: () => void) => {
    if (ctxRef.current) ctxRef.current.add(make);
    else make();
  };

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "full",
      reduced,
      skin: true,
      frame,
      turn: TURN,
      settleTurn: { after: ms("--dur-landing-turn-settle-after"), over: ms("--dur-landing-turn-settle") },
      autoScan: true,
      keepAlive: () => performance.now() < alive.current,
      onFrame: (points, w, h) => {
        place(marks.current, points);
        const v = viewRef.current;
        if (!v) return;
        const st = v.state;
        if (reduced) {
          // The still film: bones seen through the skin, circles and notes in place.
          st.boneUnderSkin = 1;
          st.lens.on = 0;
          return;
        }
        const L = lens.current;
        const P = ptr.current;
        const now = performance.now();
        if (touch) {
          // A virtual pointer glides between the tour stops.
          const T = tour.current;
          if (!T.start) T.start = now + ms("--dur-landing-tour-start");
          if (now > T.manualUntil && now > T.start) {
            // One round of the stops, then it stays on the last one, so a phone stops drawing.
            const step = Math.min(Math.floor((now - T.start) / ms("--dur-landing-tour-step")), tourStops.length - 1);
            const id = tourStops[step] ?? "skull";
            const p = points[id];
            if (p) {
              if (step !== T.step) {
                T.step = step;
                P.moved = now + ms("--dur-landing-tour-settle");
              }
              T.tx = p.x + (id === "skull" ? 0 : TOUR_LEAD_X);
              T.ty = p.y;
            }
          }
          if (now > T.start || now < T.manualUntil) {
            if (!P.over) {
              P.x = T.tx;
              P.y = T.ty;
            }
            P.over = true;
            P.onCopy = false;
            P.x += (T.tx - P.x) * TOUR_GLIDE;
            P.y += (T.ty - P.y) * TOUR_GLIDE;
          }
        }
        const O = opening.current;
        if (P.over && !touch) O.touched = true;
        const box = marksBox.current;
        if (box) {
          // On the first pass the circles show in the beam's wake, as the bones do.
          const inWake = st.pass === 0 && st.scanOn > 0;
          box.style.setProperty("--by", inWake ? `${((1 - st.scan) * h).toFixed(1)}px` : `${OFF}px`);
          box.style.setProperty("--bh", inWake ? `${(st.beamLength * h).toFixed(1)}px` : "0px");
        }
        const skull = points.skull;
        if (!O.gasped && st.pass === 0 && st.scanOn > 0 && skull && (1 - st.scan) * h > skull.y + SKULL_PASSED) {
          O.gasped = true;
          run(() => void dropJaw(v));
        }

        // The lens follows the pointer closely and never moves it.
        const wantOn = P.over && !P.onCopy ? 1 : 0;
        L.on += (wantOn - L.on) * LENS_FADE;
        if (P.over) {
          if (L.x < OFF + 1) {
            L.x = P.x;
            L.y = P.y;
          }
          L.x += (P.x - L.x) * LENS_FOLLOW;
          L.y += (P.y - L.y) * LENS_FOLLOW;
        }
        const size = touch ? LENS_TOUCH : LENS_FINE;
        const r = clamp(h * size.share, size.min, size.max);
        const shown = L.on > LENS_SHOWN;
        st.lens.x = L.x / w;
        st.lens.y = 1 - L.y / h;
        st.lens.r = r * Math.min(1, LENS_GROW_FROM + L.on * (1 - LENS_GROW_FROM));
        st.lens.on = shown ? 1 : 0;
        if (box) {
          box.style.setProperty("--lx", `${L.x.toFixed(1)}px`);
          box.style.setProperty("--ly", `${L.y.toFixed(1)}px`);
          box.style.setProperty("--lr", `${(shown ? st.lens.r : 0).toFixed(1)}px`);
        }
        if (touch) {
          // The small touch lens names only the fracture it is centred on, so
          // a neighbour's label is never cut in half by the lens edge.
          let near = "";
          let best = r * NEAR_SHARE;
          for (const f of findings) {
            const p = points[f.id];
            const d = p ? Math.hypot(p.x - L.x, p.y - L.y) : Infinity;
            if (d < best) {
              best = d;
              near = f.id;
            }
          }
          for (const f of findings) marks.current[f.id]?.classList.toggle("is-near", f.id === near);
        }
        const rg = ring.current;
        if (rg) {
          rg.style.transform = `translate3d(${L.x.toFixed(1)}px, ${L.y.toFixed(1)}px, 0) scale(${(st.lens.r / RING_RADIUS).toFixed(3)})`;
          rg.style.opacity = String(Math.min(1, L.on * RING_FADE_GAIN));
        }

        // The skull turns slowly towards the pointer; resting on it makes it blink once.
        let yaw = 0;
        let pitch = 0;
        if (P.over && skull) {
          yaw = clamp((P.x - skull.x) / LOOK_RANGE, -1, 1) * LOOK_YAW;
          pitch = clamp((P.y - skull.y) / LOOK_RANGE, -1, 1) * LOOK_PITCH;
          const onSkull = Math.hypot(P.x - skull.x, P.y - skull.y) < (touch ? ON_SKULL_TOUCH : ON_SKULL_FINE);
          if (onSkull && !L.blinked && now - P.moved > ms("--dur-landing-rest-blink")) {
            L.blinked = true;
            run(() => void blink(v));
          }
        } else if (!touch && !O.touched) {
          // Nobody has touched the film yet: after the scan the skull turns to
          // look at the copy and the scan button, blinks, and turns back.
          const since = st.beamFrom ? now - st.beamFrom : 0;
          if (since > ms("--dur-landing-look-from") && since < ms("--dur-landing-look-until")) {
            yaw = COPY_YAW;
            pitch = COPY_PITCH;
          }
          if (since > ms("--dur-landing-idle-blink") && !L.blinked) {
            L.blinked = true;
            run(() => void blink(v));
          }
        }
        L.yaw += (yaw - L.yaw) * SKULL_EASE;
        L.pitch += (pitch - L.pitch) * SKULL_EASE;
        v.pose.skullYaw = L.yaw;
        v.pose.skullPitch = L.pitch;
        const hn = hint.current;
        const a = points["url-regex"];
        if (hn && a) hn.style.transform = `translate3d(${(a.x + HINT_DX).toFixed(1)}px, ${(a.y + HINT_DY).toFixed(1)}px, 0)`;

        // The scan done, the film rests on its annotated frame.
        const passDone = st.beamFrom > 0 && now - st.beamFrom > ms("--dur-film-scan-sweep") + ms("--dur-film-skin-close");
        if (passDone && !O.rested) {
          O.rested = true;
          setRested(true);
          run(() => void gsap.to(st, { boneUnderSkin: 1, duration: ms("--dur-landing-rest-in") / 1000, ease: "power2.out" }));
          alive.current = Math.max(alive.current, now + ms("--dur-landing-rest-in") + 200);
        }
        // Keep drawing while anything still eases, while the opening and its idle look run, and
        // during one tour round on touch.
        const easing =
          Math.abs(P.x - L.x) + Math.abs(P.y - L.y) > 0.5 ||
          Math.abs(wantOn - L.on) > 0.01 ||
          Math.abs(yaw - L.yaw) > 0.002 ||
          Math.abs(pitch - L.pitch) > 0.002;
        const looking = st.beamFrom === 0 || now - st.beamFrom < ms("--dur-landing-look-until") + ms("--dur-landing-idle-blink");
        const touring = touch && now < tourEnd(tour.current, tourStops.length);
        if (easing || looking || touring || now - P.moved < 600) alive.current = Math.max(alive.current, now + 120);
      },
    }),
    [reduced, touch],
  );

  // The opening, once the film exists. Under reduced motion the film is
  // shown still and whole at once.
  useLayoutEffect(() => {
    viewRef.current = view;
    if (!view || !root.current) return;
    if (reduced) {
      view.state.boneUnderSkin = 1;
      view.state.lens.on = 0;
      view.invalidate();
    }
    const ctx = gsap.context(() => {
      if (!reduced) playOpening(view);
    }, root);
    ctxRef.current = ctx;
    return () => {
      ctxRef.current = null;
      ctx.revert();
    };
  }, [view, reduced]);

  // A tap on the film, not on the copy, sends the touch lens there for a while.
  const onTap = (e: PointerEvent<HTMLDivElement>) => {
    if (!touch || reduced || e.pointerType === "mouse" || !film.current) return;
    if (e.target instanceof Element && e.target.closest(".hero-copy, .hero-stamp, a, button")) return;
    const r = film.current.getBoundingClientRect();
    const z = rootZoom();
    const T = tour.current;
    const now = performance.now();
    T.tx = (e.clientX - r.left) / z;
    T.ty = (e.clientY - r.top) / z;
    T.manualUntil = now + ms("--dur-landing-tap-hold");
    T.start = T.manualUntil;
    T.step = -1;
    ptr.current.moved = now;
    alive.current = Math.max(alive.current, T.manualUntil + 600);
    viewRef.current?.invalidate();
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" || touch || !film.current) return;
    alive.current = Math.max(alive.current, performance.now() + 600);
    viewRef.current?.invalidate();
    const r = film.current.getBoundingClientRect();
    const z = rootZoom();
    const P = ptr.current;
    P.x = (e.clientX - r.left) / z;
    P.y = (e.clientY - r.top) / z;
    P.over = true;
    P.moved = performance.now();
    P.onCopy = e.target instanceof Element && e.target.closest(".hero-copy, .hero-stamp") !== null;
    if (!lensUsed && !P.onCopy && P.x > (r.width / z) * LENS_USED_FROM) setLensUsed(true);
  };

  const onLeave = () => {
    if (!touch) ptr.current.over = false;
  };

  const filmClass = ["film", "hero-film", reduced && "is-still", rested && !reduced && "is-rested", touch && "is-touch"]
    .filter(Boolean)
    .join(" ");

  return (
    <section className="hero" ref={root} aria-labelledby="hero-h">
      <div className="panel hero-panel">
        <Clips />
        {/* The pointer handlers only steer the decorative lens; every action is a link. */}
        <div className={filmClass} ref={film} onPointerDown={onTap} onPointerMove={onMove} onPointerLeave={onLeave}>
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          <div className="marks hero-marks" ref={marksBox} aria-hidden="true">
            {findings.map((f, i) => {
              const [rx, ry] = MARK_SIZE[f.id] ?? MARK_SIZE_OTHER;
              return (
                <div
                  key={f.id}
                  className={`mark mark-${f.id}`}
                  ref={(el) => {
                    marks.current[f.id] = el;
                  }}
                >
                  <PencilCircle rx={rx} ry={ry} seed={i * 7 + 3} />
                  <p className="note">
                    <b>{f.id}</b> <span>{f.note}</span>
                  </p>
                </div>
              );
            })}
          </div>
          <div className="lens-ring" ref={ring} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          {!lensUsed && !touch && (
            <p className="look-hint hand-note" ref={hint} aria-hidden="true">
              Look closer.
              <PencilArrow d="M20 40 C 60 70, 90 100, 96 146" head="M80 128 L96 148 L104 122" />
            </p>
          )}
          <span className="lead lead-r" aria-hidden="true">
            R
          </span>
          <span className="edge edge-side" aria-hidden="true">
            Skull: project. Spine: direct deps. Ribs: their children. Legs: deeper. Arms: dev only.
          </span>
          <div className="hero-copy">
            <h1 className="headline" id="hero-h" tabIndex={-1} ref={heading}>
              <span className="hl-line">Dead packages</span>
              <span className="hl-line">get a second</span>
              <span className="hl-line">
                life, <em className="hand-word">with proof.</em>
              </span>
            </h1>
            <p className="lede">
              For Node.js teams with a dead npm package: no maintainer, no fix coming, and sometimes an open security
              advisory. Lich finds each one and fixes it.
              <span className="lede-more">
                {" "}
                Remove it, replace it, or revive it and prove the fixed copy answers every call your code makes.
              </span>
            </p>
            <PublicScan />
            <p className="hero-way">No account. Public repos only. Lich shows what to change.</p>
            <div className="hero-actions">
              <a className="btn btn-ghost" href={scanHref}>
                <GithubMark />
                Sign in with GitHub
              </a>
              <p className="hero-way">
                Private repos too. Lich opens each fix as a pull request; nothing changes until you merge it.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
