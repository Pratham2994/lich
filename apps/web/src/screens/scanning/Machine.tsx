import type { RefObject } from "react";
import type { Frame } from "../../film/view";
import { deadPackages } from "../../lib/api";
import type { DeadView } from "../../lib/view";
import { SampleStamp } from "../../shell/SampleStamp";
import { Clips } from "../../ui/Film";
import { PencilCircle } from "../../ui/Pencil";
import { classes } from "../../ui/classes";

// The X-ray machine on the left of the scanning screen: its plate and lamp,
// and the film on its lightbox with a pencil ring ready for each fracture.

// X's framing: a tall film gives the Skeleton a little more width.
const TALL = 0.9;
const FRAME_TALL: Frame = { cx: 0.5, cy: 0.52, h: 0.86, wMax: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.5, cy: 0.52, h: 0.88, wMax: 0.86 };

/** Where the Skeleton sits on the machine's film, for a scan and a failed scan alike. */
export function machineFrame(w: number, h: number): Frame {
  return w / h < TALL ? FRAME_TALL : FRAME_WIDE;
}

/** The machine's film turns the Skeleton a little, as X has it. */
export const MACHINE_TURN = -0.08;

/** Only the repo's own dead packages show as broken. */
export function plainFor(dead: readonly string[]): true | string[] {
  if (dead.length === 0) return true;
  return deadPackages()
    .map((d) => d.id)
    .filter((id) => !dead.includes(id));
}

// The rings are the result film's own sizes, so the lightbox continues this
// picture: url-regex is the widest break, and a crowded film gets small rings.
const RING_WIDE = { rx: 40, ry: 32 };
const RING = { rx: 32, ry: 26 };
const RING_SMALL = { rx: 22, ry: 18 };
const MANY_FINDINGS = 8;

type Props = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** Called with each ring's element, so the film can move it onto its bone. */
  markRef: (id: string, el: HTMLDivElement | null) => void;
  patient: string;
  /** True for the Sample_Patient, which carries the Sample_Stamp. */
  sample: boolean;
  dead: readonly DeadView[];
  /** The dead packages whose bones have shown so far. */
  found: readonly string[];
  /** The lamp is lit while the film is being exposed. */
  lit: boolean;
  /** The right-hand edge print: "Exposing", "Exposure complete" and the like. */
  status: string;
  /** The X-ray tube head over the film, which passes once per source as it answers. */
  tubeRef?: RefObject<HTMLDivElement | null>;
};

export function Machine({ canvasRef, markRef, patient, sample, dead, found, lit, status, tubeRef }: Props) {
  // A fine package is not a fracture, so it gets no ring, as on the result film.
  const marked = dead.filter((d) => d.tier !== "fine");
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
            {marked.map((d, i) => {
              const ring = marked.length > MANY_FINDINGS ? RING_SMALL : d.id === "url-regex" ? RING_WIDE : RING;
              return (
                <div
                  key={d.id}
                  className={classes("mark smark", `smark-${d.tier}`, found.includes(d.id) && "on")}
                  ref={(el) => markRef(d.id, el)}
                >
                  <PencilCircle rx={ring.rx} ry={ring.ry} seed={i * 5 + 2} />
                </div>
              );
            })}
          </div>
          {tubeRef && (
            <div className="tube-track" aria-hidden="true">
              <div className="tube" ref={tubeRef}>
                <span className="tube-head" />
                <span className="tube-beam" />
              </div>
            </div>
          )}
          <span className="edge edge-top" aria-hidden="true">
            <span>Patient {patient}</span>
            <span>{status}</span>
          </span>
          <span className="lead lead-r" aria-hidden="true">
            R
          </span>
          {sample && <SampleStamp className="scan-stamp" tilt={-6} />}
        </div>
      </div>
    </section>
  );
}
