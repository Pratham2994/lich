import type { RefObject } from "react";
import { useStage } from "../../film/room/useStage";
import { Morgue, type MorgueOpts } from "./scene";

// Mounts the morgue on a canvas through the room stage. The stage disposes
// the scene, its textures and its timelines on unmount.
export function useMorgue(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  make: () => MorgueOpts,
  reduced: boolean,
  deps: readonly unknown[],
): Morgue | null {
  return useStage(canvasRef, (stage) => new Morgue(stage, make()), reduced, deps);
}
