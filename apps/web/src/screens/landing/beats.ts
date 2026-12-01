import type { Aim, FilmView, Frame } from "../../film/view";

// The Landing's scroll story. One film stays on the lightbox while the copy
// scrolls past it, and the scroll position, as `u`, drives the film: u is k
// when step k of the copy reaches the film, from 0 (the hero) to 5 (the
// afterlife), and 6 when the story has scrolled away. Every value here is a
// pure function of u, so scrolling back plays the story backwards.

export const STEPS = ["hero", "scan", "fixes", "soul", "proof", "rise"] as const;
export type Step = (typeof STEPS)[number];
/** u when the last step has scrolled past and the film leaves the screen. */
export const U_END = STEPS.length;

/** The three fractures on the example film, and the one the story follows into the afterlife. */
export const CHEST = ["url-regex", "left-pad", "request"];
export const FOLLOWED = "url-regex";

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** 0 before `a`, 1 after `b`, a straight line between. */
export const ramp = (a: number, b: number, u: number) => clamp01((u - a) / (b - a));
/** The same, eased in and out. */
export const ease = (a: number, b: number, u: number) => {
  const t = ramp(a, b, u);
  return t * t * (3 - 2 * t);
};
/** How much of step `k` is on: 1 at k, fading out over `reach` either side. */
export const near = (k: number, u: number, reach = 0.6) => clamp01(1 - Math.abs(u - k) / reach);

// ---------- the beats, in u ----------

/** The scan line crosses the body while step 1 scrolls in. */
const SCAN_FROM = 0.08;
const SCAN_TO = 0.92;
/** The scan line ends this far below the film, so its wake runs out past the feet. */
const SCAN_PAST = 0.42;
const SCAN_BEAM = 0.4;
/** Bones dim under the skin at rest, so the lens has something to show; they come through fully for the close-ups. */
export const REST_UNDER_SKIN = 0.2;
const CLEAR_FROM = 0.55;
const CLEAR_TO = 1.25;
/** The camera moves in on the chest, then on url-regex. */
const CHEST_FROM = 1.15;
const CHEST_TO = 1.9;
const FOLLOW_FROM = 2.15;
const FOLLOW_TO = 2.9;
/** The ghost of the fixed copy slides into line, then fades, leaving the set bone. */
const GHOST_ON = 3.2;
const GHOST_FROM_U = 3.3;
const GHOST_TO_U = 3.9;
const GHOST_OUT = 4.0;
const HEALED_AT = 3.95;
const GHOST_OFF = 4.05;
/** The fixed film starts this far off the old one, in UV, as on the proof page. */
const GHOST_SHIFT = { x: 0.075, y: -0.02 };
/** The camera pulls back, then the healed Skeleton rises out of the top of the film. */
const BACK_FROM = 4.1;
const BACK_TO = 4.7;
const RISE_FROM = 4.55;
/** Scene units the healed body lifts as step 5 arrives, then sinks by the end, enough to clear the film. */
const LIFT = 0.9;
const RISE = 9.5;
const GLOW_FROM = 4.8;
const GLOW = 0.4;
/** The recorded and the matching call counts run up over these spans. */
const RECORD_FROM = 2.35;
const RECORD_TO = 3.0;
const MATCH_FROM = GHOST_FROM_U;
const MATCH_TO = GHOST_TO_U;

/** The hero's resting turn, and the near-front turn of the chest close-up, in radians. */
export const HERO_ROT_Y = -0.1;
const CLOSE_ROT_Y = -0.06;

/** Close-up spans, in scene units: the three ribs, then the one break. */
const SPAN_CHEST = 7.2;
const SPAN_FOLLOWED = 2.4;

// ---------- the rooms the film passes through ----------

type Rgb = readonly [number, number, number];
type Room = { tint: Rgb; base: Rgb };

