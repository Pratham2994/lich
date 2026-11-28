import { NARROW } from "../shell/hooks";

// Phones, tablets and touch screens get a lighter render budget, so the films
// stay smooth on a small GPU. The width part comes from --bp-narrow, so the
// films switch budget at the same width as the layout.
const LITE_DEVICE = `${NARROW}, (pointer: coarse)`;

const PIXEL_RATIO_MAX = 2;
const PIXEL_RATIO_MAX_LITE = 1.5;
const SHADOW_SIZE = 1024;
const SHADOW_SIZE_LITE = 512;
const SKIN_GRID = 76;
// The phone film is about a third of the desktop one, so a coarser grid looks
// the same there and builds in under half the time.
const SKIN_GRID_LITE = 58;

/** True on a narrow viewport or a coarse pointer. Read when asked, not cached. */
export function isLiteDevice(): boolean {
  return window.matchMedia(LITE_DEVICE).matches;
}

/** Pixel ratio for a film's buffers. */
export function filmPixelRatio(): number {
  const cap = isLiteDevice() ? PIXEL_RATIO_MAX_LITE : PIXEL_RATIO_MAX;
  return Math.min(window.devicePixelRatio || 1, cap);
}

/** Shadow map size for the one shadow-casting light of a lit room. */
export function shadowMapSize(): number {
  return isLiteDevice() ? SHADOW_SIZE_LITE : SHADOW_SIZE;
}

/** Marching-cubes grid for the Landing skin. */
export function skinGridSize(): number {
  return isLiteDevice() ? SKIN_GRID_LITE : SKIN_GRID;
}
