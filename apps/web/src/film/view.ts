import * as THREE from "three";
import { filmPixelRatio } from "./device";
import type { Drawable, Engine } from "./engine";
import {
  BEAM_LENGTH,
  BONE_UNDER_SKIN,
  compositeMaterial,
  FILM_BASE,
  LENS_RADIUS,
  type CompositeMaterial,
} from "./shaders";

// A Film_View is one 3D film on a screen. It has its own camera, render
// targets, composite material and 2D canvas, and borrows the engine's one
// renderer and shared Skeleton for each frame it draws.

/** Where the Skeleton sits in the film: centre and height as fractions of the canvas. */
export type Frame = { cx: number; cy: number; h: number; wMax?: number };

/**
 * A camera move on a full film, read each frame: 0 keeps the film's own
 * framing, 1 is a close-up on the middle of `target`. With `to` and `mix` the
 * close-up slides from one set of fractures to another.
 */
export type Aim = {
  amount: number;
  target: string[];
  to?: string[];
  mix?: number;
  /** How much of the scene the close-up spans, in scene units */
  span: number;
  /** Where the close-up sits in the film */
  frame: Frame;
  /** Scene units the camera sinks, so the Skeleton rises out of the top of the film */
  rise: number;
};

/** A point in CSS pixels from the canvas's top left corner. */
export type ScreenPoint = { x: number; y: number };

export type Pose = {
  rotX: number;
  rotY: number;
  /** Per fracture, 0 broken to 1 set */
  heal: Record<string, number>;
  /** Draw every fracture (true), or the listed ones, as never broken */
  plain: boolean | string[];
  /** Share of the parts shown, top down, for the bone-by-bone scan */
  reveal: number;
  /** Index in the scan order of the part the scan line is on, or -1 */
  flash: number;
  jaw: number;
  skullYaw: number;
  skullPitch: number;
  blink: number;
  /** The package under the pointer */
  hover: string | null;
  hideArms: boolean;
};

export function basePose(): Pose {
  return {
    rotX: 0.04,
    rotY: -0.12,
    heal: {},
    plain: false,
    reveal: 1,
    flash: -1,
    jaw: 0,
    skullYaw: 0,
    skullPitch: 0,
    blink: 0,
    hover: null,
    hideArms: false,
  };
}

export type FilmOptions = {
  mode: "full" | "closeup";
  frame: (w: number, h: number) => Frame;
  reduced: boolean;
  /** The Landing hero's soft tissue */
  skin?: boolean;
  /** A second exposure: "follow" inside `followEl`, "ghost" laid over the first */
  second?: { mode: "follow" | "ghost"; pose: Partial<Pose> };
  /** The fracture, or the middle of several, that a close-up centres on */
  closeupTarget?: string | string[];
  /** How much of the scene a close-up spans, in scene units */
  closeupSpan?: number;
  pose?: Partial<Pose>;
  turn?: { base: number; amp: number; speed: number };
  autoScan?: boolean;
  /**
   * Opt in to drawing only while something moves: the turn, a scan pass, a screen that says it
   * is busy, or an invalidate. Without it a film draws every frame while on screen.
   */
  keepAlive?: () => boolean;
  /** The turn eases to a stop: it starts settling `after` ms and is still `over` ms later. */
  settleTurn?: { after: number; over: number };
  /** Each drawn frame: the fractures and the skull in CSS pixels, and the canvas size */
  onFrame?: (points: Record<string, ScreenPoint>, w: number, h: number) => void;
};

/** What a screen's timeline drives, besides the pose. */
export type FilmState = {
  expose: number;
  /** Scan line height in UV, 1 at the top; above 1 or below 0 is off the film */
  scan: number;
  scanOn: number;
  fog: number;
  scanAuto: boolean;
  /** Whether the `turn` option moves the Skeleton */
  turn: boolean;
  /** Lens centre in UV and radius in CSS pixels */
  lens: { x: number; y: number; r: number; on: number };
  boneUnderSkin: number;
  /** Skin films: how much the scan beam sees through the skin */
  beam: number;
  beamLength: number;
  /** Which auto scan pass is running, 0 for the first */
  pass: number;
  /**
   * Skin films: the performance.now() time the first pass may start. The
   * screen sets it once the film is exposed, so a slow first frame cannot put
   * the beam ahead of the film. 0 until then.
   */
  beamFrom: number;
  ghost: { x: number; y: number };
  ghostMix: number;
  /** How far the ghost has faded in over the first exposure, 0 to 1 */
  ghostIn: number;
  /** Whether a ghost second exposure is drawn; a film that uses it only for a while turns it off between */
  secondOn: boolean;
  /** A camera move a screen drives each frame, or null for the fixed framing */
  aim: Aim | null;
  tint: THREE.Color;
  base: THREE.Color;
};

