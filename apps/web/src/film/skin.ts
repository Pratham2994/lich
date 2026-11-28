import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { skeletonTree } from "../lib/api";
import type { SkeletonTree } from "../lib/view";
import { skinGridSize } from "./device";
import { boneMaterial, type BoneMaterial } from "./shaders";
import { bodyLayout } from "./skeleton";

// The soft tissue the Landing film shows until the lens or the scan beam sees
// through it. It is one closed surface, a smooth union of tapered limbs
// polygonised once with marching cubes, so no seam shows where one limb meets
// the next. Faint everywhere, and bright at the outline where it is edge-on.

type Limb = {
  a: THREE.Vector3;
  b: THREE.Vector3;
  /** Radius at a and at b */
  ra: number;
  rb: number;
  /** How far this limb blends into its neighbours */
  blend: number;
  /** Space squashed front to back and side to side, to flatten a limb */
  zScale: number;
  xScale: number;
};

// The marching-cubes field: inside a limb the value passes ISOLATION, and it
// falls to 0 by FIELD_REACH outside it, so the outer layer of the grid stays
// empty and the surface always closes.
const ISOLATION = 80;
const FIELD_SLOPE = 120;
const FIELD_REACH = 0.67;
// A box a little past FIELD_REACH round each limb, outside which it adds nothing.
const LIMB_MARGIN = 0.7;
const MAX_POLYGONS = 90000;
const SKIN_DENSITY = 0.13;
const SKIN_RIM = 2.3;

const v3 = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

function limbsFor(tree: SkeletonTree): Limb[] {
  const { chestTop, neckTop, skullY, pelvisY } = bodyLayout(tree);
  const limbs: Limb[] = [];
  const add = (a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, blend = 0.35, zScale = 1, xScale = 1) =>
    limbs.push({ a, b, ra, rb, blend, zScale, xScale });

  // Head, jaw and neck.
  add(v3(0, skullY + 0.02, 0.1), v3(0, skullY + 0.22, 0.05), 0.98, 0.96, 0.3, 1.12);
  add(v3(0, skullY - 0.55, 0.3), v3(0, skullY - 0.75, 0.38), 0.66, 0.5, 0.5, 1.1);
  add(v3(0, neckTop - 0.4, 0.0), v3(0, skullY - 1.0, 0.0), 0.46, 0.4, 0.3, 1.0);
  // Trunk: chest, waist and hips, flattened front to back.
  add(v3(0, chestTop - 0.85, 0.15), v3(0, -0.5, 0.15), 2.28, 2.12, 0.9, 0.5);
  add(v3(0, -0.5, 0.15), v3(0, -2.1, 0.15), 2.12, 1.72, 0.9, 0.5);
  add(v3(0, -2.1, 0.15), v3(0, pelvisY + 0.2, 0.15), 1.72, 1.98, 0.9, 0.5);
  for (const side of [-1, 1]) {
    // Slope of the neck to the shoulder, shoulder, upper arm, forearm, hand.
    add(v3(side * 0.5, neckTop - 0.3, -0.1), v3(side * 2.05, chestTop + 0.25, 0), 0.34, 0.4, 0.4, 0.9);
    add(v3(side * 1.6, chestTop - 0.05, 0.05), v3(side * 2.32, chestTop - 0.05, 0.05), 0.75, 0.62, 0.5, 0.85);
    add(v3(side * 2.42, chestTop - 0.35, 0.05), v3(side * 2.8, -0.6, 0.15), 0.5, 0.36, 0.3);
    add(v3(side * 2.8, -0.6, 0.15), v3(side * 2.98, -3.5, 0.45), 0.38, 0.24, 0.2);
    add(v3(side * 3.0, -3.6, 0.48), v3(side * 3.05, -4.75, 0.6), 0.34, 0.3, 0.2, 1.1, 0.72);
    // Thigh, running off the foot of the film.
    add(v3(side * 1.05, pelvisY - 0.2, 0.15), v3(side * 1.38, pelvisY - 4.6, 0.25), 1.08, 0.66, 0.55, 0.62);
    add(v3(side * 1.38, pelvisY - 4.6, 0.25), v3(side * 1.42, pelvisY - 8.0, 0.2), 0.66, 0.46, 0.3, 0.7);
  }
  return limbs;
}

