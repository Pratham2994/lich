import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { currentUser, refreshUser, today } from "../../lib/api";
import { ms } from "../../motion/tokens";
import { navigate } from "../../router";
import { useApp, useGuide } from "../../shell/app-state";
import { useAsync, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { playCallback } from "./timeline";

// GitHub sends the visitor back here. In this sample GitHub is skipped, so the
// screen signs the Session in, prints a wristband and moves on by itself.

// X's barcode: 34 bars whose widths repeat this pattern of length tokens.
const BAR_COUNT = 34;
const BAR_WIDTHS = ["--space-1", "--space-2", "--space-1", "--space-3", "--space-1", "--space-1", "--space-2", "--space-1", "--space-3", "--space-2"];
const BARS = Array.from({ length: BAR_COUNT }, (_, i) => BAR_WIDTHS[i % BAR_WIDTHS.length] ?? "--space-1");

export function Callback({ route }: ScreenProps) {
  const reduced = useReducedMotion();
  const { session, signIn } = useApp();
  const root = useRef<HTMLElement>(null);
  const heading = useScreenHeading();
  useGuide("Printing your wristband.", "loading");
  const who = useAsync("user", currentUser);
  const user = who.status === "ready" ? who.value : null;
  // The page the visitor signed in from, as the server's callback does: only a plain path on this site.
  const asked = route.query.get("to");
  const back = asked && /^\/(?!\/|api\/|sign-in|auth\/)[^\\]*$/.test(asked) ? asked : null;
  const next = back ?? (session.installed ? "/repos" : "/install");

  // Read once, on arrival: where the visitor goes is settled by the Session
  // they came with, and a later change must not restart the wait.
  const arrival = useRef({ next, reduced });
  useEffect(() => {
    const { next: to, reduced: still } = arrival.current;
    const wait = ms(still ? "--dur-callback-move-on-reduced" : "--dur-callback-move-on");
    let timer = 0;
    let current = true;
    // Opened by hand, or by Back after a sign-out, this address proves nothing:
    // only the server's answer marks the visitor signed in. A failed check is
    // not a yes, so it sends the visitor to sign in again.
    void refreshUser()
      .catch(() => null)
      .then((user) => {
        if (!current) return;
        if (user === null) {
          if (location.pathname === route.path) navigate("/sign-in", { replace: true });
          return;
        }
        signIn();
        timer = window.setTimeout(() => {
          // A page that is leaving stays mounted for its transition. If the
          // visitor has gone Back or followed the link, the entry is no longer
          // this one, and replacing it would pull them somewhere they did not ask.
          if (location.pathname !== route.path) return;
          navigate(to, { replace: true });
        }, wait);
      });
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [signIn, route.path]);

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playCallback(root.current);
    return () => ctx.revert();
  }, [reduced]);

  return (
    <main className="cb" id="main" tabIndex={-1} ref={root}>
      <div className="cb-inner">
        <h1 className="display-3" tabIndex={-1} ref={heading}>
          Signing you in.
        </h1>
        <p className="cb-sub">GitHub sent you back. Your wristband is printing.</p>
        <div className="printer" aria-hidden="true">
          <div className="printer-body">
            <span className="cb-led" />
            <span className="mono-label">Wristband printer · Desk 1</span>
          </div>
          <div className="printer-slot">
            <div className="band">
              <div className="band-holes">
                <i />
                <i />
                <i />
                <i />
              </div>
              <div className="band-print">
                <span className="bp-room">Lich · Visitor · Ward B1</span>
                <span className="bp-name">{user?.login ?? ""}</span>
                <span className="bp-meta">
                  {user?.name ?? ""} · admitted {today()}
                </span>
                <span className="bp-code">
                  {BARS.map((width, i) => (
                    <i key={i} style={{ "--bar": `var(${width})` } as CSSProperties} />
                  ))}
                </span>
              </div>
              <span className="band-snap" />
            </div>
          </div>
        </div>
        <p className="cb-next">
          Next: <a href={next}>{back ? "the page you came from" : session.installed ? "your repos" : "choose what Lich may do"}</a>
        </p>
      </div>
    </main>
  );
}
