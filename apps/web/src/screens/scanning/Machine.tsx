import type { RefObject } from "react";
import type { DeadView } from "../../lib/view";
import { SampleStamp } from "../../shell/SampleStamp";
import { Clips } from "../../ui/Film";
import { PencilCircle } from "../../ui/Pencil";
import { classes } from "../../ui/classes";

// The X-ray machine on the left of the scanning screen: its plate and lamp,
// and the film on its lightbox with a pencil ring ready for each fracture.

// url-regex is the widest break, so X gives it the larger ring.
const RING_WIDE = { rx: 36, ry: 29 };
const RING = { rx: 30, ry: 24 };

type Props = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** Called with each ring's element, so the film can move it onto its bone. */
  markRef: (id: string, el: HTMLDivElement | null) => void;
  patient: string;
  dead: readonly DeadView[];
  /** The dead packages whose bones have shown so far. */
  found: readonly string[];
  /** The lamp is lit while the film is being exposed. */
  lit: boolean;
  /** The right-hand edge print: "Exposing", "Exposure complete" and the like. */
  status: string;
};

export function Machine({ canvasRef, markRef, patient, dead, found, lit, status }: Props) {
  return (
    <section className="machine" aria-label="X-ray machine">
      <div className="machine-top" aria-hidden="true">
        <span className="machine-plate">
          <b>Lich</b> Radiology unit 2
        </span>
        <span className={classes("xray-on", lit && "on")}>X-ray on</span>
      </div>
      <div className="panel machine-panel">
        <Clips />
        <div className="film machine-film">
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          <div className="marks" aria-hidden="true">
            {dead.map((d, i) => {
              const ring = d.id === "url-regex" ? RING_WIDE : RING;
              return (
                <div
                  key={d.id}
                  className={classes("mark smark", found.includes(d.id) && "on")}
                  ref={(el) => markRef(d.id, el)}
                >
                  <PencilCircle rx={ring.rx} ry={ring.ry} seed={i * 5 + 2} />
                </div>
              );
            })}
          </div>
          <span className="edge edge-top" aria-hidden="true">
            <span>Patient {patient}</span>
            <span>{status}</span>
          </span>
          <span className="lead lead-r" aria-hidden="true">
            R
          </span>
          <SampleStamp className="scan-stamp" tilt={-6} />
        </div>
      </div>
    </section>
  );
}
