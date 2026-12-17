import * as THREE from "three";
import { sharedNow } from "../../lib/shared/clock";
import { getNameState, nameIsAllDots, subscribeNameState } from "../../lib/shared/nameState";
import { NOISE_PERM, noise } from "../../lib/shared/random";
import { FROST_MATCH, type Artboard } from "../../components/lily/GlassWindows";
import type { FlowerBridge } from "./bridge";
import { FlowerCapture, type Coverage } from "./capture";
import {
  FLOWER_DEFAULTS,
  PANEL_IDS,
  cloneParams,
  type DebugView,
  type FlowerParams,
  type PanelId,
  type QualityTier,
  type WindowId,
} from "./flowerConfig";
import { NARROW_BREAKPOINT, SteppedLayout, layoutFor, projectPoint, visiblePanels, type Layout, type Rect } from "./panelLayout";
import { PANEL_VERT } from "../../lib/shaders/flowerPanels/panelCommon";
import { BLIT_FRAG, BLOB_CELLS_FRAG, DEBUG_FRAG, PANEL_FRAG, SOLID_CELLS_FRAG, type EffectDefine } from "../../lib/shaders/flowerPanels/panelFrag";

// Capture → decide → paint (flower spec §3). This class is the "decide" part plus the GPU
// plumbing: it owns the clock, ticks, panel order and layout steps, light, hover and quality, and
// only ever writes uniforms. It renders on demand: once per tick (tickHz), once per layout step,
// and on input. No continuous loop, no readPixels.

const EFFECTS: Record<WindowId, EffectDefine> = {
  pixels: "EFFECT_PIXELS",
  dither: "EFFECT_DITHER",
  dots: "EFFECT_DOTS",
  glass: "EFFECT_GLASS",
  blobs: "EFFECT_BLOBS",
  center: "EFFECT_PLAIN",
};
const WINDOW_IDS: WindowId[] = [...PANEL_IDS, "center"];
/** Drawn at full resolution: the plain centre, GLASS (spec §3.3's exception), DOTS (its thin ring glyphs) and BLOBS (vector-like, BLOBS-FIX); the other cell effects stay low-res. */
const HI_RES: WindowId[] = ["center", "glass", "dots", "blobs"];

/** Reduced motion: the panels hold this moment (seconds). */
const STILL_TIME = 2;
/** Name cell (CSS px) to use before the name has laid out (or where there is none, like the lab). */
const FALLBACK_NAME_CELL = 8;
/** Upper bound on the BLOBS cell texture, per side. */
const MAX_BLOB_CELLS = 64;
/** BLOBS runs smoothly (BLOBS-FIX §3.6, the one exception to stepped motion): frames per second. */
const BLOBS_FPS = 60;
const BLOBS_FPS_LOW = 30;
/**
 * Where Figma's Union (1309:514) sits in the BLOBS frame (1310:549), as panel UV: 82–282 of the
 * frame's 327 px across, 55.6–290.8 of its 256 px panel down (overhanging the bottom).
 */
const BLOBS_UNION_BOX: Rect = { x: 82.5 / 327, y: 55.6 / 256, w: 200 / 327, h: 235.2 / 256 };
/** GPU budget per render, ms (spec §7). */
const BUDGET_DESKTOP = 2;
const BUDGET_MOBILE = 6;
/** While nothing ticks (paused, static tier), how often to check whether the camera moved. */
const CAMERA_WATCH_MS = 250;

export type PanelStats = {
  tier: QualityTier;
  gpuMs: number | null;
  cpuMs: number;
  rendersPerSec: number;
  captures: number;
  tickHz: number;
};

/** `front` is null while the plain centre window is on top (before any panel is picked). */
export type LayoutListener = (layout: Layout, front: PanelId | null, hover: PanelId | null) => void;

const DEBUG_MODES: Record<Exclude<DebugView, "final">, number> = { colorTex: 0, normalTex: 1, depthTex: 2, blobCellTex: 3 };
export const DEBUG_VIEWS: DebugView[] = ["final", "colorTex", "normalTex", "depthTex", "blobCellTex"];

type PanelUniforms = Record<string, THREE.IUniform>;

export class FlowerPanelsEngine {
  params: FlowerParams;
  readonly capture = new FlowerCapture();
  stats: PanelStats = { tier: "high", gpuMs: null, cpuMs: 0, rendersPerSec: 0, captures: 0, tickHz: 12 };
  /** The panel the visitor last brought forward; null until they pick one (the centre window is on top). */
  userFront: PanelId | null = null;
  hover: PanelId | null = null;
  time = 0;

  private readonly renderer: THREE.WebGLRenderer;
  /** The cell effects (PIXELS, DITHER, DOTS, BLOBS), drawn into `low` at effectScale. */
  private readonly lowScene = new THREE.Scene();
  /** The plain centre and GLASS at full resolution, over `low` blitted up with its depth. */
  private readonly hiScene = new THREE.Scene();
  private readonly low: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.OrthographicCamera();
  private readonly meshes = new Map<WindowId, THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial>>();
  private readonly uniforms = new Map<WindowId, PanelUniforms>();
  private readonly shared: PanelUniforms;
  private readonly perm: THREE.DataTexture;
  private readonly quad = new THREE.PlaneGeometry(1, 1);

  private readonly blobTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
  private readonly blobScene = new THREE.Scene();
  private readonly blobUniforms: PanelUniforms;
  private readonly debugScene = new THREE.Scene();
  private readonly debugUniforms: PanelUniforms;

