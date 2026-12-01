import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, openRevivePull, peek, pullKey, subscribeCache, type PullMode, type RevivePull } from "../lib/api";
import { useApp } from "./app-state";

/**
 * Opens the revive pull request for one package. `pull` is the one already
 * opened in this page load, so a popup opened again shows it. A request that
 * answers after the visitor has left the screen still says so, in a toast with
 * the link, since the pull request is open on GitHub either way.
 */
export function useRevivePull(
  owner: string,
  repo: string,
  pkg: string,
  mode?: PullMode,
): { pull: RevivePull | null; sending: boolean; failure: PullFailure | null; open: () => void } {
  const { toast } = useApp();
  const key = pullKey(owner, repo, pkg, mode);
  const pull = useSyncExternalStore(subscribeCache, () => peek<RevivePull>(key)) ?? null;
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<PullFailure | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const open = () => {
    if (sending || pull) return;
    setSending(true);
    setFailure(null);
    openRevivePull(owner, repo, pkg, mode).then(
      (p) => {
        // On the screen the button turns into the link; a visitor who has left gets a toast.
        if (here.current) setSending(false);
        else toast({ text: `Pull request #${p.number} is open in ${owner}/${repo}.`, action: { label: "Open on GitHub", href: p.url } });
      },
      (e: unknown) => {
        // One next step: sign in again when GitHub no longer knows the visitor, else try once more.
        const lost: PullFailure = {
          text: e instanceof ApiError ? `${e.error} ${e.nextStep}` : "The pull request did not open. Nothing changed.",
          signIn: e instanceof ApiError && e.status === 401,
        };
        // On the screen the failure shows beside its button (a toast would sit behind an open popup).
        if (here.current) {
          setSending(false);
          setFailure(lost);
          return;
        }
        toast({
          text: lost.text,
          tone: "error",
          action: lost.signIn ? { label: "Sign in", href: signInBack() } : { label: "Try again", onClick: open },
        });
      },
    );
  };
  return { pull, sending, failure, open };
}

/** Why a pull request did not open, and whether signing in again is the way on. */
export type PullFailure = { text: string; signIn: boolean };

/** The sign-in page, set to come back to this page. */
export function signInBack(): string {
  return `/sign-in?to=${encodeURIComponent(location.pathname + location.search)}`;
}
