import * as THREE from "three";
import { deadPackages, skeletonTree } from "../lib/api";
import type { SkeletonTree } from "../lib/view";
import { boneMaterial, type BoneMaterial } from "./shaders";

// The Skeleton is the project's dependency tree drawn as a body: the skull is
// the project, the neck and the lower back are direct dependencies with
// nothing under them, and each chest package is a vertebra with one rib per
// child. Every number below is the body's shape, in scene units, with the
// chest top at y = 3 and the spine on the y axis.

export type Fracture = {
  id: string;
  /** Where the break is, for pencil circles and close-ups */
  anchor: THREE.Object3D;
  /**
   * Sets the break: heal 0 is broken, 1 is set (a plate or screws show past
   * 0.5). `plain` draws the bone as never broken, with no callus and no metal.
   */
  apply: (heal: number, plain?: boolean) => void;
};

export type Skeleton = {
  group: THREE.Group;
  skull: THREE.Group;
  jaw: THREE.Group;
  skullMat: BoneMaterial;
  /** The bone under the pointer */
  hiMat: BoneMaterial;
  /** The bone the scan line is on */
  flashMat: BoneMaterial;
  fractures: Record<string, Fracture>;
  /** Parts in the order the scan draws them, top down */
  order: THREE.Object3D[];
  /** Top of each part in `order`, 0 at the foot of the Skeleton and 1 at the top */
  orderTop: number[];
  /** Index in `order` of each fractured part, so it is circled as it shows */
  fractureAt: Record<string, number>;
  /** Meshes tagged with `userData.pkg`, for hover and picking */
  tagged: THREE.Mesh[];
  arms: THREE.Object3D[];
  /** The bones a real scan's findings are placed on, by what each finding is */
  spine: THREE.Object3D[];
  ribs: THREE.Object3D[];
  legs: THREE.Object3D[];
  /** Ids placed by `placeFindings`, so the next scan can take them off */
  placed: string[];
  /** Bounds without the forearms and hands, which every framing rule uses */
  box: THREE.Box3;
  /** The skull's resting tilt, which a pose adds to */
  skullBaseX: number;
};

const CHEST_TOP = 3.0;
const RIB_GAP = 0.4;
const NECK_GAP = 0.27;
const LOWER_BACK_GAP = 0.46;

export type BodyLayout = {
  chestTop: number;
  neckTop: number;
  skullY: number;
  lowerBackTop: number;
  pelvisY: number;
};

/** Heights of the body's parts for a tree, shared by the Skeleton and the skin. */
export function bodyLayout(tree: SkeletonTree): BodyLayout {
  const ribPairs = tree.thoracic.reduce((n, pkg) => n + Math.ceil(pkg.children.length / 2), 0);
  const neckTop = CHEST_TOP + 0.4;
  const skullY = neckTop + tree.cervical.length * NECK_GAP + 0.95;
  const lowerBackTop = CHEST_TOP - ribPairs * RIB_GAP - 0.18;
  const pelvisY = lowerBackTop - tree.lumbar.length * LOWER_BACK_GAP - 0.55;
  return { chestTop: CHEST_TOP, neckTop, skullY, lowerBackTop, pelvisY };
}

// How each dead package breaks. A rib breaks across, its outer part shifted
// and turned; a chest package splits its vertebral body in two. The shapes
// are per package, so each fracture reads differently on the film.
type RibBreak = {
  /** Where along the rib, 0 at the spine and 1 at the front */
  at: number;
  gap: number;
  offset: readonly [number, number, number];
  angle: number;
  plate: boolean;
};

const RIB_BREAKS = new Map<string, RibBreak>([
  ["url-regex", { at: 0.5, gap: 0.016, offset: [-0.07, -0.11, 0.04], angle: 0.32, plate: true }],
  // A hairline crack: barely moved, and set without a plate.
  ["left-pad", { at: 0.56, gap: 0.006, offset: [0.01, -0.02, 0], angle: 0.05, plate: false }],
]);

