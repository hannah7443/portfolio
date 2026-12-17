import * as THREE from "three";

// The lily, rebuilt in plain three.js from public/models/lily.glb (exported
// from the homepage's Spline scene). Spline's exporter drops materials and
// shrinks the scene 100×, so this restores both from values read out of the
// live Spline scene data.

export const MODEL_URL = "/models/lily.glb";

/** The six Spline materials. Every one uses the same physical lighting layer: roughness 0.6, metalness 0.2. */
export const COLORS = {
  petal: "#eeeeee",
  leaf: "#4b7646",
  stem: "#407240",
  anther: "#f2c877", // stamen tips
  filament: "#755b50", // stamen stalks
} as const;

type Part = keyof typeof COLORS | "marker";

/**
 * Spline's lighting layer sits at 60% opacity over the flat colour, so part
 * of each surface's colour ignores lighting — the soft look of the homepage
 * flower. Reproduced as a lit diffuse share plus an unlit emissive share
 * (emissive ignores lighting). Spline's nominal split is 60/40, but 90/10
 * matched its look by eye: the unlit share lifts every face equally, which
 * washes out the darker side faces that make each block's edges read.
 */
const LIT_SHARE = 0.9;

function materialFor(hex: string) {
  const color = new THREE.Color(hex);
  return new THREE.MeshStandardMaterial({
    color: color.clone().multiplyScalar(LIT_SHARE),
    emissive: color.clone().multiplyScalar(1 - LIT_SHARE),
    roughness: 0.6,
    metalness: 0.2,
  });
}

/** GLTFLoader turns spaces in node names into underscores; compare on the original spelling. */
const nameOf = (o: THREE.Object3D) => o.name.replace(/_/g, " ");

/** True for any mesh in one of the six petals. */
export const isPetal = (mesh: THREE.Object3D) => partOf(mesh) === "petal";
/** True for the three yellow stamen tips. */
export const isAnther = (mesh: THREE.Object3D) => partOf(mesh) === "anther";
/** The stamens (tips and stalks) and the stem — what the "stem in front" glass window draws over its glass. */
export const isStemPart = (mesh: THREE.Object3D) => {
  const part = partOf(mesh);
  return part === "anther" || part === "filament" || part === "stem";
};

/** The stem and leaves — everything below the flower head (left out of the favicon). */
export const isStemOrLeaf = (mesh: THREE.Object3D) => {
  const part = partOf(mesh);
  return part === "stem" || part === "leaf";
};

/** The flower head: petals and stamens (tips and stalks) — what the flower panels show; the stem and leaves stay in the main scene. */
export const isHeadPart = (mesh: THREE.Object3D) => {
  const part = partOf(mesh);
  return part !== "marker" && part !== "stem" && part !== "leaf";
};

function partOf(mesh: THREE.Object3D): Part | null {
  const own = nameOf(mesh);
  for (let o: THREE.Object3D | null = mesh.parent; o; o = o.parent) {
    const n = nameOf(o);
    if (n === "Markers") return "marker";
    if (n.startsWith("leaf-static")) return "leaf";
    if (n.startsWith("stamen")) return own.startsWith("Cube 14") ? "anther" : "filament";
    if (n.startsWith("complicated-petal")) return "petal";
  }
  if (own.startsWith("Cube 10") || own.startsWith("Cube 11")) return "stem";
  return null;
}

/**
 * Prepares the loaded glTF scene in place: undoes the exporter's 0.01 scale
 * (so world units match Spline's, and the homepage's camera numbers carry
 * over unchanged), drops the exported light (lighting is set up in the
 * component instead), hides the marker placeholders (they stay in the scene
 * for screen tracking) and assigns materials and shadows.
 */
/**
 * Leaf edits on top of the exported model, by their names in the Spline/GLB
 * scene. At the homepage camera: "leaf-static-1" is the upper-left leaf,
 * "leaf-static-2" the middle one (on the right), "leaf-static-3" the bottom
 * one (on the left).
 */
const REMOVED_LEAVES = ["leaf-static-2"];
/**
 * Mirrored left-to-right across the stem, so they stay attached to it but
 * grow out the other side.
 */
const MIRRORED_LEAVES = ["leaf-static-3"];
/** Moves leaves up (+) or down (−) the stem, in scene units (about a screen pixel each at the homepage size). */
const RAISED_LEAVES: Record<string, number> = { "leaf-static-3": 40 };
/** Resizes leaves around the point where they join the stem, so they stay attached (1 = original size). */
const SCALED_LEAVES: Record<string, number> = { "leaf-static-1": 0.85, "leaf-static-3": 0.8 };

