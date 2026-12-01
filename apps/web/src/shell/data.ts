import { useEffect } from "react";
import { catalogueSkipped, scanFor, scanKey } from "../lib/api";
import type { ScanView } from "../lib/view";
import type { Route } from "../router";
import { useApp } from "./app-state";
import { useAsync, type Async } from "./hooks";

/** The scan of the repo in the route, read through the cache. */
export function useScan(route: Route): Async<ScanView | null> {
  const owner = route.params.owner ?? "";
  const name = route.params.name ?? "";
  return useAsync(scanKey(owner, name), () => scanFor(owner, name));
}

/** Shows one Toast with the error and its next step when a read fails. */
export function useFailToast(state: Async<unknown>): void {
  const { toast } = useApp();
  const failure = state.status === "error" ? state.error : null;
  useEffect(() => {
    if (failure) toast({ text: `${failure.error} ${failure.nextStep}`, tone: "error", action: { label: "Reload", onClick: () => location.reload() } });
  }, [failure, toast]);
}

/** Shows one Toast naming the revivals whose catalogue entry could not be read. */
export function useSkippedToast(enabled: boolean): void {
  const { toast } = useApp();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    catalogueSkipped().then(
      (skipped) => {
        if (current && skipped.length > 0) {
          toast({ text: `Could not read ${skipped.join(", ")} from the afterlife. Reload to try again.` });
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [enabled, toast]);
}