const SPLIT_VERTEBRAE = new Set(["request"]);

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

type Materials = {
  rib: BoneMaterial;
  vertebra: BoneMaterial;
  skull: BoneMaterial;
  long: BoneMaterial;
  flat: BoneMaterial;
  callus: BoneMaterial;
  metal: BoneMaterial;
};

function partOf(curve: THREE.Curve<THREE.Vector3>, from: number, to: number, points = 14) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= points; i++) pts.push(curve.getPointAt(from + ((to - from) * i) / points));
  return new THREE.CatmullRomCurve3(pts);
}

function tube(curve: THREE.Curve<THREE.Vector3>, radius: number, mat: THREE.Material, segments = 40) {
  return new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 10, false), mat);
}

/** Places a y-up mesh between two points. */
function between(mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  const dir = new THREE.Vector3().subVectors(b, a);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
}

/** A shaft with a round head at each end: arm, thigh, finger. */
function longBone(a: THREE.Vector3, b: THREE.Vector3, radius: number, head: number, mat: THREE.Material) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.85, radius, a.distanceTo(b), 18, 1, true), mat);
  between(shaft, a, b);
  const top = new THREE.Mesh(new THREE.SphereGeometry(head, 20, 14), mat);
  top.position.copy(a);
  const foot = new THREE.Mesh(new THREE.SphereGeometry(head * 0.8, 20, 14), mat);
  foot.position.copy(b);
  g.add(shaft, top, foot);
  return g;
}

/** A metal plate with four screws, laid along `along` and facing `out`. Metal reads solid white. */
function plate(at: THREE.Vector3, along: THREE.Vector3, out: THREE.Vector3, length: number, metal: THREE.Material) {
  const g = new THREE.Group();
  const n = out.clone().normalize();
  const y = new THREE.Vector3().crossVectors(n, along).normalize();
  const x = new THREE.Vector3().crossVectors(y, n).normalize();
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
  g.position.copy(at);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(length, 0.1, 0.035), metal);
  bar.position.z = 0.085;
  g.add(bar);
  const screwGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.15, 8);
  const headGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10);
  for (const k of [-0.38, -0.13, 0.13, 0.38]) {
    const screw = new THREE.Mesh(screwGeo, metal);
    screw.rotation.x = Math.PI / 2;
    screw.position.set(k * length, 0, 0);
    const head = new THREE.Mesh(headGeo, metal);
    head.rotation.x = Math.PI / 2;
    head.position.set(k * length, 0, 0.11);
    g.add(screw, head);
  }
  return g;
}

/** The rib in a slot (0 at the top), on one side (-1 left, 1 right). */
function ribCurve(slot: number, side: number) {
  const y0 = CHEST_TOP - slot * RIB_GAP;
  const width = 1.4 + 0.82 * Math.sin((Math.PI * (slot + 1.4)) / 13.5);
  const frontX = Math.min(width * 0.55, 0.38 + slot * 0.09);
  const points: [number, number, number][] = [
    [0.2, 0.02, -0.34],
    [0.7, 0.08, -0.66],
    [width * 0.92, -0.1, -0.3],
    [width, -0.42, 0.2],
    [width * 0.86, -0.92, 0.72],
    [frontX, -1.3 - slot * 0.02, 1.04],
  ];
  // The lowest ribs float: they stop short of the front.
  if (slot >= 10) points.splice(4, 2, [width * 0.88, -0.86, 0.5]);
  return new THREE.CatmullRomCurve3(points.map(([x, y, z]) => v3(side * x, y0 + y, z)));
}