function editLeaves(scene: THREE.Object3D) {
  const leaves = new Map<string, THREE.Object3D>();
  const stem = new THREE.Box3();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (nameOf(o).startsWith("leaf-static")) leaves.set(nameOf(o), o);
    if ((o as THREE.Mesh).isMesh && partOf(o) === "stem") stem.expandByObject(o);
  });
  for (const name of REMOVED_LEAVES) leaves.get(name)?.removeFromParent();
  if (stem.isEmpty()) return;

  const stemCentre = stem.getCenter(new THREE.Vector3());
  for (const name of MIRRORED_LEAVES) {
    const leaf = leaves.get(name);
    if (!leaf?.parent) continue;
    // Mirror across the vertical plane through the stem, in the leaf's parent's space
    // (FLOWER-1, which isn't rotated, so its x axis is the world's — left/right on screen).
    const x = leaf.parent.worldToLocal(stemCentre.clone()).x;
    const mirror = new THREE.Matrix4()
      .makeTranslation(x, 0, 0)
      .multiply(new THREE.Matrix4().makeScale(-1, 1, 1))
      .multiply(new THREE.Matrix4().makeTranslation(-x, 0, 0));
    leaf.applyMatrix4(mirror);
  }
  for (const [name, dy] of Object.entries(RAISED_LEAVES)) {
    const leaf = leaves.get(name);
    if (leaf) leaf.position.y += dy;
  }

  scene.updateMatrixWorld(true);
  for (const [name, k] of Object.entries(SCALED_LEAVES)) {
    const leaf = leaves.get(name);
    if (!leaf?.parent) continue;
    // Pivot where the leaf meets the stem: the stem's x, at the leaf's own height and depth.
    const centre = new THREE.Box3().setFromObject(leaf).getCenter(new THREE.Vector3());
    centre.x = stemCentre.x;
    const pivot = leaf.parent.worldToLocal(centre);
    const resize = new THREE.Matrix4()
      .makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(new THREE.Matrix4().makeScale(k, k, k))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    leaf.applyMatrix4(resize);
  }
}

