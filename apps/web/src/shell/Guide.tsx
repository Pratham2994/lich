import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { gsap } from "gsap";
import { ease, ms, sec } from "../motion/tokens";
import { classes } from "../ui/classes";
import { Hand } from "../ui/Hand";
import { PencilStrike, PencilTick } from "../ui/Pencil";
import { useApp } from "./app-state";
import { NARROW, useMedia, useReducedMotion } from "./hooks";
import { ToastLive, ToastTapes } from "./Toasts";

// The radiologist's hand and its red china marker. It writes the screen's one
// Guide_Note in a fixed corner and marks the note's mood. A Toast is a note
// too: while one is up, the hand writes the newest Toast on its strip of tape
// in the note's place, and the note comes back when the Toasts go.

// The writing timeline. Durations and eases are motion tokens; these are the
// positions, distances and the step rule inside it.
/** The pencil starts writing while the hand is still rising, in seconds. */
const WRITE_AT = 0.18;
/** The hand rises this far into place, in px. */
const RISE_PX = 26;
/** The pencil bobs this far while it writes, in px. */
const BOB_PX = 3;
/** The hand starts this far before the first letter, in px. */
const HAND_LEAD_PX = 8;
/** The loading tap: how far the hand dips, in px, and turns, in degrees. */
const TAP_PX = 5;
const TAP_TURN_DEG = 3;
/** The note opens in steps, so it reads as written, not wiped in. */
const MIN_STEPS = 8;
const STEPS_PER_CHAR = 0.9;

// The note is revealed by a clip from the right. The negative insets leave
// room for the pencil's text stroke and the rotated letters.
const CLIP_SHUT = "inset(-20% 100% -20% -10%)";
const CLIP_OPEN = "inset(-20% -10% -20% -10%)";

/** Past this scroll, in px, the note tucks away until the visitor is back at the top. */
const TUCK_SCROLL_PX = 40;

function writeTime(chars: number): number {
  return Math.min(sec("--dur-guide-write-max"), sec("--dur-guide-write-base") + chars * sec("--dur-guide-write-per-char"));
}

function writeSteps(chars: number): number {
  return Math.max(MIN_STEPS, Math.round(chars * STEPS_PER_CHAR));
}

function subscribeScroll(onChange: () => void): () => void {
  window.addEventListener("scroll", onChange, { passive: true });
  return () => window.removeEventListener("scroll", onChange);
}

