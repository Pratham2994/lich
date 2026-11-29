import * as THREE from "three";
import { gsap } from "gsap";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { shadowMapSize } from "../../film/device";
import type { StageView } from "../../film/room/stage";
import { ease, sec } from "../../motion/tokens";

// The séance table in 3D: a talking board on a dark table, three candles and
// a planchette with a glass window. The planchette spells a recorded call
// letter by letter, then glides to the answer. When idle it drifts a little
// after the cursor (it never moves the cursor). All geometry and textures are
// made here; nothing is loaded.

export type Frame = { fx: number; fy: number };
export type SeanceOpts = {
  reduced: boolean;
  // candles lit (a soul exists) or out (nothing recorded yet)
  lit: boolean;
  frame: (w: number, h: number) => Frame;
};

/** One board character, or YES, NO, GOODBYE, THROWS, NULL. */
export type Stop = string;

const BW = 3.0;
const BD = 2.0;
const TOP = 0.05;
const CW = 2048;
const CH = Math.round((CW * BD) / BW);

// Positions inside the candle entrance and the spelling timeline.
const CANDLE_AT = 0.1;
const CANDLE_GAP = 0.22;
/** Extra glide time per unit of board distance, up to --dur-soul-glide-max. */
const GLIDE_PER_UNIT = 0.32;
const LOOP_DX = 0.07;
const LOOP_DZ = 0.05;
const YAW_FACTOR = 0.18;
const YAW_LIMIT = 0.22;
const YAW_SETTLED = 0.3;
const WOBBLE_LIFT = 0.004;
const GUST_LENGTH = 1.6;
const GUST_DEPTH = 0.75;

type Pt = { x: number; y: number };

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
  if (!g) throw new Error("A 2D canvas is not available");
  draw(g);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- the board face: layout once, drawn twice (colour and bump) ----------

type Glyph = { ch: string; x: number; y: number; rot: number; size: number; font: string };

function layout() {
  const glyphs: Glyph[] = [];
  const pos: Record<string, Pt> = {};
  const disp = (s: number) => `800 ${s}px "Big Shoulders Display"`;
  const arc = (chars: string, cx: number, cy: number, r: number, spread: number, size: number) => {
    const n = chars.length;
    for (let i = 0; i < n; i++) {
      const ch = chars.charAt(i);
      const a = -spread / 2 + (spread * i) / (n - 1);
      const x = cx + Math.sin(a) * r;
      const y = cy - Math.cos(a) * r;
      glyphs.push({ ch, x, y, rot: a, size, font: disp(size) });
      pos[ch] = { x, y: y - size * 0.36 };
    }
  };
  arc("ABCDEFGHIJKLM", CW / 2, 1780, 1240, 1.12, 132);
  arc("NOPQRSTUVWXYZ", CW / 2, 1780, 1060, 1.2, 132);
  const row = (chars: string[], y: number, x0: number, x1: number, size: number, font: string) => {
    chars.forEach((ch, i) => {
      const x = x0 + ((x1 - x0) * i) / (chars.length - 1);
      glyphs.push({ ch, x, y, rot: 0, size, font });
      pos[ch] = { x, y: y - size * 0.36 };
    });
  };
  row("1234567890".split(""), 990, 600, 1448, 104, disp(104));
  row(["(", ")", ".", ",", "'", "/", "-", "_", "=", ":"], 1090, 660, 1388, 84, `500 84px "Martian Mono"`);
  pos.YES = { x: 380, y: 236 };
  pos.NO = { x: CW - 380, y: 236 };
  pos.GOODBYE = { x: CW / 2, y: 1186 };
  pos.THROWS = { x: 300, y: 1196 };
  pos.NULL = { x: CW - 300, y: 1196 };
  const rest: Pt = { x: CW / 2, y: 760 };
  pos.REST = rest;
  return { glyphs, pos, rest };
}

const LAYOUT = layout();