// Distance from a point to a tapered capsule, in the limb's squashed space.
const toPoint = new THREE.Vector3();
const toEnd = new THREE.Vector3();
function limbDistance(limb: Limb, x: number, y: number, z: number) {
  toPoint.set((x - limb.a.x) / limb.xScale, y - limb.a.y, (z - limb.a.z) / limb.zScale);
  toEnd.set((limb.b.x - limb.a.x) / limb.xScale, limb.b.y - limb.a.y, (limb.b.z - limb.a.z) / limb.zScale);
  const h = Math.max(0, Math.min(1, toPoint.dot(toEnd) / toEnd.dot(toEnd)));
  toPoint.addScaledVector(toEnd, -h);
  return toPoint.length() - (limb.ra + (limb.rb - limb.ra) * h);
}

// Polynomial smooth minimum: joins two shapes with a fillet of size k.
function smoothMin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export type Skin = { group: THREE.Group; mat: BoneMaterial };

/** Builds the Landing skin once. The grid is 76 cells, or 58 on a narrow or coarse device. */
export function buildSkin(tree: SkeletonTree = skeletonTree()): Skin {
  const mat = boneMaterial(SKIN_DENSITY, SKIN_RIM);
  const group = new THREE.Group();
  const { skullY, pelvisY } = bodyLayout(tree);
  const limbs = limbsFor(tree);

  const n = skinGridSize();
  const lo = v3(-4.0, pelvisY - 6.8, -1.7);
  const hi = v3(4.0, skullY + 1.5, 1.9);
  const cubes = new MarchingCubes(n, mat, false, false, MAX_POLYGONS);
  const field = cubes.field;
  field.fill(0);

  const reach = limbs.map((limb) => {
    const r = Math.max(limb.ra, limb.rb) + LIMB_MARGIN + limb.blend;
    return {
      xHalf: Math.abs(limb.a.x - limb.b.x) / 2 + r * limb.xScale,
      xMid: (limb.a.x + limb.b.x) / 2,
      y0: Math.min(limb.a.y, limb.b.y) - r,
      y1: Math.max(limb.a.y, limb.b.y) + r,
      z0: Math.min(limb.a.z, limb.b.z) - r * limb.zScale,
      z1: Math.max(limb.a.z, limb.b.z) + r * limb.zScale,
    };
  });
  const step = v3((hi.x - lo.x) / (n - 1), (hi.y - lo.y) / (n - 1), (hi.z - lo.z) / (n - 1));
  // The outer layer of cells is never filled, so the surface closes at the grid's edge.
  for (let k = 1; k < n - 1; k++) {
    const z = lo.z + step.z * k;
    for (let j = 1; j < n - 1; j++) {
      const y = lo.y + step.y * j;
      const near: { limb: Limb; xMid: number; xHalf: number }[] = [];
      limbs.forEach((limb, li) => {
        const box = reach[li];
        if (box && y > box.y0 && y < box.y1 && z > box.z0 && z < box.z1) {
          near.push({ limb, xMid: box.xMid, xHalf: box.xHalf });
        }
      });
      if (!near.length) continue;
      const row = k * n * n + j * n;
      for (let i = 1; i < n - 1; i++) {
        const x = lo.x + step.x * i;
        let d = 1e9;
        for (const { limb, xMid, xHalf } of near) {
          if (Math.abs(x - xMid) > xHalf) continue;
          const di = limbDistance(limb, x, y, z);
          // The first limb that reaches a point sets it; the rest blend in.
          d = d > 50 ? di : smoothMin(d, di, limb.blend);
        }
        if (d < FIELD_REACH) field[row + i] = ISOLATION - d * FIELD_SLOPE;
      }
    }
  }
  cubes.update();

  // Keep only the filled part of the buffers in a plain mesh, and free the
  // marching-cubes buffers, which are sized for MAX_POLYGONS.
  const count = cubes.count;
  const geometry = new THREE.BufferGeometry();
  const positions = cubes.geometry.getAttribute("position").array as Float32Array;
  const normals = cubes.geometry.getAttribute("normal").array as Float32Array;
  geometry.setAttribute("position", new THREE.BufferAttribute(positions.slice(0, count * 3), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals.slice(0, count * 3), 3));
  cubes.geometry.dispose();

  const body = new THREE.Mesh(geometry, mat);
  // Marching cubes works in a cube from -1 to 1, where grid index i sits at
  // -1 + 2i/n, so this maps index 0 to `lo` and index n - 1 to `hi`.
  const scale = v3(
    ((hi.x - lo.x) * n) / (2 * (n - 1)),
    ((hi.y - lo.y) * n) / (2 * (n - 1)),
    ((hi.z - lo.z) * n) / (2 * (n - 1)),
  );
  body.scale.copy(scale);
  body.position.set(lo.x + scale.x, lo.y + scale.y, lo.z + scale.z);
  // The body always fills a skin film, so the culling test is wasted work.
  body.frustumCulled = false;
  group.add(body);
  return { group, mat };
}
