import * as THREE from "three";
import type { Drawable, Engine } from "../engine";
import { filmPixelRatio } from "../device";

// A lit 3D room (the package drawer, the séance table, the darkroom) drawn by
// the app's one renderer. The scene renders into a multisampled float target.
// One pass then tone-maps it, adds film grain and the room's vignette, and the
// result is copied into the view's own canvas, as the X-ray films are.

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const frag = /* glsl */ `
  uniform sampler2D tA;
  uniform float uTime;
  uniform float uExpose;
  uniform float uGrain;
  uniform vec2 uRes;
  uniform float uDpr;
  uniform vec2 uFocus;
  varying vec2 vUv;
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  // ACES fitted (Narkowicz)
  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
  void main() {
    vec3 c = texture2D(tA, vUv).rgb * uExpose;
    c = aces(c);
    // the tube light falls off into the corners of the room
    vec2 asp = vec2(uRes.x / uRes.y, 1.0);
    float d = length((vUv - uFocus) * asp);
    c *= mix(1.0, 0.42, smoothstep(0.35, 1.25, d));
    c = pow(c, vec3(1.0 / 2.2));
    vec2 cell = floor(gl_FragCoord.xy / max(uDpr, 1.0));
    float g = hash(cell + floor(uTime * 24.0) * 13.17) - 0.5;
    c += g * uGrain;
    gl_FragColor = vec4(c, 1.0);
  }
`;

const SAMPLES = 4;
const FIELD_OF_VIEW = 34;
const NEAR = 0.05;
const FAR = 40;
const GRAIN = 0.035;
const FRAME_STEP_MAX = 0.1;
const DIRTY_FRAMES = 3;

/**
 * What the lit scenes need from the engine beyond drawing: one shared PMREM
 * generator, and a way to release a material while keeping its compiled
 * program, so a room opened again does not compile its shaders twice.
 */
export class RoomEngine {
  private pmremGen: THREE.PMREMGenerator | null = null;
  private readonly kept = new Map<object, THREE.Material>();

  constructor(readonly engine: Engine) {}

  get renderer(): THREE.WebGLRenderer {
    return this.engine.renderer;
  }

  /** One generator for every room, so its blur shaders compile once. */
  pmrem(): THREE.PMREMGenerator {
    return (this.pmremGen ??= new THREE.PMREMGenerator(this.engine.renderer));
  }

  retire(material: THREE.Material): void {
    const program = (this.engine.renderer.properties.get(material) as { currentProgram?: object }).currentProgram;
    if (!program || this.kept.has(program)) {
      material.dispose();
      return;
    }
    const slots = material as unknown as Record<string, unknown>;
    for (const key of Object.keys(slots)) if (slots[key] instanceof THREE.Texture) slots[key] = null;
    const uniforms = (material as THREE.ShaderMaterial).uniforms as Record<string, { value: unknown } | undefined> | undefined;
    if (uniforms) {
      for (const uniform of Object.values(uniforms)) {
        if (uniform && uniform.value instanceof THREE.Texture) uniform.value = null;
      }
    }
    this.kept.set(program, material);
  }
}

const roomEngines = new WeakMap<Engine, RoomEngine>();

function roomEngineFor(engine: Engine): RoomEngine {
  let room = roomEngines.get(engine);
  if (!room) {
    room = new RoomEngine(engine);
    roomEngines.set(engine, room);
  }
  return room;
}

export type StageOpts = {
  canvas: HTMLCanvasElement;
  reduced: boolean;
  /** Called before each frame is drawn. */
  onTick?: (t: number, dt: number) => void;
  onResize?: (w: number, h: number) => void;
  /** Called with the renderer before the scene is drawn, for offscreen passes. */
  onBeforeRender?: (r: THREE.WebGLRenderer) => void;
};