export function prepareLily(scene: THREE.Object3D) {
  // Once per loaded model: the loader caches it, and React may run the caller twice in
  // development — mirroring a leaf twice would flip it straight back.
  if (scene.userData.lilyPrepared) return;
  scene.userData.lilyPrepared = true;
  for (const child of scene.children) child.scale.setScalar(1);

  const lights: THREE.Object3D[] = [];
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  // The petals get their own copy of the petal material, so the bloom rig can tint the bud green
  // without touching anything else that shares the petal colour.
  let petalMaterial: THREE.MeshStandardMaterial | null = null;
  scene.traverse((o) => {
    if ((o as THREE.Light).isLight) lights.push(o);
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const part = partOf(mesh);
    if (part === "marker") {
      mesh.visible = false;
      return;
    }
    const hex = COLORS[part ?? "petal"];
    if (!materials.has(hex)) materials.set(hex, materialFor(hex));
    if (part === "petal") mesh.material = petalMaterial ??= materials.get(hex)!.clone();
    else mesh.material = materials.get(hex)!;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  for (const light of lights) light.parent?.remove(light);
  editLeaves(scene);
  if (petalMaterial) scene.userData.bloomRig = buildBloomRig(scene, petalMaterial);
}

/** The four nav markers the homepage tracks (see components/spline/markers.ts). */
export const NAV_MARKERS = ["about-marker", "playground-marker", "case-study-marker", "full-stack-marker"] as const;

// --- Bloom rig ----------------------------------------------------------------------------------
//
// Folds the six petals from the full bloom (the model as exported) down into a closed bud, without
// changing the model file. `openness` 1 is the model exactly; 0 is the bud. Built once after load
// (prepareLily), from the geometry itself: nothing below is a hand-placed coordinate.
//
// Each petal is wrapped in a pivot at its inner end, where it meets the top of the stem, and folds
// upward about a level axis square to the direction it points. The fold is a bend rather than one
// hinge: the petal's centre line (inner end → middle → tip, read off its cubes) is re-drawn as a
// curve whose angle runs from the base's to the tip's, and each cube turns by the curve's angle
// where it sits, so neighbouring cubes stay together. For the bud the curve is solved so every
// tip lands on one point above the stem (base leaning out a little, tip turned in: a teardrop),
// shortening the longer petals so they all reach it. On the way to the bud the petals also turn
// around the stem to even 60° spacing, slim down, tint green, and the head shrinks a little. The
// stamens shrink into the stem top and are gone by 0.5.

/** A few looks along the way (see the lab: /lab/flower). */
export const BLOOM_PRESETS = [
  { id: "bud", label: "Closed bud", openness: 0 },
  { id: "swelling", label: "Swelling bud", openness: 0.2 },
  { id: "opening", label: "Opening", openness: 0.55 },
  { id: "bloom", label: "Full bloom", openness: 1 },
] as const;

/** A closed shape, solved for each petal so the tips meet. */
type BudKey = {
  kind: "bud";
  /** How far the base leans out from straight up, degrees: the bud's belly. */
  leanOut: number;
  /** Where the petals' inner ends sit, out from the stem's axis (scene units). */
  baseRadius: number;
  /** How far out from the axis the tips meet (0 = right on it). */
  apexRadius: number;
};
/** An open shape, the same for every petal. */
type OpenKey = {
  kind: "open";
  /** The petal's angle up from level at its base and at its tip, degrees (90 = straight up, more = leaning in). */
  baseElevation: number;
  tipElevation: number;
  /** How much of the bud's shortening is still applied (0 = none, 1 = all). */
  shorten: number;
  /** How far the inner ends have moved from the bud's position back to the bloom's (0–1). */
  baseOut: number;
};
type BloomKey = {
  openness: number;
  shape: BudKey | OpenKey | { kind: "rest" };
  /** Petal width and thickness, as a share of the model's; toward the tip the width narrows again by `taper`, for a pointed bud. */
  width: number;
  thickness: number;
  taper: number;
  /** How far the petals have turned to even 60° spacing around the stem (1 = all the way). */
  even: number;
  /** The head (petals and stamens) scaled about the top of the stem. */
  head: number;
  /** The petal colour: 1 = bud green, 0 = the petal white. */
  green: number;
};

const BLOOM_KEYS: BloomKey[] = [
  {
    openness: 0,
    shape: { kind: "bud", leanOut: 6, baseRadius: 10, apexRadius: 0 },
    width: 0.95,
    thickness: 0.4,
    taper: 0.32,
    even: 1,
    head: 0.88,
    green: 1,
  },
  {
    openness: 0.2,
    shape: { kind: "bud", leanOut: 17, baseRadius: 12, apexRadius: 0 },
    width: 1.05,
    thickness: 0.55,
    taper: 0.42,
    even: 1,
    head: 0.93,
    green: 0.75,
  },
  {
    openness: 0.55,
    shape: { kind: "open", baseElevation: 52, tipElevation: 100, shorten: 0.5, baseOut: 0.6 },
    width: 0.9,
    thickness: 0.85,
    taper: 0.9,
    even: 0.55,
    head: 0.97,
    green: 0.06,
  },
  { openness: 1, shape: { kind: "rest" }, width: 1, thickness: 1, taper: 1, even: 0, head: 1, green: 0 },
];

/** The stamens' size: nothing up to 0.5, then growing back to full by 1 (eased, so they show soon after). */
const stamenScale = (o: number) => Math.pow(THREE.MathUtils.clamp((o - 0.5) / 0.5, 0, 1), 0.7);

/** Where along each petal (share of its reach out from the stem) its centre line bends at rest. */
const MID_SPLIT = 0.5;
/** Vertices within this distance (scene units) of a petal's inner end, middle or tip average into that point. */
const BAND = 18;
/** How the closed and opening petals' angle runs from base to tip: u^BEND_EASE, so most of the turn is near the tip. */
const BEND_EASE = 1.6;
/** Steps along each petal for drawing its curve. */
const CURVE_STEPS = 48;

export type BloomRig = {
  readonly openness: number;
  setOpenness: (openness: number) => void;
};

/** The scene's bloom rig, once prepareLily has run. */
export const getBloomRig = (scene: THREE.Object3D): BloomRig | undefined => scene.userData.bloomRig;

const UP = new THREE.Vector3(0, 1, 0);
const deg = THREE.MathUtils.degToRad;

/** Every vertex of `root`'s meshes, in world space. */
function worldVertices(root: THREE.Object3D) {
  const out: THREE.Vector3[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  });
  return out;
}

const average = (points: THREE.Vector3[]) =>
  points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(Math.max(1, points.length));

/** Scales by `k` along the unit vector `u` (and leaves the other directions alone). */
function scaleAlong(m: THREE.Matrix4, u: THREE.Vector3, k: number) {
  const s = k - 1;
  return m.premultiply(
    new THREE.Matrix4().set(
      1 + s * u.x * u.x, s * u.x * u.y, s * u.x * u.z, 0,
      s * u.y * u.x, 1 + s * u.y * u.y, s * u.y * u.z, 0,
      s * u.z * u.x, s * u.z * u.y, 1 + s * u.z * u.z, 0,
      0, 0, 0, 1,
    ),
  );
}

const translation = (v: THREE.Vector3) => new THREE.Matrix4().makeTranslation(v.x, v.y, v.z);

/** Wraps `node` in a pivot at `at` (world space), so moving the pivot moves the node from that point. */
function wrapInPivot(node: THREE.Object3D, at: THREE.Vector3, name: string) {
  const parent = node.parent!;
  const local = parent.worldToLocal(at.clone());
  const pivot = new THREE.Object3D();
  pivot.name = name;
  pivot.matrixAutoUpdate = false;
  pivot.matrix.copy(translation(local));
  parent.add(pivot);
  // Set the node's matrix directly (not through position/rotation/scale), so at rest the pair
  // multiplies back to the model's own matrix to the last bit that matters.
  node.updateMatrix();
  node.matrixAutoUpdate = false;
  node.matrix.premultiply(translation(local).invert());
  pivot.add(node);
  return { pivot, local, parentWorld: parent.matrixWorld.clone() };
}

/** A petal's shape: angle up from level at the base and tip, length (share of the model's), inner end's distance from the axis, and how smooth the bend is (0 = the model's own kink at the middle). */
type PetalPose = { base: number; tip: number; length: number; baseRadius: number; smooth: number };

/** The share of a petal's turn (from base angle to tip angle) reached `s` along it. */
function bendShare(s: number, length: number, midAt: number, smooth: number) {
  const kink = s >= midAt ? 1 : 0;
  return kink + (Math.pow(s / length, BEND_EASE) - kink) * smooth;
}

/** The petal's centre line, in its upright plane, from its inner end: CURVE_STEPS + 1 points. */
function drawCurve(pose: PetalPose, length: number, midAt: number, into: { x: number; y: number }[]) {
  const ds = length / CURVE_STEPS;
  let x = 0;
  let y = 0;
  into[0] = { x, y };
  for (let i = 0; i < CURVE_STEPS; i++) {
    const e = pose.base + (pose.tip - pose.base) * bendShare((i + 0.5) * ds, length, midAt, pose.smooth);
    x += Math.cos(e) * ds * pose.length;
    y += Math.sin(e) * ds * pose.length;
    into[i + 1] = { x, y };
  }
  return into;
}

function buildBloomRig(scene: THREE.Object3D, petalMaterial: THREE.MeshStandardMaterial): BloomRig | undefined {
  scene.updateMatrixWorld(true);
  const petals: THREE.Object3D[] = [];
  const stamens: THREE.Object3D[] = [];
  const stem = new THREE.Box3();
  scene.traverse((o) => {
    const name = nameOf(o);
    if (/^complicated-petal( \d+)?$/.test(name)) petals.push(o);
    else if (/^stamen-static-\d+$/.test(name)) stamens.push(o);
    else if ((o as THREE.Mesh).isMesh && partOf(o) === "stem") stem.expandByObject(o);
  });
  if (petals.length === 0 || stem.isEmpty()) return undefined;

  // The stem's axis (vertical, through the middle of its box) and its top.
  const axis = stem.getCenter(new THREE.Vector3());
  const stemTop = new THREE.Vector3(axis.x, stem.max.y, axis.z);
  const fromAxis = (p: THREE.Vector3) => new THREE.Vector3(p.x - axis.x, 0, p.z - axis.z);

  // --- Each petal's rest shape, read off its vertices --------------------------------------------
  const rigs = petals.map((petal) => {
    const verts = worldVertices(petal);
    const out = fromAxis(average(verts)).normalize();
    const side = new THREE.Vector3().crossVectors(out, UP).normalize(); // the fold's axis
    const radial = (p: THREE.Vector3) => fromAxis(p).dot(out);
    let rMin = Infinity;
    let rMax = -Infinity;
    for (const v of verts) {
      rMin = Math.min(rMin, radial(v));
      rMax = Math.max(rMax, radial(v));
    }
    // The inner end: the innermost band's middle, moved in to the petal's very edge, so no part of
    // the petal lies between it and the stem (folding up would swing that part down below the bud).
    const inner = average(verts.filter((v) => radial(v) <= rMin + BAND));
    inner.addScaledVector(out, rMin - radial(inner));
    const rMid = rMin + MID_SPLIT * (rMax - rMin);
    const mid = average(verts.filter((v) => Math.abs(radial(v) - rMid) <= BAND));
    const tip = average(verts.filter((v) => radial(v) >= rMax - BAND));
    // Points in the petal's upright plane, from the inner end: x out from the stem, y up.
    const planar = (p: THREE.Vector3) => ({ x: radial(p) - radial(inner), y: p.y - inner.y });
    const m = planar(mid);
    const t = planar(tip);
    const baseLength = Math.hypot(m.x, m.y);
    const length = baseLength + Math.hypot(t.x - m.x, t.y - m.y);
    const rest: PetalPose = {
      base: Math.atan2(m.y, m.x),
      tip: Math.atan2(t.y - m.y, t.x - m.x),
      length: 1,
      baseRadius: radial(inner),
      smooth: 0,
    };

    // Each part's place along the centre line: the nearest point to its middle.
    const parts = petal.children.map((part) => {
      const c = planar(new THREE.Box3().setFromObject(part).getCenter(new THREE.Vector3()));
      const along = (ax: number, ay: number, bx: number, by: number) => {
        const dx = bx - ax;
        const dy = by - ay;
        const k = THREE.MathUtils.clamp(((c.x - ax) * dx + (c.y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        return { k, d: Math.hypot(ax + dx * k - c.x, ay + dy * k - c.y) };
      };
      const a = along(0, 0, m.x, m.y);
      const b = along(m.x, m.y, t.x, t.y);
      const s = a.d <= b.d ? a.k * baseLength : baseLength + b.k * (length - baseLength);
      return { part, s, rest: part.matrix.clone() };
    });
    for (const p of parts) p.part.matrixAutoUpdate = false;

    const { pivot, local: innerLocal, parentWorld } = wrapInPivot(petal, inner, "bloom pivot");
    return {
      pivot,
      innerLocal,
      parentWorld,
      parentWorldInv: parentWorld.clone().invert(),
      // The petal node's own matrix as exported (before the pivot's offset).
      petalRest: translation(innerLocal).multiply(petal.matrix),
      parts,
      out,
      side,
      inner,
      azimuth: Math.atan2(out.x, out.z),
      length,
      midAt: baseLength,
      rest,
      restCurve: drawCurve(rest, length, baseLength, []),
    };
  });

  // --- Even spacing: the turn each petal makes round the stem to sit 60° from its neighbours ------
  const order = [...rigs].sort((a, b) => a.azimuth - b.azimuth);
  const step = (Math.PI * 2) / order.length;
  const offset = Math.atan2(
    order.reduce((s, r, i) => s + Math.sin(r.azimuth - i * step), 0),
    order.reduce((s, r, i) => s + Math.cos(r.azimuth - i * step), 0),
  );
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const evenTurn = new Map(order.map((r, i) => [r, wrap(offset + i * step - r.azimuth)]));

  // --- The bud keys, solved for each petal ----------------------------------------------------------
  // The base leans `leanOut` from upright; the tip angle is found so the curve's end points at the
  // shared apex, and the length so it gets there. The apex is as high as the shortest-reaching petal
  // gets at full length, so no petal is ever stretched.
  const curve: { x: number; y: number }[] = [];
  const solveBud = (key: BudKey): PetalPose[] => {
    const base = deg(90 - key.leanOut);
    // The tip angle that sends the curve's end in direction `aim` (radians), for this petal.
    const tipFor = (r: (typeof rigs)[number], aim: number) => {
      let lo = base;
      let hi = deg(200);
      for (let n = 0; n < 40; n++) {
        const tip = (lo + hi) / 2;
        const end = drawCurve({ base, tip, length: 1, baseRadius: 0, smooth: 1 }, r.length, r.midAt, curve)[CURVE_STEPS];
        if (Math.atan2(end.y, end.x) < aim) lo = tip;
        else hi = tip;
      }
      return (lo + hi) / 2;
    };
    const fit = (r: (typeof rigs)[number], apexY: number) => {
      const dx = key.apexRadius - key.baseRadius;
      const dy = apexY - r.inner.y;
      const tip = tipFor(r, Math.atan2(dy, dx));
      const end = drawCurve({ base, tip, length: 1, baseRadius: 0, smooth: 1 }, r.length, r.midAt, curve)[CURVE_STEPS];
      return { base, tip, length: Math.hypot(dx, dy) / Math.hypot(end.x, end.y), baseRadius: key.baseRadius, smooth: 1 };
    };
    // The highest apex each petal reaches at full length; the bud's is the lowest of those.
    const reach = rigs.map((r) => {
      let lo = r.inner.y;
      let hi = r.inner.y + r.length * 2;
      for (let n = 0; n < 40; n++) {
        const y = (lo + hi) / 2;
        if (fit(r, y).length < 1) lo = y;
        else hi = y;
      }
      return lo;
    });
    const apexY = Math.min(...reach);
    return rigs.map((r) => fit(r, apexY));
  };

  const keyPoses: PetalPose[][] = [];
  let lastBud: PetalPose[] | null = null;
  for (const key of BLOOM_KEYS) {
    const shape = key.shape;
    let poses: PetalPose[];
    if (shape.kind === "bud") poses = lastBud = solveBud(shape);
    else if (shape.kind === "rest") poses = rigs.map((r) => r.rest);
    else {
      const bud = lastBud ?? rigs.map((r) => r.rest);
      poses = rigs.map((r, n) => ({
        base: deg(shape.baseElevation),
        tip: deg(shape.tipElevation),
        length: THREE.MathUtils.lerp(1, bud[n].length, shape.shorten),
        baseRadius: THREE.MathUtils.lerp(bud[n].baseRadius, r.rest.baseRadius, shape.baseOut),
        smooth: 1,
      }));
    }
    keyPoses.push(poses);
  }

  // --- Stamens: each scales toward where it meets the stem (the bottom of its stalk) ----------------
  const stamenRigs = stamens.map((stamen) => {
    const verts = worldVertices(stamen);
    const low = Math.min(...verts.map((v) => v.y));
    const join = average(verts.filter((v) => v.y <= low + 6));
    const { pivot, local, parentWorld } = wrapInPivot(stamen, join, "bloom stamen pivot");
    return { pivot, local, parentWorldInv: parentWorld.clone().invert(), parentWorld };
  });

  // --- Colour ---------------------------------------------------------------------------------------
  const petalColor = new THREE.Color(COLORS.petal);
  // The stem's green, lifted a little toward the petal colour so the bud reads apart from the stem.
  const budColor = new THREE.Color(COLORS.stem).lerp(petalColor, 0.22);
  const tint = new THREE.Color();
  const setTint = (green: number) => {
    tint.copy(petalColor);
    if (green > 0) tint.lerp(budColor, green);
    petalMaterial.color.copy(tint).multiplyScalar(LIT_SHARE);
    petalMaterial.emissive.copy(tint).multiplyScalar(1 - LIT_SHARE);
  };

  // --- Posing -------------------------------------------------------------------------------------
  const newCurve: { x: number; y: number }[] = [];
  const at = (c: { x: number; y: number }[], s: number, length: number) => {
    const f = THREE.MathUtils.clamp((s / length) * CURVE_STEPS, 0, CURVE_STEPS);
    const i = Math.min(CURVE_STEPS - 1, Math.floor(f));
    const k = f - i;
    return { x: c[i].x + (c[i + 1].x - c[i].x) * k, y: c[i].y + (c[i + 1].y - c[i].y) * k };
  };
  const angleAt = (pose: PetalPose, s: number, r: (typeof rigs)[number]) =>
    pose.base + (pose.tip - pose.base) * bendShare(s, r.length, r.midAt, pose.smooth);
  const inPlane = (origin: THREE.Vector3, out: THREE.Vector3, p: { x: number; y: number }) =>
    origin.clone().addScaledVector(out, p.x).addScaledVector(UP, p.y);
  const m = new THREE.Matrix4();

  let openness = 1;
  const apply = (o: number) => {
    openness = THREE.MathUtils.clamp(o, 0, 1);
    let i = 0;
    while (i < BLOOM_KEYS.length - 2 && openness > BLOOM_KEYS[i + 1].openness) i++;
    const k0 = BLOOM_KEYS[i];
    const k1 = BLOOM_KEYS[i + 1];
    const t = THREE.MathUtils.clamp((openness - k0.openness) / (k1.openness - k0.openness), 0, 1);
    const mix = (a: number, b: number) => a + (b - a) * t;
    const width = mix(k0.width, k1.width);
    const thickness = mix(k0.thickness, k1.thickness);
    const taper = mix(k0.taper, k1.taper);
    const even = mix(k0.even, k1.even);
    const head = mix(k0.head, k1.head);
    const atRest = openness === 1;

    // The head, scaled about the top of the stem.
    const headM = translation(stemTop).multiply(new THREE.Matrix4().makeScale(head, head, head)).multiply(translation(stemTop).invert());

    rigs.forEach((r, n) => {
      if (atRest) {
        r.pivot.matrix.copy(translation(r.innerLocal));
        for (const p of r.parts) p.part.matrix.copy(p.rest);
      } else {
        const p0 = keyPoses[i][n];
        const p1 = keyPoses[i + 1][n];
        const pose: PetalPose = {
          base: mix(p0.base, p1.base),
          tip: mix(p0.tip, p1.tip),
          length: mix(p0.length, p1.length),
          baseRadius: mix(p0.baseRadius, p1.baseRadius),
          smooth: mix(p0.smooth, p1.smooth),
        };
        const around = translation(axis)
          .multiply(new THREE.Matrix4().makeRotationY(even * (evenTurn.get(r) ?? 0)))
          .multiply(translation(axis).invert());
        const place = headM.clone().multiply(around);
        const innerTo = r.inner.clone().addScaledVector(r.out, pose.baseRadius - r.rest.baseRadius);
        drawCurve(pose, r.length, r.midAt, newCurve);

        // The pivot carries the inner end to its new place; each part then bends about its own spot.
        const pivotMove = place.clone().multiply(translation(innerTo.clone().sub(r.inner)));
        const pivotLocal = r.parentWorldInv.clone().multiply(pivotMove).multiply(r.parentWorld);
        r.pivot.matrix.copy(pivotLocal).multiply(translation(r.innerLocal));
        // part = petalRest⁻¹ · pivotMove⁻¹ · move · petalRest · partRest (all in the parent's space).
        const undo = r.petalRest.clone().invert().multiply(pivotLocal.clone().invert());
        for (const p of r.parts) {
          const restAngle = angleAt(r.rest, p.s, r);
          const angle = angleAt(pose, p.s, r);
          const from = inPlane(r.inner, r.out, at(r.restCurve, p.s, r.length));
          const to = inPlane(innerTo, r.out, at(newCurve, p.s, r.length));
          const along = r.out.clone().multiplyScalar(Math.cos(restAngle)).addScaledVector(UP, Math.sin(restAngle));
          const through = r.out.clone().multiplyScalar(-Math.sin(restAngle)).addScaledVector(UP, Math.cos(restAngle));
          const move = translation(from).invert();
          scaleAlong(move, along, pose.length);
          scaleAlong(move, r.side, width * THREE.MathUtils.lerp(1, taper, p.s / r.length));
          scaleAlong(move, through, thickness);
          move.premultiply(new THREE.Matrix4().makeRotationAxis(r.side, angle - restAngle));
          move.premultiply(translation(to)).premultiply(place);
          m.copy(r.parentWorldInv).multiply(move).multiply(r.parentWorld);
          p.part.matrix.copy(undo).multiply(m).multiply(r.petalRest).multiply(p.rest);
          p.part.matrixWorldNeedsUpdate = true;
        }
      }
      r.pivot.matrixWorldNeedsUpdate = true;
      for (const p of r.parts) p.part.matrixWorldNeedsUpdate = true;
    });

    const grow = stamenScale(openness);
    for (const s of stamenRigs) {
      s.pivot.visible = grow > 0.001;
      if (atRest) s.pivot.matrix.copy(translation(s.local));
      else
        s.pivot.matrix
          .copy(s.parentWorldInv)
          .multiply(headM)
          .multiply(s.parentWorld)
          .multiply(translation(s.local))
          .multiply(new THREE.Matrix4().makeScale(grow, grow, grow));
      s.pivot.matrixWorldNeedsUpdate = true;
    }

    setTint(mix(k0.green, k1.green));
  };

  apply(1);
  return {
    get openness() {
      return openness;
    },
    setOpenness: apply,
  };
}