function rib(curve: THREE.CatmullRomCurve3, radius: number, mats: Materials, id: string, broken?: RibBreak) {
  const g = new THREE.Group();
  g.name = id;
  if (!broken) {
    g.add(tube(curve, radius, mats.rib));
    return { g, fracture: null };
  }
  const at = curve.getPointAt(broken.at);
  const along = curve.getTangentAt(broken.at);
  g.add(tube(partOf(curve, 0, broken.at - broken.gap), radius, mats.rib, 30));
  // The outer part hangs on a pivot at the break, so it can shift and turn.
  const pivot = new THREE.Group();
  pivot.position.copy(at);
  const outer = tube(partOf(curve, broken.at + broken.gap, 1), radius, mats.rib, 30);
  outer.position.copy(at).multiplyScalar(-1);
  pivot.add(outer);
  g.add(pivot);
  // Covers the gap when the rib is drawn as never broken.
  const bridge = tube(partOf(curve, broken.at - broken.gap - 0.01, broken.at + broken.gap + 0.01, 6), radius, mats.rib, 8);
  g.add(bridge);
  const callus = tube(partOf(curve, broken.at - 0.06, broken.at + 0.06, 8), radius * 1.6, mats.callus, 12);
  g.add(callus);
  const out = v3(at.x, 0, at.z - 0.1).normalize();
  const metal = broken.plate ? plate(at, along, out, 0.8, mats.metal) : null;
  if (metal) g.add(metal);
  const anchor = new THREE.Object3D();
  anchor.position.copy(at);
  g.add(anchor);

  const axis = new THREE.Vector3().crossVectors(along, out).normalize();
  const offset = v3(...broken.offset);
  const apply = (heal: number, plain = false) => {
    const k = 1 - heal;
    pivot.position.copy(at).addScaledVector(offset, k);
    pivot.quaternion.setFromAxisAngle(axis, broken.angle * k);
    bridge.visible = plain;
    callus.visible = !plain && heal > 0.02;
    if (metal) {
      metal.visible = !plain && heal > 0.5;
      metal.scale.setScalar(0.6 + 0.4 * Math.min(1, (heal - 0.5) * 2));
    }
  };
  apply(0);
  const fracture: Fracture = { id, anchor, apply };
  return { g, fracture };
}

/** A vertebral body with its spinous and transverse processes. */
function vertebra(y: number, radius: number, height: number, mat: THREE.Material, processes = 1) {
  const g = new THREE.Group();
  g.position.y = y;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.05, height, 24, 1, false), mat);
  body.position.z = 0.08;
  const spinous = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.36 * processes), mat);
  spinous.position.set(0, -0.05, -0.34 * processes);
  spinous.rotation.x = 0.5;
  const transverse = new THREE.Mesh(new THREE.BoxGeometry(0.52 * processes, 0.07, 0.08), mat);
  transverse.position.set(0, 0.02, -0.2);
  g.add(body, spinous, transverse);
  return g;
}

/** A vertebra split down the middle, held by two screws once set. */
function splitVertebra(id: string, y: number, mats: Materials) {
  const v = new THREE.Group();
  v.position.y = y;
  const left = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.22, 0.26, 16, 1, false, 0, Math.PI), mats.vertebra);
  const right = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.22, 0.26, 16, 1, false, Math.PI, Math.PI), mats.vertebra);
  left.position.z = right.position.z = 0.08;
  v.add(left, right);
  // The processes of a normal vertebra, with a body too small to see.
  v.add(vertebra(0, 0.0001, 0.0001, mats.vertebra));
  const screwA = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 8), mats.metal);
  screwA.rotation.set(Math.PI / 2, 0, 0.35);
  screwA.position.set(0.09, 0, 0);
  const screwB = screwA.clone();
  screwB.rotation.z = -0.35;
  screwB.position.x = -0.09;
  v.add(screwA, screwB);
  const anchor = new THREE.Object3D();
  anchor.position.set(0, 0, 0.08);
  v.add(anchor);
  const apply = (heal: number, plain = false) => {
    const k = 1 - heal;
    left.position.set(0.05 * k, -0.04 * k, 0.08);
    left.rotation.z = -0.16 * k;
    right.position.set(-0.05 * k, 0.01 * k, 0.08);
    right.rotation.z = 0.06 * k;
    screwA.visible = screwB.visible = !plain && heal > 0.5;
  };
  apply(0);
  const fracture: Fracture = { id, anchor, apply };
  return { g: v, fracture };
}

