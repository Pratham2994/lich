import { ms } from "../motion/tokens";

// The Film_Engine, with three.js, the Skeleton and the skin, is its own chunk,
// so a screen's words and buttons never wait for it. Only this file and
// useFilm.ts are in the main chunk, and they import the engine's types only.

export type EngineModule = typeof import("./engine");

let loaded: EngineModule | null = null;
let pending: Promise<EngineModule> | null = null;

/** Loads the engine chunk once. A failed load is forgotten, so the next call tries again. */
export function loadEngine(): Promise<EngineModule> {
  pending ??= import("./engine").then(
    (module) => (loaded = module),
    (error: unknown) => {
      pending = null;
      throw error;
    },
  );
  return pending;
}

/** The engine module once it has loaded, else null. */
export function engineModule(): EngineModule | null {
  return loaded;
}

/**
 * Called at app start. Fetches the engine chunk, then builds the engine in
 * idle time while the visitor reads, so the first film on a later screen
 * mounts without a pause in its transition.
 */
export function startEngine(): void {
  loadEngine().then(
    (module) => {
      const build = () => void module.Engine.get();
      if ("requestIdleCallback" in window) {
        requestIdleCallback(build, { timeout: ms("--dur-engine-warm-timeout") });
      } else {
        setTimeout(build, ms("--dur-engine-warm-fallback"));
      }
    },
    // Films stay on their dark base, and the next Film_View tries the load again.
    () => undefined,
  );
}
