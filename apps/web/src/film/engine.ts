import * as THREE from "three";
import { sec } from "../motion/tokens";
import { filmPixelRatio } from "./device";
import { boneMaterial, compositeMaterial, type CompositeMaterial } from "./shaders";
import { buildSkeleton, type Skeleton } from "./skeleton";
import { buildSkin } from "./skin";
import { basePose, FilmView, type FilmOptions, type Pose } from "./view";

// The one WebGL renderer for the whole app. Its canvas is never in the page:
// each film draws into the corner of it and copies that corner into its own
// 2D canvas, so any number of films share one context, one compiled set of
// shaders and one Skeleton.

/** Anything the engine draws each frame: a Film_View, or a lit room of a later spec. */
export interface Drawable {
  /** True when this frame should be drawn. */
  tick(now: number): boolean;
  draw(now: number): void;
  invalidate(frames?: number): void;
}

/** Read by the Back flow test and the Perf_Check. */
export type FilmTestHandle = {
  readonly views: number;
  readonly geometries: number;
  readonly textures: number;
  /** performance.now() when the Landing's first scan pass started, or null before */
  readonly openingScanAt: number | null;
};

declare global {
  interface Window {
    __lichFilm?: FilmTestHandle;
  }
}

const SAMPLES = 4;

// The auto scan. A pass sweeps the film top down in SCAN_STEPS steps, each
// snapping into place with a small overshoot; the two factors shape that
// overshoot and SNAP_SPEED is how much of a step the snap takes.
const SCAN_STEPS = 30;
const SNAP_SPEED = 3.5;
const SNAP_CUBE = 2.4;
const SNAP_SQUARE = 1.4;
// Skin films: the first pass opens the whole body behind the line; once the
// line has gone, the skin closes back from the head down. The close time is
// --dur-film-skin-close; the rate in UV per second comes from it, so the
// beam's whole length and its tail margin have run out when the time is up.
// Later passes only glance through the skin.
const FIRST_BEAM = 1;
const FIRST_BEAM_LENGTH = 1.2;
const LATER_BEAM = 0.5;
const LATER_BEAM_LENGTH = 0.16;
// The beam's wake runs this far past the film's foot before the line turns off.
const TAIL_MARGIN = 0.02;

const CONTEXT: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: true,
  stencil: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false,
  powerPreference: "high-performance",
};

/** A renderer, or null when WebGL 2 is missing. Probing first keeps three.js from logging. */
function createRenderer(): THREE.WebGLRenderer | null {
  const canvas = document.createElement("canvas");
  let context: WebGL2RenderingContext | null;
  try {
    context = canvas.getContext("webgl2", CONTEXT);
  } catch {
    return null;
  }
  if (!context) return null;
  try {
    return new THREE.WebGLRenderer({ canvas, context, antialias: false, alpha: false });
  } catch {
    return null;
  }
}

export class Engine {
  private static instance: Engine | null = null;
  private static unavailable = false;

  /** The engine, made on first call, or null when WebGL is missing. Logs nothing. */
  static get(): Engine | null {
    if (Engine.instance) return Engine.instance;
    if (Engine.unavailable) return null;
    const renderer = createRenderer();
    if (!renderer) {
      Engine.unavailable = true;
      return null;
    }
    const engine = new Engine(renderer);
    Engine.instance = engine;
    const handle: FilmTestHandle = Object.freeze({
      get views() {
        return engine.views.size;
      },
      get geometries() {
        return engine.renderer.info.memory.geometries;
      },
      get textures() {
        return engine.renderer.info.memory.textures;
      },
      get openingScanAt() {
        return engine.openingScanAt;
      },
    });
    // Configurable, so a hot reload in development can set it again.
    Object.defineProperty(window, "__lichFilm", { value: handle, writable: false, configurable: true });
    return engine;
  }

  readonly renderer: THREE.WebGLRenderer;
  readonly skeletonScene = new THREE.Scene();
  readonly skinScene = new THREE.Scene();
  readonly skeleton: Skeleton;
  readonly skin: THREE.Group;
  readonly quadScene = new THREE.Scene();
  readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly raycaster = new THREE.Raycaster();
  readonly views = new Set<Drawable>();
  openingScanAt: number | null = null;
  bufferWidth = 1;
  bufferHeight = 1;