  private readonly layoutState = new SteppedLayout();
  private readonly layoutListeners = new Set<LayoutListener>();
  private artboard: Artboard | null = null;
  private size = { width: 0, height: 0 };
  private narrow = false;
  private cursor: { x: number; y: number } | null = null;
  /** BLOBS' melt hotspot: how far it has eased toward the cursor (0…1), and the cursor it eases to. */
  private blobFollow = 0;
  private blobFollowAt = { x: 0, y: 0 };
  private blobLastNow = 0;
  private blobMaskThreshold = 0.35;
  /** Which of its two looks the BLOBS panel's materials are compiled for (BlobsParams.style). */
  private blobStyle: "solid" | "goo" = "goo";
  private underlay!: THREE.Mesh;
  private underlayUniforms!: PanelUniforms;
  private blobMesh!: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial>;
  private lastNow = performance.now();
  private lastTickAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private raf = 0;
  private onScreen = true;
  private pageVisible = typeof document === "undefined" || document.visibilityState === "visible";
  private forceCapture = false;
  private disposed = false;
  private readonly reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private readonly mobile = window.matchMedia("(pointer: coarse)").matches;
  private autoTier: QualityTier;
  private perfSamples: number[] = [];
  private renderTimes: number[] = [];
  private nameCuts = getNameState().cuts;
  private readonly cleanup: (() => void)[] = [];

  // GPU timing (EXT_disjoint_timer_query_webgl2), pooled queries.
  private readonly gl: WebGL2RenderingContext;
  private readonly timerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly freeQueries: WebGLQuery[] = [];
  private readonly pendingQueries: WebGLQuery[] = [];

  private readonly fullRect = { value: new THREE.Vector4(0, 0, 1, 1) };

  // Scratch values, so rendering allocates nothing per frame.
  private readonly lightDir = new THREE.Vector3();
  private readonly frontLight = new THREE.Vector3();