const CAMERA_FOV = 30;
const CAMERA_NEAR = 0.1;
const CAMERA_FAR = 100;
const SAMPLES = 4;
// The scan line starts above the film, so nothing shows before a scan.
const SCAN_OFF = 1.2;
// Frames a new or resized view draws even under reduced motion.
const DIRTY_ON_START = 3;
const DIRTY_ON_CHANGE = 2;

// A close-up looks at the break from the side, with the arms out of the way.
const CLOSEUP_POSE: Partial<Pose> = { rotX: 0.02, rotY: -0.42, hideArms: true };
const CLOSEUP_TARGET = "url-regex";
const CLOSEUP_SPAN = 2.6;
const CLOSEUP_LIFT = 0.05;
// The widest the Skeleton may be, as a share of the film, unless the frame says.
const WIDTH_MAX = 0.92;
// The full film's camera stands this far behind the distance that fits the Skeleton.
const CAMERA_BACK = 1.2;

export class FilmView implements Drawable {
  readonly canvas: HTMLCanvasElement;
  readonly opts: FilmOptions;
  readonly camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR);
  readonly pose: Pose = basePose();
  readonly state: FilmState = {
    expose: 1,
    scan: SCAN_OFF,
    scanOn: 0,
    fog: 0,
    scanAuto: false,
    turn: true,
    lens: { x: -1, y: -1, r: LENS_RADIUS, on: 0 },
    boneUnderSkin: BONE_UNDER_SKIN,
    beam: 0,
    beamLength: BEAM_LENGTH,
    pass: 0,
    beamFrom: 0,
    ghost: { x: 0, y: 0 },
    ghostMix: 0,
    ghostIn: 1,
    secondOn: true,
    aim: null,
    tint: new THREE.Color(1, 1, 1),
    base: new THREE.Color(...FILM_BASE),
  };
  /** For a "follow" second exposure: the element whose box shows the second film. */
  followEl: HTMLElement | null = null;
  /** For a "follow" second exposure: show the second film over the whole canvas. */
  followFull = false;
  /** Resolves one frame after the first draw, so an opening starts on a film already on screen. */
  readonly ready: Promise<void>;
  /** Buffer size in pixels, and canvas size in CSS pixels */
  w = 1;
  h = 1;
  cssW = 1;
  cssH = 1;
  pixelRatio = 1;
  disposed = false;

  private readonly engine: Engine;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bones: THREE.WebGLRenderTarget;
  private readonly second: THREE.WebGLRenderTarget | null;
  private readonly skin: THREE.WebGLRenderTarget | null;
  private readonly composite: CompositeMaterial;
  private readonly resizeObserver: ResizeObserver;
  private readonly intersectionObserver: IntersectionObserver;
  private readonly startedAt = performance.now();
  private onScreen = true;
  private dirty = DIRTY_ON_START;
  private drawn = false;
  private resolveReady: (() => void) | null = null;
  private readonly point = new THREE.Vector3();
  private readonly aimFrom = new THREE.Vector3();
  private readonly aimTo = new THREE.Vector3();

  constructor(engine: Engine, canvas: HTMLCanvasElement, opts: FilmOptions) {
    this.engine = engine;
    this.canvas = canvas;
    this.opts = opts;
    this.ready = new Promise((resolve) => (this.resolveReady = resolve));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("A Film_View canvas already has a WebGL context.");
    this.ctx = ctx;

    const targetOptions = { type: THREE.HalfFloatType, samples: SAMPLES };
    this.bones = new THREE.WebGLRenderTarget(4, 4, targetOptions);
    this.second = opts.second ? new THREE.WebGLRenderTarget(4, 4, targetOptions) : null;
    this.skin = opts.skin ? new THREE.WebGLRenderTarget(4, 4, targetOptions) : null;
    // A sampler with no texture is invalid, so unused inputs read the bones.
    this.composite = compositeMaterial(
      {
        bones: this.bones.texture,
        second: (this.second ?? this.bones).texture,
        skin: (this.skin ?? this.bones).texture,
      },
      Boolean(opts.skin),
    );

    this.state.scanAuto = Boolean(opts.autoScan);
    if (opts.mode === "closeup") {
      Object.assign(this.pose, CLOSEUP_POSE);
      this.state.turn = false;
    }
    if (opts.turn) this.pose.rotY = opts.turn.base;
    if (opts.pose) Object.assign(this.pose, opts.pose);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.box());
    this.intersectionObserver = new IntersectionObserver((entries) => {
      this.onScreen = entries[entries.length - 1]?.isIntersecting ?? true;
      if (this.onScreen) this.invalidate();
    });
    this.intersectionObserver.observe(canvas);
    this.resize();
  }

  /** Asks for `frames` more draws. Under reduced motion a view draws only then. */
  invalidate(frames = DIRTY_ON_CHANGE): void {
    this.dirty = Math.max(this.dirty, frames);
  }

  /**
   * The element whose size the film takes: the canvas itself, which the
   * stylesheet sizes. On a phone the Landing canvas is only the band above
   * the copy; sizing from its parent drew the whole film squashed into that
   * band and put the fracture rings on the copy below it.
   */
  private box(): HTMLElement {
    return this.canvas;
  }

  resize(): void {
    if (this.disposed) return;
    const box = this.box();
    this.cssW = Math.max(1, box.clientWidth);
    this.cssH = Math.max(1, box.clientHeight);
    this.pixelRatio = filmPixelRatio();
    this.w = Math.max(1, Math.round(this.cssW * this.pixelRatio));
    this.h = Math.max(1, Math.round(this.cssH * this.pixelRatio));
    if (this.canvas.width !== this.w || this.canvas.height !== this.h) {
      this.canvas.width = this.w;
      this.canvas.height = this.h;
    }
    this.bones.setSize(this.w, this.h);
    this.second?.setSize(this.w, this.h);
    this.skin?.setSize(this.w, this.h);
    this.composite.uniforms.uRes.value.set(this.w, this.h);
    this.composite.uniforms.uDpr.value = this.pixelRatio;
    this.engine.ensureBuffer(this.w, this.h);
    this.frameCamera();
    this.invalidate(DIRTY_ON_START);
  }

  /** Points the camera so the Skeleton, or the close-up target, sits where `frame` says. */
  frameCamera(): void {
    const cam = this.camera;
    const w = this.cssW;
    const h = this.cssH;
    cam.aspect = w / h;
    const frame = this.opts.frame(w, h);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const skeleton = this.engine.skeleton;
    if (this.opts.mode === "closeup") {
      this.engine.applyPose(this.pose);
      const ids = ([] as string[]).concat(this.opts.closeupTarget ?? CLOSEUP_TARGET);
      const target = new THREE.Vector3();
      let found = 0;
      for (const id of ids) {
        const fracture = skeleton.fractures[id];
        if (!fracture) continue;
        target.add(fracture.anchor.getWorldPosition(this.point));
        found++;
      }
      if (found) target.divideScalar(found);
      const span = this.opts.closeupSpan ?? CLOSEUP_SPAN;
      const distance = span / (frame.h * 2 * tanHalf);
      cam.position.set(target.x, target.y + CLOSEUP_LIFT, target.z + distance);
      cam.lookAt(target.x, target.y + CLOSEUP_LIFT, target.z);
    } else {
      const { y, z } = this.fullCamera(frame);
      cam.position.set(0, y, z);
      cam.lookAt(0, y, 0);
    }
    // Moves the projection, not the camera, so the film keeps its perspective.
    cam.setViewOffset(w, h, (0.5 - frame.cx) * w, (0.5 - frame.cy) * h, w, h);
    cam.updateProjectionMatrix();
  }

  /** The full film's camera height and distance, so the Skeleton fits `frame`. */
  private fullCamera(frame: Frame): { y: number; z: number } {
    const cam = this.camera;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const box = this.engine.skeleton.box;
    const size = box.getSize(this.aimFrom);
    const sizeX = size.x;
    const sizeY = size.y;
    const centreY = box.getCenter(this.aimFrom).y;
    let distance = sizeY / frame.h / (2 * tanHalf);
    const widthMax = frame.wMax ?? WIDTH_MAX;
    const seenWidth = 2 * distance * tanHalf * cam.aspect;
    if (sizeX / seenWidth > widthMax) distance = sizeX / widthMax / (2 * tanHalf * cam.aspect);
    return { y: centreY, z: distance + CAMERA_BACK };
  }

  /** The middle of some fractures in the current pose, written into `out`. */
  private middleOf(ids: string[], out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 0);
    let found = 0;
    for (const id of ids) {
      const fracture = this.engine.skeleton.fractures[id];
      if (!fracture) continue;
      out.add(fracture.anchor.getWorldPosition(this.point));
      found++;
    }
    return found ? out.divideScalar(found) : out;
  }

  /** Blends the full framing with a close-up, as `state.aim` says. Runs after the pose is set. */
  private aimCamera(aim: Aim): void {
    const cam = this.camera;
    const w = this.cssW;
    const h = this.cssH;
    const own = this.opts.frame(w, h);
    const full = this.fullCamera(own);
    const target = this.middleOf(aim.target, this.aimTo);
    if (aim.to && aim.mix) target.lerp(this.middleOf(aim.to, this.aimFrom), aim.mix);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const near = aim.span / (aim.frame.h * 2 * tanHalf);
    const a = aim.amount;
    const x = target.x * a;
    const y = full.y + (target.y + CLOSEUP_LIFT - full.y) * a - aim.rise;
    const lookZ = target.z * a;
    const z = full.z + (lookZ + near - full.z) * a;
    cam.position.set(x, y, z);
    cam.lookAt(x, y, lookZ);
    const cx = own.cx + (aim.frame.cx - own.cx) * a;
    const cy = own.cy + (aim.frame.cy - own.cy) * a;
    cam.setViewOffset(w, h, (0.5 - cx) * w, (0.5 - cy) * h, w, h);
    cam.updateProjectionMatrix();
  }

  /** True when this frame should be drawn. Moves the turn and the auto scan on. */
  tick(now: number): boolean {
    if (this.disposed || !this.onScreen) return false;
    if (this.opts.reduced) {
      if (this.dirty <= 0) return false;
      this.dirty--;
      return true;
    }
    let moving = false;
    const turn = this.opts.turn;
    if (turn && this.state.turn) {
      const age = now - this.startedAt;
      const settle = this.opts.settleTurn;
      // The amplitude fades to nothing, so the turn slows and stops at its base angle.
      const left = settle ? Math.min(1, Math.max(0, 1 - (age - settle.after) / settle.over)) : 1;
      this.pose.rotY = turn.base + turn.amp * left * Math.sin((age / 1000) * turn.speed);
      if (left === 0) this.state.turn = false;
      moving = true;
    }
    if (this.state.scanAuto) {
      this.engine.advanceScan(this, now - this.startedAt, now);
      // A skin film scans once; a bone film keeps cycling.
      moving ||= this.opts.skin ? this.state.scanOn > 0 || !this.state.beamFrom : true;
    }
    if (!this.opts.keepAlive) return true;
    if (moving || this.opts.keepAlive()) return true;
    if (this.dirty > 0) {
      this.dirty--;
      return true;
    }
    return false;
  }

  /** The follow box in UV, or null when it is off the film. */
  private followRect(): [number, number, number, number] | null {
    if (this.followFull) return [0, 0, 1, 1];
    if (!this.followEl) return null;
    const c = this.canvas.getBoundingClientRect();
    const r = this.followEl.getBoundingClientRect();
    if (r.width < 1 || c.width < 1) return null;
    const x0 = (r.left - c.left) / c.width;
    const x1 = (r.right - c.left) / c.width;
    const y0 = 1 - (r.bottom - c.top) / c.height;
    const y1 = 1 - (r.top - c.top) / c.height;
    if (x0 >= 1 || x1 <= 0 || y0 >= 1 || y1 <= 0) return null;
    return [x0, y0, x1, y1];
  }

  draw(now: number): void {
    const engine = this.engine;
    const r = engine.renderer;
    const u = this.composite.uniforms;
    const st = this.state;

    engine.applyPose(this.pose);
    if (st.aim) this.aimCamera(st.aim);
    r.setRenderTarget(this.bones);
    r.clear();
    r.render(engine.skeletonScene, this.camera);

    if (this.skin) {
      r.setRenderTarget(this.skin);
      r.clear();
      r.render(engine.skinScene, this.camera);
    }

    let secondMode = 0;
    const second = this.opts.second;
    if (this.second && second && st.secondOn) {
      const rect = second.mode === "follow" ? this.followRect() : null;
      if (second.mode === "ghost" || rect) {
        engine.applyPose({ ...this.pose, ...second.pose, heal: { ...this.pose.heal, ...second.pose.heal } });
        r.setRenderTarget(this.second);
        r.clear();
        r.render(engine.skeletonScene, this.camera);
        secondMode = second.mode === "ghost" ? 2 : 1;
        if (rect) u.uFollowRect.value.set(...rect);
      }
    }

    if (this.opts.onFrame) {
      if (secondMode) engine.applyPose(this.pose);
      const points: Record<string, ScreenPoint> = {};
      const project = (o: THREE.Object3D, id: string) => {
        o.getWorldPosition(this.point).project(this.camera);
        points[id] = { x: ((this.point.x + 1) / 2) * this.cssW, y: ((1 - this.point.y) / 2) * this.cssH };
      };
      for (const [id, fracture] of Object.entries(engine.skeleton.fractures)) project(fracture.anchor, id);
      project(engine.skeleton.skull, "skull");
      this.opts.onFrame(points, this.cssW, this.cssH);
    }

    u.uSecondMode.value = secondMode;
    // Still grain under reduced motion, so a redraw does not flicker.
    u.uTime.value = this.opts.reduced ? 0 : now / 1000;
    u.uScan.value = st.scan;
    u.uScanOn.value = st.scanOn;
    u.uExpose.value = st.expose;
    u.uFog.value = st.fog;
    u.uGhostShift.value.set(st.ghost.x, st.ghost.y);
    u.uGhostMix.value = st.ghostMix;
    u.uGhostIn.value = st.ghostIn;
    u.uLens.value.set(st.lens.x, st.lens.y, st.lens.r * this.pixelRatio);
    u.uLensOn.value = st.lens.on;
    u.uBoneUnderSkin.value = st.boneUnderSkin;
    u.uBeam.value = st.beam;
    u.uBeamLen.value = st.beamLength;
    u.uTint.value.set(st.tint.r, st.tint.g, st.tint.b);
    u.uBase.value.set(st.base.r, st.base.g, st.base.b);

    engine.composite(this.composite, this.w, this.h);
    this.ctx.drawImage(r.domElement, 0, engine.bufferHeight - this.h, this.w, this.h, 0, 0, this.w, this.h);

    if (!this.drawn) {
      this.drawn = true;
      requestAnimationFrame(() => requestAnimationFrame(() => this.markReady()));
    }
  }

  /** The package under a client point, or null. */
  pick(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((clientY - rect.top) / rect.height) * 2 + 1;
    if (x < -1 || x > 1 || y < -1 || y > 1) return null;
    this.engine.applyPose(this.pose);
    const ray = this.engine.raycaster;
    ray.setFromCamera(new THREE.Vector2(x, y), this.camera);
    for (const hit of ray.intersectObjects(this.engine.skeleton.tagged, false)) {
      const pkg: unknown = hit.object.userData.pkg;
      if (hit.object.visible && typeof pkg === "string") return pkg;
    }
    return null;
  }

  private markReady(): void {
    this.resolveReady?.();
    this.resolveReady = null;
  }

  /** Stops the observers and frees this view's targets and material. The shared scenes stay. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.markReady();
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    this.engine.remove(this);
    this.composite.dispose();
    this.bones.dispose();
    this.second?.dispose();
    this.skin?.dispose();
  }
}
