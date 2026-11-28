import type { ReactNode } from "react";
import { classes } from "./classes";

// A small healed film for a revival: one bone, set with metal, drawn on a
// 120 by 130 box. Each variant is a different bone, so a row of them never
// repeats. The bone is drawn twice, the second time as its marrow, the way
// a bone shows on a radiograph.

const BONES: readonly (() => ReactNode)[] = [
  // A rib with a plate.
  () => (
    <>
      <path d="M8 76 C 30 40, 70 26, 112 40" className="tf-bone" />
      <rect x="46" y="27" width="34" height="7" rx="2" transform="rotate(-14 63 30)" className="tf-metal" />
      <circle cx="51" cy="33" r="1.8" className="tf-screw" />
      <circle cx="74" cy="27" r="1.8" className="tf-screw" />
    </>
  ),
  // A long bone with screws.
  () => (
    <>
      <path d="M30 10 L 88 118" className="tf-bone tf-thick" />
      <circle cx="30" cy="10" r="10" className="tf-head" />
      <circle cx="88" cy="118" r="9" className="tf-head" />
      <path d="M44 48 l18 -10 M52 62 l18 -10 M60 76 l18 -10" className="tf-metal-line" />
    </>
  ),
  // Three vertebrae with two rods.
  () => (
    <>
      <rect x="40" y="18" width="40" height="26" rx="5" className="tf-head" />
      <rect x="40" y="52" width="40" height="26" rx="5" className="tf-head" />
      <rect x="40" y="86" width="40" height="26" rx="5" className="tf-head" />
      <path d="M35 24 L 35 106 M85 24 L 85 106" className="tf-metal-line tf-rod" />
    </>
  ),
  // Finger bones with a pin.
  () => (
    <>
      <path d="M60 116 L 58 82 M58 76 L 56 50 M56 44 L 55 22" className="tf-bone tf-mid" />
      <circle cx="58" cy="79" r="5" className="tf-head" />
      <circle cx="56" cy="47" r="4.5" className="tf-head" />
      <path d="M59 14 L 57 108" className="tf-metal-line tf-pin" />
    </>
  ),
  // A collarbone with a plate.
  () => (
    <>
      <path d="M10 56 C 40 40, 80 44, 112 30" className="tf-bone tf-mid" />
      <rect x="44" y="38" width="38" height="7" rx="2" transform="rotate(-8 63 41)" className="tf-metal" />
    </>
  ),
  // A jaw with wire.
  () => (
    <>
      <path d="M16 30 C 18 84, 40 104, 60 106 C 80 104, 102 84, 104 30" className="tf-bone tf-mid" />
      <path d="M44 100 C 52 96, 68 96, 76 100" className="tf-metal-line" />
    </>
  ),
];

// "dim" greys the film out, for a revival that is no longer alive.
export function TinyFilm({ variant, dim = false }: { variant: number; dim?: boolean }) {
  const bone = BONES[((variant % BONES.length) + BONES.length) % BONES.length] ?? BONES[0];
  return (
    <svg className={classes("tiny-film", dim && "is-dim")} viewBox="0 0 120 130" aria-hidden="true">
      <rect x="0" y="0" width="120" height="130" rx="4" className="tf-base" />
      <g>{bone?.()}</g>
      <g className="tf-marrow">{bone?.()}</g>
      <text x="8" y="124" className="tf-edge">
        LICH · HEALED
      </text>
    </svg>
  );
}
