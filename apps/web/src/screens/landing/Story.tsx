import { gsap } from "gsap";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useFilm } from "../../film/useFilm";
import type { FilmView, Frame, ScreenPoint } from "../../film/view";
import { deadPackages, replaySample, skeletonTree } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { ease as easeOf, ms } from "../../motion/tokens";
import { SampleStamp } from "../../shell/SampleStamp";
import { NARROW, TOUCH, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { Clips } from "../../ui/Film";
import { PencilArrow, PencilCircle, PencilTick } from "../../ui/Pencil";
import { applyStory, FOLLOWED, HERO_ROT_Y, REST_UNDER_SKIN, STEPS, STILL_AT, uFrom, U_END } from "./beats";
import { StorySteps } from "./StorySteps";
import { blink, dropJaw, playOpening } from "./timeline";
import "./hero.css";
import "./story.css";

// The Landing's first section: one X-ray of acme/linkboard, an example
// repo, held on the lightbox while the copy scrolls past it. At the top it
// is the hero: the pointer is a scanner lens that sees through the skin,
// names the bone under it and lights a fracture up. Scrolling on, the film
// scans the body, closes in on the breaks, records the soul, checks the fixed
// copy call by call and lets the healed Skeleton rise. The copy is plain
// markup, so it reads before the engine chunk has loaded and without WebGL.
// The film's per-frame callback writes only transforms, opacity and custom
// properties; layout is read in the scroll and pointer handlers.

// The hero's framing by the film's own size, as before the story.
const FRAME_LANDSCAPE: Frame = { cx: 0.8, cy: 0.53, h: 1.0, wMax: 0.4 };
const FRAME_BAND_SHORT: Frame = { cx: 0.5, cy: 0.52, h: 0.9, wMax: 0.9 };
const FRAME_BAND: Frame = { cx: 0.5, cy: 0.52, h: 0.92, wMax: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.71, cy: 0.53, h: 1.04, wMax: 0.56 };
// Where the close-ups sit: right of the copy on a wide film, in the middle of a phone's band.
// The one break sits a little further left, so its calls have room to stream in on its right.
const AIM_WIDE: Frame = { cx: 0.68, cy: 0.5, h: 1 };
const AIM_FOLLOW_WIDE: Frame = { cx: 0.6, cy: 0.5, h: 1 };
const AIM_BAND_FIT = 0.85;
const AIM_BAND_FOLLOW_CX = 0.32;
// These match --bp-landscape and --bp-narrow in hero.css and story.css.
const LANDSCAPE_MAX_H = 500;
const NARROW_MAX_W = 1023;
const BAND_SHORT_MAX_H = 330;

/** True when the film is a band above the copy: a phone or tablet held upright. */
function isBand(): boolean {
  const sw = window.innerWidth;
  const sh = window.innerHeight;
  return sw <= NARROW_MAX_W && !(sh < LANDSCAPE_MAX_H && sw > sh);
}

function frame(_w: number, h: number): Frame {
  const sw = window.innerWidth;
  const sh = window.innerHeight;
  if (sh < LANDSCAPE_MAX_H && sw > sh) return FRAME_LANDSCAPE;
  if (sw <= NARROW_MAX_W) return h < BAND_SHORT_MAX_H ? FRAME_BAND_SHORT : FRAME_BAND;
  return FRAME_WIDE;
}

function aimFrames(w: number, h: number, band: boolean): { chest: Frame; follow: Frame } {
  if (!band) return { chest: AIM_WIDE, follow: AIM_FOLLOW_WIDE };
  const fit: Frame = { cx: 0.5, cy: 0.5, h: Math.min(1, (w / h) * AIM_BAND_FIT) };
  return { chest: fit, follow: { ...fit, cx: AIM_BAND_FOLLOW_CX } };
}

/** The slow turn of the whole Skeleton. */
const TURN = { base: HERO_ROT_Y, amp: 0.07, speed: 0.22 };

/** Each fracture's pencil ring, in px: [rx, ry]. */
const MARK_SIZE: Record<string, readonly [number, number]> = {
  "url-regex": [46, 37],
  request: [38, 31],
  "left-pad": [35, 29],
};
const MARK_SIZE_OTHER = [36, 30] as const;

/** Share of the gap the story closes each frame, so a jump in the scroll still glides. */
const U_FOLLOW = 0.14;
const U_SETTLED = 0.0004;
/** Past this u the hero's lens, skull and tour stand down and the story has the film. */
const HERO_UNTIL = 0.5;

/** The touch lens stops a little right of a fracture, so the ring clears its label. */
const TOUR_LEAD_X = 6;
const TOUR_GLIDE = 0.07;
const SKULL_PASSED = 24;
/** Per frame: how fast the lens fades in or out, and how closely it follows the pointer. */
const LENS_FADE = 0.22;
const LENS_FOLLOW = 0.5;
/** Lens radius in px: a share of the film height, kept between a floor and a cap. */
const LENS_TOUCH = { min: 64, max: 104, share: 0.12 };
const LENS_FINE = { min: 120, max: 170, share: 0.19 };
const LENS_GROW_FROM = 0.4;
const LENS_SHOWN = 0.02;
/** The ring is drawn at a radius of 150 px and scaled to the lens. */
const RING_RADIUS = 150;
const RING_FADE_GAIN = 1.2;
/** The bone name sits off the lens's lower right edge, at this share of its radius. */
const READ_AT = 0.74;
/** Room the bone name needs on the lens's right, px. */
const READ_ROOM = 270;
/** The skull turns towards a pointer up to this far away, px, by up to these angles. */
const LOOK_RANGE = 360;
const LOOK_YAW = 0.7;
const LOOK_PITCH = 0.34;
const COPY_YAW = -0.55;
const COPY_PITCH = 0.26;
const ON_SKULL_TOUCH = 30;
const ON_SKULL_FINE = 64;
/** Share of the gap the skull's turn closes each frame: quick enough to read as watching. */
const SKULL_EASE = 0.09;
const HINT_DX = 30;
const HINT_DY = -150;
const LENS_USED_FROM = 0.5;
/** Within this many px of a fracture's mark, the lens is on that fracture. */
const NEAR_FRACTURE = 40;
const NEAR_FRACTURE_TOUCH = 48;
/** How faint an unfound fracture's ring is on the open film. */
const FAINT = 0.4;
/** The soul's calls run down into the break: how far they fall (share of the film), how far right of it they run, px, and how fast the scroll moves them. */
const STREAM_FALL = 0.38;
const STREAM_DX = 34;
const STREAM_RATE = 1.4;
const OFF = -999;

function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Kept clear at the film's right edge for the soul's rows and the look hint, in px. */
const EDGE_GAP = 10;
const px = (n: number) => `${n.toFixed(1)}px`;

function place(map: Record<string, HTMLElement | null>, points: Record<string, ScreenPoint>): void {
  for (const [id, el] of Object.entries(map)) {
    const p = points[id];
    if (el && p) el.style.transform = `translate3d(${px(p.x)}, ${px(p.y)}, 0)`;
  }
}

function tourEnd(t: { start: number }, stops: number): number {
  return t.start === 0 ? Infinity : t.start + stops * ms("--dur-landing-tour-step") + ms("--dur-landing-tour-settle");
}

/** What a bone is, in the words of the edge print: skull, spine, ribs. */
function roleOf(pkg: string): string {
  const tree = skeletonTree();
  if (pkg === tree.root) return "Skull: the project";
  if (tree.cervical.includes(pkg)) return "Neck: a dev tool";
  if (tree.lumbar.includes(pkg)) return "Spine: a direct dependency";
  for (const t of tree.thoracic) {
    if (t.name === pkg) return `Spine: a direct dependency with ${t.children.length} ribs`;
    if (t.children.includes(pkg)) return `Rib: pulled in by ${t.name}`;
  }
  return "A package";
}

const EDGE: Record<(typeof STEPS)[number], string> = {
  hero: "Full body, front view",
  scan: "Full scan: 3 fractures",
  fixes: "Detail: chest, ribs 6 to 9",
  soul: "Soul: url-regex 5.0.0",
  proof: "Double exposure: old copy and fixed copy",
  rise: "Healed. Filed in the afterlife",
};

export function Story({ scanHref, signedIn }: { scanHref: string; signedIn: boolean }) {
  const reduced = useReducedMotion();
  const touch = useMedia(TOUCH);
  const narrow = useMedia(NARROW);
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const film = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marksBox = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  const stream = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const marks = useRef<Record<string, HTMLDivElement | null>>({});
  const steps = useRef<(HTMLElement | null)[]>([]);
  const recordedRef = useRef<HTMLSpanElement>(null);
  const matchedRef = useRef<HTMLSpanElement>(null);
  const viewRef = useRef<FilmView | null>(null);
  const ctxRef = useRef<gsap.Context | null>(null);
  const [lensUsed, setLensUsed] = useState(false);
  const [step, setStep] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const ptr = useRef({ x: OFF, y: OFF, cx: 0, cy: 0, over: false, moved: 0, onCopy: false });
  const lens = useRef({ x: OFF, y: OFF, on: 0, yaw: 0, pitch: 0, blinked: false });
  const tour = useRef({ start: 0, step: -1, manualUntil: 0, tx: 0, ty: 0 });
  const opening = useRef({ gasped: false, touched: false, rested: false });
  // u, the story's place: where the scroll says, and where the film is on its way there.
  const story = useRef({ target: 0, u: 0, step: 0, recorded: -1, matched: -1 });
  // The bone under the lens, and the fracture a touch picked first.
  const picked = useRef({ hover: null as string | null, tapped: null as string | null, pending: false });
  const alive = useRef(0);
  // The fractures and the skull where the last frame drew them, in film pixels.
  const lastPoints = useRef<Record<string, ScreenPoint>>({});
  const [rested, setRested] = useState(false);

  const findings = deadPackages();
  const replay = replaySample();
  const total = replay.totalCalls;
  const tourStops = [...findings.map((f) => f.id), "skull"];
  const band = narrow && isBand();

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
      second: { mode: "ghost", pose: { heal: { [FOLLOWED]: 1 } } },
      keepAlive: () => performance.now() < alive.current || Math.abs(story.current.target - story.current.u) > U_SETTLED,
      onFrame: (points, w, h) => {
        place(marks.current, points);
        lastPoints.current = points;
        const v = viewRef.current;
        if (!v) return;
        const st = v.state;
        const S = story.current;
        const now = performance.now();

        // The story first: it sets the scan, the camera, the rooms and the proof.
        if (reduced) S.u = S.target;
        else {
          S.u += (S.target - S.u) * U_FOLLOW;
          if (Math.abs(S.target - S.u) < U_SETTLED) S.u = S.target;
        }
        const u = S.u;
        const beat = applyStory(v, u, aimFrames(w, h, isBand()), total);
        const nearest = clamp(Math.round(u), 0, STEPS.length - 1);
        if (nearest !== S.step) {
          S.step = nearest;
          setStep(nearest);
        }
        if (beat.recorded !== S.recorded && recordedRef.current) {
          S.recorded = beat.recorded;
          recordedRef.current.textContent = formatNumber(beat.recorded);
        }
        if (beat.matched !== S.matched && matchedRef.current) {
          S.matched = beat.matched;
          matchedRef.current.textContent = formatNumber(beat.matched);
        }
        const box = marksBox.current;
        const open = reduced || u > HERO_UNTIL * 0.2;
        if (box) {
          box.classList.toggle("is-open", open);
          box.style.setProperty("--ring", beat.ring.toFixed(3));
          box.style.setProperty("--notes", beat.notes.toFixed(3));
          box.style.setProperty("--kinds", beat.kinds.toFixed(3));
          box.style.setProperty("--set", beat.set.toFixed(3));
        }
        for (const f of findings) {
          const el = marks.current[f.id];
          const p = points[f.id];
          if (!el || !p) continue;
          const found = beat.scanned >= 1 || (beat.scanned >= 0 && beat.scanned * h > p.y);
          const o = (open ? (found || reduced ? 1 : FAINT) : 1) * (f.id === FOLLOWED ? 1 : beat.others) * beat.marks;
          el.style.opacity = o.toFixed(3);
          el.classList.toggle("is-found", found && !reduced);
        }
        const sh = shade.current;
        if (sh) sh.style.setProperty("--base", `rgb(${beat.base.map((c) => Math.round(c * 255)).join(" ")})`);

        // The soul: the recorded calls run down the film into the break, one under another.
        const sm = stream.current;
        const a = points[FOLLOWED];
        if (sm && a) {
          sm.style.opacity = beat.soul.toFixed(3);
          if (beat.soul > 0) {
            const rows = sm.children;
            const fall = h * STREAM_FALL;
            // A row may not run past the film's right edge: on a phone the call
            // gives way (ellipsis) so the recorded answer stays whole.
            const room = px(Math.max(0, sm.clientWidth - (a.x + STREAM_DX) - EDGE_GAP));
            for (let i = 0; i < rows.length; i++) {
              const row = rows[i] as HTMLElement;
              const phase = reduced ? (i + 0.5) / rows.length : (((u * STREAM_RATE + i / rows.length) % 1) + 1) % 1;
              // Each call fades in high on the film and fades out as it reaches the break.
              const y = a.y - (1 - phase) * fall;
              row.style.maxWidth = room;
              row.style.transform = `translate3d(${px(a.x + STREAM_DX)}, ${px(y)}, 0)`;
              row.style.opacity = (Math.min(1, phase * 4) * Math.min(1, (1 - phase) * 5)).toFixed(3);
            }
          }
        }

        // The hero: the scanner lens, the skull and the touch tour, until the story takes over.
        const hero = u < HERO_UNTIL;
        const L = lens.current;
        const P = ptr.current;
        if (touch && hero && !reduced) {
          const T = tour.current;
          if (!T.start) T.start = now + ms("--dur-landing-tour-start");
          if (now > T.manualUntil && now > T.start) {
            const stepAt = Math.min(Math.floor((now - T.start) / ms("--dur-landing-tour-step")), tourStops.length - 1);
            const id = tourStops[stepAt] ?? "skull";
            const p = points[id];
            if (p) {
              if (stepAt !== T.step) {
                T.step = stepAt;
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
        if (box) {
          const inWake = st.scanAuto && st.pass === 0 && st.scanOn > 0;
          box.style.setProperty("--by", inWake ? px((1 - st.scan) * h) : `${OFF}px`);
          box.style.setProperty("--bh", inWake ? px(st.beamLength * h) : "0px");
          box.classList.toggle("is-rested", O.rested || reduced);
        }
        const skull = points.skull;
        if (!O.gasped && st.scanAuto && st.pass === 0 && st.scanOn > 0 && skull && (1 - st.scan) * h > skull.y + SKULL_PASSED) {
          O.gasped = true;
          run(() => void dropJaw(v));
        }

        // The lens follows the pointer closely; under reduced motion it jumps there.
        const wantOn = hero && P.over && !P.onCopy ? 1 : 0;
        L.on = reduced ? wantOn : L.on + (wantOn - L.on) * LENS_FADE;
        if (P.over) {
          if (L.x < OFF + 1 || reduced) {
            L.x = P.x;
            L.y = P.y;
          }
          L.x += (P.x - L.x) * LENS_FOLLOW;
          L.y += (P.y - L.y) * LENS_FOLLOW;
        }
        const size = touch ? LENS_TOUCH : LENS_FINE;
        const r = clamp(h * size.share, size.min, size.max);
        const shown = L.on > LENS_SHOWN;
        if (beat.open > 0) {
          // For the close-ups the lens opens over the whole film, from the pointer or the first break.
          const from = shown ? { x: L.x, y: L.y } : (a ?? { x: w / 2, y: h / 2 });
          const big = Math.hypot(w, h) * 1.2;
          st.lens.x = from.x / w;
          st.lens.y = 1 - from.y / h;
          st.lens.r = (shown ? r : 0) + (big - (shown ? r : 0)) * beat.open;
          st.lens.on = 1;
        } else {
          st.lens.x = L.x / w;
          st.lens.y = 1 - L.y / h;
          st.lens.r = r * Math.min(1, LENS_GROW_FROM + L.on * (1 - LENS_GROW_FROM));
          st.lens.on = shown ? 1 : 0;
        }
        if (box) {
          box.style.setProperty("--lx", px(L.x));
          box.style.setProperty("--ly", px(L.y));
          box.style.setProperty("--lr", px(shown ? r * Math.min(1, LENS_GROW_FROM + L.on * (1 - LENS_GROW_FROM)) : 0));
        }
        const lensR = shown ? r * Math.min(1, LENS_GROW_FROM + L.on * (1 - LENS_GROW_FROM)) : 0;
        const rg = ring.current;
        if (rg) {
          rg.style.transform = `translate3d(${px(L.x)}, ${px(L.y)}, 0) scale(${(lensR / RING_RADIUS).toFixed(3)})`;
          rg.style.opacity = String(Math.min(1, L.on * RING_FADE_GAIN));
        }
        const rd = readout.current;
        if (rd) {
          // Near the right edge of the film the bone name goes to the lens's left, so it is never cut off.
          const left = L.x + lensR * READ_AT + READ_ROOM > w;
          const rx = left ? L.x - lensR * READ_AT : L.x + lensR * READ_AT;
          rd.style.transform = `translate3d(${px(rx)}, ${px(L.y + lensR * READ_AT)}, 0)${left ? " translateX(-100%)" : ""}`;
          rd.style.opacity = String(Math.min(1, L.on * RING_FADE_GAIN));
        }
        // The bone under the lens glows.
        v.pose.hover = hero && shown ? picked.current.hover : null;

        // The skull watches the pointer; resting on it makes it blink once.
        let yaw = 0;
        let pitch = 0;
        if (hero && P.over && skull && !reduced) {
          yaw = clamp((P.x - skull.x) / LOOK_RANGE, -1, 1) * LOOK_YAW;
          pitch = clamp((P.y - skull.y) / LOOK_RANGE, -1, 1) * LOOK_PITCH;
          const onSkull = Math.hypot(P.x - skull.x, P.y - skull.y) < (touch ? ON_SKULL_TOUCH : ON_SKULL_FINE);
          if (onSkull && !L.blinked && now - P.moved > ms("--dur-landing-rest-blink")) {
            L.blinked = true;
            run(() => void blink(v));
          }
        } else if (hero && !touch && !O.touched && !reduced) {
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
        const ar = points["url-regex"];
        if (hn && ar) {
          // On a narrow film the note would run past the right edge, so it moves left to end inside it.
          const hx = Math.min(ar.x + HINT_DX, (hn.parentElement?.clientWidth ?? Infinity) - hn.offsetWidth - EDGE_GAP);
          hn.style.transform = `translate3d(${px(hx)}, ${px(ar.y + HINT_DY)}, 0)`;
          hn.style.visibility = hero ? "" : "hidden";
        }

        // The opening scan done, the film rests: bones dim under the skin for the lens to find.
        const passDone = st.beamFrom > 0 && now - st.beamFrom > ms("--dur-film-scan-sweep") + ms("--dur-film-skin-close");
        if (passDone && !O.rested) {
          O.rested = true;
          setRested(true);
          if (u < HERO_UNTIL) {
            run(() => void gsap.to(st, { boneUnderSkin: REST_UNDER_SKIN, duration: ms("--dur-landing-rest-in") / 1000, ease: easeOf("--ease-js-arrive") }));
          }
          alive.current = Math.max(alive.current, now + ms("--dur-landing-rest-in") + 200);
        }
        const easing =
          Math.abs(P.x - L.x) + Math.abs(P.y - L.y) > 0.5 ||
          Math.abs(wantOn - L.on) > 0.01 ||
          Math.abs(yaw - L.yaw) > 0.002 ||
          Math.abs(pitch - L.pitch) > 0.002;
        const looking = st.beamFrom === 0 || now - st.beamFrom < ms("--dur-landing-look-until") + ms("--dur-landing-idle-blink");
        const touring = touch && hero && now < tourEnd(tour.current, tourStops.length);
        if (easing || (looking && hero) || touring || now - P.moved < 600) alive.current = Math.max(alive.current, now + 120);
      },
    }),
    [reduced, touch],
  );

  // The opening, once the film exists. Under reduced motion the film is shown still at once.
  useLayoutEffect(() => {
    viewRef.current = view;
    if (!view || !root.current) return;
    view.state.secondOn = false;
    if (reduced) {
      view.state.boneUnderSkin = REST_UNDER_SKIN;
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

  // The scroll sets where the story should be; the film glides there frame by frame.
  useEffect(() => {
    const read = () => {
      const sg = stage.current;
      const sec = root.current;
      if (!sg || !sec) return;
      const s = sg.getBoundingClientRect();
      const line = isBand() ? s.bottom : s.top;
      // The copy shows only inside the film's frame, below its edge label, so a leaving heading
      // fades out there instead of riding up over the label and the bezel.
      const fr = film.current?.getBoundingClientRect();
      const label = film.current?.querySelector(".story-edge")?.getBoundingClientRect();
      if (fr) {
        for (const el of steps.current) {
          if (!el) continue;
          const b = el.getBoundingClientRect();
          el.style.setProperty("--frame-t", `${Math.round((label ? label.bottom : fr.top) - b.top)}px`);
          el.style.setProperty("--frame-b", `${Math.round(b.bottom - fr.bottom)}px`);
        }
      }
      const tops = steps.current.map((el) => (el ? el.getBoundingClientRect().top - line : 0));
      tops.push(sec.getBoundingClientRect().bottom - s.bottom);
      const u = Math.min(U_END, uFrom(tops));
      const S = story.current;
      const target = reduced ? STILL_AT[STEPS[clamp(Math.round(u), 0, STEPS.length - 1)]!] : u;
      if (target !== S.target) {
        S.target = target;
        viewRef.current?.invalidate();
      }
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      window.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, [reduced]);

  // Takes the story to the fixes, where each fracture gets its treatment.
  const toFixes = () => {
    const target = steps.current[2];
    target?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  /** The bone under a client point, and what the lens should say about it. */
  const pick = (clientX: number, clientY: number) => {
    const v = viewRef.current;
    if (!v || story.current.u >= HERO_UNTIL) return;
    // A fracture's mark sits in the gap of its break, where no bone is to hit, so near a mark counts as on it.
    let pkg: string | null = null;
    const el = film.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const z = rootZoom();
      const x = (clientX - r.left) / z;
      const y = (clientY - r.top) / z;
      let best = touch ? NEAR_FRACTURE_TOUCH : NEAR_FRACTURE;
      for (const f of findings) {
        const p = lastPoints.current[f.id];
        const d = p ? Math.hypot(p.x - x, p.y - y) : Infinity;
        if (d < best) {
          best = d;
          pkg = f.id;
        }
      }
    }
    pkg ??= v.pick(clientX, clientY);
    if (pkg !== picked.current.hover) {
      picked.current.hover = pkg;
      setHover(pkg);
      v.invalidate();
    }
    if (el) el.classList.toggle("is-on-fracture", pkg !== null && findings.some((f) => f.id === pkg));
    for (const f of findings) marks.current[f.id]?.classList.toggle("is-hot", f.id === pkg);
  };

  const onTap = (e: PointerEvent<HTMLDivElement>) => {
    if (!film.current) return;
    if (e.target instanceof Element && e.target.closest(".story-copy, a, button, input")) return;
    if (e.pointerType === "mouse") {
      // A click on a fracture: the skull gasps and the story moves to its fix.
      const pkg = picked.current.hover;
      if (pkg && findings.some((f) => f.id === pkg)) {
        const v = viewRef.current;
        marks.current[pkg]?.classList.add("is-picked");
        if (v && !reduced) run(() => void dropJaw(v));
        toFixes();
      }
      return;
    }
    if (story.current.u >= HERO_UNTIL) return;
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
    if (reduced) {
      const P = ptr.current;
      P.x = T.tx;
      P.y = T.ty;
      P.over = true;
    }
    pick(e.clientX, e.clientY);
    // A second tap on the same fracture goes to its fix.
    const pkg = picked.current.hover;
    const isFracture = pkg !== null && findings.some((f) => f.id === pkg);
    if (isFracture && picked.current.tapped === pkg) toFixes();
    picked.current.tapped = isFracture ? pkg : null;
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
    P.onCopy = e.target instanceof Element && e.target.closest(".story-copy, .stamp") !== null;
    if (!lensUsed && !P.onCopy && P.x > (r.width / z) * LENS_USED_FROM) setLensUsed(true);
    // One pick per frame at most: the raycast runs on the next animation frame.
    if (!picked.current.pending) {
      picked.current.pending = true;
      const { clientX, clientY } = e;
      requestAnimationFrame(() => {
        picked.current.pending = false;
        if (ptr.current.over && !ptr.current.onCopy) pick(clientX, clientY);
        else pick(-1, -1);
      });
    }
  };

  const onLeave = () => {
    if (touch) return;
    ptr.current.over = false;
    pick(-1, -1);
  };

  const dead = findings.find((f) => f.id === hover);
  const filmClass = [
    "film",
    "hero-film",
    "story-film",
    reduced && "is-still",
    rested && !reduced && "is-rested",
    touch && "is-touch",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={`story${band ? " is-band" : ""}`} ref={root} aria-labelledby="hero-h">
      <div className="story-stage" ref={stage}>
        <div className="panel hero-panel">
          <Clips />
          {/* The pointer handlers steer the decorative lens; the copy says the same, and every action is a link or a button. */}
          <div className={filmClass} ref={film} onPointerDown={onTap} onPointerMove={onMove} onPointerLeave={onLeave}>
            <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
            <div className="story-shade" ref={shade} aria-hidden="true" />
            <div className="marks hero-marks" ref={marksBox} aria-hidden="true">
              {findings.map((f, i) => {
                const [rx, ry] = MARK_SIZE[f.id] ?? MARK_SIZE_OTHER;
                const kind = f.advised ? f.advised[0]!.toUpperCase() + f.advised.slice(1) : f.stepLabel;
                return (
                  <div
                    key={f.id}
                    className={`mark mark-${f.id}`}
                    ref={(el) => {
                      marks.current[f.id] = el;
                    }}
                    onAnimationEnd={(e) => e.currentTarget.classList.remove("is-picked")}
                  >
                    <PencilCircle rx={rx} ry={ry} seed={i * 7 + 3} />
                    <p className="note">
                      <b>{f.id}</b> <span>{f.note}</span>
                    </p>
                    <p className="note mark-kind">{kind}</p>
                    {f.id === FOLLOWED && (
                      <p className="note mark-set">
                        Set. Locked in line.
                        <PencilTick size="small" />
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="soul-stream" ref={stream} aria-hidden="true">
              {replay.rows.map((row) => (
                <p key={row.call} className={row.bug ? "is-bug" : undefined}>
                  <span>{row.call}</span> <b>{row.before}</b>
                </p>
              ))}
            </div>
            <div className="lens-ring" ref={ring} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <span className="lens-sweep" />
            </div>
            <div className={`lens-read${dead ? " is-dead" : ""}`} ref={readout} aria-hidden="true">
              {hover && (
                <>
                  <b>{dead ? `${dead.id} ${dead.version}` : hover}</b>
                  <span>{dead ? `Dead. Pulse ${dead.pulse} of 100.` : roleOf(hover)}</span>
                  {dead && <span className="lens-act">{touch ? "Tap again to see the fix" : "Click to see the fix"}</span>}
                </>
              )}
            </div>
            {!lensUsed && !touch && !reduced && (
              <p className="look-hint hand-note" ref={hint} aria-hidden="true">
                Look closer.
                <PencilArrow d="M20 40 C 60 70, 90 100, 96 146" head="M80 128 L96 148 L104 122" />
              </p>
            )}
            <span className="lead lead-r" aria-hidden="true">
              R
            </span>
            <span className="edge edge-top story-edge" aria-hidden="true">
              <span>{EDGE[STEPS[step] ?? "hero"]}</span>
              <span>acme/linkboard, an example repo</span>
            </span>
            <span className="edge edge-side" aria-hidden="true">
              Skull: project. Spine: direct deps. Ribs: their children. Legs: deeper. Arms: dev only.
            </span>
            <SampleStamp className="hero-stamp" tilt={-6} example />
          </div>
        </div>
      </div>
      <StorySteps
        scanHref={scanHref}
        signedIn={signedIn}
        heading={heading}
        steps={steps}
        recordedRef={recordedRef}
        matchedRef={matchedRef}
        findings={findings}
        total={total}
      />
    </section>
  );
}