/** Tags every mesh under `o` with its package, and keeps its own material to restore after a hover. */
function tag(o: THREE.Object3D, pkg: string, list: THREE.Mesh[]) {
  o.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.userData.pkg = pkg;
      mesh.userData.mat = mesh.material;
      list.push(mesh);
    }
  });
}

/** A skull: a squashed sphere (sockets cut in the shader), a jaw on a hinge, and two rows of teeth. */
function buildSkull(y: number, mats: Materials, baseX: number) {
  const skull = new THREE.Group();
  skull.position.set(0, y, 0.1);
  skull.rotation.x = baseX;
  const shape = new THREE.SphereGeometry(1, 72, 54);
  const pos = shape.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let px = pos.getX(i);
    let py = pos.getY(i);
    const pz = pos.getZ(i) * 1.02;
    px *= 0.84;
    // Flatten the base of the skull and narrow the face below the eyes.
    if (py < -0.3) py = -0.3 + (py + 0.3) * 0.45;
    if (pz > 0.2 && py < 0.1) px *= 0.9;
    pos.setXYZ(i, px, py, pz);
  }
  shape.computeVertexNormals();
  skull.add(new THREE.Mesh(shape, mats.skull));

  const hinge = v3(0, -0.36, -0.05);
  const jaw = new THREE.Group();
  jaw.position.copy(hinge);
  const jawLine: [number, number, number][] = [
    [-0.66, -0.36, -0.05],
    [-0.62, -0.86, 0.22],
    [-0.36, -1.08, 0.66],
    [0, -1.14, 0.82],
    [0.36, -1.08, 0.66],
    [0.62, -0.86, 0.22],
    [0.66, -0.36, -0.05],
  ];
  const jawCurve = new THREE.CatmullRomCurve3(jawLine.map(([x, jy, z]) => v3(x, jy, z).sub(hinge)));
  jaw.add(new THREE.Mesh(new THREE.TubeGeometry(jawCurve, 48, 0.085, 10, false), mats.long));
  const toothGeo = new THREE.BoxGeometry(0.075, 0.13, 0.06);
  const UPPER_TEETH = -0.58;
  const LOWER_TEETH = -0.76;
  for (const row of [UPPER_TEETH, LOWER_TEETH]) {
    for (let i = 0; i < 10; i++) {
      const a = ((i - 4.5) / 4.5) * 0.95;
      const tooth = new THREE.Mesh(toothGeo, mats.vertebra);
      tooth.position.set(Math.sin(a) * 0.5, row, 0.3 + Math.cos(a) * 0.48);
      tooth.rotation.y = a;
      if (row === LOWER_TEETH) {
        // The lower teeth move with the jaw.
        tooth.position.sub(hinge);
        jaw.add(tooth);
      } else skull.add(tooth);
    }
  }
  skull.add(jaw);
  return { skull, jaw };
}

function buildShoulders(mats: Materials, arms: THREE.Object3D[]) {
  const shoulders = new THREE.Group();
  for (const side of [-1, 1]) {
    const collarbone = new THREE.CatmullRomCurve3([
      v3(side * 0.22, CHEST_TOP + 0.05, 1.05),
      v3(side * 0.9, CHEST_TOP + 0.16, 0.85),
      v3(side * 1.5, CHEST_TOP + 0.3, 0.45),
      v3(side * 2.05, CHEST_TOP + 0.42, 0.0),
    ]);
    shoulders.add(tube(collarbone, 0.07, mats.long, 30));
    const blade = new THREE.Mesh(new THREE.CircleGeometry(0.7, 3), mats.flat);
    blade.position.set(side * 1.55, CHEST_TOP - 0.85, -0.75);
    blade.rotation.set(0, side * 0.5, side > 0 ? -Math.PI / 2 : Math.PI / 6);
    blade.scale.set(1, 1.35, 1);
    shoulders.add(blade);
    const arm = longBone(v3(side * 2.2, CHEST_TOP + 0.2, -0.05), v3(side * 2.75, CHEST_TOP - 3.6, 0.15), 0.11, 0.27, mats.long);
    shoulders.add(arm);
    arms.push(arm);
  }
  return shoulders;
}