  // The quad keeps a composite material of its own for the engine's life, so
  // the composite program stays compiled while no view is mounted.
  private readonly quad: THREE.Mesh;
  private readonly quadMaterial: CompositeMaterial;
  private readonly scanCycle: number;
  private readonly scanSweep: number;
  private readonly skinClose: number;
  /** UV per second at which the skin closes after the first sweep. */
  private readonly skinCloseRate: number;
  private frame = 0;

  private constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 1);
    this.quadMaterial = compositeMaterial({ bones: null, second: null, skin: null }, true);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.quadMaterial);
    this.quadScene.add(this.quad);

    // Hand both film programs to the GPU before building anything: compile()
    // only queues them, and the GPU compiles while the Skeleton and the skin
    // are built below. Compiling on the first frame held the page for close
    // to a second. Bones are compiled into a half-float target and the
    // composite onto the canvas, because three.js keys a program on its target.
    const warmBone = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), boneMaterial(1));
    const warmScene = new THREE.Scene().add(warmBone);
    const warmCamera = new THREE.PerspectiveCamera();
    const compileTarget = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SAMPLES });
    renderer.setRenderTarget(compileTarget);
    renderer.compile(warmScene, warmCamera);
    renderer.setRenderTarget(null);
    renderer.compile(this.quadScene, this.quadCamera);
    renderer.getContext().flush();
    compileTarget.dispose();

    this.skeleton = buildSkeleton();
    this.skeletonScene.add(this.skeleton.group);
    this.skin = buildSkin().group;
    this.skinScene.add(this.skin);
    this.warm();
    warmBone.geometry.dispose();
    warmBone.material.dispose();

    this.scanCycle = sec("--dur-film-scan-cycle");
    this.scanSweep = sec("--dur-film-scan-sweep");
    this.skinClose = sec("--dur-film-skin-close");
    this.skinCloseRate = (FIRST_BEAM_LENGTH + TAIL_MARGIN) / this.skinClose;
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  // Draws the bones, the skin and the composite once into tiny targets.
  // Otherwise the first real draw uploads every geometry and finishes the
  // programs in the middle of a screen's opening. It never reads pixels back:
  // that blocks the main thread on the GPU and makes Chromium log a stall
  // warning, and the draw alone is enough to start the upload and compile.
  private warm(): void {
    const r = this.renderer;
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.set(0, 0, 8);
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SAMPLES });
    // Every part, including the hidden plates and calluses and the parts this
    // small camera cannot see, so no geometry is left to upload later.
    const culled: THREE.Object3D[] = [];
    this.skeleton.group.traverse((o) => {
      o.visible = true;
      if (o.frustumCulled) culled.push(o);
      o.frustumCulled = false;
    });
    r.setRenderTarget(target);
    r.render(this.skeletonScene, camera);
    r.render(this.skinScene, camera);
    for (const o of culled) o.frustumCulled = true;
    this.applyPose(basePose());
    // The hover and scan-line materials only show on a pointer or a scan.
    const extra = new THREE.Scene().add(
      new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.skeleton.hiMat),
      new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.skeleton.flashMat),
    );
    r.render(extra, camera);
    const u = this.quadMaterial.uniforms;
    u.tBones.value = u.tSecond.value = u.tSkin.value = target.texture;
    this.composite(this.quadMaterial, 4, 4);
    u.tBones.value = u.tSecond.value = u.tSkin.value = null;
    for (const child of extra.children) (child as THREE.Mesh).geometry.dispose();
    target.dispose();
    // Size the shared canvas for a full-screen film now, not mid-transition.
    const ratio = filmPixelRatio();
    this.ensureBuffer(Math.round(window.innerWidth * ratio), Math.round(window.innerHeight * ratio));
  }

  /** Makes a Film_View on a canvas in the page and starts drawing it. */
  view(canvas: HTMLCanvasElement, opts: FilmOptions): FilmView {
    const view = new FilmView(this, canvas, opts);
    this.add(view);
    return view;
  }

  add(drawable: Drawable): void {
    this.views.add(drawable);
    this.start();
  }

  remove(drawable: Drawable): void {
    this.views.delete(drawable);
    if (!this.views.size) this.stop();
  }

  /** Grows the shared canvas to hold a film of this many pixels. It never shrinks. */
  ensureBuffer(w: number, h: number): void {
    if (w <= this.bufferWidth && h <= this.bufferHeight) return;
    this.bufferWidth = Math.max(this.bufferWidth, w);
    this.bufferHeight = Math.max(this.bufferHeight, h);
    this.renderer.setSize(this.bufferWidth, this.bufferHeight, false);
  }

  /** Runs a composite into the bottom left w by h pixels of the shared canvas. */
  composite(material: THREE.Material, w: number, h: number): void {
    const r = this.renderer;
    r.setRenderTarget(null);
    r.setViewport(0, 0, w, h);
    r.setScissor(0, 0, w, h);
    r.setScissorTest(true);
    this.quad.material = material;
    r.render(this.quadScene, this.quadCamera);
    r.setScissorTest(false);
    // The quad must not hold a view's material after that view is disposed.
    this.quad.material = this.quadMaterial;
  }

  /** Sets the shared Skeleton and skin to a pose. */
  applyPose(p: Pose): void {
    const s = this.skeleton;
    s.group.rotation.set(p.rotX, p.rotY, 0);
    s.skull.rotation.set(s.skullBaseX + p.skullPitch, p.skullYaw, 0);
    s.jaw.rotation.x = p.jaw;
    s.skullMat.uniforms.uBlink.value = p.blink;
    for (const [id, fracture] of Object.entries(s.fractures)) {
      const plain = p.plain === true || (Array.isArray(p.plain) && p.plain.includes(id));
      fracture.apply(plain ? 1 : (p.heal[id] ?? 0), plain);
    }
    const shown = Math.round(p.reveal * s.order.length);
    s.order.forEach((part, i) => (part.visible = i < shown));
    for (const arm of s.arms) arm.visible = !p.hideArms;
    for (const mesh of s.tagged) {
      mesh.material = p.hover && mesh.userData.pkg === p.hover ? s.hiMat : (mesh.userData.mat as THREE.Material);
    }
    s.order[p.flash]?.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) mesh.material = s.flashMat;
    });
    s.group.updateMatrixWorld(true);
    this.skin.rotation.copy(s.group.rotation);
    this.skin.updateMatrixWorld(true);
  }

  /**
   * Moves a view's auto scan on. `sinceStart` is the view's age in ms, which
   * paces a bone film; a skin film is paced from its `beamFrom`.
   */
  advanceScan(view: FilmView, sinceStart: number, now: number): void {
    const st = view.state;
    const skin = Boolean(view.opts.skin);
    let p: number;
    if (skin) {
      if (!st.beamFrom || now < st.beamFrom) {
        st.scanOn = 0;
        return;
      }
      this.openingScanAt ??= st.beamFrom;
      const t = (now - st.beamFrom) / 1000;
      const first = this.scanSweep + this.skinClose;
      if (t < first) {
        st.pass = 0;
        st.beam = FIRST_BEAM;
        st.beamLength = FIRST_BEAM_LENGTH;
        if (t > this.scanSweep) {
          st.scan = -(t - this.scanSweep) * this.skinCloseRate;
          st.scanOn = st.scan > -st.beamLength - TAIL_MARGIN ? 1 : 0;
          return;
        }
        p = t / this.scanSweep;
      } else {
        const later = t - first;
        st.pass = 1 + Math.floor(later / this.scanCycle);
        st.beam = LATER_BEAM;
        st.beamLength = LATER_BEAM_LENGTH;
        p = (later % this.scanCycle) / this.scanSweep;
      }
    } else {
      const t = sinceStart / 1000;
      p = (t % this.scanCycle) / this.scanSweep;
      st.pass = Math.floor(t / this.scanCycle);
    }
    if (p > 1) {
      // Past the foot the line is off the film. A skin film lets the beam's
      // wake run out below the edge, so the bones fade instead of blinking off.
      const tail = 1 - p;
      st.scanOn = skin && tail > -st.beamLength - TAIL_MARGIN ? 1 : 0;
      st.scan = tail;
      return;
    }
    const step = Math.floor(p * SCAN_STEPS);
    const f = Math.min(1, (p * SCAN_STEPS - step) * SNAP_SPEED);
    const snap = 1 + SNAP_CUBE * Math.pow(f - 1, 3) + SNAP_SQUARE * Math.pow(f - 1, 2);
    st.scan = 1 - (step + snap) / SCAN_STEPS;
    st.scanOn = 1;
  }

  private start(): void {
    if (!this.frame && !document.hidden) this.frame = requestAnimationFrame(this.loop);
  }

  private stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private readonly onVisibility = () => {
    if (document.hidden) this.stop();
    else if (this.views.size) {
      for (const drawable of this.views) drawable.invalidate();
      this.start();
    }
  };

  private readonly loop = (now: number) => {
    this.frame = requestAnimationFrame(this.loop);
    for (const drawable of this.views) if (drawable.tick(now)) drawable.draw(now);
  };
}