  constructor(
    canvas: HTMLCanvasElement,
    private readonly bridge: FlowerBridge,
    params: FlowerParams = FLOWER_DEFAULTS,
  ) {
    this.params = cloneParams(params);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "low-power" });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.sortObjects = true;
    this.gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.timerExt = this.gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.autoTier = this.mobile || window.innerWidth < NARROW_BREAKPOINT || (navigator.hardwareConcurrency ?? 8) < 4 ? "medium" : "high";

    this.perm = new THREE.DataTexture(NOISE_PERM, 256, 1, THREE.RedFormat, THREE.UnsignedByteType);
    this.perm.minFilter = this.perm.magFilter = THREE.NearestFilter;
    this.perm.needsUpdate = true;

    this.shared = {
      uPerm: { value: this.perm },
      uColor: { value: this.capture.colorTex },
      uNormal: { value: this.capture.normalTex },
      uDepth: { value: this.capture.depthTex },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 1 },
      uCamFar: { value: 2 },
      uAmbient: { value: 0 },
      uDepthDarken: { value: 0 },
      uNear: { value: 0 },
      uFar: { value: 1 },
      uLevels: { value: 6 },
      uEdgeThreshold: { value: 0 },
      uEdgeAmount: { value: 0 },
      uQuality: { value: 2 },
      uShowGrid: { value: 0 },
    };

    for (const id of WINDOW_IDS) {
      const u: PanelUniforms = {
        ...this.shared,
        uRect: { value: new THREE.Vector4() },
        uZ: { value: 0 },
        uTime: { value: 0 },
        uSeed: { value: 0 },
        uCrop: { value: new THREE.Vector4(0, 0, 1, 1) },
        uCropRot: { value: 0 },
        uCells: { value: new THREE.Vector2(1, 1) },
        uPanelPx: { value: new THREE.Vector2(1, 1) },
        uLightDir: { value: new THREE.Vector3(0, 0, 1) },
        uFront: { value: 0 },
        uCursor: { value: new THREE.Vector2(-1, -1) },
        uTilt: { value: new THREE.Vector4(0, 0, 0.5, 0.5) },
        uPersp: { value: 0 },
        ...effectUniforms(id),
      };
      if (id === "blobs") u.uBlobCells = { value: this.blobTarget.texture };
      this.uniforms.set(id, u);
      const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PANEL_VERT,
        fragmentShader: PANEL_FRAG,
        defines: { [EFFECTS[id]]: 1 },
        uniforms: u,
        depthTest: true,
        depthWrite: true,
        transparent: false,
      });
      // GLASS is a see-through pane like the homepage's: blended over whatever is behind it, so it
      // writes no depth (three draws it after the opaque panels; the ones in front still hide it).
      // BLOBS too: white goo with nothing behind its holes (BLOBS-FIX §4.5).
      if (id === "glass" || id === "blobs") {
        material.transparent = true;
        material.depthWrite = false;
        material.premultipliedAlpha = true;
      }
      const mesh = new THREE.Mesh(this.quad, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.meshes.set(id, mesh);
      (HI_RES.includes(id) ? this.hiScene : this.lowScene).add(mesh);
    }

    // The low-resolution pass, copied up nearest-neighbour with its depth, so the full-resolution
    // panels still stack against the cell panels correctly.
    this.low = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true });
    this.low.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.low.depthTexture.minFilter = this.low.depthTexture.magFilter = THREE.NearestFilter;
    const blit = new THREE.Mesh(
      this.quad,
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PANEL_VERT,
        fragmentShader: BLIT_FRAG,
        uniforms: {
          uRect: this.fullRect,
          uViewport: this.shared.uViewport,
          uZ: { value: 0 },
          uLowColor: { value: this.low.texture },
          uLowDepth: { value: this.low.depthTexture },
        },
        // The test stays on (always passing): with depth testing off, WebGL writes no depth either,
        // and the full-resolution panels need the cell panels' depth to stack against them.
        depthTest: true,
        depthFunc: THREE.AlwaysDepth,
        depthWrite: true,
      }),
    );
    blit.frustumCulled = false;
    blit.renderOrder = -1;
    this.hiScene.add(blit);

    // The plain flower under everything, where no effect panel's card covers it (drawn first).
    this.underlayUniforms = {
      ...this.shared,
      uRect: { value: new THREE.Vector4() },
      uZ: { value: 0.98 },
      uCrop: { value: new THREE.Vector4(0, 0, 1, 1) },
      uCropRot: { value: 0 },
      uPanelPx: { value: new THREE.Vector2(1, 1) },
      uQuads: { value: Array.from({ length: 20 }, () => new THREE.Vector2()) },
      uQuadCount: { value: 0 },
    };
    this.underlay = new THREE.Mesh(
      this.quad,
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PANEL_VERT,
        fragmentShader: PANEL_FRAG,
        defines: { EFFECT_UNDERLAY: 1 },
        uniforms: this.underlayUniforms,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.underlay.frustumCulled = false;
    this.underlay.renderOrder = -2;
    this.hiScene.add(this.underlay);

    // BLOBS pre-pass: the blob panel's own uniforms, drawn over the whole (tiny) cell target.
    const blob = this.uniforms.get("blobs")!;
    this.blobUniforms = {
      ...blob,
      uRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uZ: { value: 0 },
      uMaskThreshold: { value: 0.35 },
    };
    const blobMesh = new THREE.Mesh(
      this.quad,
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PANEL_VERT, fragmentShader: BLOB_CELLS_FRAG, uniforms: this.blobUniforms, depthTest: false, depthWrite: false }),
    );
    blobMesh.frustumCulled = false;
    this.blobScene.add(blobMesh);
    this.blobMesh = blobMesh;
    this.applyBlobStyle(this.params.panels.blobs.style);

    this.debugUniforms = {
      uRect: { value: new THREE.Vector4() },
      uViewport: this.shared.uViewport,
      uZ: { value: 0 },
      uTex: { value: this.capture.colorTex },
      uMode: { value: 0 },
      uCamNear: this.shared.uCamNear,
      uCamFar: this.shared.uCamFar,
      uCrops: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      uCropRots: { value: new Array(6).fill(0) },
      uCropAspects: { value: Array.from({ length: 6 }, () => new THREE.Vector2(1, 1)) },
      uCropCount: { value: 0 },
      uTexelPx: { value: new THREE.Vector2(1, 1) },
    };
    const debugMesh = new THREE.Mesh(
      this.quad,
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PANEL_VERT, fragmentShader: DEBUG_FRAG, uniforms: this.debugUniforms, depthTest: false, depthWrite: false }),
    );
    debugMesh.frustumCulled = false;
    this.debugScene.add(debugMesh);

    // Inputs from outside: the lily scene arriving, the name's cuts, tab visibility, reduced motion.
    const onBridge = () => this.syncScene();
    this.cleanup.push(bridge.subscribe(onBridge));
    this.syncScene();
    this.cleanup.push(
      subscribeNameState(() => {
        const s = getNameState();
        if (s.cuts === this.nameCuts) return;
        this.nameCuts = s.cuts;
        // Phase coupling (spec §6): step once on the name's hard cuts.
        if (this.params.global.coupleToName && this.ticking()) this.invalidate();
      }),
    );
    const onVisibility = () => {
      this.pageVisible = document.visibilityState === "visible";
      this.lastNow = performance.now();
      this.schedule();
      if (this.pageVisible) this.invalidate();
    };
    document.addEventListener("visibilitychange", onVisibility);
    this.cleanup.push(() => document.removeEventListener("visibilitychange", onVisibility));
    const onMotion = () => this.applyLayout(false);
    this.reducedMotionQuery.addEventListener("change", onMotion);
    this.cleanup.push(() => this.reducedMotionQuery.removeEventListener("change", onMotion));
    this.watchTimer = setInterval(() => this.watchCamera(), CAMERA_WATCH_MS);
  }

  // --- Inputs ---------------------------------------------------------------

  setArtboard(artboard: Artboard) {
    this.artboard = artboard;
    this.applyLayout(false);
  }

  resize(width: number, height: number) {
    if (width === this.size.width && height === this.size.height) return;
    this.size = { width, height };
    this.narrow = width < NARROW_BREAKPOINT;
    (this.shared.uViewport.value as THREE.Vector2).set(width, height);
    this.fullRect.value.set(0, 0, width, height);
    this.applyRendererSize();
    this.applyLayout(false);
  }

  /** Whether the panel layer is on screen (IntersectionObserver). */
  setOnScreen(on: boolean) {
    this.onScreen = on;
    this.lastNow = performance.now();
    this.schedule();
    if (on) this.invalidate();
  }

  /** Cursor in container px, or null when it leaves. */
  setCursor(x: number | null, y?: number) {
    this.cursor = x === null || y === undefined ? null : { x, y };
    const p = this.params;
    if (p.light.lightFollowsCursor) this.invalidate();
  }

  setHover(id: PanelId | null) {
    if (id === this.hover) return;
    this.hover = id;
    this.emitLayout();
    this.invalidate();
    this.schedule();
  }

  /** First click on a panel: it comes to the front and the rest rearrange in steps (spec §5.2). */
  bringToFront(id: PanelId) {
    this.userFront = id;
    this.applyLayout(true);
  }

  /** The panel in front, or null while the centre window is on top. */
  get front(): PanelId | null {
    const forced = this.params.layout.frontPanel;
    const want = forced !== "auto" ? forced : this.userFront;
    return want && this.visibleIds().includes(want) ? want : null;
  }

  get reducedMotion() {
    return this.reducedMotionQuery.matches || this.params.global.reducedMotionPreview;
  }

  get tier(): QualityTier {
    const q = this.params.global.qualityTier;
    return q === "auto" ? this.autoTier : q;
  }

  onLayout(fn: LayoutListener) {
    this.layoutListeners.add(fn);
    if (this.layoutState.current.size) fn(this.displayLayout(), this.front, this.hover);
    return () => {
      this.layoutListeners.delete(fn);
    };
  }

  // --- Lab ------------------------------------------------------------------

  /** Call after mutating `params` directly (the lab panel): re-applies whatever depends on them. */
  paramsChanged({ layout = false } = {}) {
    this.applyRendererSize();
    if (layout) this.applyLayout(false);
    else this.emitLayout();
    this.lastNow = performance.now();
    this.invalidate();
    this.schedule();
  }

  /** Lab edits: mutate the params in `fn`, then re-apply what depends on them. */
  update(fn: (p: FlowerParams) => void, opts: { layout?: boolean } = {}) {
    fn(this.params);
    this.paramsChanged(opts);
  }

  setParams(next: FlowerParams) {
    this.params = cloneParams(next);
    this.paramsChanged({ layout: true });
  }

  /** Forces the layout with `id` in front ("auto" hands it back to the visitor), stepping there. */
  forceFront(id: PanelId | "auto") {
    this.params.layout.frontPanel = id;
    this.applyLayout(true);
  }

  togglePause() {
    const g = this.params.global;
    g.paused = !g.paused;
    if (g.paused) g.scrubT = this.time;
    else this.time = g.scrubT;
    this.paramsChanged();
  }

  recapture() {
    this.capture.invalidate();
    this.forceCapture = true;
    this.invalidate();
  }

  // --- Scheduling (on demand, spec §6) ---------------------------------------

  private active() {
    return !this.disposed && this.onScreen && this.pageVisible && this.artboard !== null;
  }

  private ticking() {
    return !this.params.global.paused && !this.reducedMotion && this.tier !== "static";
  }

  private tickHz() {
    const hz = this.params.global.tickHz;
    const base = this.tier === "low" ? Math.min(hz, 8) : hz;
    // The hovered panel ticks faster (spec §5.2), so the whole canvas renders at its rate.
    return this.hover ? base * 2 : base;
  }

  /** How often to render while ticking: the stepped panels' rate, or BLOBS' smooth rate while it's showing. */
  private frameHz() {
    const blobs = this.params.panels.blobs.enabled && this.displayLayout().has("blobs");
    return blobs ? (this.tier === "low" ? BLOBS_FPS_LOW : BLOBS_FPS) : this.tickHz();
  }

  /** One render at the next animation frame (input, layout changes). */
  invalidate() {
    if (this.raf || !this.active()) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.active()) return;
    const now = performance.now();
    let next = Infinity;
    if (this.ticking()) next = this.lastTickAt + 1000 / this.frameHz();
    const step = this.layoutState.nextStepAt();
    if (step !== null) next = Math.min(next, step);
    if (next === Infinity) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        if (this.ticking() && performance.now() >= this.lastTickAt + 1000 / this.frameHz() - 2) this.lastTickAt = performance.now();
        this.render();
        this.schedule();
      },
      Math.max(0, next - now),
    );
  }

  /** While nothing ticks, re-render only if the camera has moved (cursor sweep) or a resize happened. */
  private watchCamera() {
    if (!this.active() || this.ticking()) return;
    const cam = this.bridge.camera;
    if (cam && this.capture.stale(cam, this.size, this.capturePxScale())) this.invalidate();
  }

  // --- Layout ----------------------------------------------------------------

  private visibleIds(): PanelId[] {
    return visiblePanels(this.params, this.narrow);
  }

  private applyLayout(animate: boolean) {
    if (!this.artboard || !this.size.width) return;
    const L = this.params.layout;
    const target = layoutFor(this.front, this.visibleIds(), this.artboard, this.params, this.size, this.narrow && L.narrowMode === "stack", this.flowerCoverage());
    if (animate && !this.reducedMotion) this.layoutState.goTo(target, L.layoutSteps, L.layoutDuration, L.layoutGrid, performance.now());
    else this.layoutState.set(target);
    this.emitLayout();
    this.invalidate();
    this.schedule();
  }

  /** The layout as drawn: the hovered panel nudged up one grid unit (spec §5.2). */
  private displayLayout(): Layout {
    const cur = this.layoutState.current;
    if (!this.hover || !cur.has(this.hover)) return cur;
    const out: Layout = new Map(cur);
    const h = cur.get(this.hover)!;
    out.set(this.hover, { order: h.order, rect: { ...h.rect, y: h.rect.y - this.params.layout.layoutGrid } });
    return out;
  }

  private emitLayout() {
    const layout = this.displayLayout();
    for (const fn of this.layoutListeners) fn(layout, this.front, this.hover);
  }

  // --- Rendering -------------------------------------------------------------

  private effectScale() {
    const s = this.params.global.effectScale;
    if (this.tier === "medium") return Math.min(s, 0.5);
    if (this.tier === "low") return Math.min(s, 0.33);
    return s;
  }

  /** The cell effects' pixel ratio (spec §7: DPR capped, then effectScale). */
  private dpr() {
    return Math.min(window.devicePixelRatio || 1, this.params.global.dprCap);
  }

  /** The full-resolution panels (centre, GLASS): the device's ratio, up to 2 like the lily canvas. */
  private hiDpr() {
    return Math.min(window.devicePixelRatio || 1, 2);
  }

  private capturePxScale() {
    // GLASS enlarges the capture, so it's taken that much finer to stay sharp there.
    const magnify = this.params.panels.glass.enabled ? Math.max(1, this.params.panels.glass.magnify) : 1;
    return (window.devicePixelRatio || 1) * this.params.global.captureScale * magnify;
  }

  private applyRendererSize() {
    if (!this.size.width) return;
    const ratio = this.hiDpr();
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    const s = this.renderer.getSize(new THREE.Vector2());
    if (s.x !== this.size.width || s.y !== this.size.height) this.renderer.setSize(this.size.width, this.size.height, false);
    const k = this.dpr() * this.effectScale();
    const lw = Math.max(1, Math.round(this.size.width * k));
    const lh = Math.max(1, Math.round(this.size.height * k));
    if (this.low.width !== lw || this.low.height !== lh) this.low.setSize(lw, lh);
  }

  private syncScene() {
    if (this.bridge.scene && !this.capture.ready) {
      this.capture.setScene(this.bridge.scene);
      this.coverageCache = null;
      this.forceCapture = true;
      this.applyLayout(false);
    }
  }

  private coverageCache: { key: string; cov: Coverage | null } | null = null;

  /** Where the head sits on screen at the resting camera angle (the angle the layout is designed for). Cached per size. */
  private flowerCoverage(): Coverage | null {
    const make = this.bridge.baselineCamera;
    if (!make || !this.capture.ready || !this.size.width) return null;
    const key = `${this.size.width}x${this.size.height}`;
    if (this.coverageCache?.key !== key) this.coverageCache = { key, cov: this.capture.coverage(make(this.size.width / this.size.height), this.size) };
    return this.coverageCache.cov;
  }

  private advanceTime(now: number) {
    const g = this.params.global;
    const dt = Math.min(0.25, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    if (this.reducedMotion) this.time = STILL_TIME;
    else if (g.paused) this.time = g.scrubT;
    else if (this.tier !== "static") this.time += dt * g.timeScale;
  }

  private nameCell() {
    const c = getNameState().cellCss ?? FALLBACK_NAME_CELL;
    return Math.min(24, Math.max(4, c));
  }

  private lightAt(t: number, out: THREE.Vector3) {
    const L = this.params.light;
    const s = t * L.lightDriftSpeed;
    // The shared noise field (same as the name's), so the light drifts with the letters' breathing.
    const az = THREE.MathUtils.degToRad(L.lightAzimuth + L.lightDriftAmp * noise(0, 7.3, s));
    const el = THREE.MathUtils.degToRad(L.lightElevation + 0.5 * L.lightDriftAmp * noise(3.1, 0, s));
    return out.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  }

  render() {
    if (this.disposed) return;
    const now = performance.now();
    this.advanceTime(now);
    if (this.layoutState.update(now)) this.emitLayout();
    const cam = this.bridge.camera;
    if (!this.active() || !cam || !this.capture.ready || !this.size.width) return;
    this.pollQueries();
    const cpu0 = performance.now();
    const query = this.beginQuery();

    if (this.capture.update(this.renderer, cam, this.size, this.capturePxScale(), this.forceCapture)) {
      this.stats.captures = this.capture.count;
    }
    this.forceCapture = false;

    const p = this.params;
    const sh = this.shared;
    sh.uCamNear.value = this.capture.camNear;
    sh.uCamFar.value = this.capture.camFar;
    sh.uAmbient.value = p.light.ambient;
    sh.uDepthDarken.value = p.light.depthDarken;
    sh.uNear.value = p.light.near;
    sh.uFar.value = p.light.far;
    sh.uLevels.value = Math.max(2, Math.round(p.light.levels));
    sh.uEdgeThreshold.value = p.light.edgeThreshold;
    sh.uEdgeAmount.value = p.light.edgeAmount;
    sh.uQuality.value = this.tier === "high" || this.tier === "static" ? 2 : this.tier === "medium" ? 1 : 0;
    sh.uShowGrid.value = p.debug.showGrid ? 1 : 0;

    const layout = this.displayLayout();
    const front = this.front;
    this.lightAt(this.time, this.lightDir);
    const capRect = this.capture.rect;
    const calmDots = nameIsAllDots();

    for (const id of WINDOW_IDS) {
      const mesh = this.meshes.get(id)!;
      const slot = layout.get(id);
      mesh.visible = !!slot;
      if (!slot) continue;
      const u = this.uniforms.get(id)!;
      const r = slot.rect;
      (u.uRect.value as THREE.Vector4).set(r.x, r.y, r.w, r.h);
      (u.uPanelPx.value as THREE.Vector2).set(r.w, r.h);
      u.uZ.value = -0.9 + slot.order * 0.1;
      const t = slot.tilt;
      (u.uTilt.value as THREE.Vector4).set(t ? THREE.MathUtils.degToRad(t.yaw) : 0, t ? THREE.MathUtils.degToRad(t.pitch) : 0, t?.ox ?? 0.5, t?.oy ?? 0.5);
      u.uPersp.value = t ? t.persp : 0;
      mesh.renderOrder = slot.order;
      const isFront = id === front;
      u.uFront.value = isFront ? 1 : 0;

      // Cursor in this panel's UV (front panel only: light follow, glass lens).
      const cur = this.cursor;
      const inside = isFront && cur && cur.x >= r.x && cur.x <= r.x + r.w && cur.y >= r.y && cur.y <= r.y + r.h;
      (u.uCursor.value as THREE.Vector2).set(inside ? (cur!.x - r.x) / r.w : -1, inside ? (cur!.y - r.y) / r.h : -1);
      if (inside && p.light.lightFollowsCursor) {
        this.frontLight.set(((cur!.x - r.x) / r.w - 0.5) * 2, -((cur!.y - r.y) / r.h - 0.5) * 2, 0.8).normalize();
        (u.uLightDir.value as THREE.Vector3).copy(this.frontLight);
      } else (u.uLightDir.value as THREE.Vector3).copy(this.lightDir);

      if (id === "center") {
        this.setCrop(u, r, capRect, 0, 0, 1, 0);
        continue;
      }
      const pp = p.panels[id];
      const goo = id === "blobs" && p.panels.blobs.style === "goo";
      if (id === "blobs") this.applyBlobStyle(p.panels.blobs.style);
      // Each panel steps on its own clock: the hovered one twice as often. BLOBS moves smoothly (both
      // looks: the goo melts continuously, and the solid flickers per frame like the name's).
      const hz = this.tickHz() / (this.hover && this.hover !== id ? 2 : 1);
      u.uTime.value = id === "blobs" ? this.time : Math.floor(this.time * hz) / hz;
      u.uSeed.value = pp.seed;
      // GLASS magnifies the flower under it a little, about the pane's centre.
      const zoom = pp.cropZoom * (id === "glass" ? p.panels.glass.magnify : 1);
      // BLOBS tilts its grid, not the flower: its cropRot goes to the grid instead. It can also fit
      // the whole head into the Figma Union's box rather than showing what's behind it.
      if (goo && p.panels.blobs.fitToUnion) this.fitCrop(u, r, capRect, BLOBS_UNION_BOX, pp.cropX, pp.cropY, zoom);
      // BLOBS' cropRot is the goo grid's tilt, never the flower's: the solid look shows it upright.
      else this.setCrop(u, r, capRect, pp.cropX, pp.cropY, zoom, id === "blobs" ? 0 : pp.cropRot);

      // The front panel calms down (spec §5.2): one size up on the cell grid, fewer pops, less jitter.
      // Cells scale with the panel's depth too, so a nearer panel reads as closer, not just bigger.
      const cellPx = (pp.cellSize + (isFront ? 1 : 0)) * this.nameCell() * pp.depth;
      const maxCells = id === "blobs" ? MAX_BLOB_CELLS : 512;
      (u.uCells.value as THREE.Vector2).set(Math.min(maxCells, Math.max(1, Math.round(r.w / cellPx))), Math.min(maxCells, Math.max(1, Math.round(r.h / cellPx))));

      const calm = isFront ? 1 : 0;
      switch (id) {
        case "pixels": {
          const q = p.panels.pixels;
          u.uBreathAmp.value = this.reducedMotion ? 0 : q.breathAmp * (1 - 0.5 * calm);
          u.uBreathK.value = q.breathK;
          break;
        }
        case "dither": {
          const q = p.panels.dither;
          u.uBayerSize.value = q.bayerSize;
          u.uDitherPx.value = q.ditherPx * q.depth;
          u.uThresholdDrift.value = q.thresholdDrift * (1 - 0.5 * calm);
          break;
        }
        case "dots": {
          const q = p.panels.dots;
          // Calmer in front, and much calmer while the name is all dots, so the two don't read as copies (spec §2).
          const calmK = (isFront ? 0.4 : 1) * (calmDots ? 0.25 : 1);
          u.uFieldSpeed.value = q.fieldSpeed * calmK;
          u.uWarpSpeed.value = q.warpSpeed * calmK;
          u.uNoiseContrast.value = q.noiseContrast;
          u.uDensity.value = q.density;
          u.uShadeWeight.value = q.shadeWeight;
          u.uRimWeight.value = q.rimWeight;
          break;
        }
        case "glass": {
          const q = p.panels.glass;
          const a = THREE.MathUtils.degToRad(q.lightAngle);
          // Frost as the homepage windows': FROST_MATCH × the Figma radius over the pane's short side, both in Figma px.
          const sx = this.artboard?.sx ?? 1;
          u.uDpr.value = this.hiDpr();
          u.uCapTexPerPx.value = this.capture.target.width / Math.max(1, capRect.w);
          u.uFrost.value = Math.min(1, (FROST_MATCH * q.frost * sx) / Math.max(1, Math.min(r.w, r.h)));
          u.uTint.value = q.tint;
          u.uHairline.value = q.hairline;
          u.uHairWidth.value = q.hairWidth;
          u.uRim.value = q.rim;
          u.uHighlight.value = q.highlight;
          u.uDispersion.value = this.tier === "low" ? 0 : q.dispersion;
          (u.uGlassLight.value as THREE.Vector2).set(Math.cos(a), Math.sin(a));
          u.uRefraction.value = q.refraction;
          u.uEdgeReach.value = q.edgeReach;
          u.uEdgeWidth.value = q.edgeWidth;
          u.uBody.value = q.body;
          u.uAbsorption.value = q.absorption;
          u.uReflection.value = q.reflection;
          u.uEcho.value = q.echo;
          break;
        }
        case "blobs": {
          const q = p.panels.blobs;
          if (q.style === "solid") {
            const still = this.reducedMotion;
            u.uBreathSpeed.value = q.solidBreathSpeed;
            u.uBreathAmp.value = q.solidBreathAmp;
            u.uFlickerAmount.value = still ? 0 : q.solidFlickerAmount;
            u.uFlickerScale.value = q.solidFlickerScale;
            u.uFlickerSpeed.value = q.solidFlickerSpeed;
            this.blobMaskThreshold = q.solidThreshold;
            break;
          }
          const sx = this.artboard?.sx ?? 1;
          const cellPx = r.w / Math.max(1, Math.round(q.cellsAcross));
          // The grid must reach every corner of the panel (and the overflow and drips below it) once tilted.
          const reach = Math.hypot(r.w, r.h + 2 * q.overflow * sx) / 2 / cellPx;
          const m = Math.min(MAX_BLOB_CELLS / 2, Math.ceil(reach) + 3);
          const overflow = q.overflow * sx;
          (u.uRect.value as THREE.Vector4).set(r.x, r.y, r.w, r.h + overflow);
          (u.uCells.value as THREE.Vector2).set(2 * m, 2 * m);
          u.uQuadH.value = r.h + overflow;
          u.uGridRot.value = -THREE.MathUtils.degToRad(q.cropRot);
          u.uCellPx.value = cellPx;
          u.uMaskM.value = m;
          // Figma px → cells.
          const perCell = sx / cellPx;
          u.uCorner.value = Math.min(0.5, q.corner * perCell);
          u.uKRest.value = q.kRest * perCell;
          u.uKMelt.value = q.kMelt * perCell * (isFront ? 1.2 : 1);
          u.uDilateMax.value = q.dilateMax * perCell;
          u.uWobble.value = q.wobble * perCell;
          u.uWobbleFreq.value = q.wobbleFreq;
          u.uDripAmp.value = q.dripAmp * perCell;
          u.uDripFreq.value = q.dripFreq;
          u.uDripSpeed.value = q.dripSpeed;
          u.uMeltPreview.value = q.meltPreview;
          u.uShowCells.value = q.showCells ? 1 : 0;
          u.uShowHotspot.value = q.showHotspot ? 1 : 0;
          u.uShowField.value = q.showField ? 1 : 0;
          u.uHotRadius.value = q.hotspotRadius * r.w;
          this.blobMaskThreshold = q.maskThreshold;
          const hot = this.blobHotspot(q, r, isFront, now);
          (u.uHot.value as THREE.Vector3).set(hot.x, hot.y, hot.a);
          break;
        }
      }
    }

    // The underlay: the capture rect, minus every effect panel's card.
    {
      const uu = this.underlayUniforms;
      (uu.uRect.value as THREE.Vector4).set(capRect.x, capRect.y, capRect.w, capRect.h);
      (uu.uPanelPx.value as THREE.Vector2).set(capRect.w, capRect.h);
      const quads = uu.uQuads.value as THREE.Vector2[];
      let n = 0;
      for (const id of WINDOW_IDS) {
        const slot = id === "center" ? undefined : layout.get(id);
        if (!slot || n >= 5) continue;
        [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([cu, cv], k) => {
          const q = projectPoint(slot.rect, slot.tilt, cu, cv);
          quads[n * 4 + k].set(q.x, q.y);
        });
        n++;
      }
      uu.uQuadCount.value = n;
    }

    // BLOBS pre-pass into its cell texture.
    if (layout.has("blobs")) {
      const c = this.uniforms.get("blobs")!.uCells.value as THREE.Vector2;
      // The solid's mask has a 3-cell margin, so edge distances see the flower past the panel.
      const pad = this.blobStyle === "solid" ? 6 : 0;
      const cells = { x: c.x + pad, y: c.y + pad };
      this.blobUniforms.uMaskThreshold.value = this.blobMaskThreshold;
      if (this.blobTarget.width !== cells.x || this.blobTarget.height !== cells.y) this.blobTarget.setSize(cells.x, cells.y);
      (this.blobUniforms.uRect.value as THREE.Vector4).set(0, 0, cells.x, cells.y);
      (this.blobUniforms.uViewport.value as THREE.Vector2).set(cells.x, cells.y);
      this.renderer.setRenderTarget(this.blobTarget);
      this.renderer.render(this.blobScene, this.camera);
    }

    const view = p.debug.view;
    if (view === "final") {
      this.renderer.setRenderTarget(this.low);
      this.renderer.clear(true, true, false);
      this.renderer.render(this.lowScene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.hiScene, this.camera);
    } else {
      this.renderer.setRenderTarget(null);
      this.renderDebug(view, layout);
    }

    this.endQuery(query);
    this.recordRender(performance.now() - cpu0, now);
  }

  /**
   * Recompiles the BLOBS panel (and its cell pre-pass) for a style: "solid" draws opaque cells like
   * the other cell panels; "goo" is a blended layer (see the material set-up).
   */
  private applyBlobStyle(style: "solid" | "goo") {
    if (style === this.blobStyle) return;
    this.blobStyle = style;
    const m = this.meshes.get("blobs")!.material as THREE.RawShaderMaterial;
    const goo = style === "goo";
    m.defines = { [goo ? "EFFECT_BLOBS" : "EFFECT_SOLID"]: 1 };
    m.transparent = goo;
    m.depthWrite = !goo;
    m.needsUpdate = true;
    const pre = this.blobMesh.material;
    pre.fragmentShader = goo ? BLOB_CELLS_FRAG : SOLID_CELLS_FRAG;
    pre.needsUpdate = true;
  }

  /**
   * BLOBS' melt hotspot (BLOBS-FIX §3, §4.4) in panel px, and its amount (0 = crisp rest shape).
   * "loop" circles the shape continuously, never resting (blob-motion-ref.mp4: some part is always
   * melting while the rest recovers); "wander" follows the shared noise. It eases
   * toward the cursor while the cursor is over the panel.
   */
  private blobHotspot(q: FlowerParams["panels"]["blobs"], r: Rect, isFront: boolean, now: number) {
    const dt = Math.min(0.25, Math.max(0, (now - this.blobLastNow) / 1000));
    this.blobLastNow = now;
    if (this.reducedMotion) return { x: r.w / 2, y: r.h / 2, a: 0 };
    const period = Math.max(1, q.hotspotPeriod) * (isFront ? 1.5 : 1);
    const t = this.time / period + q.seed * 0.137;
    let x: number;
    let y: number;
    let a: number;
    if (q.hotspotPath === "wander") {
      x = 0.5 + 0.4 * noise(t * 1.3, 0, q.seed);
      y = 0.55 + 0.25 * noise(0, t * 1.3, q.seed);
      a = smooth01(0.5 + 0.9 * noise(t * 0.9, 5.1, q.seed));
    } else {
      const th = t * Math.PI * 2;
      x = 0.5 + 0.3 * Math.sin(th) + 0.04 * noise(t * 3, 1.3, q.seed);
      y = 0.55 + 0.17 * Math.sin(2 * th + 1.1) + 0.04 * noise(1.7, t * 3, q.seed);
      a = 0.85 + 0.15 * noise(t * 2.3, 8.1, q.seed);
    }
    let hx = x * r.w;
    let hy = y * r.h;
    const cur = this.cursor;
    const inside = q.followCursor && cur && cur.x >= r.x && cur.x <= r.x + r.w && cur.y >= r.y && cur.y <= r.y + r.h;
    if (inside) this.blobFollowAt = { x: cur.x - r.x, y: cur.y - r.y };
    this.blobFollow += ((inside ? 1 : 0) - this.blobFollow) * (1 - Math.exp(-dt * 2.5));
    const f = smooth01(this.blobFollow);
    hx += (this.blobFollowAt.x - hx) * f;
    hy += (this.blobFollowAt.y - hy) * f;
    a += (1 - a) * f;
    return { x: hx, y: hy, a };
  }

  /** A crop that fits the whole capture into `box` (panel UV, aspect kept), then offset and zoomed like setCrop. */
  private fitCrop(u: PanelUniforms, r: Rect, cap: Rect, box: Rect, ox: number, oy: number, zoom: number) {
    const s = Math.min((box.w * r.w) / cap.w, (box.h * r.h) / cap.h); // panel px per capture CSS px
    const cw = r.w / (cap.w * s); // crop size, capture coords
    const ch = r.h / (cap.h * s);
    const x0 = ((box.x + box.w / 2) * r.w - (cap.w * s) / 2) / (cap.w * s); // panel's left edge, capture coords (negated)
    const y0 = ((box.y + box.h / 2) * r.h - (cap.h * s) / 2) / (cap.h * s);
    const cx = -x0 + cw / 2 + ox * cw;
    const cy = -y0 + ch / 2 + oy * ch;
    const z = Math.max(0.05, zoom);
    (u.uCrop.value as THREE.Vector4).set(cx - cw / z / 2, cy - ch / z / 2, cw / z, ch / z);
    u.uCropRot.value = 0;
  }

  private setCrop(u: PanelUniforms, r: Rect, cap: Rect, ox: number, oy: number, zoom: number, rotDeg: number) {
    const bw = r.w / cap.w;
    const bh = r.h / cap.h;
    const cx = (r.x - cap.x) / cap.w + bw / 2 + ox * bw;
    const cy = (r.y - cap.y) / cap.h + bh / 2 + oy * bh;
    const z = Math.max(0.05, zoom);
    (u.uCrop.value as THREE.Vector4).set(cx - bw / z / 2, cy - bh / z / 2, bw / z, bh / z);
    u.uCropRot.value = THREE.MathUtils.degToRad(rotDeg);
  }

  private renderDebug(view: Exclude<DebugView, "final">, layout: Layout) {
    const d = this.debugUniforms;
    const cap = this.capture.rect;
    d.uMode.value = DEBUG_MODES[view];
    let target: Rect = cap;
    if (view === "blobCellTex") {
      target = layout.get("blobs")?.rect ?? cap;
      d.uTex.value = this.blobTarget.texture;
      d.uCropCount.value = 0;
    } else {
      d.uTex.value = view === "colorTex" ? this.capture.colorTex : view === "normalTex" ? this.capture.normalTex : this.capture.depthTex;
      let n = 0;
      if (this.params.debug.showCropRects)
        for (const id of WINDOW_IDS) {
          const slot = layout.get(id);
          if (!slot || n >= 6) continue;
          const u = this.uniforms.get(id)!;
          (d.uCrops.value as THREE.Vector4[])[n].copy(u.uCrop.value as THREE.Vector4);
          (d.uCropRots.value as number[])[n] = u.uCropRot.value as number;
          (d.uCropAspects.value as THREE.Vector2[])[n].set(slot.rect.w / Math.max(1, slot.rect.h), 1);
          n++;
        }
      d.uCropCount.value = n;
    }
    (d.uRect.value as THREE.Vector4).set(target.x, target.y, target.w, target.h);
    (d.uTexelPx.value as THREE.Vector2).set(target.w, target.h);
    this.renderer.render(this.debugScene, this.camera);
  }

  // --- Performance -------------------------------------------------------------

  private beginQuery(): WebGLQuery | null {
    const ext = this.timerExt;
    if (!ext || this.pendingQueries.length > 4) return null;
    const q = this.freeQueries.pop() ?? this.gl.createQuery();
    if (!q) return null;
    this.gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    return q;
  }

  private endQuery(q: WebGLQuery | null) {
    if (!q || !this.timerExt) return;
    this.gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
    this.pendingQueries.push(q);
  }

  private pollQueries() {
    const ext = this.timerExt;
    if (!ext) return;
    const gl = this.gl;
    while (this.pendingQueries.length) {
      const q = this.pendingQueries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pendingQueries.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.stats.gpuMs = this.stats.gpuMs === null ? ms : this.stats.gpuMs * 0.8 + ms * 0.2;
        this.autoQuality(ms);
      }
      this.freeQueries.push(q);
    }
  }

  /** Auto tier (spec §7): step down while the panel layer runs over budget. GPU timings only. */
  private autoQuality(ms: number) {
    if (this.params.global.qualityTier !== "auto") return;
    this.perfSamples.push(ms);
    if (this.perfSamples.length < 30) return;
    const avg = this.perfSamples.reduce((a, b) => a + b, 0) / this.perfSamples.length;
    this.perfSamples.length = 0;
    const budget = this.mobile ? BUDGET_MOBILE : BUDGET_DESKTOP;
    const before = this.autoTier;
    if (this.autoTier === "high" && avg > budget * 1.5) this.autoTier = "medium";
    else if (this.autoTier === "medium" && avg > budget * 1.5) this.autoTier = "low";
    // Never down to "static" on its own: the panels keep popping whatever the budget (only
    // reduced motion, pause or an explicit static tier stop them).
    if (before !== this.autoTier) {
      this.applyRendererSize();
      this.schedule();
    }
  }

  private recordRender(cpuMs: number, now: number) {
    this.stats.cpuMs = this.stats.cpuMs * 0.8 + cpuMs * 0.2;
    this.renderTimes.push(now);
    while (this.renderTimes.length && this.renderTimes[0] < now - 1000) this.renderTimes.shift();
    this.stats.rendersPerSec = this.renderTimes.length;
    this.stats.tier = this.tier;
    this.stats.tickHz = this.ticking() ? this.tickHz() : 0;
  }

  /** Seconds on the shared clock (for labs and debugging). */
  get clock() {
    return sharedNow();
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    cancelAnimationFrame(this.raf);
    for (const fn of this.cleanup) fn();
    for (const q of [...this.freeQueries, ...this.pendingQueries]) this.gl.deleteQuery(q);
    for (const mesh of this.meshes.values()) mesh.material.dispose();
    for (const s of [this.blobScene, this.debugScene, this.hiScene])
      s.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
    this.quad.dispose();
    this.blobTarget.dispose();
    this.low.depthTexture?.dispose();
    this.low.dispose();
    this.perm.dispose();
    this.capture.dispose();
    this.renderer.dispose();
  }
}

