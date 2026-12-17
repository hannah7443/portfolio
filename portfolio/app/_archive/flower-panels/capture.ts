import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { isHeadPart } from "../../components/lily/lily";
import type { Rect } from "./panelLayout";

// The capture pass (flower spec §3.1): the flower head only, merged into ONE geometry, drawn once
// into a render target with two colour attachments (lit colour, view-space normals + albedo
// luma) and a depth texture. Re-captured only when the camera, the canvas size or the capture
// scale changes; lighting lives in the panel shaders, so a moving light never re-captures.
// The panels are never drawn into this target.

/** The homepage's sun and hemisphere light (FlowerThree's SUN / HEMI), repeated here to keep the modules acyclic. */
const SUN_DIR = new THREE.Vector3(257.888, 1153.215, 272.834).normalize();
const SUN_INTENSITY = 0.85; // × π in three.js units; the Lambert BRDF's 1/π cancels it
const HEMI_SKY = new THREE.Color("#d3d3d3");
const HEMI_GROUND = new THREE.Color("#828282");
const HEMI_INTENSITY = 0.75;
/** lily.ts: 90% of each colour is lit, 10% emissive; metalness 0.2 takes a fifth off the lit share. */
const LIT_SHARE = 0.9;
const METAL_DIFFUSE = 0.8;
/** Pixels of padding around the head's projected bounds. */
const PAD = 12;
const MAX_SIZE = 2048;

