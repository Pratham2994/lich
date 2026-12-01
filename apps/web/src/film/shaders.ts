import * as THREE from "three";

// The two film programs. Every bone, the skin and every Film_View's composite
// share these two, so the GPU compiles each once for the life of the engine.

// ---------------------------------------------------------------- bones

const BONE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vToEye;
  varying vec3 vLocal;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec4 eye = viewMatrix * world;
    vNormal = normalize(normalMatrix * normal);
    vToEye = normalize(-eye.xyz);
    vLocal = position;
    gl_Position = projectionMatrix * eye;
  }
`;

// A surface adds light where it is seen edge-on, as cortical bone does on an
// X-ray, and both faces of a shape add up, so overlaps read as denser bone.
// On the skull the eye sockets and the nose are cut here, from the direction
// of each point from the skull's centre, so the blink needs no new geometry.
const BONE_FRAGMENT = /* glsl */ `
  uniform float uDensity;
  uniform float uRim;
  uniform float uSkull;
  uniform float uBlink;
  varying vec3 vNormal;
  varying vec3 vToEye;
  varying vec3 vLocal;
  void main() {
    float edgeOn = 1.0 - abs(dot(normalize(vNormal), normalize(vToEye)));
    float light = uDensity * (0.32 + uRim * pow(edgeOn, 1.7));
    if (uSkull > 0.5) {
      vec3 dir = normalize(vLocal);
      vec3 eyeLeft = normalize(vec3(-0.40, -0.06, 0.92));
      vec3 eyeRight = normalize(vec3(0.40, -0.06, 0.92));
      vec3 nose = normalize(vec3(0.0, -0.40, 0.92));
      float toEye = max(dot(dir, eyeLeft), dot(dir, eyeRight));
      float socket = smoothstep(0.950, 0.972, toEye) * (1.0 - uBlink);
      float socketRim = smoothstep(0.928, 0.946, toEye) * (1.0 - smoothstep(0.950, 0.962, toEye));
      float lid = smoothstep(0.935, 0.972, toEye) * uBlink;
      float noseHole = smoothstep(0.982, 0.992, dot(dir, nose));
      light *= (1.0 - 0.85 * socket) * (1.0 - 0.8 * noseHole);
      light += socketRim * uDensity * 0.9 + lid * uDensity * 0.6;
    }
    gl_FragColor = vec4(vec3(light), 1.0);
  }
