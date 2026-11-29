import { useLayoutEffect, useRef, type RefObject } from "react";
import { sheetFor } from "../../lib/api";
import type { DeadView, PackageSheet, PlanSheet, ScanView } from "../../lib/view";
import type { Route } from "../../router";
import { useFailToast, useScan } from "../../shell/data";
import { NARROW, type Async } from "../../shell/hooks";
import type { Frame } from "../package/scene";

/** The sample package that has a soul and a proof report. */
export const SAMPLE_PKG = "url-regex";

export type Patient = { scan: ScanView; f: DeadView; body: PackageSheet };

/**
 * The repo, the dead package in its scan and the package sheet. It is `null`
 * when any is missing, and a failed read shows one Toast.
 */
export function usePatient(route: Route): Async<Patient | null> {
  const read = useScan(route);
  useFailToast(read);
  if (read.status !== "ready") return read;
  const scan = read.value;
  const f = scan?.dead.find((d) => d.id === route.params.pkg) ?? null;
  const body = scan && f ? sheetFor(scan, f) : null;
  if (!scan || !f || !body) return { status: "ready", value: null };
  return { status: "ready", value: { scan, f, body } };
}

/** The pull request the fix opens, as the package sheet holds it. */
export function planOf(body: PackageSheet): PlanSheet | null {
  return Object.values(body.sheets).find((s): s is PlanSheet => s.kind === "plan") ?? null;
}

// Where the slab sits: in the free space left of the clipboard on a wide
// screen, centred above it on a phone or tablet.
const CENTRE = 0.5;
const FY = 0.42;
const WIDE_MIN_FX = 0.26;
const WIDE_FX_SHIFT = 0.02;
const WIDE_RATIO = 1.2;
const BOARD_FALLBACK = 0.6;

export function useSlabFrame(
  rootRef: RefObject<HTMLElement | null>,
  boardRef: RefObject<HTMLDivElement | null>,
): RefObject<Frame> {
  const fxRef = useRef<Frame>({ fx: 0.36, fy: FY });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const b = boardRef.current?.getBoundingClientRect();
      const left = b ? b.left - r.left : r.width * BOARD_FALLBACK;
      const wide = r.width / Math.max(1, window.innerHeight) > WIDE_RATIO;
      const stacked = window.matchMedia(NARROW).matches;
      fxRef.current = stacked
        ? { fx: CENTRE, fy: CENTRE }
        : { fx: wide ? Math.max(WIDE_MIN_FX, (left * 0.5) / r.width + WIDE_FX_SHIFT) : CENTRE, fy: FY };
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rootRef, boardRef]);
  return fxRef;
}
