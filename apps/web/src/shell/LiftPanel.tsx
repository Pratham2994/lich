import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { currentUser } from "../lib/api";
import { ROUTES, signInHref, useRoute, type Floor, type Room, type Route } from "../router";
import { ms } from "../motion/tokens";
import { AccountMenu, ACCOUNT_MENU_ID } from "./AccountMenu";
import { useApp } from "./app-state";
import { useAsync, useReducedMotion } from "./hooks";

// Plain navigation dressed as the buttons of a hospital lift. The display
// shows the floor of the current Room and, on a move, ticks over one floor at
// a time. The layout (92 px down the left, a row along the bottom on a
// phone) is all in shell.css.

const ORDER: readonly Floor[] = ["G", "B1", "B2", "B3", "B4", "B5"];

type Stop = { floor: Floor; label: string; href: string; icon: ReactNode; lit: (route: Route) => boolean };

// Each button shows what it opens, drawn in one line weight. The floor codes
// (G, B1, B5) read as noise on a button; the display above keeps them.
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

const HOME_ICON = (
  <Icon>
    <path d="M4 11.5 12 5l8 6.5" />
    <path d="M6.5 10v9.5h11V10" />
    <path d="M10 19.5v-5h4v5" />
  </Icon>
);

const HOW_ICON = (
  <Icon>
    <path d="M12 6.5C10 5 7 4.6 4 5v13c3-.4 6 0 8 1.5 2-1.5 5-1.9 8-1.5V5c-3-.4-6 0-8 1.5Z" />
    <path d="M12 6.5v13" />
  </Icon>
);

const SCAN_ICON = (
  <Icon>
    <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
    <path d="M4 12h16" />
  </Icon>
);

const REVIVALS_ICON = (
  <Icon>
    <path d="M3 12h4l2-5 4 10 2-5h6" />
  </Icon>
);

function inRoom(room: Room): (route: Route) => boolean {
  return (route) => route.room === room;
}

function isFloor(value: string | null): value is Floor {
  return value !== null && (ORDER as readonly string[]).includes(value);
}