`;

export type BoneUniforms = {
  uDensity: THREE.IUniform<number>;
  uRim: THREE.IUniform<number>;
  uSkull: THREE.IUniform<number>;
  uBlink: THREE.IUniform<number>;
};

export type BoneMaterial = THREE.ShaderMaterial & { uniforms: BoneUniforms };

/**
 * A bone material: `density` sets how much light the bone adds, `rim` how much
 * more it adds where seen edge-on. Additive with no depth test, so the film
 * builds up exposure like a real one.
 */
export function boneMaterial(density: number, rim = 1, skull = false): BoneMaterial {
  const uniforms: BoneUniforms = {
    uDensity: { value: density },
    uRim: { value: rim },
    uSkull: { value: skull ? 1 : 0 },
    uBlink: { value: 0 },
  };
  return new THREE.ShaderMaterial({
    vertexShader: BONE_VERTEX,
    fragmentShader: BONE_FRAGMENT,
    uniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  }) as BoneMaterial;
}

// ------------------------------------------------------------ composite

const COMPOSITE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Turns the bone exposure into film: a blue-black base with mottle, the bones
// in --bone, a stepped scan line with its wake, a second film (inside a box
// for a follow-up, or laid over for a ghost), the skin with the lens and the
// scan beam seeing through it, fog for a spoiled film, and moving grain.
// uSecondMode is 0 for none, 1 for the follow-up box and 2 for the ghost.
const COMPOSITE_FRAGMENT = /* glsl */ `
  uniform sampler2D tBones;
  uniform sampler2D tSecond;
  uniform sampler2D tSkin;
  uniform vec4 uFollowRect;
  uniform float uSecondMode;
  uniform vec2 uGhostShift;
  uniform float uGhostMix;
  uniform float uGhostIn;
  uniform float uSkinOn;
  uniform vec3 uLens;
  uniform float uLensOn;
  uniform float uBoneUnderSkin;
  uniform float uBeam;
  uniform float uBeamLen;
  uniform float uTime;
  uniform float uScan;
  uniform float uScanOn;
  uniform float uExpose;
  uniform float uFog;
  uniform vec3 uTint;
  uniform vec3 uBase;
  uniform vec2 uRes;
  uniform float uDpr;
  varying vec2 vUv;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float a = hash(cell);
    float b = hash(cell + vec2(1.0, 0.0));
    float c = hash(cell + vec2(0.0, 1.0));
    float d = hash(cell + vec2(1.0, 1.0));
    vec2 s = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
  }

  void main() {
    float bone;
    bool inFollow = false;
    if (uSecondMode > 1.5) {
      // The first exposure stays where it is, under the pencil marks; only the fixed copy slides,
      // over the same distance the two used to split between them.
      float first = texture2D(tBones, vUv).r;
      float second = texture2D(tSecond, vUv - 2.0 * uGhostShift).r;
      // uGhostIn fades the second exposure in over the first, so it never appears at once.
      bone = mix(first, first * uGhostMix * 0.72 + second * (1.0 - uGhostMix * 0.28), uGhostIn);
    } else {
      inFollow = uSecondMode > 0.5
        && vUv.x > uFollowRect.x && vUv.x < uFollowRect.z
        && vUv.y > uFollowRect.y && vUv.y < uFollowRect.w;
      bone = inFollow ? texture2D(tSecond, vUv).r : texture2D(tBones, vUv).r;
    }

    float seeThrough = 0.0;
    if (uSkinOn > 0.5) {
      float skin = texture2D(tSkin, vUv).r;
      float fromLens = length((vUv - uLens.xy) * uRes);
      seeThrough = uLensOn * (1.0 - smoothstep(uLens.z - 1.5 * uDpr, uLens.z + 1.5 * uDpr, fromLens));
      // The beam sees through the skin as well: the bones show just behind
      // the line, and the skin closes over them again as the line moves on.
      float behind = vUv.y - uScan;
      float beam = uBeam * uScanOn * step(0.0, behind)
        * (1.0 - smoothstep(uBeamLen * 0.7, uBeamLen, behind));
      seeThrough = max(seeThrough, beam * (0.7 + 0.3 * (1.0 - smoothstep(0.0, 0.06, behind))));
      bone = mix(bone * uBoneUnderSkin + skin, bone + skin * 0.22, seeThrough);
    }
    bone *= uExpose * (1.0 - uFog);

    float dy = vUv.y - uScan;
    float dyCss = dy * uRes.y / uDpr;
    float line = uScanOn * exp(-dyCss * dyCss / 2.2);
    float wake = uScanOn * step(0.0, dy) * (1.0 - smoothstep(0.0, 0.16, dy));

    float exposure = 1.0 - exp(-bone * 1.3 * (1.0 + 0.4 * wake));

    vec2 aspect = vec2(uRes.x / uRes.y, 1.0);
    float mottle = noise(vUv * aspect * 3.0) * 0.6 + noise(vUv * aspect * 9.0) * 0.4;
    vec3 base = uBase * (0.9 + 0.2 * mottle);
    // --bone, #e2e9ec
    vec3 boneColour = vec3(0.886, 0.914, 0.925) * uTint;
    vec3 colour = mix(base, boneColour, exposure);

    if (inFollow) colour *= 0.8;
    colour += seeThrough * vec3(0.012, 0.016, 0.018);

    float fogNoise = noise(vUv * aspect * 2.2 + 3.1) * 0.7 + noise(vUv * aspect * 14.0) * 0.3;
    vec3 fog = vec3(0.19, 0.225, 0.25) * (0.75 + 0.5 * fogNoise);
    colour = mix(colour, fog, uFog);

    colour += line * 0.32 * vec3(0.86, 0.9, 0.92);
    colour += wake * 0.018;

    // Grain on CSS pixels, so it looks the same at every pixel ratio, and
    // changing 24 times a second like film running through a gate.
    vec2 grainCell = floor(gl_FragCoord.xy / max(uDpr, 1.0));
    float grain = hash(grainCell + floor(uTime * 24.0) * 13.17) - 0.5;
    colour += grain * 0.05;

    gl_FragColor = vec4(colour, 1.0);
  }
