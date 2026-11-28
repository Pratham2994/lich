import { useEffect, useState, type DependencyList, type RefObject } from "react";
import { engineModule, loadEngine, type EngineModule } from "./load";
import type { FilmOptions, FilmView } from "./view";

/**
 * Mounts a Film_View on a canvas after the screen mounts, and disposes it on
 * unmount or when `deps` change. The first time, the engine chunk may still be
 * loading, and the film shows its dark base until it arrives. Returns null
 * until the view exists, and always null when WebGL is missing.
 */
export function useFilm(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  make: () => FilmOptions,
  deps: DependencyList,
): FilmView | null {
  const [view, setView] = useState<FilmView | null>(null);
  useEffect(() => {
    let live = true;
    let mounted: FilmView | null = null;
    const mount = (module: EngineModule) => {
      const canvas = canvasRef.current;
      if (!live || !canvas) return;
      const engine = module.Engine.get();
      if (!engine) return;
      mounted = engine.view(canvas, make());
      setView(mounted);
    };
    const ready = engineModule();
    if (ready) mount(ready);
    // A failed load leaves the dark base; the next mount tries again.
    else loadEngine().then(mount, () => undefined);
    return () => {
      live = false;
      mounted?.dispose();
      setView(null);
    };
    // The caller's deps decide when the view is made again, as with useEffect,
    // so `make` and the ref are read fresh on each mount.
  }, deps);
  return view;
}
