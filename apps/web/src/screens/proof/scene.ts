import { gsap } from "gsap";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { shadowMapSize } from "../../film/device";
import type { StageView } from "../../film/room/stage";
import { basePose, type Pose } from "../../film/view";
import { ease, sec } from "../../motion/tokens";

// The darkroom in 3D: a brass plate frame on a bench under the safelight.
// The plate holds two films, the old one behind and the fixed one in front,
// both real X-ray exposures of the app's skeleton (rendered by the same
// renderer into two targets). As the replay count runs they slide into line.
// A mismatch leaves the ghost shifted. In front sits a developing tray; on a
// fail a face shows in it for a moment.

export type DarkroomOpts = {
  reduced: boolean;
  // which fracture the plate shows
  plate: string;
  // the public revival page: no tray scare, a smaller frame
  tray: boolean;
  frame: (w: number, h: number) => { fx: number; fy: number };
};

const PW = 1.9;
const PH = 1.3;
const FW = 2.24;
const FH = 1.64;
const FRAME_Y = 0.98;
const FILM_W = 1024;
const FILM_H = Math.round((FILM_W * PH) / PW);

// How far the ghost film sits off the plate when the films are not in line.
const GHOST_X = 0.07;
const GHOST_Y = -0.025;
// Gains of the two films on the plate (the ghost one fades as they lock).
const FRONT_GAIN = 0.62;
const FRONT_GAIN_FLOOR = 0.12;
const BACK_GAIN = 0.78;
const BACK_GAIN_DROP = 0.18;
const BASE_GAIN = 0.5;
const SAFE_LIGHT = 26;
const LAMP_GLOW = 0.8;

// Positions inside the safelight stutter, in seconds: the light drops to a
// level, comes back, drops again, comes back.
const STUTTER: readonly (readonly [at: number, level: number])[] = [
  [0.6, 0.4],
  [0.68, 1],
  [0.8, 0.55],
  [0.86, 1],
];
// How far the frame shakes at the clunk, and how fast.
const SHAKE_TURNS = 18;
const SHAKE_SIZE = 0.012;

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

function roundRect(s: THREE.Shape | THREE.Path, w: number, h: number, r: number) {
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
}

// ---------- the film: bone exposure on film base, in safelight ----------

const filmVert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const filmFrag = /* glsl */ `
  uniform sampler2D tBone;
  uniform float uBase;
  uniform float uGain;
  uniform vec3 uTint;
  uniform float uDev;
  uniform float uTime;
  varying vec2 vUv;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  void main() {
    float bone = texture2D(tBone, vUv).r;
    float v = 1.0 - exp(-bone * 1.3 * uDev);
    float mot = noise(vUv * vec2(4.0, 3.0)) * 0.6 + noise(vUv * vec2(14.0, 10.0)) * 0.4;
    vec3 base = vec3(0.05, 0.016, 0.014) * (0.85 + 0.3 * mot) * uBase;
    vec3 col = base + uTint * v * uGain;
    float a = uBase > 0.5 ? 1.0 : clamp(v * 1.4, 0.0, 1.0);
    gl_FragColor = vec4(col, a);
  }
`;

// ---------- the tray: dark developer with the safelight on it, and a face ----------