`;

// The film base, --film (#0c141a), as 0 to 1 channels.
export const FILM_BASE: readonly [number, number, number] = [0.047, 0.078, 0.102];
// How much bone shows through the skin away from the lens and the beam.
export const BONE_UNDER_SKIN = 0.07;
// The lens radius in CSS pixels before a screen sets it.
export const LENS_RADIUS = 150;
// How far behind the scan line the beam sees through the skin, in UV.
export const BEAM_LENGTH = 0.2;

export type CompositeUniforms = {
  tBones: THREE.IUniform<THREE.Texture | null>;
  tSecond: THREE.IUniform<THREE.Texture | null>;
  tSkin: THREE.IUniform<THREE.Texture | null>;
  uFollowRect: THREE.IUniform<THREE.Vector4>;
  uSecondMode: THREE.IUniform<number>;
  uGhostShift: THREE.IUniform<THREE.Vector2>;
  uGhostMix: THREE.IUniform<number>;
  uGhostIn: THREE.IUniform<number>;
  uSkinOn: THREE.IUniform<number>;
  /** x and y in UV, z the radius in buffer pixels */
  uLens: THREE.IUniform<THREE.Vector3>;
  uLensOn: THREE.IUniform<number>;
  uBoneUnderSkin: THREE.IUniform<number>;
  uBeam: THREE.IUniform<number>;
  uBeamLen: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uScan: THREE.IUniform<number>;
  uScanOn: THREE.IUniform<number>;
  uExpose: THREE.IUniform<number>;
  uFog: THREE.IUniform<number>;
  uTint: THREE.IUniform<THREE.Vector3>;
  uBase: THREE.IUniform<THREE.Vector3>;
  uRes: THREE.IUniform<THREE.Vector2>;
  uDpr: THREE.IUniform<number>;
};

export type CompositeMaterial = THREE.ShaderMaterial & { uniforms: CompositeUniforms };

export type CompositeTextures = {
  bones: THREE.Texture | null;
  second: THREE.Texture | null;
  skin: THREE.Texture | null;
};

/**
 * A film composite material. Each Film_View has its own, with its own
 * textures and uniforms, and all of them share the one compiled program.
 */
export function compositeMaterial(textures: CompositeTextures, skin: boolean): CompositeMaterial {
  const uniforms: CompositeUniforms = {
    tBones: { value: textures.bones },
    tSecond: { value: textures.second },
    tSkin: { value: textures.skin },
    uFollowRect: { value: new THREE.Vector4(0, 0, 0, 0) },
    uSecondMode: { value: 0 },
    uGhostShift: { value: new THREE.Vector2() },
    uGhostMix: { value: 0 },
    uGhostIn: { value: 1 },
    uSkinOn: { value: skin ? 1 : 0 },
    uLens: { value: new THREE.Vector3(-1, -1, LENS_RADIUS) },
    uLensOn: { value: 0 },
    uBoneUnderSkin: { value: BONE_UNDER_SKIN },
    uBeam: { value: 0 },
    uBeamLen: { value: BEAM_LENGTH },
    uTime: { value: 0 },
    uScan: { value: -1 },
    uScanOn: { value: 0 },
    uExpose: { value: 1 },
    uFog: { value: 0 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uBase: { value: new THREE.Vector3(...FILM_BASE) },
    uRes: { value: new THREE.Vector2(1, 1) },
    uDpr: { value: 1 },
  };
  return new THREE.ShaderMaterial({
    vertexShader: COMPOSITE_VERTEX,
    fragmentShader: COMPOSITE_FRAGMENT,
    uniforms,
    depthTest: false,
    depthWrite: false,
  }) as CompositeMaterial;
}
