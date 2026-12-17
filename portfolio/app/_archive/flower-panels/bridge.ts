import type * as THREE from "three";

/**
 * Hands the panels what the main lily canvas (FlowerThree) knows: the prepared lily scene and
 * the live camera. The panels draw in their own WebGL context, so they copy the camera's pose at
 * each tick and build their own GPU copy of the head geometry from the scene.
 */
export class FlowerBridge {
  scene: THREE.Object3D | null = null;
  camera: THREE.PerspectiveCamera | null = null;
  /** The camera at its resting (no cursor) angle for a given aspect: what the panels are laid out against. */
  baselineCamera: ((aspect: number) => THREE.PerspectiveCamera) | null = null;
  private listeners = new Set<() => void>();

  setScene(scene: THREE.Object3D) {
    if (scene === this.scene) return;
    this.scene = scene;
    this.emit();
  }

  setCamera(camera: THREE.PerspectiveCamera) {
    if (camera === this.camera) return;
    this.camera = camera;
    this.emit();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}