function skull(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.beginPath();
  g.moveTo(-30, 8);
  g.bezierCurveTo(-34, -30, -18, -44, 0, -44);
  g.bezierCurveTo(18, -44, 34, -30, 30, 8);
  g.lineTo(22, 14);
  g.lineTo(20, 28);
  g.lineTo(-20, 28);
  g.lineTo(-22, 14);
  g.closePath();
  g.fill();
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.ellipse(-12, -8, 8, 9.5, 0, 0, Math.PI * 2);
  g.ellipse(12, -8, 8, 9.5, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(0, 2);
  g.lineTo(-4, 11);
  g.lineTo(4, 11);
  g.closePath();
  g.fill();
  g.fillRect(-12, 19, 3, 9);
  g.fillRect(-4, 19, 3, 9);
  g.fillRect(4, 19, 3, 9);
  g.fillRect(11, 19, 3, 9);
  g.restore();
}

function drawFace(g: CanvasRenderingContext2D, ink: string, bump: boolean) {
  const r = rand(7);
  g.save();
  g.fillStyle = ink;
  g.strokeStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  // border: a double rule with notched corners
  const rule = (inset: number, w: number) => {
    g.lineWidth = w;
    const c = 46;
    g.beginPath();
    g.moveTo(inset + c, inset);
    g.lineTo(CW - inset - c, inset);
    g.lineTo(CW - inset, inset + c);
    g.lineTo(CW - inset, CH - inset - c);
    g.lineTo(CW - inset - c, CH - inset);
    g.lineTo(inset + c, CH - inset);
    g.lineTo(inset, CH - inset - c);
    g.lineTo(inset, inset + c);
    g.closePath();
    g.stroke();
  };
  rule(52, 7);
  rule(74, 2.5);
  // title
  g.font = '800 168px "Big Shoulders Display"';
  g.fillText("LICH", CW / 2, 300);
  g.font = '500 30px "Martian Mono"';
  g.fillText("A TALKING BOARD FOR DEAD PACKAGES", CW / 2, 352);
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(CW / 2 - 330, 378);
  g.lineTo(CW / 2 + 330, 378);
  g.stroke();
  // YES and NO, each with an eye: open and shut
  g.font = '800 150px "Big Shoulders Display"';
  g.fillText("YES", 380, 290);
  g.fillText("NO", CW - 380, 290);
  const eye = (x: number, y: number, open: boolean) => {
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(x - 50, y);
    g.quadraticCurveTo(x, y - (open ? 38 : 26), x + 50, y);
    if (open) g.quadraticCurveTo(x, y + 38, x - 50, y);
    g.stroke();
    if (open) {
      g.beginPath();
      g.arc(x, y, 14, 0, Math.PI * 2);
      g.fill();
    } else {
      for (let i = -2; i <= 2; i++) {
        g.beginPath();
        g.moveTo(x + i * 18, y - 8 + Math.abs(i) * 3);
        g.lineTo(x + i * 22, y + 12);
        g.stroke();
      }
    }
  };
  eye(380, 132, true);
  eye(CW - 380, 132, false);
  // the letters
  for (const gl of LAYOUT.glyphs) {
    g.save();
    g.translate(gl.x, gl.y);
    g.rotate(gl.rot);
    g.font = gl.font;
    g.fillText(gl.ch, 0, 0);
    g.restore();
  }
  // GOOD BYE, THROWS with a skull, NULL with an empty ring
  g.font = '800 112px "Big Shoulders Display"';
  g.fillText("GOOD BYE", CW / 2, 1226);
  g.font = '800 64px "Big Shoulders Display"';
  g.fillText("THROWS", 300, 1268);
  g.fillText("NULL", CW - 300, 1268);
  skull(g, 300, 1172, 1.6);
  g.lineWidth = 9;
  g.beginPath();
  g.arc(CW - 300, 1150, 44, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(CW - 340, 1196);
  g.lineTo(CW - 260, 1104);
  g.stroke();
  // small flourishes beside the title
  g.lineWidth = 3;
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(CW / 2 + s * 200, 250);
    g.bezierCurveTo(CW / 2 + s * 280, 200, CW / 2 + s * 360, 290, CW / 2 + s * 470, 240);
    g.stroke();
    g.beginPath();
    g.arc(CW / 2 + s * 476, 238, 7, 0, Math.PI * 2);
    g.fill();
  }
  // maker's mark
  g.font = '500 20px "Martian Mono"';
  g.fillText("MADE IN THE BASEMENT · NO. 13 · ASK ONLY WHAT YOUR TESTS ASKED", CW / 2, 1276);
  if (!bump) {
    // wear: ink rubbed thin where hands rest and the planchette slides
    g.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.25})`;
      const x = r() * CW;
      const y = r() * CH;
      g.fillRect(x, y, 1 + r() * 5, 1 + r() * 3);
    }
  }
  g.restore();
}

function boardColour() {
  const r = rand(21);
  return canvasTex(CW, CH, (g) => {
    g.fillStyle = "#d6c8aa";
    g.fillRect(0, 0, CW, CH);
    // grain running the long way
    for (let i = 0; i < 900; i++) {
      const y = r() * CH;
      const a = 0.03 + r() * 0.07;
      g.strokeStyle = r() > 0.5 ? `rgba(92,60,30,${a})` : `rgba(255,240,210,${a * 0.8})`;
      g.lineWidth = 1 + r() * 4;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= CW; x += 128) g.lineTo(x, y + Math.sin(x * 0.004 + i) * 6 + (r() - 0.5) * 3);
      g.stroke();
    }
    // a worn, lighter patch in the middle where the planchette slides
    const wear = g.createRadialGradient(CW / 2, CH * 0.58, 80, CW / 2, CH * 0.58, CW * 0.48);
    wear.addColorStop(0, "rgba(240,228,200,0.28)");
    wear.addColorStop(1, "rgba(240,228,200,0)");
    g.fillStyle = wear;
    g.fillRect(0, 0, CW, CH);
    // age at the edges
    const age = g.createRadialGradient(CW / 2, CH / 2, CH * 0.4, CW / 2, CH / 2, CW * 0.62);
    age.addColorStop(0, "rgba(60,34,14,0)");
    age.addColorStop(1, "rgba(60,34,14,0.55)");
    g.fillStyle = age;
    g.fillRect(0, 0, CW, CH);
    // candle wax and old rings
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(80,48,20,${0.04 + r() * 0.08})`;
      g.beginPath();
      g.ellipse(r() * CW, r() * CH, 10 + r() * 70, 6 + r() * 40, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = "rgba(70,40,18,0.16)";
    g.lineWidth = 5;
    g.beginPath();
    g.arc(CW * 0.84, CH * 0.73, 74, 0.3, 5.6);
    g.stroke();
    drawFace(g, "#24160c", false);
  });
}