function buildPelvis(pelvisY: number, mats: Materials, thighs: THREE.Object3D[]) {
  const pelvis = new THREE.Group();
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), mats.flat);
    wing.scale.set(1.05, 0.78, 0.2);
    wing.position.set(side * 1.0, pelvisY + 0.1, -0.1);
    wing.rotation.set(0, side * -0.7, side * -0.35);
    const socket = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.07, 10, 28), mats.long);
    socket.position.set(side * 0.62, pelvisY - 0.95, 0.35);
    socket.rotation.y = side * 0.4;
    const thigh = longBone(v3(side * 1.2, pelvisY - 0.75, 0.15), v3(side * 1.45, pelvisY - 2.6, 0.25), 0.13, 0.26, mats.long);
    pelvis.add(wing, socket, thigh);
    thighs.push(thigh);
  }
  const sacrum = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.1, 18, 1, true), mats.vertebra);
  sacrum.rotation.x = Math.PI;
  sacrum.position.set(0, pelvisY - 0.25, -0.15);
  pelvis.add(sacrum);
  return pelvis;
}

/** Forearms, hands and thumbs, hung in each arm group so they show and hide with it. */
function addForearms(arms: THREE.Object3D[], mats: Materials) {
  arms.forEach((arm, i) => {
    const side = i === 0 ? -1 : 1;
    const elbow = v3(side * 2.75, CHEST_TOP - 3.6, 0.15);
    const wrist = v3(side * 2.98, -3.5, 0.45);
    const apart = v3(0, 0, 0.11);
    arm.add(longBone(elbow.clone().add(apart), wrist.clone().add(apart), 0.07, 0.13, mats.long));
    arm.add(
      longBone(
        elbow.clone().sub(apart).setX(side * 2.68),
        wrist.clone().sub(apart).setX(side * 2.94),
        0.06,
        0.15,
        mats.long,
      ),
    );
    for (let f = 0; f < 4; f++) {
      const z = 0.3 + f * 0.1;
      const knuckle = v3(side * 2.99, -3.72, z);
      const middle = v3(side * (3.0 + f * 0.012), -4.28 + Math.abs(f - 1.5) * 0.06, z + 0.05);
      const tip = v3(side * (3.0 + f * 0.016), -4.72 + Math.abs(f - 1.5) * 0.1, z + 0.12);
      arm.add(longBone(knuckle, middle, 0.032, 0.05, mats.long), longBone(middle, tip, 0.026, 0.04, mats.long));
    }
    arm.add(longBone(v3(side * 2.96, -3.7, 0.62), v3(side * 2.98, -4.18, 0.82), 0.032, 0.05, mats.long));
  });
}

/**
 * Builds the Skeleton from the Sample_Data tree. Each dead package with a
 * break shape gets its fracture; every other package draws whole.
 */
