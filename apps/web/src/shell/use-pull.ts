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
): { pull: RevivePull | null; sending: boolean; open: () => void } {
  const { toast } = useApp();
  const key = pullKey(owner, repo, pkg, mode);
  const pull = useSyncExternalStore(subscribeCache, () => peek<RevivePull>(key)) ?? null;
  const [sending, setSending] = useState(false);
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
    openRevivePull(owner, repo, pkg, mode).then(
      (p) => {
        if (here.current) setSending(false);
        else toast({ text: `Pull request #${p.number} is open in ${owner}/${repo}.`, action: { label: "Open on GitHub", href: p.url } });
      },
      (e: unknown) => {
        if (here.current) setSending(false);
        toast({ text: e instanceof ApiError ? `${e.error} ${e.nextStep}` : "That did not work. Nothing changed. Try again." });
      },
    );
  };
  return { pull, sending, open };
}
