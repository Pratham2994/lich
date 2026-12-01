import type { CSSProperties } from "react";
import { CloseIcon } from "../ui/icons";
import { useApp, type Toast } from "./app-state";

// Toasts are notes from the guide, in red pencil on strips of film tape. The
// Guide writes them in its own note slot, so a Toast never lands on the
// screen's content: the newest tape sits where the note was and the older
// ones peek out behind it, fanning out on hover or focus (shell.css).

// Tapes behind the newest lean one way and then the other, so each edge
// shows. Degrees, read by the .toast rule as --tilt.
const TILT_EVEN = -2.5;
const TILT_ODD = 1.4;

function tapeStyle(depth: number): CSSProperties {
  return {
    ["--tilt" as string]: `${depth % 2 ? TILT_ODD : TILT_EVEN}deg`,
    ["--depth" as string]: depth,
  };
}

function ToastAction({ toast, dismiss }: { toast: Toast; dismiss: (id: number) => void }) {
  const action = toast.action;
  if (action === undefined) return null;
  if (action.href !== undefined) {
    // An outside link ("Open on GitHub") opens in a new tab; a link into the
    // app is left to the router's own click handling.
    const outside = /^https?:/.test(action.href);
    return (
      <a
        className="toast-act"
        href={action.href}
        target={outside ? "_blank" : undefined}
        rel="noreferrer"
        onClick={() => dismiss(toast.id)}
      >
        {action.label}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="toast-act"
      onClick={() => {
        action.onClick?.();
        dismiss(toast.id);
      }}
    >
      {action.label}
    </button>
  );
}

/** The stack of tapes, oldest first, so the newest is drawn on top. */
export function ToastTapes() {
  const { toasts, dismiss } = useApp();
  const newest = toasts.length - 1;
  return (
    <ol className="toasts" aria-label="Notifications">
      {toasts.map((t, i) => (
        <li key={t.id} className={t.tone === "error" ? "toast is-error" : "toast"} style={tapeStyle(newest - i)}>
          <p className="toast-text">{t.text}</p>
          <ToastAction toast={t} dismiss={dismiss} />
          <button type="button" className="toast-x" onClick={() => dismiss(t.id)} aria-label={`Dismiss: ${t.text}`}>
            <CloseIcon />
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * Always in the page, even with no Toasts, so a screen reader hears each
 * Toast as it is added. The action label is read with the text, so a
 * listener knows the Toast offers something to do.
 */
export function ToastLive() {
  const { toasts } = useApp();
  return (
    <ol className="sr-only" aria-live="polite" aria-relevant="additions text">
      {toasts.map((t) => (
        <li key={t.id}>
          {t.text}
          {t.action ? ` ${t.action.label}.` : ""}
        </li>
      ))}
    </ol>
  );
}
