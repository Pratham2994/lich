import { useRef } from "react";
import { useFilm } from "../../film/useFilm";
import { deadPackages } from "../../lib/api";
import { PencilCircle } from "../../ui/Pencil";

// A close-up of one break, with its letter, beside the report entry. Each
// package is seen from its own side so the break faces the camera, as X
// frames them.

const SPAN: Record<string, number> = { request: 1.5 };
const SPAN_DEFAULT = 1.7;
const TURN: Record<string, number> = { request: -0.1, "left-pad": 0.3 };
const TURN_DEFAULT = -0.42;
const FULL_FRAME = { cx: 0.5, cy: 0.5, h: 1 };
const CIRCLE = { rx: 26, ry: 21, stroke: 3 };

type Props = { id: string; letter: string; dead: readonly string[]; reduced: boolean };

export function ThumbFilm({ id, letter, dead, reduced }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useFilm(
    canvasRef,
    () => ({
      mode: "closeup",
      reduced,
      closeupTarget: id,
      closeupSpan: SPAN[id] ?? SPAN_DEFAULT,
      pose: {
        // Only this repo's dead packages show as broken.
        plain: deadPackages()
          .map((d) => d.id)
          .filter((x) => !dead.includes(x)),
        rotY: TURN[id] ?? TURN_DEFAULT,
      },
      frame: () => FULL_FRAME,
    }),
    [reduced, id],
  );
  return (
    <div className="thumb film" aria-hidden="true">
      <canvas ref={canvasRef} className="film-canvas" />
      <div className="thumb-mark">
        <PencilCircle rx={CIRCLE.rx} ry={CIRCLE.ry} seed={letter.charCodeAt(0)} stroke={CIRCLE.stroke} />
      </div>
      <span className="thumb-letter hand-note">{letter}</span>
      <span className="thumb-edge">Detail · {id}</span>
    </div>
  );
}
