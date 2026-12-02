import { gsap } from "gsap";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { shadowMapSize } from "../../film/device";
import type { StageView } from "../../film/room/stage";
import { ease, sec } from "../../motion/tokens";

// The morgue in 3D: a bank of steel drawers in a tiled wall, lit by one
// fluorescent tube. In drawer mode one drawer slides out with the body under
// a sheet; in slab mode the body lies on the autopsy table in front of the
// bank. All geometry and textures are made here; nothing is loaded.

export type DoorInfo = { no: number; name?: string; version?: string; pkg?: string };
export type MorgueMode = "drawer" | "slab";
export type Frame = { fx: number; fy: number };
export type MorguePoints = { toe: { x: number; y: number }; open: number };

export type MorgueOpts = {
  mode: MorgueMode;
  /** The drawer that slides out (drawer mode) or that the body came from (slab mode). */
  target: number;
  /** Drawers with a name card; the rest show only their number. */
  doors: DoorInfo[];
  occupied: boolean;
  /** The drawer stays shut (loading). */
  shut?: boolean;
  reduced: boolean;
  entrance: boolean;
  frame: (w: number, h: number) => Frame;
  onFrame?: (p: MorguePoints) => void;
};

const COLS = 4;
const ROWS = 3;
const PX = 0.68;
const PY = 0.64;
const DW = 0.6;
const DH = 0.56;
const OUT = 1.84;
const L = 1.86; // sheet length
const W = 0.86; // sheet width
const NU = 66;
const NV = 168;

// Positions inside the entrance timeline, in seconds.
const ENTRANCE_SLIDE_AT = 0.4;
const SLIDE_AT = 0.1;
const LIGHT_UP_AT = 0.34;
// A fluorescent tube strikes: two false starts, then on.
const FLICKER: readonly (readonly [at: number, light: number])[] = [
  [0.05, 0.85],
  [0.11, 0.08],
  [0.2, 0.6],
  [0.25, 0.15],
];
// The drawer overshoots to this, then the rollers hit the stop.
const SLIDE_NEAR_END = 0.97;
// How far the sheet rises off the body when a revive is picked: a hint, not a ghost.
const SHEET_LIFT = 0.03;

const colX = (c: number) => -((COLS - 1) / 2) * PX + c * PX;
const rowY = (r: number) => 1.78 - r * PY;
export const doorRC = (no: number) => ({ row: Math.floor((no - 1) / COLS), col: (no - 1) % COLS });

// The tube's own glow on the room: two small lights along its length. A RectAreaLight looked
// the same here but needs three.js's area-light tables, 110 KB compressed, for one thin tube.
const TUBE_GLOW = 0.25;
const TUBE_GLOW_AT = [-0.4, 0.4] as const;

// Typed arrays read as number | undefined under noUncheckedIndexedAccess.
function at(a: ArrayLike<number>, i: number): number {
  return a[i] ?? 0;
}