// Film colours as 0 to 1 channels: the light on the bone and the film base.
// Radiology is --bone on --film (#0c141a); the séance is candle light; the
// darkroom is the proof page's safelight; the afterlife is a brighter, paler film.
const RADIOLOGY: Room = { tint: [1, 1, 1], base: [0.047, 0.078, 0.102] };
const SEANCE: Room = { tint: [1, 0.74, 0.44], base: [0.04, 0.026, 0.016] };
const DARKROOM: Room = { tint: [1, 0.46, 0.4], base: [0.055, 0.018, 0.016] };
const AFTERLIFE: Room = { tint: [1, 1, 1], base: [0.1, 0.122, 0.134] };

/** [u, room]: the film holds each room between its keys and blends across the gaps. */
const ROOM_KEYS: readonly (readonly [number, Room])[] = [
  [2.3, RADIOLOGY],
  [2.8, SEANCE],
  [3.15, SEANCE],
  [3.5, DARKROOM],
  [4.2, DARKROOM],
  [4.85, AFTERLIFE],
];

function roomAt(u: number, out: { tint: number[]; base: number[] }): void {
  let from = ROOM_KEYS[0]!;
  let to = from;
  for (const key of ROOM_KEYS) {
    if (key[0] <= u) from = key;
    if (key[0] >= u) {
      to = key;
      break;
    }
    to = key;
  }
  const t = to[0] === from[0] ? 0 : ease(from[0], to[0], u);
  for (let i = 0; i < 3; i++) {
    out.tint[i] = from[1].tint[i]! + (to[1].tint[i]! - from[1].tint[i]!) * t;
    out.base[i] = from[1].base[i]! + (to[1].base[i]! - from[1].base[i]!) * t;
  }
}

/** What the copy and the overlays read from the same u. */
export type Beat = {
  /** Share of the canvas, from the top, the scan line has passed; -1 before the scan */
  scanned: number;
  /** Share of the whole film the lens has opened to, 0 at rest and 1 for the close-ups */
  open: number;
  /** Ring scale on the pencil circles as the camera closes in */
  ring: number;
  recorded: number;
  matched: number;
  healed: boolean;
  /** Opacity of the hero's notes, the fix words, the set mark and the soul's calls */
  notes: number;
  kinds: number;
  set: number;
  soul: number;
  /** Opacity of the marks other than the followed one, and of every mark as the body rises */
  others: number;
  marks: number;
  /** Base colour of the film, for the shade behind the copy */
  base: Rgb;
};

const room = { tint: [1, 1, 1], base: [0, 0, 0] };

/**
 * Sets the film for a point of the story. `frame` is where the close-ups sit,
 * from the canvas size. The hero's own opening, lens and skull run on top of
 * this while u is near 0.
 */