const liquidFrag = /* glsl */ `
  uniform float uTime;
  uniform float uFace;
  uniform sampler2D tFace;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv;
    float r = sin((uv.x * 22.0 + uv.y * 9.0) + uTime * 1.3) * 0.5 + sin((uv.y * 25.0 - uv.x * 7.0) - uTime * 1.1) * 0.5;
    vec3 col = vec3(0.045, 0.012, 0.01);
    // the safelight caught in the surface, a long smear that ripples
    float glint = smoothstep(0.82, 1.0, 1.0 - abs(uv.y - 0.72 - r * 0.01) * 6.0) * smoothstep(0.1, 0.4, uv.x) * smoothstep(0.95, 0.6, uv.x);
    col += vec3(0.55, 0.06, 0.03) * glint * 0.6;
    col += vec3(0.08, 0.01, 0.01) * r * 0.25;
    // the face: a positive image rising in the developer
    vec2 fuv = uv + vec2(r * 0.004, r * 0.003);
    float f = texture2D(tFace, fuv).r;
    col += vec3(1.0, 0.5, 0.42) * f * uFace * 1.4;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function faceTex() {
  return canvasTex(
    512,
    352,
    (g) => {
      g.fillStyle = "#000";
      g.fillRect(0, 0, 512, 352);
      g.filter = "blur(3px)";
      g.translate(256, 180);
      // a long face, hollow cheeks, eyes and an open mouth (the dark parts are holes)
      const grd = g.createRadialGradient(0, -10, 10, 0, 0, 150);
      grd.addColorStop(0, "rgba(255,255,255,0.95)");
      grd.addColorStop(0.7, "rgba(255,255,255,0.55)");
      grd.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(0, 0, 150, 168, 0, 0, Math.PI * 2);
      g.fill();
      g.globalCompositeOperation = "destination-out";
      g.fillStyle = "#000";
      g.beginPath();
      g.ellipse(-58, -40, 40, 46, 0.15, 0, Math.PI * 2);
      g.ellipse(58, -40, 40, 46, -0.15, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.ellipse(0, 92, 34, 52, 0, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 0.6;
      g.beginPath();
      g.ellipse(-104, 40, 22, 56, 0.1, 0, Math.PI * 2);
      g.ellipse(104, 40, 22, 56, -0.1, 0, Math.PI * 2);
      g.fill();
    },
    false,
  );
}

function plaster(seed: number) {
  const r = rand(seed);
  const t = canvasTex(1024, 1024, (g) => {
    g.fillStyle = "#7a7470";
    g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 5000; i++) {
      const v = 90 + Math.round(r() * 60);
      g.fillStyle = `rgba(${v},${v - 4},${v - 8},${0.05 + r() * 0.1})`;
      g.fillRect(r() * 1024, r() * 1024, 1 + r() * 6, 1 + r() * 6);
    }
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(30,24,20,${0.04 + r() * 0.08})`;
      g.beginPath();
      g.ellipse(r() * 1024, r() * 1024, 20 + r() * 120, 10 + r() * 80, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    // drips of chemical stain down from a shelf line
    for (let i = 0; i < 14; i++) {
      const x = r() * 1024;
      g.fillStyle = `rgba(40,30,22,${0.06 + r() * 0.08})`;
      g.fillRect(x, 0, 2 + r() * 4, 200 + r() * 600);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function plaqueTex(text: string, sub: string) {
  return canvasTex(1024, 160, (g) => {
    g.fillStyle = "#b8955c";
    g.fillRect(0, 0, 1024, 160);
    g.fillStyle = "#3a2810";
    g.textAlign = "center";
    g.font = '800 72px "Big Shoulders Display"';
    g.fillText(text, 512, 88);
    g.font = '500 26px "Martian Mono"';
    g.fillText(sub, 512, 134);
  });
}

// A film material keeps its gain uniform, so the scene can change it without
// reading the uniform map by name.
type Gain = { value: number };

function filmMat(t: THREE.Texture, base: number, gain: number, tint: THREE.Color) {
  const g: Gain = { value: gain };
  const material = new THREE.ShaderMaterial({
    vertexShader: filmVert,
    fragmentShader: filmFrag,
    uniforms: {
      tBone: { value: t },
      uBase: { value: base },
      uGain: g,
      uTint: { value: tint },
      uDev: { value: 1 },
      uTime: { value: 0 },
    },
    transparent: base < 0.5,
    depthWrite: base > 0.5,
    blending: base < 0.5 ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  return { material, gain: g };
}

export class Darkroom {
  stage: StageView;
  opts: DarkroomOpts;
  root = new THREE.Group();
  frameGroup = new THREE.Group();
  ghost = { x: GHOST_X, y: GHOST_Y, mix: 1 };
  dev = { v: 1 };
  private rtOld: THREE.WebGLRenderTarget;
  private rtNew: THREE.WebGLRenderTarget;
  private boneCam = new THREE.PerspectiveCamera(30, PW / PH, 0.1, 100);
  private filmsDone = false;
  private back: THREE.Mesh;
  private front: THREE.Mesh;
  private backGain: Gain;
  private frontGain: Gain;
  private liquid: THREE.Mesh | null = null;
  private liquidTime: Gain = { value: 0 };
  private liquidFace: Gain = { value: 0 };
  private faceT: THREE.Texture | null = null;
  private envRT: THREE.WebGLRenderTarget;
  private anchorUv = new THREE.Vector2(0.5, 0.5);
  private par = { x: 0, y: 0, tx: 0, ty: 0 };
  private face = { v: 0 };
  private tl: gsap.core.Timeline | null = null;
  private flicker: gsap.core.Timeline | null = null;
  private shake = { v: 0 };
  private focusW = new THREE.Vector3(0, 0.95, 0);
  private camOff = new THREE.Vector3(0, 1.35, 5.6);
  private safe: THREE.SpotLight;
  private lamp: THREE.MeshStandardMaterial;
  private on = { v: 1 };

  constructor(stage: StageView, opts: DarkroomOpts) {
    this.stage = stage;
    this.opts = opts;
    const scene = stage.scene;
    scene.background = new THREE.Color(0x0a0202);
    scene.add(this.root);
    stage.expose = 1.08;
    stage.camera.fov = 30;
    stage.focus.set(0.5, 0.5);
    const rtOpts = { type: THREE.HalfFloatType, samples: 4 };
    this.rtOld = new THREE.WebGLRenderTarget(FILM_W, FILM_H, rtOpts);
    this.rtNew = new THREE.WebGLRenderTarget(FILM_W, FILM_H, rtOpts);

    // ---------- the room ----------
    const wallMap = plaster(5);
    wallMap.repeat.set(2, 1.2);
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 5),
      new THREE.MeshStandardMaterial({ map: wallMap, roughness: 0.95, color: 0x8a8580 }),
    );
    wall.position.set(0, 2.1, -0.75);
    wall.receiveShadow = true;
    this.root.add(wall);
    const benchTop = new THREE.Mesh(
      new RoundedBoxGeometry(6, 0.08, 2.2, 3, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x2a2624, roughness: 0.55, metalness: 0.1 }),
    );
    benchTop.position.set(0, -0.04, 0.3);
    benchTop.receiveShadow = true;
    this.root.add(benchTop);

    // ---------- the brass frame ----------
    const outer = new THREE.Shape();
    roundRect(outer, FW, FH, 0.12);
    const hole = new THREE.Path();
    roundRect(hole, PW - 0.02, PH - 0.02, 0.3);
    outer.holes.push(hole);
    const frameGeo = new THREE.ExtrudeGeometry(outer, {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.018,
      bevelSegments: 5,
      curveSegments: 32,
    });
    const hammer = canvasTex(
      512,
      512,
      (g) => {
        const r = rand(17);
        g.fillStyle = "#7a7a7a";
        g.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 1800; i++) {
          const v = 90 + Math.round(r() * 110);
          g.fillStyle = `rgba(${v},${v},${v},0.35)`;
          g.beginPath();
          g.arc(r() * 512, r() * 512, 2 + r() * 7, 0, Math.PI * 2);
          g.fill();
        }
      },
      false,
    );
    hammer.wrapS = hammer.wrapT = THREE.RepeatWrapping;
    hammer.repeat.set(2, 2);
    const brass = new THREE.MeshStandardMaterial({ color: 0xc89b55, metalness: 1, roughness: 0.42, roughnessMap: hammer });
    const frame = new THREE.Mesh(frameGeo, brass);
    frame.castShadow = true;
    frame.receiveShadow = true;
    this.frameGroup.add(frame);
    // backing board
    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(FW - 0.06, FH - 0.06, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x120a08, roughness: 0.9 }),
    );
    backing.position.z = -0.02;
    this.frameGroup.add(backing);
    // the two films
    const back = filmMat(this.rtOld.texture, 1, BACK_GAIN, new THREE.Color(1.0, 0.36, 0.3));
    const front = filmMat(this.rtNew.texture, 0, FRONT_GAIN, new THREE.Color(1.0, 0.62, 0.52));
    this.backGain = back.gain;
    this.frontGain = front.gain;
    this.back = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), back.material);
    this.back.position.z = 0.012;
    this.front = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), front.material);
    this.front.position.z = 0.024;
    this.front.renderOrder = 1;
    this.frameGroup.add(this.back, this.front);
    // glass over both, with the room in it
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(PW, PH),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.06,
        metalness: 0,
        transparent: true,
        opacity: 0.08,
        clearcoat: 1,
        depthWrite: false,
      }),
    );
    glass.position.z = 0.034;
    glass.renderOrder = 2;
    this.frameGroup.add(glass);
    // brass plaque under the window
    const plaque = new THREE.Mesh(new RoundedBoxGeometry(0.72, 0.11, 0.012, 2, 0.004), [
      brass,
      brass,
      brass,
      brass,
      new THREE.MeshStandardMaterial({ map: plaqueTex("LICH DARKROOM", "PLATE 01 · DOUBLE EXPOSURE"), metalness: 0.9, roughness: 0.38 }),
      brass,
    ]);
    plaque.position.set(0, -FH / 2 + 0.01, 0.085);
    plaque.castShadow = true;
    this.frameGroup.add(plaque);
    // the stand: two feet and a strut
    const foot = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.06, 0.5, 2, 0.015), brass);
    for (const x of [-0.82, 0.82]) {
      const f = foot.clone();
      f.position.set(x, -FH / 2 - 0.02, 0.05);
      f.castShadow = true;
      this.frameGroup.add(f);
    }
    this.frameGroup.position.set(0, FRAME_Y, 0);
    this.frameGroup.rotation.x = -0.07;
    this.root.add(this.frameGroup);

    // ---------- clothes line with films drying ----------
    const line = new THREE.Mesh(
      new THREE.CylinderGeometry(0.004, 0.004, 7, 6),
      new THREE.MeshStandardMaterial({ color: 0x3a3330, roughness: 0.8 }),
    );
    line.rotation.z = Math.PI / 2;
    line.position.set(0, 1.7, -0.5);
    this.root.add(line);
    const clipMat = new THREE.MeshStandardMaterial({ color: 0x9a8f86, metalness: 0.8, roughness: 0.4 });
    // the films hang to the right of the plate, above the tray, so the plate
    // and the report pegged under it have the left of the room
    const drying: { x: number; rz: number; tex: THREE.Texture }[] = [
      { x: 1.56, rz: -0.05, tex: this.rtNew.texture },
      { x: 2.2, rz: 0.04, tex: this.rtOld.texture },
      { x: 2.84, rz: -0.03, tex: this.rtNew.texture },
    ];
    for (const d of drying) {
      const film = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.46),
        filmMat(d.tex, 1, BASE_GAIN, new THREE.Color(0.9, 0.3, 0.26)).material,
      );
      film.position.set(d.x, 1.42, -0.52);
      film.rotation.z = d.rz;
      this.root.add(film);
      const clip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.03), clipMat);
      clip.position.set(d.x, 1.67, -0.5);
      this.root.add(clip);
    }

    // ---------- the developing tray ----------
    if (opts.tray) {
      const tray = new THREE.Group();
      const enamel = new THREE.MeshStandardMaterial({ color: 0x8f8a84, roughness: 0.55, metalness: 0 });
      const TW = 1.16;
      const TD = 0.66;
      const TH = 0.09;
      const wallT = 0.025;
      const bottom = new THREE.Mesh(new RoundedBoxGeometry(TW, 0.02, TD, 2, 0.008), enamel);
      bottom.position.y = 0.01;
      tray.add(bottom);
      const walls: [number, number, number, number, number][] = [
        [0, TH / 2, -TD / 2 + wallT / 2, TW, wallT],
        [0, TH / 2, TD / 2 - wallT / 2, TW, wallT],
        [-TW / 2 + wallT / 2, TH / 2, 0, wallT, TD],
        [TW / 2 - wallT / 2, TH / 2, 0, wallT, TD],
      ];
      for (const [x, y, z, w, d] of walls) {
        const m = new THREE.Mesh(new RoundedBoxGeometry(w, TH, d, 2, 0.008), enamel);
        m.position.set(x, y, z);
        m.castShadow = true;
        m.receiveShadow = true;
        tray.add(m);
      }
      this.faceT = faceTex();
      const liquid = new THREE.Mesh(
        new THREE.PlaneGeometry(TW - wallT * 2, TD - wallT * 2),
        new THREE.ShaderMaterial({
          vertexShader: filmVert,
          fragmentShader: liquidFrag,
          uniforms: { uTime: this.liquidTime, uFace: this.liquidFace, tFace: { value: this.faceT } },
        }),
      );
      liquid.rotation.x = -Math.PI / 2;
      liquid.position.y = TH * 0.62;
      tray.add(liquid);
      this.liquid = liquid;
      // on the bench to the right, clear of the report pegged under the plate
      tray.position.set(1.6, 0, 0.95);
      tray.rotation.y = -0.3;
      this.root.add(tray);
      // tongs resting on the rim
      const tongs = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.012, 0.03), new THREE.MeshStandardMaterial({ color: 0xc9c2b8, roughness: 0.5 }));
      tongs.position.set(1.05, TH + 0.008, 0.72);
      tongs.rotation.y = -0.7;
      tongs.castShadow = true;
      this.root.add(tongs);
    }

    // ---------- the safelight ----------
    this.lamp = new THREE.MeshStandardMaterial({ color: 0x1a0402, emissive: 0xd8200c, emissiveIntensity: LAMP_GLOW });
    const housing = new THREE.Mesh(
      new RoundedBoxGeometry(0.56, 0.4, 0.2, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x1b1a19, roughness: 0.5, metalness: 0.4 }),
    );
    housing.position.set(-0.7, 2.3, -0.62);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.28), this.lamp);
    lens.position.set(-0.7, 2.3, -0.525);
    this.root.add(housing, lens);
    this.safe = new THREE.SpotLight(0xff2a14, SAFE_LIGHT, 0, 0.75, 0.75, 1.6);
    this.safe.position.set(-0.7, 2.3, -0.3);
    this.safe.target.position.set(0.3, 0.5, 0.6);
    this.safe.castShadow = true;
    this.safe.shadow.mapSize.setScalar(shadowMapSize());
    this.safe.shadow.bias = -0.0008;
    this.safe.shadow.radius = 5;
    this.root.add(this.safe, this.safe.target);
    // a weak fill from the open tank, so the frame never goes black
    const fill = new THREE.PointLight(0xff3a20, 1.6, 0, 2);
    fill.position.set(-1.6, 1.3, 1.8);
    this.root.add(fill);
    const hemi = new THREE.HemisphereLight(0x501008, 0x050101, 0.35);
    this.root.add(hemi);

    // ---------- environment for the brass ----------
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.BoxGeometry(10, 5, 10), new THREE.MeshBasicMaterial({ color: 0x140403, side: THREE.BackSide })));
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 0.8, 0.4), side: THREE.DoubleSide }),
    );
    strip.position.set(2, 2.2, 1.5);
    strip.lookAt(0, 1, 0);
    envScene.add(strip);
    this.envRT = stage.engine.pmrem().fromScene(envScene, 0.04);
    envScene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mesh = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) stage.engine.retire(material);
    });
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.7;

    this.applyGhost();
    this.frame();
  }

  // The X-ray films: the skeleton, broken and healed, rendered once.
  beforeRender(r: THREE.WebGLRenderer) {
    if (this.filmsDone) return;
    this.filmsDone = true;
    const engine = this.stage.engine.engine;
    const target = engine.skeleton.fractures[this.opts.plate];
    // A package the skeleton has no break for leaves both films blank.
    if (!target) return;
    const pose: Pose = { ...basePose(), rotX: 0.02, rotY: -0.42, hideArms: true };
    engine.applyPose(pose);
    const p = target.anchor.getWorldPosition(new THREE.Vector3());
    const cam = this.boneCam;
    const span = 2.0;
    const dist = span / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
    cam.position.set(p.x + 0.12, p.y + 0.02, p.z + dist);
    cam.lookAt(p.x + 0.12, p.y + 0.02, p.z);
    cam.updateMatrixWorld();
    const v = p.clone().project(cam);
    this.anchorUv.set((v.x + 1) / 2, (v.y + 1) / 2);
    const prevClear = r.getClearColor(new THREE.Color());
    r.setClearColor(0x000000, 1);
    r.setRenderTarget(this.rtOld);
    r.clear();
    r.render(engine.skeletonScene, cam);
    engine.applyPose({ ...pose, heal: { [this.opts.plate]: 1 } });
    r.setRenderTarget(this.rtNew);
    r.clear();
    r.render(engine.skeletonScene, cam);
    r.setClearColor(prevClear, 1);
  }

  private applyGhost() {
    const g = this.ghost;
    this.back.position.x = g.x * PW * 0.5;
    this.back.position.y = g.y * PH * 0.5;
    this.front.position.x = -g.x * PW * 0.5;
    this.front.position.y = -g.y * PH * 0.5;
    this.frontGain.value = FRONT_GAIN * g.mix + FRONT_GAIN_FLOOR;
    this.backGain.value = BACK_GAIN - BACK_GAIN_DROP * (1 - g.mix);
  }

  // k = 1 fully apart, 0 locked in line.
  setApart(k: number) {
    this.ghost.x = GHOST_X * k;
    this.ghost.y = GHOST_Y * k;
    this.stage.invalidate();
  }

  // The films lock: a small clunk of the frame.
  clunk() {
    if (this.opts.reduced) return;
    gsap.fromTo(this.shake, { v: 1 }, { v: 0, duration: sec("--dur-proof-shake"), ease: ease("--ease-js-pencil") });
  }

  // On a fail, a face shows in the developer for a moment.
  showFace() {
    if (this.opts.reduced || !this.liquid) return;
    this.tl?.kill();
    this.tl = gsap
      .timeline()
      .to(this.face, { v: 1, duration: sec("--dur-proof-face-in"), ease: ease("--ease-js-proof-in") })
      .to(
        this.face,
        { v: 0, duration: sec("--dur-proof-face-out"), ease: ease("--ease-js-proof-out") },
        `+=${sec("--dur-proof-face-hold")}`,
      );
    // the safelight stutters as it goes
    this.flicker?.kill();
    const flicker = gsap.timeline();
    for (const [at, level] of STUTTER) flicker.set(this.on, { v: level }, at);
    this.flicker = flicker;
  }

  // Screen point of the fracture on the plate (where a mismatch shows).
  markPoint() {
    const u = this.anchorUv;
    const local = new THREE.Vector3((u.x - 0.5) * PW + this.front.position.x, (u.y - 0.5) * PH + this.front.position.y, 0.03);
    const w = this.frameGroup.localToWorld(local);
    return this.stage.project(w);
  }

  plateRect() {
    const tl = this.stage.project(this.frameGroup.localToWorld(new THREE.Vector3(-FW / 2, FH / 2, 0)));
    const br = this.stage.project(this.frameGroup.localToWorld(new THREE.Vector3(FW / 2, -FH / 2, 0)));
    return { left: tl.x, top: tl.y, right: br.x, bottom: br.y };
  }

  pointer(nx: number, ny: number) {
    this.par.tx = nx;
    this.par.ty = ny;
  }

  frame() {
    const s = this.stage;
    const f = this.opts.frame(s.cssW, s.cssH);
    const cam = s.camera;
    const narrow = s.cssW / s.cssH < 1.2;
    cam.fov = narrow ? 42 : 30;
    cam.position.copy(this.focusW).add(this.camOff);
    cam.position.x += this.par.x * 0.16;
    cam.position.y += this.par.y * 0.08;
    cam.lookAt(this.focusW);
    cam.setViewOffset(s.cssW, s.cssH, (0.5 - f.fx) * s.cssW, (0.5 - f.fy) * s.cssH, s.cssW, s.cssH);
    cam.updateProjectionMatrix();
    s.focus.set(f.fx, 1 - f.fy);
  }

  update(t: number, dt: number) {
    const reduced = this.opts.reduced;
    if (!reduced) {
      const p = this.par;
      p.x += (p.tx - p.x) * Math.min(1, dt * 2.2);
      p.y += (p.ty - p.y) * Math.min(1, dt * 2.2);
    }
    this.applyGhost();
    this.frameGroup.position.z = Math.sin(this.shake.v * SHAKE_TURNS) * this.shake.v * SHAKE_SIZE;
    const hum = reduced ? 1 : 1 - Math.max(0, Math.sin(t * 0.6) * Math.sin(t * 2.7) - 0.96) * 3;
    this.safe.intensity = SAFE_LIGHT * this.on.v * hum;
    this.lamp.emissiveIntensity = LAMP_GLOW * this.on.v * hum;
    this.liquidTime.value = reduced ? 0 : t;
    this.liquidFace.value = this.face.v;
    this.frame();
  }

  dispose() {
    this.tl?.kill();
    this.flicker?.kill();
    gsap.killTweensOf(this.ghost);
    gsap.killTweensOf(this.shake);
    gsap.killTweensOf(this.face);
    gsap.killTweensOf(this.on);
    this.rtOld.dispose();
    this.rtNew.dispose();
    this.faceT?.dispose();
    this.envRT.dispose();
  }
}