function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (g) draw(g);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Brushed steel: fine horizontal streaks, used as a roughness map.
function brushed(seed: number) {
  const r = rand(seed);
  const t = canvasTex(
    512,
    512,
    (g) => {
      g.fillStyle = "rgb(205,205,205)";
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 2600; i++) {
        const y = r() * 512;
        const v = Math.round(150 + r() * 105);
        g.strokeStyle = `rgba(${v},${v},${v},${0.18 + r() * 0.3})`;
        g.lineWidth = 0.6 + r() * 1.4;
        const x = r() * 512;
        const len = 40 + r() * 260;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + len, y + (r() - 0.5) * 1.2);
        g.stroke();
      }
      // a few smudges where hands push the doors
      for (let i = 0; i < 9; i++) {
        g.fillStyle = `rgba(255,255,255,${0.05 + r() * 0.06})`;
        g.beginPath();
        g.ellipse(r() * 512, r() * 512, 20 + r() * 50, 12 + r() * 30, r() * 3, 0, Math.PI * 2);
        g.fill();
      }
    },
    false,
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Square tiles with grout; slight variation per tile.
function tiles(n: number, base: [number, number, number], vary: number, grout: string, seed: number) {
  const r = rand(seed);
  const t = canvasTex(512, 512, (g) => {
    g.fillStyle = grout;
    g.fillRect(0, 0, 512, 512);
    const s = 512 / n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const k = 1 + (r() - 0.5) * vary;
        g.fillStyle = `rgb(${Math.round(base[0] * k)},${Math.round(base[1] * k)},${Math.round(base[2] * k)})`;
        g.fillRect(x * s + 3, y * s + 3, s - 6, s - 6);
        // glaze: a lighter top edge
        g.fillStyle = "rgba(255,255,255,0.05)";
        g.fillRect(x * s + 3, y * s + 3, s - 6, 4);
      }
    // stains in the grout and on a few tiles
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(30,36,30,${0.04 + r() * 0.07})`;
      g.beginPath();
      g.ellipse(r() * 512, r() * 512, 4 + r() * 30, 3 + r() * 14, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function cardTex(no: number, name?: string, version?: string) {
  return canvasTex(512, 256, (g) => {
    g.fillStyle = "#d6d9cf";
    g.fillRect(0, 0, 512, 256);
    g.strokeStyle = "rgba(12,20,26,0.5)";
    g.lineWidth = 4;
    g.strokeRect(14, 14, 484, 228);
    g.fillStyle = "#0c141a";
    g.textBaseline = "alphabetic";
    if (name) {
      g.font = '800 92px "Big Shoulders Display"';
      g.fillText(String(no).padStart(2, "0"), 34, 116);
      g.font = '500 44px "Martian Mono"';
      const nm = name.length > 12 ? name.slice(0, 11) + "." : name;
      g.fillText(nm, 34, 186);
      if (version) {
        g.font = '500 26px "Martian Mono"';
        g.fillStyle = "#3d4a52";
        g.fillText(version, 34, 224);
      }
      // red pencil tick for the dead
      g.strokeStyle = "#c42d1d";
      g.lineWidth = 9;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(400, 70);
      g.lineTo(470, 120);
      g.moveTo(470, 66);
      g.lineTo(398, 124);
      g.stroke();
    } else {
      g.font = '800 128px "Big Shoulders Display"';
      g.textAlign = "center";
      g.fillText(String(no).padStart(2, "0"), 256, 176);
    }
  });
}

// The sheet as a height field over the body: head, chest, belly, pelvis, legs,
// arms and feet with the toes up. The cloth bridges the hollows between them.
type Ell = [cu: number, cv: number, ru: number, rv: number, h: number];
type Cap = [u1: number, v1: number, u2: number, v2: number, r: number, h1: number, h2: number];
const ELL: Ell[] = [
  [0, 0.16, 0.095, 0.115, 0.2],
  [0, 0.33, 0.06, 0.07, 0.11],
  [0, 0.58, 0.205, 0.24, 0.215],
  [0, 0.87, 0.165, 0.17, 0.165],
  [0, 1.05, 0.18, 0.14, 0.15],
  [0.225, 1.04, 0.045, 0.075, 0.065],
  [-0.225, 1.04, 0.045, 0.075, 0.065],
  [0.092, 1.78, 0.055, 0.065, 0.155],
  [-0.092, 1.78, 0.055, 0.065, 0.155],
];
const CAP: Cap[] = [
  [0.085, 1.08, 0.08, 1.73, 0.078, 0.125, 0.08],
  [-0.085, 1.08, -0.08, 1.73, 0.078, 0.125, 0.08],
  [0.232, 0.42, 0.228, 0.98, 0.05, 0.09, 0.07],
  [-0.232, 0.42, -0.228, 0.98, 0.05, 0.09, 0.07],
];

function bodyH(u: number, v: number) {
  let h = 0;
  for (const [cu, cv, ru, rv, hh] of ELL) {
    const t = 1 - ((u - cu) / ru) ** 2 - ((v - cv) / rv) ** 2;
    if (t > 0) h = Math.max(h, hh * Math.sqrt(t));
  }
  for (const [u1, v1, u2, v2, r, h1, h2] of CAP) {
    const dx = u2 - u1;
    const dy = v2 - v1;
    const k = Math.max(0, Math.min(1, ((u - u1) * dx + (v - v1) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(u - (u1 + dx * k), v - (v1 + dy * k));
    const t = 1 - (d / r) ** 2;
    if (t > 0) h = Math.max(h, (h1 + (h2 - h1) * k) * Math.sqrt(t));
  }
  return h;
}

function blur(src: Float32Array, nu: number, nv: number, sigma: number) {
  const rad = Math.ceil(sigma * 2.5);
  const raw: number[] = [];
  let sum = 0;
  for (let i = -rad; i <= rad; i++) {
    const x = Math.exp(-(i * i) / (2 * sigma * sigma));
    raw.push(x);
    sum += x;
  }
  const w = raw.map((x) => x / sum);
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      let a = 0;
      for (let k = -rad; k <= rad; k++) a += at(src, j * nu + Math.min(nu - 1, Math.max(0, i + k))) * at(w, k + rad);
      tmp[j * nu + i] = a;
    }
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      let a = 0;
      for (let k = -rad; k <= rad; k++) a += at(tmp, Math.min(nv - 1, Math.max(0, j + k)) * nu + i) * at(w, k + rad);
      out[j * nu + i] = a;
    }
  return out;
}

class Sheet {
  geo = new THREE.BufferGeometry();
  base: Float32Array;
  pos: Float32Array;
  mesh: THREE.Mesh;
  twitchAt = -1;
  breathe = 0;
  /** One breath from breath(): when it started and how long it takes, in seconds. */
  breathAt = -1;
  breathFor = 1;
  private moving = false;

  constructor(mat: THREE.Material, occupied: boolean) {
    const nu = NU + 1;
    const nv = NV + 1;
    const lip = 0.27;
    const H = new Float32Array(nu * nv);
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const u = -W / 2 + (i / NU) * W;
        const v = (j / NV) * L;
        const au = Math.abs(u);
        const support = au < 0.25 ? 0.004 : 0.004 + 0.041 * Math.min(1, (au - 0.25) / 0.02);
        H[j * nu + i] = Math.max(occupied ? bodyH(u, v) : 0, support);
      }
    const B = blur(H, nu, nv, 3.2);
    const F = new Float32Array(nu * nv);
    for (let k = 0; k < F.length; k++) F[k] = Math.max(at(H, k), at(B, k)) + 0.006;
    const S = blur(F, nu, nv, 1.1);
    const r = rand(7);
    const ph0 = r() * 6;
    const ph1 = r() * 6;
    const ph2 = r() * 6;
    this.base = new Float32Array(nu * nv * 3);
    const uv = new Float32Array(nu * nv * 2);
    for (let j = 0; j < nv; j++) {
      const v = (j / NV) * L;
      // value at the lip on each side, for the hang
      const edgeL = at(S, j * nu + Math.round(((-lip + W / 2) / W) * NU));
      const edgeR = at(S, j * nu + Math.round(((lip + W / 2) / W) * NU));
      for (let i = 0; i < nu; i++) {
        const u = -W / 2 + (i / NU) * W;
        const au = Math.abs(u);
        const k = j * nu + i;
        let y = at(S, k);
        let x = u;
        if (au > lip) {
          const o = au - lip;
          const e = u > 0 ? edgeR : edgeL;
          y = e - 1.7 * Math.pow(o, 1.08);
          // the hanging cloth falls in soft vertical folds
          y += Math.sin(v * 21 + ph0) * 0.006 * Math.min(1, o * 9);
          x = Math.sign(u) * (lip + o * 0.35 + Math.sin(v * 17 + ph1) * 0.012 * Math.min(1, o * 8));
        } else {
          const slack = Math.max(0, Math.min(1, (at(B, k) - at(H, k)) / 0.02));
          y += (Math.sin(u * 52 + v * 8 + ph2) * 0.003 + Math.sin(v * 31 - u * 12) * 0.002) * slack;
        }
        this.base[k * 3] = x;
        this.base[k * 3 + 1] = y;
        this.base[k * 3 + 2] = v - L;
        uv[k * 2] = i / NU;
        uv[k * 2 + 1] = j / NV;
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const a = j * nu + i;
        const b = a + 1;
        const c = a + nu;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    this.pos = this.base.slice();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    this.geo.computeVertexNormals();
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  /** Height of the sheet's top at (u, v), in sheet space. */
  topAt(u: number, v: number) {
    const i = Math.round(((u + W / 2) / W) * NU);
    const j = Math.round((v / L) * NV);
    return at(this.base, (j * (NU + 1) + i) * 3 + 1);
  }

  update(t: number) {
    const tw = this.twitchAt >= 0 ? t - this.twitchAt : -1;
    const twitching = tw >= 0 && tw < 0.9;
    const breathing = this.breathe > 0.001;
    const bt = this.breathAt >= 0 ? t - this.breathAt : -1;
    const once = bt >= 0 && bt < this.breathFor;
    if (!twitching && !breathing && !once) {
      if (this.moving) {
        this.pos.set(this.base);
        if (this.geo.attributes.position) this.geo.attributes.position.needsUpdate = true;
        this.geo.computeVertexNormals();
        this.moving = false;
      }
      return;
    }
    this.moving = true;
    // twitch: the hand nearest the light jerks up once, then settles
    let a = 0;
    if (twitching) a = tw < 0.06 ? (tw / 0.06) * 0.026 : 0.026 * Math.exp(-(tw - 0.06) * 7) * Math.cos((tw - 0.06) * 26);
    let br = breathing ? this.breathe * 0.011 * (0.5 - 0.5 * Math.cos((t * Math.PI * 2) / 3.4)) : 0;
    // a single breath rises as high as the steady breathing, then settles back
    if (once) br += 0.011 * Math.sin((Math.PI * bt) / this.breathFor);
    const n = this.pos.length / 3;
    for (let k = 0; k < n; k++) {
      const x = at(this.base, k * 3);
      const v = at(this.base, k * 3 + 2) + L;
      let dy = 0;
      if (a !== 0) {
        const d2 = ((x - 0.225) / 0.075) ** 2 + ((v - 1.04) / 0.11) ** 2;
        if (d2 < 4) dy += a * Math.exp(-d2 * 1.2);
      }
      if (br !== 0) {
        const d2 = (x / 0.22) ** 2 + ((v - 0.62) / 0.32) ** 2;
        if (d2 < 3) dy += br * Math.exp(-d2 * 1.4);
      }
      this.pos[k * 3 + 1] = at(this.base, k * 3 + 1) + dy;
    }
    if (this.geo.attributes.position) this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}

export class Morgue {
  stage: StageView;
  opts: MorgueOpts;
  root = new THREE.Group();
  doorMeshes: THREE.Mesh[] = [];
  tray: THREE.Group | null = null;
  slab: THREE.Group | null = null;
  fixture: THREE.Group | null = null;
  sheet: Sheet | null = null;
  anim = { slide: 0, wall: 0, light: 1 };
  hover: THREE.Mesh | null = null;
  private doorOf = new Map<THREE.Object3D, DoorInfo>();
  private doorMat: THREE.MeshStandardMaterial;
  private doorHi: THREE.MeshStandardMaterial;
  private tubeMat: THREE.MeshStandardMaterial;
  private glow: THREE.PointLight[];
  private spot: THREE.SpotLight;
  private envRT: THREE.WebGLRenderTarget;
  private tl: gsap.core.Timeline | null = null;
  private focusW = new THREE.Vector3();
  camOff = new THREE.Vector3(1.5, 2.1, 3.25);
  fov = 32;
  private par = { x: 0, y: 0, tx: 0, ty: 0 };
  private flick = -1;
  private hum = 0;
  private toeW = new THREE.Vector3();
  private ray = new THREE.Raycaster();
  private time = 0;
  private sheetY = 0;

  constructor(stage: StageView, opts: MorgueOpts) {
    this.stage = stage;
    this.opts = opts;
    const scene = stage.scene;
    scene.background = new THREE.Color(0x050706);
    scene.fog = new THREE.Fog(0x050706, 5.5, 12);
    scene.add(this.root);

    const { row: tr, col: tc } = doorRC(opts.target || 6);
    const tx = colX(tc);
    const ty = rowY(tr);

    // ---------- materials ----------
    const brush = brushed(3);
    brush.repeat.set(1.5, 1.5);
    this.doorMat = new THREE.MeshStandardMaterial({ color: 0xa3abaa, metalness: 0.92, roughness: 0.4, roughnessMap: brush });
    this.doorHi = this.doorMat.clone();
    this.doorHi.color = new THREE.Color(0xc4cecc);
    this.doorHi.emissive = new THREE.Color(0x1a201c);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x737b7a, metalness: 0.85, roughness: 0.5, roughnessMap: brush });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x3a403f, metalness: 0.8, roughness: 0.45 });
    const bright = new THREE.MeshStandardMaterial({ color: 0xc9d0ce, metalness: 1, roughness: 0.18 });
    const cavity = new THREE.MeshStandardMaterial({ color: 0x1b1f1e, metalness: 0.5, roughness: 0.7, side: THREE.BackSide });
    const wallTex = tiles(4, [176, 188, 178], 0.08, "#6f776f", 11);
    wallTex.repeat.set(20, 5.4);
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.42, metalness: 0 });
    const floorTex = tiles(4, [74, 82, 76], 0.12, "#2a2f2b", 5);
    floorTex.repeat.set(16, 16);
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0 });
    const sheetMat = new THREE.MeshPhysicalMaterial({
      color: 0xd3d9d0,
      roughness: 0.88,
      sheen: 0.6,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color(0xe6eee4),
      side: THREE.DoubleSide,
    });
    this.tubeMat = new THREE.MeshStandardMaterial({ color: 0x111311, emissive: new THREE.Color(0xe2eee0), emissiveIntensity: 4 });

    // ---------- room ----------
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.root.add(floor);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.8), wallMat);
    wall.position.set(0, 1.9, -0.06);
    wall.receiveShadow = true;
    this.root.add(wall);
    // skirting along the wall
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(14, 0.1, 0.02), darkSteel);
    skirt.position.set(0, 0.05, -0.05);
    this.root.add(skirt);

    // ---------- the bank ----------
    const bx = (COLS * PX) / 2 + 0.04;
    const by0 = rowY(ROWS - 1) - PY / 2 - 0.04;
    const by1 = rowY(0) + PY / 2 + 0.04;
    const face = new THREE.Shape();
    face.moveTo(-bx, by0);
    face.lineTo(bx, by0);
    face.lineTo(bx, by1);
    face.lineTo(-bx, by1);
    face.closePath();
    const openDrawer = opts.mode === "drawer";
    if (openDrawer) {
      const hole = new THREE.Path();
      hole.moveTo(tx - DW / 2 - 0.006, ty - DH / 2 - 0.006);
      hole.lineTo(tx - DW / 2 - 0.006, ty + DH / 2 + 0.006);
      hole.lineTo(tx + DW / 2 + 0.006, ty + DH / 2 + 0.006);
      hole.lineTo(tx + DW / 2 + 0.006, ty - DH / 2 - 0.006);
      hole.closePath();
      face.holes.push(hole);
    }
    const faceMesh = new THREE.Mesh(new THREE.ShapeGeometry(face), frameMat);
    faceMesh.receiveShadow = true;
    this.root.add(faceMesh);
    // a box behind the face so the bank has depth at its sides
    const carcass = new THREE.Mesh(new THREE.BoxGeometry(bx * 2, by1 - by0, 0.06), darkSteel);
    carcass.position.set(0, (by0 + by1) / 2, -0.031);
    this.root.add(carcass);
    // trim around the bank
    const trimH = new THREE.BoxGeometry(bx * 2 + 0.08, 0.04, 0.05);
    const trimV = new THREE.BoxGeometry(0.04, by1 - by0 + 0.08, 0.05);
    const trims: [THREE.BufferGeometry, number, number][] = [
      [trimH, 0, by1 + 0.02],
      [trimH, 0, by0 - 0.02],
      [trimV, -bx - 0.02, (by0 + by1) / 2],
      [trimV, bx + 0.02, (by0 + by1) / 2],
    ];
    for (const [g, x, y] of trims) {
      const m = new THREE.Mesh(g, bright);
      m.position.set(x, y, 0.0);
      m.castShadow = true;
      this.root.add(m);
    }
    // plinth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(bx * 2, by0 - 0.0, 0.05), darkSteel);
    plinth.position.set(0, by0 / 2, -0.01);
    this.root.add(plinth);

    // shared door parts
    const gPanel = new RoundedBoxGeometry(DW, DH, 0.034, 3, 0.012);
    const gInset = new RoundedBoxGeometry(DW - 0.12, DH - 0.2, 0.008, 2, 0.003);
    const gStand = new THREE.CylinderGeometry(0.008, 0.008, 0.034, 10);
    gStand.rotateX(Math.PI / 2);
    const gBar = new THREE.CylinderGeometry(0.011, 0.011, 0.22, 16);
    const gHolder = new THREE.BoxGeometry(0.19, 0.105, 0.006);
    const gCard = new THREE.PlaneGeometry(0.17, 0.085);
    const labelled = new Map(opts.doors.map((d): [number, DoorInfo] => [d.no, d]));

    const makeDoor = (no: number) => {
      const g = new THREE.Group();
      const panel = new THREE.Mesh(gPanel, this.doorMat);
      panel.position.z = 0.017;
      panel.castShadow = true;
      panel.receiveShadow = true;
      g.add(panel);
      const inset = new THREE.Mesh(gInset, this.doorMat);
      inset.position.set(-0.02, -0.04, 0.036);
      inset.receiveShadow = true;
      g.add(inset);
      for (const y of [-0.08, 0.08]) {
        const s = new THREE.Mesh(gStand, bright);
        s.position.set(DW / 2 - 0.07, y - 0.02, 0.05);
        g.add(s);
      }
      const bar = new THREE.Mesh(gBar, bright);
      bar.position.set(DW / 2 - 0.07, -0.02, 0.068);
      bar.castShadow = true;
      g.add(bar);
      const holder = new THREE.Mesh(gHolder, darkSteel);
      holder.position.set(-0.06, DH / 2 - 0.1, 0.037);
      g.add(holder);
      const d = labelled.get(no);
      const card = new THREE.Mesh(
        gCard,
        new THREE.MeshStandardMaterial({ map: cardTex(no, d?.name, d?.version), roughness: 0.92, metalness: 0 }),
      );
      card.position.set(-0.06, DH / 2 - 0.1, 0.0412);
      g.add(card);
      if (d?.pkg) {
        this.doorOf.set(panel, d);
        this.doorMeshes.push(panel);
      }
      return g;
    };

    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const no = r * COLS + c + 1;
        if (openDrawer && no === opts.target) continue;
        const g = makeDoor(no);
        g.position.set(colX(c), rowY(r), 0);
        this.root.add(g);
      }

    // ---------- the open drawer ----------
    if (openDrawer) {
      const cav = new THREE.Mesh(new THREE.BoxGeometry(DW + 0.012, DH + 0.012, 2.3), cavity);
      cav.position.set(tx, ty, -1.15);
      this.root.add(cav);
      // rollers in the mouth of the opening
      const gRoll = new THREE.CylinderGeometry(0.016, 0.016, DW - 0.04, 16);
      gRoll.rotateZ(Math.PI / 2);
      for (const z of [0.0, -0.3]) {
        const roll = new THREE.Mesh(gRoll, bright);
        roll.position.set(tx, ty - DH / 2 + 0.016, z);
        this.root.add(roll);
      }
      const tray = new THREE.Group();
      tray.position.set(tx, ty - 0.25, 0);
      const door = makeDoor(opts.target);
      door.position.set(0, 0.25, 0);
      tray.add(door);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.02, 2.0), frameMat);
      plate.position.set(0, 0, -1.0);
      plate.receiveShadow = true;
      plate.castShadow = true;
      tray.add(plate);
      const gLip = new THREE.BoxGeometry(0.014, 0.04, 2.0);
      for (const x of [-0.27, 0.27]) {
        const lip = new THREE.Mesh(gLip, bright);
        lip.position.set(x, 0.02, -1.0);
        lip.castShadow = true;
        tray.add(lip);
      }
      // telescopic rails under the tray
      const gRail = new THREE.BoxGeometry(0.03, 0.035, 2.0);
      for (const x of [-0.24, 0.24]) {
        const rail = new THREE.Mesh(gRail, darkSteel);
        rail.position.set(x, -0.03, -1.0);
        tray.add(rail);
      }
      this.root.add(tray);
      this.tray = tray;
      this.sheet = new Sheet(sheetMat, opts.occupied);
      this.sheet.mesh.position.set(0, 0.012, -0.06);
      this.sheet.mesh.visible = opts.occupied;
      tray.add(this.sheet.mesh);
      this.focusW.set(tx, ty - 0.05, 0.95);
    } else {
      // ---------- the slab ----------
      const slab = new THREE.Group();
      slab.position.set(tx + 0.12, 0, 2.38);
      const top = new THREE.Mesh(new RoundedBoxGeometry(0.78, 0.05, 2.06, 3, 0.012), bright);
      top.position.set(0, 0.86, -0.93);
      top.castShadow = true;
      top.receiveShadow = true;
      slab.add(top);
      const gRim = new THREE.BoxGeometry(0.02, 0.04, 2.06);
      for (const x of [-0.38, 0.38]) {
        const rim = new THREE.Mesh(gRim, bright);
        rim.position.set(x, 0.9, -0.93);
        slab.add(rim);
      }
      const drain = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.052, 20), darkSteel);
      drain.position.set(0, 0.861, 0.0);
      slab.add(drain);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.84, 24), frameMat);
      post.position.set(0, 0.42, -0.93);
      post.castShadow = true;
      slab.add(post);
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.05, 0.9, 2, 0.01), darkSteel);
      foot.position.set(0, 0.025, -0.93);
      foot.receiveShadow = true;
      slab.add(foot);
      this.sheet = new Sheet(sheetMat, opts.occupied);
      this.sheet.mesh.position.set(0, 0.885, 0.0);
      this.sheet.mesh.scale.set(1.08, 1, 1);
      slab.add(this.sheet.mesh);
      this.root.add(slab);
      this.slab = slab;
      this.focusW.set(tx + 0.12, 0.92, 1.45);
      this.camOff.set(1.9, 2.35, 3.7);
    }

    // ---------- the tube ----------
    const lx = this.focusW.x + 0.05;
    const lz = openDrawer ? 0.95 : 1.45;
    const fixture = new THREE.Group();
    fixture.position.set(lx, 2.62, lz);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.05, 1.34), darkSteel);
    housing.position.y = 0.04;
    fixture.add(housing);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 1.22, 16), this.tubeMat);
    tube.rotation.x = Math.PI / 2;
    fixture.add(tube);
    const gChain = new THREE.CylinderGeometry(0.004, 0.004, 1.4, 6);
    for (const z of [-0.55, 0.55]) {
      const ch = new THREE.Mesh(gChain, darkSteel);
      ch.position.set(0, 0.76, z);
      fixture.add(ch);
    }
    this.root.add(fixture);
    this.fixture = fixture;
    this.glow = TUBE_GLOW_AT.map((dz) => {
      const light = new THREE.PointLight(0xd6e6d6, TUBE_GLOW);
      light.position.set(lx, 2.55, lz + dz);
      this.root.add(light);
      return light;
    });
    this.spot = new THREE.SpotLight(0xd8e8d8, 9, 0, 1.05, 0.95, 1.6);
    this.spot.position.set(lx, 2.58, lz);
    this.spot.target.position.set(this.focusW.x, 0.6, this.focusW.z);
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.setScalar(shadowMapSize());
    this.spot.shadow.bias = -0.0004;
    this.spot.shadow.normalBias = 0.02;
    this.spot.shadow.radius = 4;
    this.root.add(this.spot);
    this.root.add(this.spot.target);
    const hemi = new THREE.HemisphereLight(0x9fb4a4, 0x101311, 0.22);
    this.root.add(hemi);

    // ---------- environment for the steel ----------
    const envScene = new THREE.Scene();
    const envBox = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 10), new THREE.MeshBasicMaterial({ color: 0x141815, side: THREE.BackSide }));
    envBox.position.y = 2;
    envScene.add(envBox);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 1.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 10, 9) }));
    strip.position.set(lx, 2.62, lz);
    envScene.add(strip);
    const envWall = new THREE.Mesh(new THREE.PlaneGeometry(10, 4), new THREE.MeshBasicMaterial({ color: 0x3a423b }));
    envWall.position.set(0, 2, -1);
    envScene.add(envWall);
    this.envRT = stage.engine.pmrem().fromScene(envScene, 0.035);
    envScene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mesh = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) stage.engine.retire(material);
    });
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.55;

    this.sheetY = this.sheet?.mesh.position.y ?? 0;

    // ---------- start state ----------
    const shut = !!opts.shut;
    this.anim.slide = openDrawer && !shut && (opts.reduced || !opts.entrance) ? 1 : 0;
    this.anim.wall = opts.entrance && !opts.reduced ? 1 : 0;
    this.anim.light = opts.entrance && !opts.reduced ? 0 : 1;
    this.applyAnim();
    this.frame();
  }

  // The entrance: the wall slides in, the tube strikes, the drawer rolls out.
  start() {
    if (this.opts.reduced) return;
    const a = this.anim;
    const tl = gsap.timeline();
    if (this.opts.entrance) {
      tl.to(a, { wall: 0, duration: sec("--dur-package-wall"), ease: ease("--ease-js-arrive") }, 0);
      for (const [when, light] of FLICKER) tl.set(a, { light }, when);
      tl.to(a, { light: 1, duration: sec("--dur-package-light"), ease: ease("--ease-js-package-draw") }, LIGHT_UP_AT);
    }
    if (this.tray && !this.opts.shut) {
      const from = this.opts.entrance ? ENTRANCE_SLIDE_AT : SLIDE_AT;
      const slide = sec("--dur-package-slide");
      tl.to(a, { slide: SLIDE_NEAR_END, duration: slide, ease: ease("--ease-js-package-slide") }, from);
      // the rollers hit the stop
      tl.to(a, { slide: 1, duration: sec("--dur-package-slide-settle"), ease: ease("--ease-js-package-draw") }, from + slide);
    }
    this.tl = tl;
  }

  slideTo(v: number, seconds = sec("--dur-package-slide-short")) {
    if (this.opts.reduced) {
      this.anim.slide = v;
      this.stage.invalidate();
      return;
    }
    gsap.to(this.anim, { slide: v, duration: seconds, ease: ease("--ease-js-package-slide") });
  }

  twitch() {
    if (this.opts.reduced || !this.sheet || !this.opts.occupied) return;
    this.sheet.twitchAt = this.time;
  }

  /** The sheet rises a little off the body (a revive is picked), or lies back down. */
  liftSheet(on: boolean) {
    const mesh = this.sheet?.mesh;
    if (!mesh || !this.opts.occupied) return;
    const y = this.sheetY + (on ? SHEET_LIFT : 0);
    if (this.opts.reduced) {
      mesh.position.y = y;
      this.stage.invalidate();
      return;
    }
    gsap.to(mesh.position, { y, duration: sec("--dur-package-lift"), ease: ease("--ease-js-package-breathe") });
  }

  /** The chest rises and falls once (a step of the check has ended). Still under reduced motion. */
  breath() {
    if (this.opts.reduced || !this.sheet || !this.opts.occupied) return;
    this.sheet.breathFor = sec("--dur-revive-breath");
    this.sheet.breathAt = this.time;
  }

  /** A short stutter of the tube (for a failed check). */
  stutter() {
    if (this.opts.reduced) return;
    this.flick = this.time;
  }

  setBreathing(on: boolean) {
    if (!this.sheet) return;
    if (this.opts.reduced) {
      this.sheet.breathe = 0;
      return;
    }
    gsap.to(this.sheet, { breathe: on ? 1 : 0, duration: sec("--dur-package-breathe"), ease: ease("--ease-js-package-breathe") });
  }

  pointer(nx: number, ny: number) {
    this.par.tx = nx;
    this.par.ty = ny;
  }

  /** The labelled door under a client point. */
  pick(clientX: number, clientY: number): DoorInfo | null {
    const p = this.stage.ndc(clientX, clientY);
    if (!p) return null;
    this.ray.setFromCamera(p, this.stage.camera);
    const hit = this.ray.intersectObjects(this.doorMeshes, false)[0];
    return hit ? (this.doorOf.get(hit.object) ?? null) : null;
  }

  setHover(d: DoorInfo | null) {
    const m = d ? (this.doorMeshes.find((x) => this.doorOf.get(x) === d) ?? null) : null;
    if (m === this.hover) return;
    if (this.hover) this.hover.material = this.doorMat;
    this.hover = m;
    if (m) m.material = this.doorHi;
    this.stage.invalidate();
  }

  frame() {
    const s = this.stage;
    const f = this.opts.frame(s.cssW, s.cssH);
    const cam = s.camera;
    const narrow = s.cssW / s.cssH < 1.2;
    cam.fov = narrow ? this.fov + 10 : this.fov;
    // on a narrow slab view the wider lens catches the tube edge-on at the
    // very top of the frame, a bright sliver that reads as a glitch: the
    // light stays, the fitting is hidden
    if (this.fixture) this.fixture.visible = !(narrow && this.opts.mode === "slab");
    const off = this.camOff.clone();
    cam.position.copy(this.focusW).add(off);
    cam.position.x += this.par.x * 0.12;
    cam.position.y += this.par.y * 0.06;
    cam.lookAt(this.focusW);
    cam.setViewOffset(s.cssW, s.cssH, (0.5 - f.fx) * s.cssW, (0.5 - f.fy) * s.cssH, s.cssW, s.cssH);
    cam.updateProjectionMatrix();
    s.focus.set(f.fx, 1 - f.fy);
  }

  private applyAnim() {
    const a = this.anim;
    this.root.position.x = a.wall * 1.1;
    if (this.tray) this.tray.position.z = a.slide * OUT;
    const hum = this.opts.reduced ? 1 : 1 - this.hum;
    const lit = a.light * hum;
    for (const light of this.glow) light.intensity = TUBE_GLOW * lit;
    this.spot.intensity = 9 * lit;
    this.tubeMat.emissiveIntensity = 0.3 + 3.7 * lit;
  }

  update(t: number, dt: number) {
    this.time = t;
    const p = this.par;
    if (!this.opts.reduced) {
      p.x += (p.tx - p.x) * Math.min(1, dt * 2.5);
      p.y += (p.ty - p.y) * Math.min(1, dt * 2.5);
    }
    // a stutter from stutter(), and now and then the faintest hum dip
    this.hum = 0;
    if (this.flick >= 0) {
      const k = t - this.flick;
      if (k < 0.5) this.hum = [0.9, 0.1, 0.7, 0, 0.5, 0][Math.floor(k / 0.08)] ?? 0;
      else this.flick = -1;
    } else if (!this.opts.reduced) {
      this.hum = Math.max(0, Math.sin(t * 0.7) * Math.sin(t * 3.1) - 0.97) * 4;
    }
    this.applyAnim();
    this.sheet?.update(t);
    this.frame();
    if (this.opts.onFrame && this.sheet) {
      // the toe the tag hangs from: top of the right foot, at the sheet's end
      const top = this.sheet.topAt(0.09, L - 0.07);
      this.sheet.mesh.localToWorld(this.toeW.set(0.09, top - 0.015, -0.07));
      const pt = this.stage.project(this.toeW);
      this.opts.onFrame({ toe: pt, open: this.anim.slide });
    }
  }

  dispose() {
    this.tl?.kill();
    gsap.killTweensOf(this.anim);
    if (this.sheet) gsap.killTweensOf([this.sheet, this.sheet.mesh.position]);
    this.stage.engine.retire(this.doorHi);
    this.envRT.dispose();
  }
}
