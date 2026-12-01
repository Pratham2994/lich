import { Component, Suspense, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { gsap } from "gsap";
import { ease, sec } from "../motion/tokens";
import { useRoute, type Room, type Route } from "../router";
import { SCREENS } from "../screens/registry";
import { useApp } from "./app-state";
import { useReducedMotion } from "./hooks";
import { isChunkError, reloadOnce } from "./lazy";
import { hideVeil, lightChanges, roomLight } from "./veil";

// Page transitions. The new screen mounts at once and takes input at once;
// the old one is frozen where it stood and leaves on top of it. Inside a Room
// the lightbox clip pulls the film down and the next one slides up; inside
// the morgue the screens slide along like drawers; between Rooms the
// pages cross-fade, and a change to or from the morgue, darkroom or séance
// also plays that Room's light on the veil. Durations and
// eases are motion tokens; the distances are X's, named here. The longest
// transition ends at 0.66 s, inside the 0.7 s limit.

/** The leaving film dips this far before it drops, in px. */
const DIP_PX = 14;
/** Then it drops by this share of the window height. */
const DROP_SHARE = 0.9;
/** A new film rises from the smaller of this, in px, and this share of the window height. */
const RISE_MAX_PX = 220;
const RISE_SHARE = 0.24;
/** Inside the morgue the leaving drawer slides left by this share of the window width. */
const DRAWER_OUT_SHARE = 0.35;
/** The new drawer wall comes from the smaller of this, in px, and this share of the window width. */
const DRAWER_IN_MAX_PX = 140;
const DRAWER_IN_SHARE = 0.1;

const FAILED = "This page hit an error. Nothing changed.";

/** film: same Room. drawer: both screens in the morgue. room: a Room change. */
type Kind = "film" | "drawer" | "room";
/** Where the leaving page stood when it was frozen, in CSS px. */
type Box = { top: number; left: number; width: number };
// The id, not the route key, keys each page, so Back to the screen that is
// leaving mounts a fresh page instead of taking over the frozen one.
type Entry = { id: number; route: Route; leaving?: Box };
type Transition = { kind: Kind; from: Room; to: Room; outId: number; inId: number };
type Stage = { entries: readonly Entry[]; transition: Transition | null };

// The large-monitor zoom sets --z on the root. A measured box is in zoomed
// pixels, and a fixed position is in CSS pixels, so the box is divided by it.
function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

function measure(el: HTMLElement | undefined): Box {
  const z = rootZoom();
  if (!el) return { top: 0, left: 0, width: window.innerWidth / z };
  const r = el.getBoundingClientRect();
  return { top: r.top / z, left: r.left / z, width: r.width / z };
}

function leavingStyle(box: Box): CSSProperties {
  return {
    position: "fixed",
    top: `${box.top}px`,
    left: `${box.left}px`,
    width: `${box.width}px`,
    zIndex: "var(--z-page-leaving)",
    pointerEvents: "none",
  };
}

function kindOf(from: Room, to: Room): Kind {
  if (from !== to) return "room";
  return to === "morgue" ? "drawer" : "film";
}

function leave(tl: gsap.core.Timeline, el: HTMLElement, kind: Kind): void {
  if (kind === "drawer") {
    tl.to(
      el,
      {
        x: -window.innerWidth * DRAWER_OUT_SHARE,
        opacity: 0,
        duration: sec("--dur-page-leave-drawer"),
        ease: ease("--ease-js-page-leave"),
      },
      0,
    );
  } else if (kind === "film") {
    tl.to(el, { y: DIP_PX, duration: sec("--dur-page-leave-dip"), ease: ease("--ease-js-page-leave-dip") }, 0).to(el, {
      y: window.innerHeight * DROP_SHARE,
      opacity: 0,
      duration: sec("--dur-page-leave-drop"),
      ease: ease("--ease-js-page-leave"),
    });
  } else {
    // The new page is already fading in. The old one holds, then fades, so
    // both end together and a frame is on screen the whole time.
    const hold = sec("--dur-page-enter-fade") - sec("--dur-page-leave-fade");
    tl.to(
      el,
      { opacity: 0, duration: sec("--dur-page-leave-fade"), ease: ease("--ease-js-page-fade-out") },
      Math.max(0, hold),
    );
  }
}

function enter(tl: gsap.core.Timeline, el: HTMLElement, kind: Kind, to: Room): void {
  if (to === "morgue") {
    // The drawer wall slides in on its runners, whether from a film or from another Room.
    const at = kind === "room" ? 0 : kind === "drawer" ? sec("--dur-page-enter-drawer-delay") : sec("--dur-page-enter-delay");
    tl.fromTo(
      el,
      { x: Math.min(DRAWER_IN_MAX_PX, window.innerWidth * DRAWER_IN_SHARE), opacity: 0 },
      {
        x: 0,
        opacity: 1,
        duration: sec("--dur-page-enter-drawer"),
        ease: ease("--ease-js-page-enter"),
        clearProps: "transform,opacity",
      },
      at,
    );
  } else if (kind === "film") {
    tl.fromTo(
      el,
      { y: Math.min(RISE_MAX_PX, window.innerHeight * RISE_SHARE), opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: sec("--dur-page-enter-film"),
        ease: ease("--ease-js-page-enter"),
        clearProps: "transform,opacity",
      },
      sec("--dur-page-enter-delay"),
    );
  } else {
    tl.fromTo(
      el,
      { opacity: 0 },
      {
        opacity: 1,
        duration: sec("--dur-page-enter-fade"),
        ease: ease("--ease-js-page-fade-in"),
        clearProps: "opacity",
      },
      0,
    );
  }
}

/** The screens, one page per route key, with the transition between them. */
export function PageStage() {
  const route = useRoute();
  const reduced = useReducedMotion();
  const { toast } = useApp();
  const nextId = useRef(1);
  const [stage, setStage] = useState<Stage>(() => ({ entries: [{ id: 0, route }], transition: null }));
  const nodes = useRef(new Map<number, HTMLDivElement>());
  const veil = useRef<HTMLDivElement>(null);

  // Runs before paint, so the frozen page never shows a frame out of place.
  useLayoutEffect(() => {
    const current = stage.entries[stage.entries.length - 1];
    if (!current) return;
    if (current.route.key === route.key) {
      // A Screen_State change on the same path updates the page in place.
      if (current.route !== route) {
        setStage((s) => ({ ...s, entries: s.entries.map((e) => (e.id === current.id ? { ...e, route } : e)) }));
      }
      return;
    }
    const id = nextId.current++;
    if (reduced || stage.transition !== null) {
      // No motion, or a second change while one runs (Back mid-transition,
      // say): the new route shows at rest on its own. Clearing the transition
      // runs its effect's cleanup, which kills the tweens and the veil.
      window.scrollTo(0, 0);
      setStage({ entries: [{ id, route }], transition: null });
      return;
    }
    const el = nodes.current.get(current.id);
    const box = measure(el);
    // Dialogs are not in history, so Back or Forward must not find one open.
    // Closing before the page is frozen lets each Dialog tell its owner.
    el?.querySelectorAll("dialog[open]").forEach((d) => {
      if (d instanceof HTMLDialogElement) d.close();
    });
    window.scrollTo(0, 0);
    setStage({
      entries: [
        { ...current, leaving: box },
        { id, route },
      ],
      transition: { kind: kindOf(current.route.room, route.room), from: current.route.room, to: route.room, outId: current.id, inId: id },
    });
    // Only a route change starts or ends a transition. The stage and the
    // motion setting are read as they stand at that change.
  }, [route]);

  const transition = stage.transition;
  useLayoutEffect(() => {
    if (transition === null) return;
    const outEl = nodes.current.get(transition.outId);
    const inEl = nodes.current.get(transition.inId);
    const veilEl = veil.current;
    const tl = gsap.timeline({
      onComplete: () => setStage((s) => ({ entries: s.entries.filter((e) => !e.leaving), transition: null })),
    });
    if (outEl) {
      leave(tl, outEl, transition.kind);
      // The frozen page goes as soon as it has left, as in X. The transition
      // still runs until the new page and the veil are at rest.
      tl.call(() => setStage((s) => ({ ...s, entries: s.entries.filter((e) => !e.leaving) })), undefined, tl.duration());
    }
    if (inEl) enter(tl, inEl, transition.kind, transition.to);
    if (veilEl && transition.kind === "room" && lightChanges(transition.from, transition.to)) tl.add(roomLight(veilEl, transition.to), 0);
    return () => {
      tl.kill();
      if (veilEl) hideVeil(veilEl);
    };
  }, [transition]);

  return (
    <>
      {stage.entries.map((e) => {
        const Screen = SCREENS[e.route.name];
        return (
          <div
            key={e.id}
            className="page"
            data-room={e.route.room}
            ref={(el) => {
              if (el) nodes.current.set(e.id, el);
              return () => {
                nodes.current.delete(e.id);
              };
            }}
            inert={e.leaving !== undefined}
            aria-hidden={e.leaving !== undefined ? "true" : undefined}
            style={e.leaving ? leavingStyle(e.leaving) : undefined}
          >
            <PageBoundary onError={() => toast({ text: FAILED, tone: "error", action: { label: "Reload", onClick: () => location.reload() } })}>
              <Suspense fallback={null}>
                <Screen route={e.route} />
              </Suspense>
            </PageBoundary>
          </div>
        );
      })}
      <div className="veil" ref={veil} aria-hidden="true" />
    </>
  );
}

type BoundaryProps = { onError: () => void; children: ReactNode };

// A screen that throws, or whose chunk will not load, leaves the screen area
// empty and says so in a Toast, so the shell and its links still work.
class PageBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    // A screen whose code was replaced by a deploy loads again from a fresh page.
    if (isChunkError(error)) reloadOnce();
    this.props.onError();
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