/** Per-effect uniforms (values are filled every render). */
function effectUniforms(id: WindowId): PanelUniforms {
  const f = (names: string[]) => Object.fromEntries(names.map((n) => [n, { value: 0 }]));
  switch (id) {
    case "pixels":
      return f(["uBreathAmp", "uBreathK"]);
    case "dither":
      return f(["uBayerSize", "uDitherPx", "uThresholdDrift"]);
    case "dots":
      return f(["uFieldSpeed", "uWarpSpeed", "uNoiseContrast", "uDensity", "uShadeWeight", "uRimWeight"]);
    case "glass":
      return {
        ...f(["uDpr", "uCapTexPerPx", "uFrost", "uTint", "uHairline", "uHairWidth", "uRim", "uHighlight", "uDispersion", "uRefraction", "uEdgeReach", "uEdgeWidth", "uBody", "uAbsorption", "uReflection", "uEcho"]),
        uGlassLight: { value: new THREE.Vector2(-1, -1) },
      };
    case "blobs":
      return {
        ...f(["uQuadH", "uGridRot", "uCellPx", "uMaskM", "uHotRadius", "uCorner", "uKRest", "uKMelt", "uDilateMax", "uWobble", "uWobbleFreq", "uDripAmp", "uDripFreq", "uDripSpeed", "uMeltPreview", "uShowCells", "uShowHotspot", "uShowField"]),
        uHot: { value: new THREE.Vector3() },
        // SOLID (the other look, see BlobsParams.style).
        ...f(["uBreathSpeed", "uBreathAmp", "uFlickerAmount", "uFlickerScale", "uFlickerSpeed"]),
      };
    default:
      return {};
  }
}

const smooth01 = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return c * c * (3 - 2 * c);
};