export function applyStory(view: FilmView, u: number, frames: { chest: Frame; follow: Frame }, total: number): Beat {
  const st = view.state;
  const pose = view.pose;

  // The scan: the line and its beam see through the skin, top down.
  const scanning = u > SCAN_FROM && u < SCAN_TO + 0.2;
  if (u > SCAN_FROM) st.scanAuto = false;
  let scanned = -1;
  if (!st.scanAuto) {
    const t = ramp(SCAN_FROM, SCAN_TO, u);
    st.scan = 1 - t * (1 + SCAN_PAST);
    st.scanOn = scanning ? 1 : 0;
    st.beam = 1;
    st.beamLength = SCAN_BEAM;
    if (u > SCAN_FROM) scanned = u >= SCAN_TO ? 1 : 1 - st.scan;
  }

  const clear = ease(CLEAR_FROM, CLEAR_TO, u);
  if (clear > 0) st.boneUnderSkin = REST_UNDER_SKIN + (1 - REST_UNDER_SKIN) * clear;

  // The camera.
  const chest = ease(CHEST_FROM, CHEST_TO, u);
  const follow = ease(FOLLOW_FROM, FOLLOW_TO, u);
  const back = ease(BACK_FROM, BACK_TO, u);
  const out = ease(STEPS.length - 1, U_END, u);
  const frame: Frame = {
    cx: frames.chest.cx + (frames.follow.cx - frames.chest.cx) * follow,
    cy: frames.chest.cy + (frames.follow.cy - frames.chest.cy) * follow,
    h: frames.chest.h + (frames.follow.h - frames.chest.h) * follow,
  };
  const aim: Aim = st.aim ?? { amount: 0, target: CHEST, span: SPAN_CHEST, frame, rise: 0 };
  aim.target = CHEST;
  aim.to = [FOLLOWED];
  aim.mix = follow;
  aim.amount = chest * (1 - back);
  aim.span = SPAN_CHEST + (SPAN_FOLLOWED - SPAN_CHEST) * follow;
  aim.frame = frame;
  aim.rise = LIFT * ease(RISE_FROM, STEPS.length - 1, u) + RISE * out * out;
  st.aim = aim;
  // While the camera is close, the turn would swing the break out of frame.
  if (u > CHEST_FROM) {
    st.turn = false;
    pose.rotY = HERO_ROT_Y + (CLOSE_ROT_Y - HERO_ROT_Y) * chest;
  }
  // The arm hangs over the followed rib; it steps out of the way for the close-up.
  pose.hideArms = follow > 0.5 && back < 0.5;

  // The proof: the fixed copy as a ghost, sliding into line.
  const ghostShown = u > GHOST_ON && u < GHOST_OFF;
  st.secondOn = ghostShown;
  const slide = 1 - ease(GHOST_FROM_U, GHOST_TO_U, u);
  st.ghost.x = GHOST_SHIFT.x * slide;
  st.ghost.y = GHOST_SHIFT.y * slide;
  st.ghostMix = 1 - ease(GHOST_TO_U, GHOST_OUT, u);
  // The ghost fades in before it slides, and the break closes as the two exposures merge.
  st.ghostIn = ease(GHOST_ON, GHOST_FROM_U + 0.15, u);
  const healed = u >= HEALED_AT;
  pose.heal[FOLLOWED] = ease(GHOST_TO_U - 0.1, HEALED_AT, u);

  // The rooms, and the afterlife's glow.
  roomAt(u, room);
  st.tint.setRGB(room.tint[0]!, room.tint[1]!, room.tint[2]!);
  st.base.setRGB(room.base[0]!, room.base[1]!, room.base[2]!);
  if (u > SCAN_FROM) st.expose = 1 + GLOW * ease(GLOW_FROM, U_END, u);

  return {
    scanned,
    open: clear,
    ring: 1 + 0.3 * chest * (1 - back),
    recorded: Math.round(total * ramp(RECORD_FROM, RECORD_TO, u)),
    matched: Math.round(total * ramp(MATCH_FROM, MATCH_TO, u)),
    healed,
    notes: 1 - ramp(1.3, 1.6, u),
    kinds: ramp(1.55, 1.85, u) * (1 - ramp(2.2, 2.5, u)),
    set: ramp(HEALED_AT, GHOST_OFF, u),
    soul: ramp(2.4, 2.7, u) * (1 - ramp(3.2, 3.45, u)),
    others: 1 - ease(FOLLOW_FROM, 2.5, u),
    marks: 1 - ramp(BACK_FROM, 4.4, u),
    base: [room.base[0]!, room.base[1]!, room.base[2]!],
  };
}

/** Under reduced motion the film cuts between one still per step instead of moving. */
export const STILL_AT: Record<Step, number> = {
  hero: 0,
  scan: 1,
  fixes: 2,
  soul: 3,
  proof: 4.05,
  rise: 4.75,
};

/**
 * u from where each step's top sits against the film: `tops[k]` is step k's
 * top, minus the line it is measured against, and the last entry is where the
 * story's foot meets the film's foot. u is k where tops[k] crosses 0.
 */
export function uFrom(tops: readonly number[]): number {
  if (!tops.length || tops[0]! >= 0) return 0;
  for (let k = 0; k < tops.length - 1; k++) {
    const a = tops[k]!;
    const b = tops[k + 1]!;
    if (a <= 0 && b > 0) return k + -a / (b - a);
  }
  return tops.length - 1;
}
