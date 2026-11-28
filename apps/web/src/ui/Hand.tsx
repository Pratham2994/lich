import { classes } from "./classes";

// The radiologist's hand as it shows on film: bones only, the index finger
// pointing up. Each bone is a bright cortex with a darker marrow line, so
// where bones overlap they read denser, as on a radiograph. The drawing is
// 120 by 240.

// A bone from (x1, y1) to (x2, y2), drawn w wide.
type Bone = readonly [x1: number, y1: number, x2: number, y2: number, w: number];
type Carpal = readonly [cx: number, cy: number, r: number];

const FOREARM: Bone[] = [
  [50, 236, 54, 196, 13],
  [76, 238, 74, 198, 11],
];

const THUMB: Bone[] = [
  [42, 178, 26, 150, 9],
  [26, 150, 16, 130, 7.5],
  [16, 130, 11, 114, 6.5],
];

const METACARPALS: Bone[] = [
  [54, 176, 50, 122, 8.5],
  [62, 176, 64, 124, 8.5],
  [70, 178, 77, 128, 8],
  [77, 182, 88, 136, 7.5],
];

const INDEX_FINGER: Bone[] = [
  [50, 122, 48, 88, 7.5],
  [48, 88, 47, 64, 6.5],
  [47, 64, 46, 47, 5.5],
];

// The other three fingers curl towards the film, so they come out short.
const CURLED_FINGERS: Bone[] = [
  [64, 124, 67, 108, 7.5],
  [67, 108, 63, 116, 6.5],
  [77, 128, 80, 113, 7],
  [80, 113, 75, 120, 6],
  [88, 136, 91, 124, 6.5],
  [91, 124, 86, 129, 5.5],
];

const HAND: Bone[] = [...FOREARM, ...THUMB, ...METACARPALS, ...INDEX_FINGER, ...CURLED_FINGERS];

const CARPALS: Carpal[] = [
  [52, 188, 7],
  [62, 186, 7],
  [72, 188, 6.5],
  [80, 192, 6],
  [56, 198, 6.5],
  [68, 198, 7],
  [46, 190, 5.5],
];

// With "reach" the forearm runs on below the drawing, so the hand can come
// up from the screen's edge with the wrist in view.
const REACH: Bone[] = [
  [54, 196, 60, 360, 13],
  [74, 198, 84, 360, 11],
];

const MARROW_SHARE = 0.42;
const JOINT_SHARE = 0.62;

// The red china marker, held between thumb and index finger, with its paper
// wrap marked every 18 units along the shaft.
const MARKER_TOP = { x: 38, y: 26 };
const MARKER_FOOT = { x: 10, y: 158 };
const WRAPS = [44, 62, 80, 98, 116, 134];

function ChinaMarker() {
  const run = MARKER_FOOT.y - MARKER_TOP.y;
  const lean = MARKER_TOP.x - MARKER_FOOT.x;
  return (
    <g className="h-pencil">
      <line x1={MARKER_TOP.x} y1={MARKER_TOP.y} x2={MARKER_FOOT.x} y2={MARKER_FOOT.y} className="hp-body" />
      {WRAPS.map((y) => {
        const x = MARKER_TOP.x - ((y - MARKER_TOP.y) / run) * lean;
        return <line key={y} x1={x - 4} y1={y + 3} x2={x + 4} y2={y - 3} className="hp-wrap" />;
      })}
      <path d="M35.2 27.5 L39.6 13 L42.6 28.6 Z" className="hp-tip" />
    </g>
  );
}

type HandProps = { className?: string; pencil?: boolean; reach?: boolean };

export function Hand({ className, pencil = false, reach = false }: HandProps) {
  const bones = reach ? [...REACH, ...HAND] : HAND;
  return (
    <svg className={classes("hand", className)} viewBox="0 0 120 240" aria-hidden="true">
      {pencil && <ChinaMarker />}
      <g className="hand-bones">
        {CARPALS.map(([cx, cy, r], i) => (
          <circle key={`c${i}`} cx={cx} cy={cy} r={r} className="h-cortex" />
        ))}
        {bones.map(([x1, y1, x2, y2, w], i) => (
          <line key={`b${i}`} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={w} className="h-cortex" />
        ))}
        {bones.map(([x1, y1, x2, y2, w], i) => (
          <line key={`m${i}`} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={w * MARROW_SHARE} className="h-marrow" />
        ))}
        {/* A joint at the far end of each bone of the hand itself. */}
        {HAND.map(([, , x2, y2, w], i) => (
          <circle key={`j${i}`} cx={x2} cy={y2} r={w * JOINT_SHARE} className="h-joint" />
        ))}
        {/* A wedding band shows as solid metal. */}
        <rect x="71" y="116" width="15" height="5" rx="2" className="h-metal" transform="rotate(-12 78 118)" />
      </g>
    </svg>
  );
}