export function buildSkeleton(
  tree: SkeletonTree = skeletonTree(),
  dead: ReadonlySet<string> = new Set(deadPackages().map((d) => d.id)),
): Skeleton {
  const mats: Materials = {
    rib: boneMaterial(0.5, 1.05),
    vertebra: boneMaterial(0.42, 1.0),
    skull: boneMaterial(0.36, 1.25, true),
    long: boneMaterial(0.46, 1.1),
    flat: boneMaterial(0.26, 1.1),
    callus: boneMaterial(0.22, 0.6),
    metal: boneMaterial(3.2, 0.2),
  };
  const hiMat = boneMaterial(1.05, 1.5);
  const flashMat = boneMaterial(1.6, 1.8);
  const layout = bodyLayout(tree);
  const group = new THREE.Group();
  const fractures: Record<string, Fracture> = {};
  const order: THREE.Object3D[] = [];
  const fractureAt: Record<string, number> = {};
  const tagged: THREE.Mesh[] = [];
  const arms: THREE.Object3D[] = [];
  const spine: THREE.Object3D[] = [];
  const ribs: THREE.Object3D[] = [];
  const legs: THREE.Object3D[] = [];

  const skullBaseX = 0.08;
  const { skull, jaw } = buildSkull(layout.skullY, mats, skullBaseX);
  group.add(skull);
  tag(skull, tree.root, tagged);
  order.push(skull);

  // Neck: each bone goes in after the skull, so the scan meets them top down.
  tree.cervical.forEach((name, i) => {
    const g = vertebra(layout.neckTop + i * NECK_GAP, 0.14, 0.17, mats.vertebra, 0.6);
    group.add(g);
    tag(g, name, tagged);
    order.splice(1, 0, g);
    spine.push(g);
  });

  const shoulders = buildShoulders(mats, arms);
  group.add(shoulders);
  order.push(shoulders);

  // Chest: one vertebra per pair of ribs, drawn package by package. Ribs
  // alternate left and right, so a package's children sit side by side.
  let ribIndex = 0;
  let slot = 0;
  for (const pkg of tree.thoracic) {
    const pairs = Math.ceil(pkg.children.length / 2);
    for (let p = 0; p < pairs; p++) {
      const y = CHEST_TOP - (slot + p) * RIB_GAP + 0.02;
      if (p === 0 && dead.has(pkg.name) && SPLIT_VERTEBRAE.has(pkg.name)) {
        const { g, fracture } = splitVertebra(pkg.name, y, mats);
        group.add(g);
        tag(g, pkg.name, tagged);
        fractureAt[pkg.name] = order.length;
        fractures[pkg.name] = fracture;
        order.push(g);
      } else {
        const g = vertebra(y, 0.21, 0.26, mats.vertebra);
        group.add(g);
        tag(g, pkg.name, tagged);
        order.push(g);
        spine.push(g);
      }
    }
    for (const child of pkg.children) {
      const ribSlot = Math.floor(ribIndex / 2);
      const side = ribIndex % 2 === 0 ? -1 : 1;
      const broken = dead.has(child) ? RIB_BREAKS.get(child) : undefined;
      const { g, fracture } = rib(ribCurve(ribSlot, side), ribSlot >= 10 ? 0.05 : 0.058, mats, child, broken);
      group.add(g);
      tag(g, child, tagged);
      ribs.push(g);
      if (fracture) {
        fractures[child] = fracture;
        fractureAt[child] = order.length;
      }
      order.push(g);
      ribIndex++;
    }
    slot += pairs;
  }

  const sternum = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.5, 0.08), mats.flat);
  body.position.set(0, CHEST_TOP - 1.55, 1.12);
  const manubrium = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.08), mats.flat);
  manubrium.position.set(0, CHEST_TOP - 0.15, 1.1);
  sternum.add(body, manubrium);
  group.add(sternum);
  order.push(sternum);

  tree.lumbar.forEach((name, i) => {
    const g = vertebra(layout.lowerBackTop - i * LOWER_BACK_GAP, 0.27, 0.33, mats.vertebra, 1.2);
    group.add(g);
    tag(g, name, tagged);
    order.push(g);
    spine.push(g);
  });

  const pelvis = buildPelvis(layout.pelvisY, mats, legs);
  group.add(pelvis);
  order.push(pelvis);

  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const span = box.max.y - box.min.y;
  const orderTop = order.map((o) => (new THREE.Box3().setFromObject(o).max.y - box.min.y) / span);

  // Added after the box is measured, so the hands never change a film's framing.
  addForearms(arms, mats);

  return {
    group,
    skull,
    jaw,
    skullMat: mats.skull,
    hiMat,
    flashMat,
    fractures,
    order,
    orderTop,
    fractureAt,
    tagged,
    arms,
    spine,
    ribs,
    legs,
    placed: [],
    box,
    skullBaseX,
  };
}