const VERT = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
in vec3 position;
in vec3 normal;
in vec3 color;
out vec3 vNView;
out vec3 vNWorld;
out vec3 vAlbedo;
void main() {
  vNView = normalize(normalMatrix * normal);
  vNWorld = normalize(normal);
  vAlbedo = color;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uSky;
uniform vec3 uGround;
in vec3 vNView;
in vec3 vNWorld;
in vec3 vAlbedo;
layout(location = 0) out vec4 gColor;
layout(location = 1) out vec4 gNormal;

vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec3 nw = normalize(vNWorld);
  vec3 hemi = mix(uGround, uSky, 0.5 * nw.y + 0.5) * ${HEMI_INTENSITY.toFixed(3)};
  float sun = ${SUN_INTENSITY.toFixed(3)} * max(dot(nw, uSunDir), 0.0);
  vec3 lit = vAlbedo * (${(LIT_SHARE * METAL_DIFFUSE).toFixed(3)} * (hemi + sun) + ${(1 - LIT_SHARE).toFixed(3)});
  vec3 albedo = toSRGB(vAlbedo);
  gColor = vec4(toSRGB(lit), 1.0);
  gNormal = vec4(normalize(vNView) * 0.5 + 0.5, dot(albedo, vec3(0.299, 0.587, 0.114)));
}
`;

/** One merged, world-space geometry of the head, coloured per vertex by its part's colour (linear). */
function mergeHead(root: THREE.Object3D): THREE.BufferGeometry | null {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !isHeadPart(mesh)) return;
    // Markers are hidden placeholders; skip anything not drawn.
    let shown = true;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (!p.visible) shown = false;
    if (!shown) return;
    let g = mesh.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(mesh.matrixWorld);
    // Base colour = the material's lit share + emissive share (lily.ts splits the hex across them).
    const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    const c = m.color.clone().add(m.emissive ?? new THREE.Color(0));
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.morphAttributes = {};
    parts.push(g);
  });
  if (!parts.length) return null;
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  merged?.computeBoundingBox();
  merged?.computeBoundingSphere();
  return merged;
}

/** A coarse on-screen mask of the flower head: `mask[row * cols + col]` is 1 where it is. */
export type Coverage = { cell: number; cols: number; rows: number; mask: Uint8Array };

export class FlowerCapture {
  readonly target: THREE.WebGLRenderTarget;
  /** Where the capture sits in the container, CSS px (capture UV 0–1 spans it, y down). */
  rect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  camNear = 1;
  camFar = 2;
  /** How many times the head has been captured (perf overlay). */
  count = 0;

  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly material: THREE.RawShaderMaterial;
  private mesh: THREE.Mesh | null = null;
  private box = new THREE.Box3();
  private sphere = new THREE.Sphere();
  private signature = new Float64Array(36);
  private hasSignature = false;
  private readonly v = new THREE.Vector3();
  private readonly corners = Array.from({ length: 8 }, () => new THREE.Vector3());

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      count: 2,
      type: THREE.UnsignedByteType,
      samples: 0,
      depthBuffer: true,
    });
    const [color, normal] = this.target.textures;
    // GLASS blurs with textureLod on the colour mips.
    color.generateMipmaps = true;
    color.minFilter = THREE.LinearMipmapLinearFilter;
    color.magFilter = THREE.LinearFilter;
    normal.generateMipmaps = false;
    normal.minFilter = THREE.NearestFilter;
    normal.magFilter = THREE.NearestFilter;
    this.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.target.depthTexture.minFilter = THREE.NearestFilter;
    this.target.depthTexture.magFilter = THREE.NearestFilter;

    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uSunDir: { value: SUN_DIR },
        uSky: { value: HEMI_SKY },
        uGround: { value: HEMI_GROUND },
      },
    });
  }

  get colorTex() {
    return this.target.textures[0];
  }
  get normalTex() {
    return this.target.textures[1];
  }
  get depthTex() {
    return this.target.depthTexture!;
  }
  get ready() {
    return this.mesh !== null;
  }

  /** Builds the merged head from the lily scene (once per loaded scene). */
  setScene(root: THREE.Object3D) {
    const geometry = mergeHead(root);
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (!geometry) return;
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.box.copy(geometry.boundingBox!);
    this.sphere.copy(geometry.boundingSphere!);
    this.hasSignature = false;
  }

  /** Forces the next update() to capture. */
  invalidate() {
    this.hasSignature = false;
  }

  /**
   * Captures if the camera, size or scale changed since last time (or `force`). `size` is the
   * container in CSS px; `pxScale` is capture px per CSS px. Returns true when it captured.
   */
  update(renderer: THREE.WebGLRenderer, main: THREE.PerspectiveCamera, size: { width: number; height: number }, pxScale: number, force = false): boolean {
    if (!this.mesh || size.width <= 0 || size.height <= 0) return false;
    main.updateMatrixWorld();
    if (!force && !this.stale(main, size, pxScale)) return false;
    this.signature.set(this.fillSignature(main, size, pxScale));
    this.hasSignature = true;

    // The head's bounds on screen, through the main camera (including any view offset).
    const { min, max } = this.box;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    this.corners.forEach((c, i) => {
      c.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
      this.v.copy(c).project(main);
      const px = ((this.v.x + 1) / 2) * size.width;
      const py = ((1 - this.v.y) / 2) * size.height;
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    });
    x0 = Math.max(0, Math.floor(x0 - PAD));
    y0 = Math.max(0, Math.floor(y0 - PAD));
    x1 = Math.min(size.width, Math.ceil(x1 + PAD));
    y1 = Math.min(size.height, Math.ceil(y1 + PAD));
    if (x1 - x0 < 2 || y1 - y0 < 2) {
      this.hasSignature = false;
      return false;
    }
    this.rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };

    // Same pose and lens as the main camera, cropped to that rect, with near/far hugging the head.
    const cam = this.camera;
    cam.fov = main.fov;
    cam.zoom = main.zoom;
    main.matrixWorld.decompose(cam.position, cam.quaternion, cam.scale);
    const dist = cam.position.distanceTo(this.sphere.center);
    const r = this.sphere.radius * 1.05;
    cam.near = Math.max(1, dist - r);
    cam.far = dist + r;
    this.camNear = cam.near;
    this.camFar = cam.far;
    const view = main.view?.enabled ? main.view : null;
    const kx = view ? view.width / size.width : 1;
    const ky = view ? view.height / size.height : 1;
    cam.setViewOffset(
      view ? view.fullWidth : size.width,
      view ? view.fullHeight : size.height,
      (view ? view.offsetX : 0) + this.rect.x * kx,
      (view ? view.offsetY : 0) + this.rect.y * ky,
      this.rect.w * kx,
      this.rect.h * ky,
    );
    cam.updateMatrixWorld(true);

    const w = Math.max(1, Math.min(MAX_SIZE, Math.round(this.rect.w * pxScale)));
    const h = Math.max(1, Math.min(MAX_SIZE, Math.round(this.rect.h * pxScale)));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);

    const prevTarget = renderer.getRenderTarget();
    const prevClear = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.scene, cam);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearAlpha(prevClear);
    this.count++;
    return true;
  }

  private readonly next = new Float64Array(36);

  /**
   * Where the head is on screen through `cam`, as a coarse grid (cell px), from its triangles'
   * projected bounds — CPU only, run on layout changes, never per frame.
   */
  coverage(cam: THREE.Camera, size: { width: number; height: number }, cell = 8): Coverage | null {
    if (!this.mesh || size.width <= 0 || size.height <= 0) return null;
    cam.updateMatrixWorld();
    const cols = Math.ceil(size.width / cell);
    const rows = Math.ceil(size.height / cell);
    const mask = new Uint8Array(cols * rows);
    const pos = this.mesh.geometry.attributes.position;
    const v = this.v;
    const xs = [0, 0, 0];
    const ys = [0, 0, 0];
    for (let i = 0; i + 2 < pos.count; i += 3) {
      let behind = false;
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(pos, i + k).project(cam);
        if (v.z > 1) behind = true;
        xs[k] = ((v.x + 1) / 2) * size.width;
        ys[k] = ((1 - v.y) / 2) * size.height;
      }
      if (behind) continue;
      const c0 = Math.max(0, Math.floor(Math.min(xs[0], xs[1], xs[2]) / cell));
      const c1 = Math.min(cols - 1, Math.floor(Math.max(xs[0], xs[1], xs[2]) / cell));
      const r0 = Math.max(0, Math.floor(Math.min(ys[0], ys[1], ys[2]) / cell));
      const r1 = Math.min(rows - 1, Math.floor(Math.max(ys[0], ys[1], ys[2]) / cell));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) mask[r * cols + c] = 1;
    }
    return { cell, cols, rows, mask };
  }

  /** True if the camera, size or scale differ from the last capture's (nothing is stored). */
  stale(main: THREE.PerspectiveCamera, size: { width: number; height: number }, pxScale: number): boolean {
    if (!this.mesh) return false;
    if (!this.hasSignature) return true;
    const n = this.fillSignature(main, size, pxScale);
    const s = this.signature;
    for (let i = 0; i < n.length; i++) if (Math.abs(n[i] - s[i]) > 1e-5 * (1 + Math.abs(s[i]))) return true;
    return false;
  }

  private fillSignature(main: THREE.PerspectiveCamera, size: { width: number; height: number }, pxScale: number) {
    const n = this.next;
    n.set(main.matrixWorld.elements, 0);
    n.set(main.projectionMatrix.elements, 16);
    n[32] = size.width;
    n[33] = size.height;
    n[34] = pxScale;
    return n;
  }

  dispose() {
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.target.depthTexture?.dispose();
    this.target.dispose();
  }
}