function boardBump() {
  return canvasTex(
    CW / 2,
    CH / 2,
    (g) => {
      g.fillStyle = "#fff";
      g.fillRect(0, 0, CW / 2, CH / 2);
      g.scale(0.5, 0.5);
      g.filter = "blur(2px)";
      drawFace(g, "#000", true);
    },
    false,
  );
}

function woodTex(seed: number, base: string, dark: string) {
  const r = rand(seed);
  const t = canvasTex(1024, 1024, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 520; i++) {
      const y = r() * 1024;
      g.strokeStyle = dark;
      g.globalAlpha = 0.08 + r() * 0.25;
      g.lineWidth = 1 + r() * 6;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= 1024; x += 64) g.lineTo(x, y + Math.sin(x * 0.006 + i * 0.7) * 10);
      g.stroke();
    }
    g.globalAlpha = 1;
    // knots
    for (let k = 0; k < 3; k++) {
      const x = r() * 1024;
      const y = r() * 1024;
      for (let i = 0; i < 9; i++) {
        g.strokeStyle = dark;
        g.globalAlpha = 0.12;
        g.lineWidth = 2;
        g.beginPath();
        g.ellipse(x, y, 10 + i * 9, 4 + i * 4, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------- candle flame: a camera-facing teardrop that flickers ----------

const flameVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const flameFrag = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uOn;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv - vec2(0.5, 0.0);
    float t = uTime * 7.0 + uSeed * 10.0;
    // the tip sways and the body breathes
    p.x -= sin(t * 0.9 + vUv.y * 3.0) * 0.06 * vUv.y * vUv.y;
    float h = 0.82 + 0.1 * sin(t * 1.3) + 0.05 * sin(t * 3.1);
    float y = vUv.y / h;
    float w = 0.44 * pow(max(0.0, 1.0 - y), 0.62) * smoothstep(-0.02, 0.22, y);
    float d = abs(p.x) / max(w, 0.0001);
    float body = (1.0 - smoothstep(0.55, 1.0, d)) * step(y, 1.0);
    float core = (1.0 - smoothstep(0.0, 0.6, d)) * smoothstep(0.1, 0.3, y) * (1.0 - smoothstep(0.35, 0.7, y));
    float blue = (1.0 - smoothstep(0.0, 0.16, y)) * (1.0 - smoothstep(0.3, 0.9, d)) * smoothstep(0.0, 0.05, y);
    vec3 col = vec3(1.0, 0.45, 0.12) * body * 1.7 + vec3(1.0, 0.82, 0.55) * core * 1.1 + vec3(0.25, 0.35, 1.0) * blue * 0.9;
    float a = clamp(body + blue * 0.5, 0.0, 1.0) * uOn;
    gl_FragColor = vec4(col * a, a);
  }
`;

type Candle = {
  group: THREE.Group;
  flame: THREE.Mesh;
  light: THREE.PointLight;
  base: number;
  seed: number;
  on: { v: number };
  uTime: { value: number };
  uOn: { value: number };
};

export class Seance {
  readonly stage: StageView;
  readonly opts: SeanceOpts;
  readonly root = new THREE.Group();
  readonly planchette = new THREE.Group();
  readonly candles: Candle[] = [];
  readonly pos = { x: 0, z: 0, yaw: 0, lift: 0 };
  busy = false;
  private readonly rest = new THREE.Vector2();
  private readonly drift = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly par = { x: 0, y: 0, tx: 0, ty: 0 };
  private tl: gsap.core.Timeline | null = null;
  private enter: gsap.core.Timeline | null = null;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly ray = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP);
  private time = 0;
  private gustAt = -10;
  private readonly focusW = new THREE.Vector3(0.05, 0, 0.12);
  private readonly camOff = new THREE.Vector3(0, 4.7, 3.55);

  constructor(stage: StageView, opts: SeanceOpts) {
    this.stage = stage;
    this.opts = opts;
    const scene = stage.scene;
    scene.background = new THREE.Color(0x070504);
    scene.fog = new THREE.Fog(0x070504, 4.2, 9);
    scene.add(this.root);
    stage.expose = opts.lit ? 1.05 : 0.9;
    stage.camera.fov = 32;
    stage.camera.near = 0.05;
    stage.camera.far = 30;

    // ---------- table ----------
    const tableMap = woodTex(3, "#3a2214", "#120804");
    tableMap.repeat.set(3, 3);
    const tableRough = woodTex(5, "#9a9a9a", "#e8e8e8");
    tableRough.colorSpace = THREE.NoColorSpace;
    tableRough.repeat.set(3, 3);
    const table = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 12),
      new THREE.MeshStandardMaterial({ map: tableMap, roughnessMap: tableRough, roughness: 0.75, metalness: 0 }),
    );
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    this.root.add(table);

    // ---------- the board ----------
    const boardMat = new THREE.MeshStandardMaterial({
      map: boardColour(),
      bumpMap: boardBump(),
      bumpScale: 1.6,
      roughness: 0.58,
      metalness: 0,
    });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.5 });
    const board = new THREE.Mesh(new RoundedBoxGeometry(BW, TOP, BD, 4, 0.014), [
      sideMat,
      sideMat,
      boardMat,
      sideMat,
      sideMat,
      sideMat,
    ]);
    board.position.y = TOP / 2;
    board.castShadow = true;
    board.receiveShadow = true;
    this.root.add(board);

    // ---------- the planchette ----------
    this.buildPlanchette();
    const rest = this.boardPoint("REST");
    this.rest.set(rest.x, rest.z);
    this.pos.x = rest.x;
    this.pos.z = rest.z;

    // ---------- candles ----------
    const spots: [number, number, number, number][] = [
      // x, z, height, light
      [-1.0, -1.32, 0.62, 1],
      [1.76, -0.92, 0.44, 0.8],
      [1.84, 0.82, 0.3, 0.6],
    ];
    spots.forEach(([x, z, h, k], i) => this.candles.push(this.buildCandle(x, z, h, k, i)));

    const hemi = new THREE.HemisphereLight(opts.lit ? 0x6a4a30 : 0x2a3440, 0x060403, opts.lit ? 0.18 : 0.5);
    this.root.add(hemi);
    if (!opts.lit) {
      // no candles: only a thin cold light from a door left ajar
      const moon = new THREE.SpotLight(0x9fb0c8, 6, 0, 0.5, 0.9, 1.4);
      moon.position.set(-3.5, 3.2, 1.5);
      moon.target.position.set(0.2, 0, 0);
      moon.castShadow = true;
      moon.shadow.mapSize.setScalar(shadowMapSize());
      this.root.add(moon, moon.target);
    }

    // ---------- environment for the brass and the glass ----------
    const envScene = new THREE.Scene();
    const envBox = new THREE.Mesh(
      new THREE.BoxGeometry(10, 5, 10),
      new THREE.MeshBasicMaterial({ color: 0x0c0806, side: THREE.BackSide }),
    );
    envScene.add(envBox);
    const bulbs: [number, number][] = [
      [-2, -1],
      [2, -1],
      [2, 1],
    ];
    for (const [x, z] of bulbs) {
      const b = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 12, 8),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 4.2, 1.4) }),
      );
      b.position.set(x, 1, z);
      envScene.add(b);
    }
    const pm = stage.engine.pmrem();
    this.envRT = pm.fromScene(envScene, 0.04);
    envScene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        stage.engine.retire(m.material as THREE.Material);
      }
    });
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = opts.lit ? 0.5 : 0.25;

    this.applyPos();
    this.frame();
  }

  // World position on the board top for a character or a named spot.
  boardPoint(stop: Stop) {
    const p = LAYOUT.pos[stop] ?? LAYOUT.rest;
    return { x: (p.x / CW - 0.5) * BW, z: (p.y / CH - 0.5) * BD };
  }

  private buildPlanchette() {
    const s = new THREE.Shape();
    // a heart, point towards the top of the board, the window in its wide part
    s.moveTo(0, 0.33);
    s.bezierCurveTo(0.05, 0.26, 0.25, 0.08, 0.25, -0.06);
    s.bezierCurveTo(0.25, -0.2, 0.14, -0.25, 0.08, -0.25);
    s.bezierCurveTo(0.03, -0.25, 0.0, -0.21, 0, -0.19);
    s.bezierCurveTo(0, -0.21, -0.03, -0.25, -0.08, -0.25);
    s.bezierCurveTo(-0.14, -0.25, -0.25, -0.2, -0.25, -0.06);
    s.bezierCurveTo(-0.25, 0.08, -0.05, 0.26, 0, 0.33);
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.082, 0, Math.PI * 2, true);
    s.holes.push(hole);
    const geo = new THREE.ExtrudeGeometry(s, {
      depth: 0.03,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 4,
      curveSegments: 48,
    });
    geo.rotateX(-Math.PI / 2);
    const wood = woodTex(11, "#4a2614", "#1a0904");
    wood.repeat.set(2.4, 2.4);
    const body = new THREE.Mesh(
      geo,
      new THREE.MeshPhysicalMaterial({ map: wood, color: 0xc8a888, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
    );
    body.position.y = 0.03;
    body.castShadow = true;
    body.receiveShadow = true;
    this.planchette.add(body);
    // brass ring and glass window
    const brass = new THREE.MeshStandardMaterial({ color: 0xc9a066, metalness: 1, roughness: 0.3 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.086, 0.011, 12, 64), brass);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.074;
    ring.castShadow = true;
    this.planchette.add(ring);
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.082, 0.082, 0.006, 48),
      new THREE.MeshPhysicalMaterial({
        color: 0xfff4e0,
        roughness: 0.04,
        metalness: 0,
        transparent: true,
        opacity: 0.16,
        clearcoat: 1,
        depthWrite: false,
      }),
    );
    glass.position.y = 0.068;
    glass.renderOrder = 2;
    this.planchette.add(glass);
    // a hairline across the glass to read the letter by
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.002, 0.004), new THREE.MeshBasicMaterial({ color: 0x8a1c12 }));
    hair.position.y = 0.07;
    this.planchette.add(hair);
    // three felt feet
    const felt = new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 1 });
    const feet: [number, number][] = [
      [0, -0.26],
      [0.17, 0.12],
      [-0.17, 0.12],
    ];
    for (const [x, z] of feet) {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.03, 16), felt);
      f.position.set(x, 0.015, z);
      f.castShadow = true;
      this.planchette.add(f);
    }
    this.planchette.position.y = TOP;
    this.root.add(this.planchette);
  }

  private buildCandle(x: number, z: number, h: number, k: number, i: number): Candle {
    const r = rand(40 + i);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    // brass dish
    const dishPts = [
      new THREE.Vector2(0, 0.004),
      new THREE.Vector2(0.2, 0.004),
      new THREE.Vector2(0.215, 0.018),
      new THREE.Vector2(0.21, 0.03),
      new THREE.Vector2(0.18, 0.022),
      new THREE.Vector2(0.1, 0.02),
      new THREE.Vector2(0.09, 0.06),
      new THREE.Vector2(0, 0.06),
    ];
    const brass = new THREE.MeshStandardMaterial({ color: 0xb38a52, metalness: 1, roughness: 0.34 });
    const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPts, 48), brass);
    dish.receiveShadow = true;
    group.add(dish);
    // wax: a melted top, drips down the side
    const R = 0.068 + r() * 0.012;
    const wax: THREE.Vector2[] = [new THREE.Vector2(0, 0.06), new THREE.Vector2(R + 0.004, 0.06)];
    for (let j = 1; j <= 10; j++) wax.push(new THREE.Vector2(R * (1 - j * 0.002), 0.06 + (h * j) / 10));
    wax.push(
      new THREE.Vector2(R * 0.9, 0.06 + h + 0.006),
      new THREE.Vector2(R * 0.55, 0.06 + h - 0.014),
      new THREE.Vector2(0, 0.06 + h - 0.022),
    );
    const waxGeo = new THREE.LatheGeometry(wax, 48);
    // uneven rim
    const p = waxGeo.attributes.position;
    if (!p) throw new Error("The wax has no positions");
    for (let j = 0; j < p.count; j++) {
      const y = p.getY(j);
      if (y > 0.06 + h - 0.03) {
        const a = Math.atan2(p.getZ(j), p.getX(j));
        p.setY(j, y + Math.sin(a * 3 + i) * 0.01 + Math.sin(a * 7) * 0.004);
      }
    }
    waxGeo.computeVertexNormals();
    // the melted pool on top sits right under the flame: keep it from burning out white
    const cols = new Float32Array(p.count * 3);
    for (let j = 0; j < p.count; j++) {
      const rr = Math.hypot(p.getX(j), p.getZ(j));
      const shade = p.getY(j) > 0.06 + h - 0.035 ? (rr < R * 0.8 ? 0.06 : 0.14) : 1;
      cols[j * 3] = cols[j * 3 + 1] = cols[j * 3 + 2] = shade;
    }
    waxGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    const glow = canvasTex(4, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      // v runs up the profile; the top cap is the last few rows (the canvas top)
      gr.addColorStop(0, "#1a0a02");
      gr.addColorStop(0.12, "#1a0a02");
      gr.addColorStop(0.16, "#ff9a40");
      gr.addColorStop(0.32, "#4a2206");
      gr.addColorStop(0.55, "#000");
      g.fillStyle = gr;
      g.fillRect(0, 0, 4, 256);
    });
    const waxMat = new THREE.MeshPhysicalMaterial({
      specularIntensity: 0.25,
      color: 0xe9dcc2,
      vertexColors: true,
      roughness: 0.72,
      emissive: 0xffffff,
      emissiveMap: glow,
      emissiveIntensity: this.opts.lit ? 0.55 : 0,
    });
    // the candles cast no shadows: their own flame sits just above the rim
    const body = new THREE.Mesh(waxGeo, waxMat);
    body.receiveShadow = true;
    group.add(body);
    const dripMat = waxMat.clone();
    dripMat.vertexColors = false;
    for (let d = 0; d < 4; d++) {
      const a = r() * Math.PI * 2;
      const len = 0.06 + r() * h * 0.5;
      const drip = new THREE.Mesh(new THREE.CapsuleGeometry(0.012 + r() * 0.006, len, 4, 8), dripMat);
      drip.position.set(Math.cos(a) * R * 0.96, 0.06 + h - len / 2 - 0.045, Math.sin(a) * R * 0.96);
      group.add(drip);
    }
    // wick
    const wick = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.004, 0.03, 6), new THREE.MeshBasicMaterial({ color: 0x0a0604 }));
    wick.position.y = 0.06 + h - 0.008;
    group.add(wick);
    // flame
    const uTime = { value: 0 };
    const uOn = { value: this.opts.lit ? 1 : 0 };
    const mat = new THREE.ShaderMaterial({
      vertexShader: flameVert,
      fragmentShader: flameFrag,
      uniforms: { uTime, uSeed: { value: r() }, uOn },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const flame = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.27), mat);
    flame.geometry.translate(0, 0.13, 0);
    flame.position.y = 0.06 + h - 0.006;
    group.add(flame);
    const light = new THREE.PointLight(0xffbd78, 0, 0, 2);
    light.position.y = 0.06 + h + 0.17;
    if (i === 0) {
      light.castShadow = true;
      light.shadow.mapSize.setScalar(shadowMapSize());
      light.shadow.bias = -0.003;
      light.shadow.radius = 4;
      light.shadow.camera.near = 0.05;
    }
    group.add(light);
    this.root.add(group);
    return { group, flame, light, base: 2.6 * k, seed: r() * 100, on: { v: this.opts.lit ? 1 : 0 }, uTime, uOn };
  }

  // The entrance: the candles catch one by one.
  start() {
    if (this.opts.reduced || !this.opts.lit) return;
    const tl = gsap.timeline();
    this.candles.forEach((c, i) => {
      c.on.v = 0;
      tl.to(
        c.on,
        { v: 1, duration: sec("--dur-soul-candle"), ease: ease("--ease-js-soul-candle") },
        CANDLE_AT + i * CANDLE_GAP,
      );
    });
    this.enter = tl;
  }

  private applyPos() {
    const p = this.planchette;
    const x = this.pos.x + this.drift.x;
    const z = this.pos.z + this.drift.z;
    p.position.set(x, TOP + this.pos.lift, z);
    p.rotation.y = this.pos.yaw;
  }

  // Spell a list of stops, one by one. onStop fires as each one is reached.
  spell(stops: Stop[], onStop: (i: number) => void, onDone: () => void) {
    this.tl?.kill();
    this.busy = true;
    const a = this.pos;
    // the drift is folded into the start position so nothing jumps
    a.x += this.drift.x;
    a.z += this.drift.z;
    this.drift.x = this.drift.z = this.drift.tx = this.drift.tz = 0;
    if (this.opts.reduced) {
      const last = this.boardPoint(stops[stops.length - 1] ?? "REST");
      a.x = last.x;
      a.z = last.z;
      a.yaw = 0;
      stops.forEach((_, i) => onStop(i));
      this.busy = false;
      onDone();
      this.applyPos();
      this.stage.invalidate();
      return;
    }
    const tl = gsap.timeline({
      onComplete: () => {
        this.busy = false;
        onDone();
      },
    });
    const glideBase = sec("--dur-soul-glide-base");
    const glideMax = sec("--dur-soul-glide-max");
    const loopOut = sec("--dur-soul-loop-out");
    const loopBack = sec("--dur-soul-loop-back");
    const wobble = sec("--dur-soul-wobble");
    const pause = sec("--dur-soul-pause");
    const pauseLast = sec("--dur-soul-pause-last");
    let px = a.x;
    let pz = a.z;
    let prev: Stop | null = null;
    stops.forEach((s, i) => {
      const t = this.boardPoint(s);
      const dx = t.x - px;
      const dz = t.z - pz;
      const d = Math.hypot(dx, dz);
      if (s === prev) {
        // the same letter twice: a small loop off it and back on
        tl.to(a, { x: t.x + LOOP_DX, z: t.z + LOOP_DZ, duration: loopOut, ease: ease("--ease-js-soul-loop") });
        tl.to(a, { x: t.x, z: t.z, duration: loopBack, ease: ease("--ease-js-soul-candle") });
      } else {
        const yaw = THREE.MathUtils.clamp(Math.atan2(-dx, -dz) * YAW_FACTOR, -YAW_LIMIT, YAW_LIMIT);
        const dur = glideBase + Math.min(glideMax, d * GLIDE_PER_UNIT);
        tl.to(a, { x: t.x, z: t.z, duration: dur, ease: ease("--ease-js-soul-glide") });
        tl.to(a, { yaw, duration: dur * 0.5, ease: ease("--ease-js-soul-yaw-out") }, "<");
        tl.to(a, { yaw: yaw * YAW_SETTLED, duration: dur * 0.5, ease: ease("--ease-js-soul-yaw-in") }, `<${dur * 0.5}`);
      }
      // settles on the letter with a tiny wobble
      tl.call(() => onStop(i));
      tl.to(a, { lift: WOBBLE_LIFT, duration: wobble, yoyo: true, repeat: 1, ease: ease("--ease-js-soul-wobble") });
      tl.to({}, { duration: i === stops.length - 1 ? pauseLast : pause });
      px = t.x;
      pz = t.z;
      prev = s;
    });
    this.tl = tl;
  }

  returnToRest() {
    this.spell(
      ["REST"],
      () => undefined,
      () => undefined,
    );
  }

  // The candles dip, as if a door opened somewhere.
  gust() {
    if (this.opts.reduced) return;
    this.gustAt = this.time;
  }

  // Cursor over the table, in client coordinates; null when it leaves.
  pointer(clientX: number | null, clientY: number | null) {
    if (clientX === null || clientY === null) {
      this.drift.tx = this.drift.tz = 0;
      this.par.tx = this.par.ty = 0;
      return;
    }
    const ndc = this.stage.ndc(clientX, clientY);
    if (!ndc) return;
    this.par.tx = ndc.x;
    this.par.ty = ndc.y;
    this.ray.setFromCamera(ndc, this.stage.camera);
    const hit = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(this.plane, hit)) return;
    // a little way towards the cursor, never all the way
    const dx = hit.x - this.pos.x;
    const dz = hit.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const reach = Math.min(0.16, d * 0.12);
    this.drift.tx = d > 0.001 ? (dx / d) * reach : 0;
    this.drift.tz = d > 0.001 ? (dz / d) * reach : 0;
  }

  frame() {
    const s = this.stage;
    const f = this.opts.frame(s.cssW, s.cssH);
    const cam = s.camera;
    const narrow = s.cssW / s.cssH < 1.2;
    cam.fov = narrow ? 44 : 32;
    cam.position.copy(this.focusW).add(this.camOff);
    cam.position.x += this.par.x * 0.1;
    cam.position.z += -this.par.y * 0.05;
    cam.lookAt(this.focusW);
    cam.setViewOffset(s.cssW, s.cssH, (0.5 - f.fx) * s.cssW, (0.5 - f.fy) * s.cssH, s.cssW, s.cssH);
    cam.updateProjectionMatrix();
    s.focus.set(f.fx, 1 - f.fy);
  }

  update(t: number, dt: number) {
    this.time = t;
    const reduced = this.opts.reduced;
    if (!reduced) {
      const d = this.drift;
      const idle = !this.busy;
      const k = Math.min(1, dt * (idle ? 1.4 : 6));
      d.x += ((idle ? d.tx : 0) - d.x) * k;
      d.z += ((idle ? d.tz : 0) - d.z) * k;
      const p = this.par;
      p.x += (p.tx - p.x) * Math.min(1, dt * 2);
      p.y += (p.ty - p.y) * Math.min(1, dt * 2);
    }
    // a gust: the flames shrink and the light drops for a moment
    let gust = 0;
    const g = t - this.gustAt;
    if (g >= 0 && g < GUST_LENGTH) gust = Math.sin((g / GUST_LENGTH) * Math.PI) * GUST_DEPTH;
    for (const [i, c] of this.candles.entries()) {
      const n = reduced ? 0 : Math.sin(t * 9.1 + c.seed) * 0.05 + Math.sin(t * 23.7 + c.seed * 2) * 0.03 + Math.sin(t * 2.3 + i) * 0.04;
      const on = c.on.v;
      c.light.intensity = c.base * on * (1 + n) * (1 - gust * 0.6);
      c.uTime.value = reduced ? 0.4 + i : t;
      c.uOn.value = on * (1 - gust * 0.5);
      c.flame.scale.set(1, (0.4 + 0.6 * on) * (1 - gust * 0.45), 1);
      // the flame faces the camera around its own axis
      const cp = this.stage.camera.position;
      const wp = c.group.position;
      c.flame.rotation.y = Math.atan2(cp.x - wp.x, cp.z - wp.z);
    }
    this.applyPos();
    this.frame();
  }

  dispose() {
    this.tl?.kill();
    this.enter?.kill();
    gsap.killTweensOf(this.pos);
    for (const c of this.candles) gsap.killTweensOf(c.on);
    this.envRT.dispose();
  }
}