export class StageView implements Drawable {
  readonly engine: RoomEngine;
  readonly opts: StageOpts;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR, FAR);
  readonly focus = new THREE.Vector2(0.4, 0.55);
  expose = 1;
  cssW = 1;
  cssH = 1;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly post: THREE.ShaderMaterial;
  private readonly resolution = new THREE.Vector2(1, 1);
  private readonly time = { value: 0 };
  private readonly exposure = { value: 1 };
  private readonly ratio = { value: 1 };
  private w = 1;
  private h = 1;
  private visible = true;
  private disposed = false;
  private dirty = DIRTY_FRAMES;
  private last = 0;
  private readonly t0 = performance.now();
  private readonly resizeObserver: ResizeObserver;
  private readonly intersection: IntersectionObserver;

  constructor(engine: Engine, opts: StageOpts) {
    this.engine = roomEngineFor(engine);
    this.opts = opts;
    this.ctx = opts.canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D;
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SAMPLES });
    this.post = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tA: { value: this.target.texture },
        uTime: this.time,
        uExpose: this.exposure,
        uGrain: { value: GRAIN },
        uRes: { value: this.resolution },
        uDpr: this.ratio,
        uFocus: { value: this.focus },
      },
      depthTest: false,
      depthWrite: false,
    });
    const renderer = engine.renderer;
    if (!renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
    }
    const parent = opts.canvas.parentElement as HTMLElement;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(parent);
    this.intersection = new IntersectionObserver((entries) => {
      this.visible = entries[entries.length - 1]?.isIntersecting ?? true;
      if (this.visible) this.invalidate();
    });
    this.intersection.observe(opts.canvas);
    this.resize();
  }

  /**
   * Hands the room's shader programs to the GPU, which compiles them in
   * parallel where the browser allows it. Drawing first would compile them
   * on the main thread and hold the page for a second or more on a first
   * visit. The programs are made for the room's own float target, as they
   * are drawn. Never rejects.
   */
  prepare(): Promise<void> {
    const renderer = this.engine.renderer;
    // Without the extension the compile would hold the page all the same
    // (and three.js warns), so the first draw compiles, as before.
    if (!renderer.extensions.has("KHR_parallel_shader_compile")) return Promise.resolve();
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    let ready: Promise<unknown>;
    try {
      ready = renderer.compileAsync(this.scene, this.camera);
    } catch {
      ready = Promise.resolve();
    } finally {
      renderer.setRenderTarget(before);
    }
    return ready.then(
      () => undefined,
      () => undefined,
    );
  }

  /** Starts drawing the room. A stage disposed meanwhile stays off. */
  show(): void {
    if (!this.disposed) this.engine.engine.add(this);
  }

  invalidate(frames = 2): void {
    this.dirty = Math.max(this.dirty, frames);
  }

  resize(): void {
    if (this.disposed) return;
    const parent = this.opts.canvas.parentElement as HTMLElement;
    this.cssW = Math.max(1, parent.clientWidth);
    this.cssH = Math.max(1, parent.clientHeight);
    const ratio = filmPixelRatio();
    this.w = Math.max(1, Math.round(this.cssW * ratio));
    this.h = Math.max(1, Math.round(this.cssH * ratio));
    const canvas = this.opts.canvas;
    if (canvas.width !== this.w || canvas.height !== this.h) {
      canvas.width = this.w;
      canvas.height = this.h;
    }
    this.target.setSize(this.w, this.h);
    this.resolution.set(this.w, this.h);
    this.ratio.value = ratio;
    this.engine.engine.ensureBuffer(this.w, this.h);
    this.camera.aspect = this.cssW / this.cssH;
    this.opts.onResize?.(this.cssW, this.cssH);
    this.camera.updateProjectionMatrix();
    this.invalidate(3);
  }

  tick(now: number): boolean {
    if (this.disposed || !this.visible) return false;
    // Reduced motion draws only after something changed.
    if (this.opts.reduced) {
      if (this.dirty <= 0) return false;
      this.dirty--;
    }
    const t = (now - this.t0) / 1000;
    const dt = this.last ? Math.min(FRAME_STEP_MAX, (now - this.last) / 1000) : 0;
    this.last = now;
    this.opts.onTick?.(t, dt);
    return true;
  }

  draw(now: number): void {
    const room = this.engine;
    const renderer = room.renderer;
    this.opts.onBeforeRender?.(renderer);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    this.time.value = this.opts.reduced ? 0 : (now - this.t0) / 1000;
    this.exposure.value = this.expose;
    room.engine.composite(this.post, this.w, this.h);
    this.ctx.drawImage(
      renderer.domElement,
      0,
      room.engine.bufferHeight - this.h,
      this.w,
      this.h,
      0,
      0,
      this.w,
      this.h,
    );
  }

  /** Screen point, in CSS pixels inside the canvas, of a world position. */
  project(p: THREE.Vector3, out = { x: 0, y: 0 }): { x: number; y: number } {
    const v = p.clone().project(this.camera);
    out.x = ((v.x + 1) / 2) * this.cssW;
    out.y = ((1 - v.y) / 2) * this.cssH;
    return out;
  }

  /** Normalised device coordinates for a client point, or null when outside. */
  ndc(clientX: number, clientY: number): THREE.Vector2 | null {
    const rect = this.opts.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((clientY - rect.top) / rect.height) * 2 + 1;
    if (x < -1 || x > 1 || y < -1 || y > 1) return null;
    return new THREE.Vector2(x, y);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.intersection.disconnect();
    this.engine.engine.remove(this);
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const materials = mesh.material ? ([] as THREE.Material[]).concat(mesh.material) : [];
      for (const material of materials) {
        for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
        this.engine.retire(material);
      }
      const light = object as THREE.SpotLight;
      if (light.isLight && light.shadow?.map) light.shadow.map.dispose();
    });
    if (this.scene.environment) this.scene.environment.dispose();
    this.target.dispose();
    this.engine.retire(this.post);
  }
}
