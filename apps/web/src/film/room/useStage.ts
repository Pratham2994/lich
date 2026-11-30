import { useEffect, useState, type RefObject } from "react";
import type * as THREE from "three";
import { engineModule, loadEngine, type EngineModule } from "../load";
import { StageView } from "./stage";

/** A lit room as the stage sees it. */
export type Room = {
  start?: () => void;
  update: (t: number, dt: number) => void;
  frame: () => void;
  beforeRender?: (r: THREE.WebGLRenderer) => void;
  dispose: () => void;
};

/**
 * Mounts a lit 3D room on a canvas with the app's one renderer, and disposes
 * the room and the stage on unmount. The engine chunk may still be loading,
 * and the canvas stays empty until it arrives. Returns null until the room
 * exists, and always null when WebGL is missing.
 */
export function useStage<T extends Room>(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  make: (stage: StageView) => T,
  reduced: boolean,
  deps: readonly unknown[],
): T | null {
  const [room, setRoom] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    let mounted: { room: T; stage: StageView } | null = null;
    const mount = (module: EngineModule) => {
      const canvas = canvasRef.current;
      if (!live || !canvas) return;
      const engine = module.Engine.get();
      if (!engine) return;
      const holder: { room: T | null } = { room: null };
      const stage = new StageView(engine, {
        canvas,
        reduced,
        onTick: (t, dt) => holder.room?.update(t, dt),
        onResize: () => holder.room?.frame(),
        onBeforeRender: (r) => holder.room?.beforeRender?.(r),
      });
      const created = make(stage);
      holder.room = created;
      mounted = { room: created, stage };
      setRoom(created);
      // The room draws and its entrance plays once its shaders are ready, so
      // the entrance is never half over by its first frame.
      void stage.prepare().then(() => {
        if (!live) return;
        stage.show();
        created.start?.();
      });
    };
    const ready = engineModule();
    if (ready) mount(ready);
    else loadEngine().then(mount, () => undefined);
    return () => {
      live = false;
      mounted?.room.dispose();
      mounted?.stage.dispose();
      setRoom(null);
    };
    // The caller's deps decide when the room is made again, as with useEffect.
  }, [reduced, ...deps]);
  return room;
}
