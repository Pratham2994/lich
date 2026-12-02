import { useEffect, useRef } from "react";
import { ApiError, scanFor } from "../../lib/api";
import { repoPath } from "../../router";
import { useApp } from "../../shell/app-state";

/**
 * Leaving while the scan request still runs (Back, a link, the lift): the
 * scan goes on out of sight, and a toast says how it went once it answers,
 * with a link to the film. Staying, the screen itself shows the answer.
 */
export function useScanLeft(owner: string, name: string, loading: boolean): void {
  const { toast } = useApp();
  const waiting = useRef(loading);
  useEffect(() => {
    waiting.current = loading;
  }, [loading]);

  useEffect(
    () => () => {
      if (!waiting.current) return;
      const film = repoPath(owner, name);
      if (location.pathname === film || location.pathname === `${film}/scanning`) return;
      const slug = `${owner}/${name}`;
      scanFor(owner, name).then(
        (scan) => {
          if (scan === null) return;
          const n = scan.dead.filter((d) => d.tier !== "fine").length;
          const verdict = scan.facts?.incomplete ? "scan incomplete" : n === 0 ? "clean film" : `${n} ${n === 1 ? "fracture" : "fractures"} found`;
          toast({ text: `${slug}: ${verdict}.`, action: { label: "See the film", href: film } });
        },
        (error: unknown) => {
          const why = error instanceof ApiError ? ` ${error.error}` : "";
          toast({ text: `The scan of ${slug} did not finish.${why}`, action: { label: "See why", href: film } });
        },
      );
    },
    [owner, name, toast],
  );
}
