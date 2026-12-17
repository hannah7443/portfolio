// The flower panels' shipped defaults (app/flower-panels-motion-spec.md). Tune them on /lab/flower,
// press "Copy params as JSON" and paste the result over FLOWER_DEFAULTS.

export const PANEL_IDS = ["pixels", "dither", "dots", "glass", "blobs"] as const;
export type PanelId = (typeof PANEL_IDS)[number];
/** The five effect panels plus the plain centre window. */
export type WindowId = PanelId | "center";

export type QualityTier = "high" | "medium" | "low" | "static";
export type QualitySetting = "auto" | QualityTier;
export type DebugView = "final" | "colorTex" | "normalTex" | "depthTex" | "blobCellTex";

export type CommonPanelParams = {
  enabled: boolean;
  /** Crop offset, as a share of the crop's own size (−1 … 1). */
  cropX: number;
  cropY: number;
  /** > 1 zooms in. */
  cropZoom: number;
  /** Degrees. */
  cropRot: number;
  /** Cell size in multiples of the name's letter cell. */
  cellSize: number;
  /**
   * How near the panel sits: its size (and its cells) scale by this, like the homepage windows'
   * depth (navWindows NEAR 1.2, MID 0.9, FAR 0.8). Goes with the panel when the layout rotates.
   */
  depth: number;
  /** The card's turn in 3D, degrees (depth.png): yaw about its vertical axis (+ = facing right), pitch about its horizontal one (+ = top away). */
  yaw: number;
  pitch: number;
  seed: number;
};

export type PixelsParams = CommonPanelParams & { breathAmp: number; breathK: number };
export type DitherParams = CommonPanelParams & { bayerSize: 4 | 8; ditherPx: number; thresholdDrift: number };
/** The name's dots (renderers/dots.ts): its field constants, plus how the flower's light shapes the field. */
export type DotsParams = CommonPanelParams & {
  fieldSpeed: number;
  warpSpeed: number;
  noiseContrast: number;
  density: number;
  shadeWeight: number;
  rimWeight: number;
};
/**
 * The homepage's glass windows (GlassWindows' GLASS, apple-liquid-glass-webgl's V2 material) as
 * one pane, with the flower under it magnified a little.
 */
export type GlassParams = CommonPanelParams & {
  /** How much the flower under the pane is enlarged, about the pane's centre. 1 = none. */
  magnify: number;
  /** Figma frost (blur radius, Figma px), converted like the homepage windows'. */
  frost: number;
  tint: number;
  hairline: number;
  hairWidth: number;
  rim: number;
  highlight: number;
  dispersion: number;
  /** Degrees, screen coordinates (y down): −135 = light from the top-left. */
  lightAngle: number;
  refraction: number;
  edgeReach: number;
  edgeWidth: number;
  body: number;
  absorption: number;
  reflection: number;
  echo: number;
};
/**
 * BLOBS-FIX: flat white rounded rectangles on a coarse grid tilted by cropRot (the Figma Union),
 * melting locally under a travelling hotspot. Lengths in cell units unless noted.
 */
export type BlobsParams = CommonPanelParams & {
  /**
   * What the panel draws: "solid", the name's solid pixel letters applied to the flower (for now),
   * or "goo", the melting rectangles below (kept for later).
   */
  style: "solid" | "goo";
  /** Solid (the name's renderers/solid.ts constants): whole-panel breathing speed and amount. */
  solidBreathSpeed: number;
  solidBreathAmp: number;
  /** Per-cell flicker: how far it pushes a cell's threshold (cells), how fine its patches are, how fast it churns. */
  solidFlickerAmount: number;
  solidFlickerScale: number;
  solidFlickerSpeed: number;
  /** A covered cell is part of the shape when the flower's light there is above this (dark gaps become counters). */
  solidThreshold: number;
  /** Fit the whole flower head into the Figma Union's box in the panel; cropX/Y/zoom then adjust from there. */
  fitToUnion: boolean;
  cellsAcross: number;
  /** A covered cell is a hole when the flower's mean shade over it is below this. */
  maskThreshold: number;
  /** Corner radius, Figma px. */
  corner: number;
  /** Fillet of the concave corners at rest, and the smooth-min reach while melting, Figma px. */
  kRest: number;
  kMelt: number;
  /** Swelling inside the hotspot, Figma px. */
  dilateMax: number;
  /** Organic lobes on the melting edge, Figma px, and how many across the panel. */
  wobble: number;
  wobbleFreq: number;
  /** Panel widths. */
  hotspotRadius: number;
  /** Seconds per loop. */
  hotspotPeriod: number;
  hotspotPath: "loop" | "wander";
  /** Figma px. */
  dripAmp: number;
  dripFreq: number;
  dripSpeed: number;
  /** Figma px the shape may hang below the panel. */
  overflow: number;
  followCursor: boolean;
  /** Forces the melt everywhere, for tuning. */
  meltPreview: number;
  showCells: boolean;
  showHotspot: boolean;
  showField: boolean;
};

