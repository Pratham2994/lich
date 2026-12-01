import { useEffect, useRef, useState, type RefObject } from "react";
import { ApiError, currentUser, signOutRemote } from "../lib/api";
import { navigate } from "../router";
import { ExtIcon } from "../ui/icons";
import { useApp } from "./app-state";
import { useAsync } from "./hooks";

// The small paper menu that the lift panel's "Account" button opens. The
// panel owns the open flag, so a route change closes the menu there; this
// file closes it on Esc, on a press outside, and on "Sign out".

export const ACCOUNT_MENU_ID = "account-menu";

type Props = {
  /** The "Account" button: a press on it is not "outside", and Esc returns focus to it. */
  button: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
};

export function AccountMenu({ button, onClose }: Props) {
  const { signOut, toast } = useApp();
  const menu = useRef<HTMLDivElement | null>(null);
  const who = useAsync("user", currentUser);
  const user = who.status === "ready" ? who.value : null;
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    // Opening from the keyboard puts the visitor straight on the first choice.
    menu.current?.querySelector<HTMLElement>("a, button")?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      button.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      // The button toggles the menu itself on click, so a press on it is left alone.
      if (menu.current?.contains(target) || button.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [button, onClose]);

  // The menu stays open, with the button busy, until the server answers.
  const onSignOut = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await signOutRemote();
    } catch (error) {
      // Still signed in: the server did not end the session.
      setLeaving(false);
      onClose();
      toast({
        text: error instanceof ApiError ? error.error : "Could not sign you out.",
        tone: "error",
        action: { label: "Try again", onClick: () => void onSignOut() },
      });
      return;
    }
    onClose();
    signOut();
    // Replace, as X does, so Back from the Landing does not reopen a screen
    // that needs the Session just ended.
    navigate("/", { replace: true });
    toast({ text: "Discharged." });
  };
  return (
    <div className="account-menu" id={ACCOUNT_MENU_ID} ref={menu} role="group" aria-label="Account">
      <div className="am-who">
        <span className="am-avatar" aria-hidden="true">
          {user?.initials ?? ""}
        </span>
        <p>
          <span className="mono-label">Signed in as</span>
          <b>{user?.login ?? ""}</b>
        </p>
      </div>
      <a className="am-item" href="https://github.com/settings/installations" target="_blank" rel="noreferrer">
        Manage repos on GitHub <ExtIcon />
      </a>
      <button type="button" className="am-item" onClick={() => void onSignOut()} disabled={leaving} aria-busy={leaving}>
        {leaving ? "Signing out" : "Sign out"}
      </button>
    </div>
  );
}