function useScrolledPast(px: number): boolean {
  const snapshot = useCallback(() => window.scrollY > px, [px]);
  return useSyncExternalStore(subscribeScroll, snapshot);
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// On a small screen a note in the bottom corner can land on text the visitor
// needs. A screen marks such text with data-guide-avoid. A screen with a way
// back and a next action pins its buttons to the bottom edge on a phone,
// right where the tape would be, so the note moves up there too, as X does.
function hitsAvoided(tape: DOMRect | undefined): boolean {
  if (!tape) return false;
  return Array.from(document.querySelectorAll<HTMLElement>("[data-guide-avoid]")).some((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && overlaps(box, tape);
  });
}

function shouldPinUp(tape: DOMRect | undefined): boolean {
  if (document.querySelector("main .flow-back, main .flow-next")) return true;
  return hitsAvoided(tape);
}

// On a wide screen the note's corner is usually empty, but some screens put a
// card or a button there. The hand takes such a note down after its rest, as
// it does on a narrow screen. A few points inside the note are probed: text,
// a control, or a card's surface under any of them counts. The page's own
// backdrop (anything nearly as wide as the window) and the 3D scenes do not.
const PAGE_WIDE = 0.85;
const PROBE_INSET = 10;
/** On a narrow screen the note's place is checked again at these times, in ms, while the screen settles. */
const RECHECK_MS = [400, 1000, 2000];

function coversContent(note: DOMRect | undefined, narrow: boolean): boolean {
  if (!note || note.width === 0) return false;
  const l = note.left + PROBE_INSET;
  const r = note.right - PROBE_INSET;
  const t = note.top + PROBE_INSET;
  const b = note.bottom - PROBE_INSET;
  const points: [number, number][] = [[l, t], [r, t], [(l + r) / 2, (t + b) / 2], [l, b], [r, b]];
  return points.some(([x, y]) =>
    document.elementsFromPoint(x, y).some((el) => {
      if (!el.closest("main") || el.tagName === "MAIN" || el.tagName === "CANVAS") return false;
      // On a phone a heading or a line of text spans the whole width, so text counts there
      // whatever its width; on a wide screen a wide box often has only empty space in the corner.
      const hasText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
      if (narrow && (hasText || el.matches("a, button, input, textarea, select"))) return true;
      const box = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const surface = cs.backgroundColor !== "rgba(0, 0, 0, 0)" || cs.backgroundImage !== "none";
      // A card or a film as wide as a phone is still content; only a page-high backdrop is not.
      if (narrow && surface && box.height < window.innerHeight * PAGE_WIDE) return true;
      if (box.width > window.innerWidth * PAGE_WIDE) return false;
      if (el.matches("a, button, input, textarea, select")) return true;
      if (hasText) return true;
      return surface;
    }),
  );
}

export function Guide() {
  const { guide, toasts } = useApp();
  const reduced = useReducedMotion();
  const narrow = useMedia(NARROW);
  const scrolled = useScrolledPast(TUCK_SCROLL_PX);
  const root = useRef<HTMLElement>(null);

  const top = toasts.at(-1);
  const hasToast = top !== undefined;
  const text = top ? top.text + (top.action ? ` ${top.action.label}` : "") : (guide?.note ?? "");
  const mood = top ? "toast" : (guide?.mood ?? "idle");
  const writeKey = top ? `t${top.id}` : guide ? `g${guide.key}` : "";

  // On a narrow screen the hand takes a note down a while after writing it.
  // Toasts stay up: they leave on their own timers.
  const [restedKey, setRestedKey] = useState("");
  const [covers, setCovers] = useState(false);
  const restsAway = (narrow || covers) && writeKey.startsWith("g");
  useEffect(() => {
    if (!restsAway) return;
    // A note over text the visitor needs leaves once it is written and read, not after the full rest.
    const rest = covers
      ? ms("--dur-guide-rise") + writeTime(text.length) * 1000 + ms("--dur-guide-covered-read")
      : ms("--dur-guide-rest");
    const timer = window.setTimeout(() => setRestedKey(writeKey), rest);
    return () => window.clearTimeout(timer);
  }, [restsAway, writeKey, covers, text.length]);
  // On a narrow screen a note with no free spot, bottom or top, is not shown at all: it
  // must never sit over a heading or text, even for the few seconds before it rests.
  const [blocked, setBlocked] = useState(false);
  const tucked = scrolled || blocked || (restsAway && restedKey === writeKey);

  const [up, setUp] = useState(false);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !writeKey) return;

    // Measure the tape where it would sit, in the bottom corner, then pin it
    // up if it would cover something. The class is set here as well as in
    // the markup, so the timeline below measures the note in its final place.
    // A tucked note is moved out of view, so it is measured with no transform and no transition.
    const writeBox = () => el.querySelector<HTMLElement>(".gd-write")?.getBoundingClientRect();
    const place = (): boolean => {
      el.style.transition = "none";
      el.style.transform = "none";
      el.classList.remove("up");
      const pin = shouldPinUp(el.querySelector<HTMLElement>(".gd-tape")?.getBoundingClientRect()) || coversContent(writeBox(), true);
      el.classList.toggle("up", pin);
      // Up is no refuge when it lands on a marked part too (the step line at
      // the top of a sheet, the Sample data stamp): then the note is not shown.
      const off = pin && (coversContent(writeBox(), true) || hitsAvoided(el.querySelector<HTMLElement>(".gd-tape")?.getBoundingClientRect()));
      // A note with nowhere to go is out of view at once, not after a slide.
      if (off) el.classList.add("tucked");
      el.style.transform = "";
      void el.offsetWidth;
      el.style.transition = "";
      setUp(pin);
      setBlocked(off);
      return off;
    };
    const placing = narrow && !hasToast;
    let off = false;
    if (placing) {
      off = place();
    } else {
      el.classList.remove("up");
      setUp(false);
      setBlocked(false);
    }
    setCovers(!off && coversContent(writeBox(), narrow));
    // A screen's text can still be sliding in when the note is placed, so the place is checked
    // again while it settles. Once a note has nowhere to go it stays out of view.
    const checks = placing && !off ? RECHECK_MS.map((t) => window.setTimeout(() => !el.classList.contains("tucked") && place(), t)) : [];

    // With Toasts only the newest tape is written, so the older ones behind
    // it stay put.
    const note =
      el.querySelector<HTMLElement>(".gd-tapes .toast:last-child .toast-text") ?? el.querySelector<HTMLElement>(".gd-write");
    const slot = el.querySelector<HTMLElement>(".gd-write");
    const hand = el.querySelector<HTMLElement>(".gd-hand");
    if (!note || !slot || !hand) return () => checks.forEach((t) => window.clearTimeout(t));
    const mark = el.querySelector<SVGPathElement>(".gd-mark path");
    // The hand rests at the end of the slot; it starts at the first letter.
    const from = slot.getBoundingClientRect().right - note.getBoundingClientRect().left;

    const ctx = gsap.context(() => {
      if (reduced) {
        gsap.set(note, { clipPath: CLIP_OPEN });
        gsap.set(hand, { x: 0, y: 0, rotate: 0, opacity: 1 });
        if (mark) gsap.set(mark, { strokeDashoffset: 0 });
        return;
      }
      const dur = writeTime(text.length);
      const writing = `steps(${writeSteps(text.length)})`;
      const tl = gsap.timeline();
      tl.set(note, { clipPath: CLIP_SHUT })
        .set(hand, { x: -from - HAND_LEAD_PX })
        .fromTo(
          hand,
          { opacity: 0, y: RISE_PX },
          { opacity: 1, y: 0, duration: sec("--dur-guide-rise"), ease: ease("--ease-js-guide-rise") },
        )
        .to(note, { clipPath: CLIP_OPEN, duration: dur, ease: writing }, WRITE_AT)
        .to(hand, { x: 0, duration: dur, ease: writing }, WRITE_AT)
        .to(
          hand,
          {
            y: -BOB_PX,
            duration: sec("--dur-guide-bob"),
            yoyo: true,
            repeat: Math.round(dur / sec("--dur-guide-bob-period")),
            ease: ease("--ease-js-guide-bob"),
          },
          WRITE_AT,
        );
      if (mark) {
        tl.fromTo(
          mark,
          { strokeDashoffset: 1 },
          { strokeDashoffset: 0, duration: sec("--dur-guide-mark"), ease: ease("--ease-js-guide-mark") },
        );
      }
      if (mood === "loading") {
        tl.to(hand, {
          y: TAP_PX,
          rotate: TAP_TURN_DEG,
          duration: sec("--dur-guide-tap"),
          ease: ease("--ease-js-guide-tap"),
          repeat: -1,
          yoyo: true,
          repeatDelay: sec("--dur-guide-tap-rest"),
        });
      }
    }, el);
    return () => {
      for (const t of checks) window.clearTimeout(t);
      ctx.revert();
    };
  }, [writeKey, text, mood, hasToast, reduced, narrow]);

  return (
    <aside
      ref={root}
      aria-label="Guide"
      className={classes(
        "guide-corner",
        guide?.corner ?? "br",
        top && "has-toast",
        tucked && "tucked",
        up && !top && "up",
      )}
    >
      <p className="sr-only" aria-live="polite">
        {guide?.note}
      </p>
      <ToastLive />
      {writeKey && (
        <div className={`gd gd-${mood}`}>
          {top ? (
            <div className="gd-write gd-tapes">
              <ToastTapes />
            </div>
          ) : (
            // On a narrow screen this wrapper is a strip of film tape, so the
            // note reads as laid over the page, never as pencil on its text.
            <div className="gd-tape">
              <p className="gd-write gd-note hand-note" aria-hidden="true">
                {guide?.note}
              </p>
            </div>
          )}
          {mood === "error" && <PencilStrike className="gd-mark" />}
          {mood === "success" && <PencilTick className="gd-mark" />}
          <div className="gd-hand" aria-hidden="true">
            <Hand pencil reach />
          </div>
        </div>
      )}
    </aside>
  );
}
