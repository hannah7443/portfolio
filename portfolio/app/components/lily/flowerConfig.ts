import * as THREE from "three";
import type { EffectKind } from "./headPixels";
import { getBloomRig } from "./lily";

// The bloom stages: which effect the flower wears at each openness (tune them on /lab/flower, press
// "Copy STAGES as JSON" and paste the result over STAGES), and the stem growing as it opens.

export type Stage = {
  id: string;
  label: string;
  /** Where the stage sits on the bloom rig's openness (0 bud … 1 full bloom). */
  openness: number;
  /** The effect, with its own saved settings and cell size. */
  effect: EffectKind;
};

export const STAGES: Stage[] = [
  { id: "bud", label: "Closed bud", openness: 0, effect: "dither-tone" },
  { id: "swelling", label: "Swelling bud", openness: 0.2, effect: "dither-tone" },
  { id: "opening", label: "Opening", openness: 0.35, effect: "dots-tone" },
  { id: "nearly", label: "Nearly open", openness: 0.84, effect: "blobs-tone" },
  { id: "bloom", label: "Full bloom", openness: 1, effect: "tone" },
];

/**
 * The stage showing at `openness`: a hard cut halfway between two stages' openness (stages are
 * taken in openness order, whatever order the list is in).
 */
export function stageAt(stages: readonly Stage[], openness: number): Stage {
  const sorted = [...stages].sort((a, b) => a.openness - b.openness);
  for (let i = 0; i < sorted.length - 1; i++) if (openness < (sorted[i].openness + sorted[i + 1].openness) / 2) return sorted[i];
  return sorted[sorted.length - 1];
}

/** The stem's height at the bud, as a share of its full height (it grows linearly to 1 at full bloom). */
export const STEM_BUD_HEIGHT = 0.7;

type Growth = {
  stem: { mesh: THREE.Object3D; rest: THREE.Matrix4 }[];
  /** Nodes the rig never sets (the leaves, the stamens' group): moved from their rest matrices. */
  riders: { node: THREE.Object3D; rest: THREE.Matrix4; autoUpdate: boolean; atY: number }[];
  /** The petals' pivots, which the rig sets on every openness: moved after it. */
  pivots: THREE.Object3D[];
  autoUpdate: boolean[];
  base: number;
  top: number;
};

function growthOf(scene: THREE.Object3D): Growth | null {
  if (scene.userData.stemGrowth) return scene.userData.stemGrowth as Growth;
  const rig = getBloomRig(scene);
  if (!rig) return null;
  // Read everything at full bloom, the model as exported.
  rig.setOpenness(1);
  scene.updateMatrixWorld(true);
  // The loader writes spaces in node names as underscores.
  const named = (o: THREE.Object3D) => o.name.replace(/_/g, " ");
  const flower = scene.getObjectByProperty("name", "FLOWER-1") ?? scene.getObjectByProperty("name", "FLOWER_1");
  if (!flower) return null;
  const stemMeshes = flower.children.filter((o) => (o as THREE.Mesh).isMesh && /^Cube 1[01]/.test(named(o)));
  if (!stemMeshes.length) return null;
  const box = new THREE.Box3();
  for (const m of stemMeshes) box.expandByObject(m);
  const riderNodes = flower.children.filter((o) => named(o).startsWith("leaf-static") || named(o) === "stamen static");
  const g: Growth = {
    stem: stemMeshes.map((mesh) => {
      mesh.updateMatrix();
      return { mesh, rest: mesh.matrix.clone() };
    }),
    riders: riderNodes.map((node) => {
      node.updateMatrix();
      // A leaf rides where it meets the stem (its middle's height); the stamens at the stem's top.
      const atY = named(node) === "stamen static" ? box.max.y : new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3()).y;
      return { node, rest: node.matrix.clone(), autoUpdate: node.matrixAutoUpdate, atY };
    }),
    pivots: flower.children.filter((o) => o.name === "bloom pivot"),
    autoUpdate: stemMeshes.map((m) => m.matrixAutoUpdate),
    base: box.min.y,
    top: box.max.y,
  };
  scene.userData.stemGrowth = g;
  return g;
}

/**
 * Sets the bloom rig's openness and grows the stem with it: the stem scales up from its fixed base
 * (STEM_BUD_HEIGHT at the bud, full height at bloom), and the head, stamens and leaves ride up with
 * the point of the stem they're attached to. `budHeight` 1 leaves the stem alone. The rig itself
 * is untouched: this moves whole nodes around it. Call with openness 1 and budHeight 1 to put the
 * shared model back as exported.
 */
export function setFlowerOpenness(scene: THREE.Object3D, openness: number, budHeight = STEM_BUD_HEIGHT) {
  const rig = getBloomRig(scene);
  if (!rig) return;
  const g = growthOf(scene);
  rig.setOpenness(openness);
  if (!g) return;
  const k = THREE.MathUtils.lerp(budHeight, 1, THREE.MathUtils.clamp(openness, 0, 1));
  const flower = g.stem[0].mesh.parent!;
  flower.updateMatrixWorld(true);
  const parentWorld = flower.matrixWorld;
  const parentInv = parentWorld.clone().invert();
  // World-space moves, taken into FLOWER-1's space (every node here is its direct child).
  const local = (w: THREE.Matrix4) => parentInv.clone().multiply(w).multiply(parentWorld);
  const lift = (y: number) => local(new THREE.Matrix4().makeTranslation(0, (k - 1) * (y - g.base), 0));
  const stretch = local(
    new THREE.Matrix4()
      .makeTranslation(0, g.base, 0)
      .multiply(new THREE.Matrix4().makeScale(1, k, 1))
      .multiply(new THREE.Matrix4().makeTranslation(0, -g.base, 0)),
  );
  const atRest = k === 1;
  g.stem.forEach(({ mesh, rest }, i) => {
    mesh.matrixAutoUpdate = atRest ? g.autoUpdate[i] : false;
    mesh.matrix.copy(rest);
    if (!atRest) mesh.matrix.premultiply(stretch);
    mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
  });
  for (const r of g.riders) {
    r.node.matrixAutoUpdate = atRest ? r.autoUpdate : false;
    r.node.matrix.copy(r.rest);
    if (!atRest) r.node.matrix.premultiply(lift(r.atY));
    r.node.matrix.decompose(r.node.position, r.node.quaternion, r.node.scale);
  }
  // The petals' pivots: the rig has just set them, so lift on top of that.
  if (!atRest) {
    const headLift = lift(g.top);
    for (const p of g.pivots) p.matrix.premultiply(headLift);
  }
  scene.updateMatrixWorld(true);
}