export function LiftPanel() {
  const route = useRoute();
  const { session, floor } = useApp();
  const reduced = useReducedMotion();

  // As in X, only How it works lets its screen move the display: it stands
  // on G but walks through every floor.
  const target: Floor = route.name === "how" && isFloor(floor) ? floor : ROUTES[route.name].floor;
  const [shown, setShown] = useState<Floor>(target);
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  // The interval reads the floor it last showed, not the one of its first render.
  const shownRef = useRef<Floor>(target);

  useEffect(() => {
    const from = ORDER.indexOf(shownRef.current);
    const to = ORDER.indexOf(target);
    const hold = ms("--dur-lift-arrow-hold");
    let arrowOff: number | undefined;
    const clear = () => window.clearTimeout(arrowOff);

    if (reduced) {
      shownRef.current = target;
      setShown(target);
      setDir(null);
      return;
    }
    if (from === to) {
      // A tick cut short by a move back to the floor it had reached still
      // needs its arrow put out.
      arrowOff = window.setTimeout(() => setDir(null), hold);
      return clear;
    }

    const step = to > from ? 1 : -1;
    const steps = Math.abs(to - from);
    const each = Math.min(ms("--dur-lift-step-max"), ms("--dur-lift-tick-total") / steps);
    setDir(step > 0 ? "down" : "up");
    let i = 0;
    const tick = window.setInterval(() => {
      i += 1;
      const next = ORDER[from + step * i];
      if (next !== undefined) {
        shownRef.current = next;
        setShown(next);
      }
      if (i >= steps) {
        window.clearInterval(tick);
        arrowOff = window.setTimeout(() => setDir(null), hold);
      }
    }, each);
    return () => {
      window.clearInterval(tick);
      clear();
    };
  }, [target, reduced]);

  // Buttons top to bottom, as in a real lift. The Room names stay in the edge
  // strip; the buttons use plain words.
  const stops: Stop[] = [
    // The landing page, from every screen.
    { floor: "B1", label: "Home", href: "/", icon: HOME_ICON, lit: (r) => r.name === "landing" },
    { floor: "G", label: "How it works", href: "/how-it-works", icon: HOW_ICON, lit: (r) => r.name === "how" },
    {
      floor: "B1",
      label: "Scan",
      href: session.signedIn ? "/repos" : "/",
      icon: SCAN_ICON,
      lit: (r) => r.name !== "landing" && r.room === "radiology",
    },
    { floor: "B5", label: "Revivals", href: "/afterlife", icon: REVIVALS_ICON, lit: inRoom("archive") },
  ];

  return (
    <nav className="lift" aria-label="Rooms">
      <span className="lift-screw s1" aria-hidden="true" />
      <span className="lift-screw s2" aria-hidden="true" />
      <span className="lift-screw s3" aria-hidden="true" />
      <span className="lift-screw s4" aria-hidden="true" />
      <div className="lift-display" role="status" aria-label={`Floor ${shown}`}>
        <svg className={dir === "up" ? "lift-arrow up on" : "lift-arrow up"} viewBox="0 0 12 8" aria-hidden="true">
          <path d="M6 0 12 8H0z" />
        </svg>
        {/* A new key puts in a new element, which replays the slide-in. */}
        <span key={shown} className="lift-floor">
          {shown}
        </span>
        <svg className={dir === "down" ? "lift-arrow down on" : "lift-arrow down"} viewBox="0 0 12 8" aria-hidden="true">
          <path d="M6 8 12 0H0z" />
        </svg>
      </div>
      <ul className="lift-buttons">
        {stops.map((s) => {
          const lit = s.lit(route);
          return (
            <li key={s.label}>
              <a href={s.href} className={lit ? "lift-btn lit" : "lift-btn"} aria-current={lit ? "page" : undefined}>
                <span className="lb-face" aria-hidden="true">
                  {s.icon}
                </span>
                <span className="lb-label">{s.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
      {session.signedIn ? <AccountButton route={route} /> : <SignInLink />}
    </nav>
  );
}

function SignInLink() {
  return (
    <a href={signInHref()} className="lift-account">
      <span className="la-face" aria-hidden="true">
        <svg viewBox="0 0 20 20">
          <circle cx="10" cy="7" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M3.5 17.5c1-3.6 3.6-5.2 6.5-5.2s5.5 1.6 6.5 5.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </span>
      <span className="lb-label">Sign in</span>
    </a>
  );
}

function AccountButton({ route }: { route: Route }) {
  // The menu remembers the route it was opened on. The router hands out a new
  // Route object for every new address, so any route change closes the menu,
  // and Back or Forward never brings it back open.
  const [openOn, setOpenOn] = useState<Route | null>(null);
  const who = useAsync("user", currentUser);
  const open = openOn === route;
  const button = useRef<HTMLButtonElement | null>(null);
  // Stable, so the menu does not re-run its open effect, and steal focus, on every render.
  const close = useCallback(() => setOpenOn(null), []);

  return (
    <div className="lift-account-wrap">
      <button
        ref={button}
        type="button"
        className={open ? "lift-account open" : "lift-account"}
        aria-expanded={open}
        aria-controls={open ? ACCOUNT_MENU_ID : undefined}
        onClick={() => setOpenOn(open ? null : route)}
      >
        <span className="la-face la-avatar" aria-hidden="true">
          {who.status === "ready" && who.value ? (
            who.value.initials
          ) : (
            // While the read loads or fails there are no initials. The same
            // person mark as the Sign in button keeps the circle from being empty.
            <svg viewBox="0 0 20 20">
              <circle cx="10" cy="7" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M3.5 17.5c1-3.6 3.6-5.2 6.5-5.2s5.5 1.6 6.5 5.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          )}
        </span>
        <span className="lb-label">Account</span>
      </button>
      {open && <AccountMenu button={button} onClose={close} />}
    </div>
  );
}