export type FlowerParams = {
  global: {
    paused: boolean;
    timeScale: number;
    /** Seconds; only used while paused (the scrubber). */
    scrubT: number;
    tickHz: number;
    qualityTier: QualitySetting;
    effectScale: number;
    captureScale: number;
    dprCap: number;
    coupleToName: boolean;
    reducedMotionPreview: boolean;
  };
  light: {
    lightAzimuth: number;
    lightElevation: number;
    lightDriftAmp: number;
    lightDriftSpeed: number;
    lightFollowsCursor: boolean;
    ambient: number;
    depthDarken: number;
    /** 0–1 across the flower head's depth range. */
    near: number;
    far: number;
    levels: number;
    edgeThreshold: number;
    edgeAmount: number;
  };
  panels: {
    pixels: PixelsParams;
    dither: DitherParams;
    dots: DotsParams;
    glass: GlassParams;
    blobs: BlobsParams;
  };
  layout: {
    /** "auto" = whatever the visitor last clicked; a panel id forces its layout. */
    frontPanel: "auto" | PanelId;
    layoutSteps: number;
    layoutDuration: number;
    layoutGrid: number;
    showConnectors: boolean;
    connectorOpacity: number;
    /** Nudges the whole Figma panel frame relative to the flower (page px, and a scale). */
    offsetX: number;
    offsetY: number;
    scale: number;
    /** Pushes the outer panels away from the centre window (1 = Figma's spacing). */
    spread: number;
    /** Narrow screens: "three" panels or a vertical "stack". */
    narrowMode: "three" | "stack";
    /** Every effect panel's size, before its depth. */
    panelSize: number;
    /** The cards' perspective distance, px (smaller = stronger foreshortening). */
    perspective: number;
    /** Grow panels so they cover the whole flower (off: the plain 3D flower shows where they don't). */
    coverFlower: boolean;
  };
  debug: {
    view: DebugView;
    showGrid: boolean;
    showCropRects: boolean;
    showPanelBounds: boolean;
    perfOverlay: boolean;
  };
};

const common = (seed: number, crop: Partial<CommonPanelParams> = {}): CommonPanelParams => ({
  enabled: true,
  cropX: 0,
  cropY: 0,
  cropZoom: 1,
  cropRot: 0,
  cellSize: 1,
  depth: 1,
  yaw: 0,
  pitch: 0,
  seed,
  ...crop,
});

export const FLOWER_DEFAULTS: FlowerParams = {
  global: {
    paused: false,
    timeScale: 1,
    scrubT: 0,
    tickHz: 12,
    qualityTier: "auto",
    effectScale: 0.5,
    captureScale: 1,
    dprCap: 1.5,
    coupleToName: true,
    reducedMotionPreview: false,
  },
  light: {
    lightAzimuth: 35,
    lightElevation: 40,
    lightDriftAmp: 15,
    lightDriftSpeed: 0.15,
    lightFollowsCursor: true,
    ambient: 0.3,
    depthDarken: 0.6,
    near: 0.15,
    far: 0.9,
    levels: 6,
    edgeThreshold: 0.05,
    edgeAmount: 0.25,
  },
  panels: {
    // Every panel shows exactly what is behind it, so the flower keeps its shape across the panels
    // (Hannah's call over the spec's offset crops; the crop sliders remain in the lab).
    // Depths as their homepage windows: CONTACT and PLAYGROUND nearest, FIG TREE and RADIO middle, ABOUT furthest.
    // depth.png: cards at staggered depths, turned toward the middle like a loose cylinder.
    pixels: { ...common(11, { depth: 1.05, yaw: -14, pitch: 16 }), breathAmp: 0.35, breathK: 0.9 },
    dither: { ...common(23, { depth: 0.72, yaw: -32, pitch: 4 }), bayerSize: 4, ditherPx: 3, thresholdDrift: 0.12 },
    dots: { ...common(37, { depth: 1.18, yaw: 28, pitch: 6 }), fieldSpeed: 1.4, warpSpeed: 0.6, noiseContrast: 1.7, density: 0.12, shadeWeight: 0.5, rimWeight: 0.3 },
    // The homepage windows' glass: GlassWindows' GLASS over the library's V2 defaults.
    glass: {
      ...common(41, { depth: 0.86, yaw: 22, pitch: -8 }),
      magnify: 1.12,
      // No frost (the homepage's is 22): the flower stays sharp under the pane, bent only at the edges.
      frost: 0,
      tint: 0.3,
      hairline: 1.4,
      hairWidth: 0.9,
      rim: 0.6,
      highlight: 0.7,
      dispersion: 4,
      lightAngle: -135,
      refraction: 84,
      edgeReach: 0.14,
      edgeWidth: 0.21,
      body: 0.72,
      absorption: 0.58,
      reflection: 0.31,
      echo: 0.28,
    },
    // BLOBS-FIX (supersedes spec §4.6); the rest shape matches Figma's Union (1309:514).
    blobs: {
      ...common(53, { cropRot: -35, depth: 0.78, yaw: -24, pitch: -8 }),
      style: "solid",
      solidBreathSpeed: 0.45,
      solidBreathAmp: 0.15,
      solidFlickerAmount: 0.3,
      solidFlickerScale: 0.9,
      solidFlickerSpeed: 1.1,
      solidThreshold: 0.3,
      fitToUnion: false,
      cellsAcross: 20,
      maskThreshold: 0.25,
      corner: 4,
      kRest: 2,
      kMelt: 26,
      dilateMax: 9,
      wobble: 5,
      wobbleFreq: 1.6,
      hotspotRadius: 0.24,
      hotspotPeriod: 8,
      hotspotPath: "loop",
      dripAmp: 18,
      dripFreq: 3,
      dripSpeed: 0.4,
      overflow: 34,
      followCursor: true,
      meltPreview: 0,
      showCells: false,
      showHotspot: false,
      showField: false,
    },
  },
  layout: {
    frontPanel: "auto",
    layoutSteps: 5,
    layoutDuration: 300,
    layoutGrid: 8,
    showConnectors: true,
    connectorOpacity: 0.7,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
    spread: 1.25,
    narrowMode: "three",
    panelSize: 0.78,
    perspective: 900,
    coverFlower: false,
  },
  debug: {
    view: "final",
    showGrid: false,
    showCropRects: false,
    showPanelBounds: false,
    perfOverlay: false,
  },
};

export const cloneParams = (p: FlowerParams): FlowerParams => structuredClone(p);