/** Where a real finding sits on the film, by what it is to the project. */
export type FindingPlace = { id: string; place: "spine" | "rib" | "arm" | "leg" };

// How far a ring on the spine sits off the vertebra's middle, as a share of its width.
const SPINE_ZIG = 0.55;

const POOL: Record<FindingPlace["place"], keyof Pick<Skeleton, "spine" | "ribs" | "arms" | "legs">> = {
  spine: "spine",
  rib: "ribs",
  arm: "arms",
  leg: "legs",
};

/**
 * Anchors each finding of a real scan on a bone of its kind, so its pencil ring lands on the
 * film: direct dependencies on the spine, their children on the ribs, development-only packages
 * on the arms, deeper packages on the legs. A finding the sample already breaks keeps its break.
 * Several findings on one bone spread along it. The last scan's anchors come off first, since
 * the Skeleton is shared by every screen.
 */
export function placeFindings(s: Skeleton, findings: readonly FindingPlace[]): void {
  for (const id of s.placed) {
    const f = s.fractures[id];
    f?.anchor.parent?.remove(f.anchor);
    delete s.fractures[id];
    delete s.fractureAt[id];
  }
  s.placed = [];
  s.group.updateMatrixWorld(true);

  // How many findings go on each kind of bone, so they can be spread along all of it.
  const counts: Record<FindingPlace["place"], number> = { spine: 0, rib: 0, arm: 0, leg: 0 };
  for (const f of findings) counts[f.place]++;

  const byBone = new Map<THREE.Object3D, string[]>();
  const used: Record<FindingPlace["place"], number> = { spine: 0, rib: 0, arm: 0, leg: 0 };
  // On the spine the rings sit just left and right of the vertebra in turn, so two
  // neighbours never draw on top of each other.
  const zig = new Map<string, number>();
  for (const f of findings) {
    if (s.fractures[f.id]) continue;
    const pool = s[POOL[f.place]];
    if (pool.length === 0) continue;
    // Evenly along the whole pool (the spine from the neck to the lower back), not
    // bunched at its top. More findings than bones wrap round and share bones.
    const n = used[f.place]++;
    const c = counts[f.place];
    const at = c <= pool.length ? Math.min(pool.length - 1, Math.floor(((n + 0.5) * pool.length) / c)) : n % pool.length;
    const bone = pool[at];
    if (!bone) continue;
    if (f.place === "spine") zig.set(f.id, n % 2 === 0 ? -1 : 1);
    byBone.set(bone, [...(byBone.get(bone) ?? []), f.id]);
  }

  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const [bone, ids] of byBone) {
    box.setFromObject(bone);
    ids.forEach((id, k) => {
      // Down the bone's length, top to bottom, for each finding on it.
      const t = (k + 1) / (ids.length + 1);
      const side = (zig.get(id) ?? 0) * SPINE_ZIG * (box.max.x - box.min.x);
      point.set((box.min.x + box.max.x) / 2 + side, box.max.y - t * (box.max.y - box.min.y), box.max.z);
      const anchor = new THREE.Object3D();
      anchor.position.copy(bone.worldToLocal(point.clone()));
      bone.add(anchor);
      s.fractures[id] = { id, anchor, apply: () => undefined };
      const at = s.order.indexOf(bone);
      s.fractureAt[id] = at >= 0 ? at : s.order.length - 1;
      s.placed.push(id);
    });
  }
}
