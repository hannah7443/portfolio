import * as THREE from "three";
import { PANEL_COMMON, PANEL_VERT } from "../../lib/shaders/flowerPanels/panelCommon";
import { DOT_GLYPH_GLSL, DOT_GLYPH_LEVELS } from "../../lib/shared/dotGlyphs";
import { NOISE_PERM, noise } from "../../lib/shared/random";
import { COLORS, isAnther, isHeadPart, isPetal, isStemOrLeaf, isStemPart } from "./lily";

// PIXELS over the flower (steps 2 and 2b of the flower effects). The passes, all through `render()`:
//
// 1. Capture: the effect's meshes (the whole lily by default, or just the head) are on
//    EFFECT_LAYER; a camera with the main camera's pose and lens, cropped to their on-screen bounds,
//    sees only that layer and draws them in one pass into a target with two colour attachments
//    (base colour + part ID; view-space normal + base brightness) and a depth texture. The shaders
//    are the archived panel capture's (app/_archive/flower-panels/capture.ts), per mesh rather than
//    merged so the bloom rig can move the parts every frame.
// 2. The scene as usual, with the effect's meshes drawn invisibly (no colour, no depth): they still
//    cast their shadows, as in the plain render.
// 3. Only with `levelsStrength` above 0: every few frames, the shade of every visible cell into a
//    small target, read back for the darkest and brightest; smoothed, they set a contrast stretch.
// 4. One quad over the captured bounds: square cells on one screen-pixel grid anchored to the
//    head's projected centre (the top of the stem, which the rig keeps still). Each cell is shaded
//    once at its centre: lighting only darkens (base brightness × shadow from the normal), an edge
//    where depth jumps, then snapped to six uneven steps weighted toward light. `mono` shows the
//    step as grey; `parts` indexes each part's own shadow → highlight ramp with it. Outside the
//    silhouette: nothing.

/** The layer the capture camera sees. */
export const EFFECT_LAYER = 1;

export type HeadPixelsView = "final" | "colour" | "normals" | "depth";
export type EffectTarget = "head" | "all";

export type ColourMode = "mono" | "parts";
/** Which effect draws the flower. Every one uses the same capture, cell grid, light and tones. */
export type EffectKind = "pixels" | "dither" | "dots" | "blobs" | "blob-pixel" | "tone" | "pixels-tone" | "dither-tone" | "dots-tone" | "blobs-tone";
export const EFFECT_KINDS: EffectKind[] = ["pixels", "dither", "dots", "blobs", "blob-pixel", "tone", "pixels-tone", "dither-tone", "dots-tone", "blobs-tone"];
/** The combined kinds: the effect drawn over the TONE flower, in its gradient-mapped colours. */
/** Cell sizes (px) an effect starts at, when not the shared default (HEAD_PIXELS_DEFAULTS.cellSize). */
export const EFFECT_CELL_SIZE: Partial<Record<EffectKind, number>> = { "dots-tone": 9, "dither-tone": 6 };
export const isToneOver = (k: EffectKind) => k.endsWith("-tone");
/** The effect a kind draws (a combined kind: the effect it's combined with). */
export const baseKind = (k: EffectKind): EffectKind => (isToneOver(k) ? (k.slice(0, -5) as EffectKind) : k);
/** The BLOBS family: BLOB-PIXEL is BLOBS with its own settings (seams between larger rectangles). */
const isBlobKind = (k: EffectKind) => k === "blobs" || k === "blob-pixel" || k === "blobs-tone";

/**
 * DITHER's tiles: 4×4 dot patterns, bit (y * 4 + x) set where the dot is on. One per ladder step,
 * dark to light; with `partPatterns`, each part has its own family.
 */
const tile = (on: (x: number, y: number) => boolean) => {
  let m = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (on(x, y)) m |= 1 << (y * 4 + x);
  return m;
};
const mod4 = (n: number) => ((n % 4) + 4) % 4;
export const DITHER_TILES = {
  empty: tile(() => false),
  "sparse dots": tile((x, y) => x === 1 && y === 1),
  dots: tile((x, y) => (x === 0 && y === 0) || (x === 2 && y === 2)),
  "grid dots": tile((x, y) => x % 2 === 0 && y % 2 === 0),
  "diagonal lines": tile((x, y) => mod4(x - y) === 0),
  "anti-diagonal lines": tile((x, y) => mod4(x + y) === 3),
  crosshatch: tile((x, y) => mod4(x - y) === 0 || mod4(x + y) === 3),
  "thick diagonal lines": tile((x, y) => mod4(x - y) < 2),
  "dense checker": tile((x, y) => (x + y) % 2 === 0),
  "vertical lines": tile((x) => x % 4 === 0),
  "dense vertical": tile((x) => x % 2 === 0),
  "horizontal lines": tile((_x, y) => y % 4 === 0),
  "inverse dots": tile((x, y) => !(x % 2 === 1 && y % 2 === 1)),
  solid: tile(() => true),
} as const;
export type DitherTile = keyof typeof DITHER_TILES;
export const DITHER_TILE_NAMES = Object.keys(DITHER_TILES) as DitherTile[];

/** `partPatterns`: each part's family, dark to light (stamens draw solid steps instead). */
const PART_FAMILIES: Record<"petal" | "stem" | "leaf", number[]> = {
  // Dots, then checks.
  petal: [DITHER_TILES.empty, DITHER_TILES["sparse dots"], DITHER_TILES.dots, DITHER_TILES["grid dots"], DITHER_TILES["dense checker"], DITHER_TILES.solid],
  // Vertical lines, thickening.
  stem: [
    DITHER_TILES.empty,
    tile((x, y) => x === 0 && y % 2 === 0),
    DITHER_TILES["vertical lines"],
    DITHER_TILES["dense vertical"],
    tile((x) => x % 4 !== 3),
    DITHER_TILES.solid,
  ],
  // Diagonal lines, thickening.
  leaf: [
    DITHER_TILES.empty,
    tile((x, y) => mod4(x - y) === 0 && y % 2 === 0),
    DITHER_TILES["diagonal lines"],
    tile((x, y) => mod4(x - y) % 2 === 0),
    tile((x, y) => mod4(x - y) !== 1),
    DITHER_TILES.solid,
  ],
};

/** DITHER's look, kept separately for each colour mode. */
export type DitherLook = {
  /** One dot of a pattern tile, CSS px (3–6; a tile is 4×4 dots). On the anchored grid, so the tiles don't swim; separate from the cell size. */
  ditherScale: number;
  /** How many patterns the tone is split into (3–6): fewer means fewer, more clearly different patterns. */
  patternSteps: number;
  /** The tone curve before the tiles: shades at or below the black point are empty, at or above the white point solid, contrast about the middle. */
  ditherBlackPoint: number;
  ditherWhitePoint: number;
  ditherContrast: number;
  /** The tiles for each pattern count, dark to light (the set for `patternSteps` is used). */
  tiles: Record<number, DitherTile[]>;
  /** Tone per dither dot instead of per cell: finer form and edges, smoother gradients. */
  fine: boolean;
  /** Stamens drawn solid, in their stepped tone (as PIXELS draws them), instead of patterned. */
  solidStamens: boolean;
  /** An ordered (4×4 Bayer) dither of the curved tone, snapped to `patternSteps` levels, instead of the tiles. */
  bayer: boolean;
  /** How far a slow noise drifts the tone (0 = still): breaks up the specks on flat faces. */
  thresholdDrift: number;
  /** With `bayer`, the archived panel's own shading: base brightness from this floor (0 = the full albedo, so the green stem and leaves are dark) … 1. */
  albedoFloor: number;
  /** With `bayer`: farther surfaces darker, up to this much (the archived panel's depth darkening). */
  depthDarken: number;
  /** With `bayer`: how often a small motif (ring, cross, checker clump) is stamped on the petals: ink against solid areas, black on a clear white cell in patterned ones (0 = none … 1 = every motif cell). */
  motifs: number;
  /** With `bayer`: the stem and leaves use the archived panel's dither (as in dither-prev.png) on dots half the size; this scales their shade (0.5 = about the reference's density, lower darker, higher lighter; never solid either way). */
  stemShade: number;
  /** With `bayer`: how far a small-scale noise swings the stem and leaves' shade (patches a few dots across: the reference's black holes, white flecks and changes of pattern). */
  stemNoise: number;
  /** With `bayer`: the stem alone (not the leaves) at this share of that shade, so it sits darker than the flower above it. */
  stemOnly: number;
  /** Mono, with solid stamens: lifts the stamen tips (anthers) toward white so they pop against the dark centre (0 = as PIXELS draws them … 1 = white). */
  tipPop: number;
  /** With `bayer`: the petal marks' pixel size, CSS px (the dither dot is ditherScale); bigger reads bolder. */
  motifPx: number;
  /** With `bayer`: how much of the half-tone areas becomes diagonal hatch instead of checker, in noise patches (the stem and leaves get more). */
  hatch: number;
};

/** DITHER: each cell's tone, through its own curve, picks a 4×4 tile of dots in its part's highlight colour on its ground. */
export type DitherParams = {
  /** The look for each colour mode (the one showing is used). */
  look: Record<ColourMode, DitherLook>;
  /** Each part its own family (petals dots/checks, stem vertical lines, leaves diagonal lines, stamens solid steps). */
  partPatterns: boolean;
  /** `parts`: what's behind the pattern, the part's shadow colour or black: for the flower (petals, stamens) and for the stem and leaves. (Mono is always white on black.) */
  ditherGround: "shadow" | "black";
  greenGround: "shadow" | "black";
  /**
   * DITHER + TONE: "palette" (after the Figma dither, Portfolio 1356-847) takes each cell's mapped
   * colour and orders-dithers every channel to `paletteLevels` even steps (3: 0, ½, 1, a 27-colour
   * palette of black, grey, salmon, olive, pale yellow, white…) in a 4×4 Bayer of `palettePx` CSS px
   * dots; "tiles" is DITHER's own tiles over the tone.
   */
  toneStyle: "palette" | "tiles";
  paletteLevels: number;
  palettePx: number;
};
/**
 * DOTS: one glyph per cell from the name's ladder (lib/shared/dotGlyphs.ts), picked by the cell's
 * tone (DITHER's shading) through DOTS' own curve. Mono spreads the petals over the whole ladder;
 * parts keeps DITHER's parts curve and draws the glyphs with no ground behind them. Pops step
 * single cells through the ladder now and then.
 */
/** DOTS' own tone, per colour mode: the curve before the six glyphs, and a slow per-cell jitter. */
export type DotsTone = {
  blackPoint: number;
  whitePoint: number;
  contrast: number;
  /** How far a slow noise moves each cell's tone (0 = none), so neighbouring cells of one shade spread over a few glyphs. */
  jitter: number;
};
export type DotsParams = {
  /** The tone for each colour mode (the one showing is used). */
  tone: Record<ColourMode, DotsTone>;
  /** Stem and leaves: their glyphs at this share of the cell, and only the first this-many glyphs of the ladder (2–6), so they read apart from the petals. */
  partGlyphScale: number;
  partGlyphLevels: number;
  /** Stem and leaves: added to their tone, and never an empty cell, so they stay visible below the petals. */
  partToneLift: number;
  /** DOTS + TONE only: how far the stem's and leaves' glyphs lean to the dark ramp's green (its colour at 0.2), keeping their lightness (0 the ramp as is … 1 all green). */
  greenColour: number;
  /** Stamens as solid steps (as DITHER and PIXELS draw them) rather than glyphs. */
  solidStamens: boolean;
  /** Pops: each cell on its own timer, `popRate` pops a second (per cell); a pop steps up `popOvershoot` levels, down to empty, holds empty `popHold` ms, then steps back up, one glyph per tick at `tickHz`. Off with prefers-reduced-motion. */
  popsOn: boolean;
  popRate: number;
  popOvershoot: number;
  popHold: number;
  tickHz: number;
};
/**
 * BLOBS (reference: app/_archive/flower-panels/reference/BLOBS-FIX (1).md, minus the panel's crop,
 * rotation and overflow): the flower's cells on the shared grid as one flat white union of rounded
 * rectangles, with black holes where a cell is dark. A melt hotspot travels across the flower,
 * swelling and fusing the cells under it and sagging the lower edges down, then they return to
 * the crisp rest shape. Smooth motion (the one effect that isn't stepped). Lengths in cells.
 */
export type BlobsParams = {
  /** A cell is on when at least half of it is flower and its shade is above this. */
  maskThreshold: number;
  /** Gaps inside the flower: a block of gapW × gapH cells goes off when it's darker than its 4 side neighbours (each jittered by gapNoise) and at least gapContrast under their mean. */
  gapW: number;
  gapH: number;
  gapContrast: number;
  gapNoise: number;
  /** A thin black seam along the gapW × gapH grid (cells), so each larger rectangle shows; it closes under the melt. */
  seam: number;
  /**
   * The model's own cube faces instead of the cell grid: the faces that look at the camera, lit,
   * are the rectangles; side faces, shadow and depth breaks between cubes are the gaps. They join
   * into one rounded shape (a light blur of the mask, thresholded) and melt through a heavier one.
   */
  faces: boolean;
  /** A face is a rectangle when it turns at least this much toward the camera (normal's z). */
  faceFacing: number;
  /** Where the depth bends by more than this share of the distance within faceGapPx: a gap (a step between cubes or onto a side face). */
  faceEdge: number;
  faceGapPx: number;
  /** The union's rounding at rest, and the melt's (blur, CSS px). */
  faceRound: number;
  faceMeltBlur: number;
  /** The rectangles' outer corner radius (cells). */
  corner: number;
  /** Smooth-min radius at rest (fillets the inner corners) and inside the melt. */
  kRest: number;
  kMelt: number;
  /** How far the shape swells inside the melt, and lobes on top of that (cells), at this noise frequency. */
  dilateMax: number;
  wobble: number;
  wobbleFreq: number;
  /** The hotspot: radius (share of the head's width), loop length (s) and path, through the head. */
  hotspotRadius: number;
  hotspotPeriod: number;
  hotspotPath: "sweep" | "wander";
  /** The sag below lower edges inside the melt (cells), its waviness across and its speed. */
  dripAmp: number;
  dripFreq: number;
  dripSpeed: number;
  /** The travelling melt on/off (off = the shape holds still at rest). */
  melt: boolean;
  /** Forces the melt everywhere (0–1), for tuning. */
  meltPreview: number;
  showCells: boolean;
  showHotspot: boolean;
  showField: boolean;
};
/** A gradient-map stop: position 0–1 along the tone, colour "#rrggbb" (sRGB). */
export type ToneStop = { pos: number; color: string };
/** The petals' ramp, tuned in the lab from the Figma Portfolio file (node 1343-679). */
const HANNAH_FIGMA: ToneStop[] = [
  { pos: 0, color: "#000000" },
  { pos: 0.15, color: "#000000" },
  { pos: 0.57, color: "#fbaea6" },
  { pos: 0.66, color: "#fcc1a2" },
  { pos: 0.72, color: "#fd7977" },
  { pos: 0.83, color: "#8c6a73" },
  { pos: 0.86, color: "#c18e97" },
  { pos: 0.89, color: "#6a767c" },
  { pos: 0.98, color: "#c3a86f" },
];
/** TONE's gradient maps. */
export const TONE_PRESETS: Record<string, ToneStop[]> = {
  "hannah-figma": HANNAH_FIGMA,
  // Tuned in the lab: rust, plum and slate. The three 50% stops are kept in the order they were
  // tuned in (the ramp reaches the grey from below and leaves from the brown above).
  purple: [
    { pos: 0.15, color: "#000000" },
    { pos: 0.5, color: "#808080" },
    { pos: 0.5, color: "#fcc1a2" },
    { pos: 0.5, color: "#5d3422" },
    { pos: 0.65, color: "#923916" },
    { pos: 0.72, color: "#966171" },
    { pos: 0.83, color: "#672d41" },
    { pos: 0.86, color: "#c18e97" },
    { pos: 0.89, color: "#3a4f5a" },
    { pos: 1, color: "#be9e5b" },
  ],
  earthy: [
    { pos: 0, color: "#1b1d12" },
    { pos: 0.15, color: "#2a2e18" },
    { pos: 0.4, color: "#4d5a2a" },
    { pos: 0.62, color: "#7b8540" },
    { pos: 0.8, color: "#c4923a" },
    { pos: 1, color: "#f4e7c9" },
  ],
};
export const TONE_MAX_STOPS = 12;
/** The stamens' ramp (stalks and tips), tuned in the lab: near-black, a deep brown, into amber. */
export const TONE_STAMEN_STOPS: ToneStop[] = [
  { pos: 0, color: "#0b070c" },
  { pos: 0.15, color: "#5b2a10" },
  { pos: 0.45, color: "#f5ae14" },
];
/** The `clean` preset: a ramp per part, each lighter stop to stop. Stalks start as the petals'. */
export type ToneCleanRamps = { petal: ToneStop[]; stalk: ToneStop[]; foliage: ToneStop[]; tip: ToneStop[] };
const CLEAN_PETAL: ToneStop[] = [
  { pos: 0, color: "#000000" },
  { pos: 0.2, color: "#2a1a1f" },
  { pos: 0.45, color: "#6e4a55" },
  { pos: 0.6, color: "#fd7977" },
  { pos: 0.75, color: "#fbaea6" },
  { pos: 0.88, color: "#fcc1a2" },
  { pos: 1, color: "#fbe9d8" },
];
export const TONE_CLEAN: ToneCleanRamps = {
  petal: CLEAN_PETAL,
  stalk: CLEAN_PETAL,
  foliage: [
    { pos: 0, color: "#000000" },
    { pos: 0.2, color: "#2b2e22" },
    { pos: 0.45, color: "#5e6b4f" },
    { pos: 0.6, color: "#839275" },
    { pos: 0.75, color: "#b9be8e" },
    { pos: 1, color: "#dcd8b0" },
  ],
  tip: [
    { pos: 0, color: "#000000" },
    { pos: 0.4, color: "#6b5530" },
    { pos: 0.7, color: "#d5b46d" },
    { pos: 1, color: "#f1dfb0" },
  ],
};
export const cloneClean = (c: ToneCleanRamps): ToneCleanRamps => ({
  petal: c.petal.map((x) => ({ ...x })),
  stalk: c.stalk.map((x) => ({ ...x })),
  foliage: c.foliage.map((x) => ({ ...x })),
  tip: c.tip.map((x) => ({ ...x })),
});
/** The stem's and leaves' ramp, tuned in the lab: near-black, dark and mid greens, a gold accent, a dark green-grey, into sage. */
export const TONE_DARK_STOPS: ToneStop[] = [
  { pos: 0, color: "#05060c" },
  { pos: 0.1, color: "#404a40" },
  { pos: 0.2, color: "#587449" },
  { pos: 0.3, color: "#d6b46d" },
  { pos: 0.45, color: "#2f3732" },
  { pos: 1, color: "#7a9474" },
];
/**
 * TONE: a smooth greyscale "tone image" of the flower, built from the capture, then (optionally)
 * gradient-mapped. Lengths in CSS px, angles in degrees.
 */
export type ToneParams = {
  /** grey: the tone image; mapped: through the gradient map. */
  toneView: "grey" | "mapped";
  /** Blur of the depth the normals are computed from (0 = the voxel faces). */
  normalBlur: number;
  /** The key light (its own, not the cells' light): azimuth round the stem, elevation, and how much it shades (0 = flat). */
  keyAzimuth: number;
  keyElevation: number;
  keyStrength: number;
  /**
   * Local lighting: each surface's light measured against its own overall angle (the normal over
   * localScale px), so every petal gets the same spread of light around localCentre, not one even
   * tone (0 = the plain key light). localGain scales the spread.
   */
  localLight: number;
  localScale: number;
  localCentre: number;
  localGain: number;
  /** Cast shadows from the key light (shadow-mapped, soft PCF edges): on, how dark, how soft (shadow-map texels). */
  shadowsOn: boolean;
  shadowStrength: number;
  shadowSoftness: number;
  /** Each voxel face's own light blended in (tops light, sides mid, undersides dark). */
  facetMix: number;
  /** A broad, matte highlight from the key light, per face: how bright, how broad (0 tight … 1 broad). */
  highlightStrength: number;
  highlightSize: number;
  /** Darker toward the head's base where it meets the stem (the throat); how far (share of the head's radius). */
  throatDarken: number;
  throatRadius: number;
  /** A second, wide-range AO (CSS px; 0 = off), for deep areas; uses aoStrength. */
  aoLargeRadius: number;
  /** Petals near the head's centre (the stamens' base): the key light's shading faded out by centreSoften, within centreRadius (share of the head's reach), with a soft falloff. */
  centreSoften: number;
  centreRadius: number;
  /** How much of each cube face's own flat normal is in the light, so the rectangles read through the shading (0 = smooth only). */
  faceShading: number;
  /** normalBlur and the AO: depth step (share of the capture's depth range) above which they don't blur or sample across; nor across parts. */
  depthEdgeThreshold: number;
  /** Brightens silhouettes and edges over something farther back, within rimWidth. */
  rimStrength: number;
  rimWidth: number;
  /** Screen-space ambient occlusion: creases and the throat darken. */
  aoStrength: number;
  aoRadius: number;
  /** Petals: darker toward the flower's centre, lighter toward their tips. */
  petalGradient: number;
  /** How much the base colour's brightness sets the tone (stamens vs petals). */
  albedoWeight: number;
  /** Before the map: a gain, and contrast about mid-grey. */
  exposure: number;
  contrast: number;
  /** The stamens' (stalks and tips) and the stem's tone, as a share of what the lighting gives them (1 = as lit, lower = darker). */
  stamenTone: number;
  stemTone: number;
  leafTone: number;
  /** Levels, just before the map: toneMin … toneMax spread over the full ramp, with gamma. */
  toneMin: number;
  toneMax: number;
  toneGamma: number;
  /** Edge-preserving smoothing of the tone (the silhouette and depth steps stay sharp). */
  toneBlur: number;
  /** Fine noise, added last (before the map), slightly animated. */
  grainAmount: number;
  grainSize: number;
  preset: string;
  stops: ToneStop[];
  /** Petals: where the map gives black or near it, this dark colour instead, fading out as the mapped colour's brightness reaches petalShadowReach. */
  petalShadow: string;
  petalShadowReach: number;
  /** The dark parts (stamens, stem, leaves): their own ramp of deep blues, purples and greens, blended over the main map by darkTint (0 = the main ramp only). */
  darkStops: ToneStop[];
  darkTint: number;
  /** The stamens (stalks and tips): their own ramp of browns and purples over the main map, by stamenTint (in place of the dark ramp, which stays the stem's and leaves'). */
  stamenStops: ToneStop[];
  stamenTint: number;
  /** The `clean` preset's ramps (used when preset is "clean"): petals, stamen stalks, stem + leaves, stamen tips. */
  clean: ToneCleanRamps;
  /** The combined effects (dither/dots over TONE): their ground, as a share of the tone up the ramp (0 black … 1 the tone itself). */
  overGround: number;
};
/**
 * TONE's heat + swell layer, on hover: a heat field the cursor paints (faded and spread over
 * time), which warms the tone and, through BLOBS' melt field over the hot cells, swells it.
 */
export type HeatParams = {
  heatOn: boolean;
  /** Heat lost per second (exponential), and how much it spreads to its neighbours. */
  heatDecay: number;
  heatSpread: number;
  /** The cursor's spot: size (CSS px) and heat added per second; how long the cursor's smoothing takes (s). */
  heatRadius: number;
  heatAmount: number;
  mouseSmoothing: number;
  /** A cell is in the swell's shape where the heat at its centre is above this. */
  blobThreshold: number;
  /** The shape's smooth-min at rest and in the swell (swellMerge > blobMerge), how far it swells (cells), and its sag (cells). */
  blobMerge: number;
  swellMerge: number;
  swellDilate: number;
  swellSag: number;
  /** Warmth: the tone raised by heat × this, before the map. */
  heatBrighten: number;
  /** The bulge: sampling pushed outward by up to this (CSS px), and its slope in the light. */
  heatSwell: number;
  heatSwellLight: number;
  swellShape: "blob" | "round";
  /**
   * Under the cursor the flower turns into BLOBS (its cube faces as rounded rectangles, melting
   * together toward the cursor, with BLOBS' own face settings), coloured by the tone; within
   * shapeMeltRadius. shapeMeltBlur: BLOBS' faceMeltBlur (how far they fuse, ≤16 px).
   */
  shapeSwell: boolean;
  shapeMeltBlur: number;
  /** Shape melt: strength (× the melt amount), reach around the cursor (CSS px), swell, wobble, sag (cells), as BLOBS' dilateMax / wobble / dripAmp. */
  shapeMelt: number;
  shapeMeltRadius: number;
  shapeDilate: number;
  shapeWobble: number;
  shapeSag: number;
  /** How dark BLOBS' gaps between faces read on the flower under the cursor (0: not at all). */
  shapeSeam: number;
  /** Debug: the heat field in grey. */
  heatView: boolean;
  /**
   * Ambient heat swirling through the flower all the time (it only warms: the swell, shape melt and
   * blobs stay the cursor's). Off: as before. swirlAmount: its heat; swirlScale: band size (higher,
   * smaller); swirlSpeed: turns (rad/s); swirlTwist: how much faster the middle turns.
   */
  heatSwirl: boolean;
  swirlAmount: number;
  swirlScale: number;
  swirlSpeed: number;
  swirlTwist: number;
  /**
   * Blobs over the swell: the hot cells (above blobThreshold) as one merged shape, on a grid of
   * blobCell px with blobCorner rounding; each cell the flower's own tone pushed blobHotShift
   * hotter; an inflated edge (blobEdge). Cells grow in and shrink out in blobGrowSteps steps over
   * blobGrowTime ms.
   */
  blobsOn: boolean;
  blobCell: number;
  blobCorner: number;
  blobHotShift: number;
  blobEdge: number;
  blobGrowSteps: number;
  blobGrowTime: number;
};
export type RampId = "petal" | "green" | "stalk" | "tip";
/** A part's colours at the darkest and lightest step, "#rrggbb" (sRGB). */
export type Ramp = { shadow: string; highlight: string };

export type HeadPixelsParams = {
  /** Cell size, CSS px. */
  cellSize: number;
  /** The effect's light, degrees: azimuth round the stem (0 = toward +z, the homepage camera's side), elevation above level. */
  lightAzimuth: number;
  lightElevation: number;
  /** How dark a face turned fully away from the light gets (0 = no shading, 1 = black). Lighting only darkens. */
  shadowStrength: number;
  /** How much the base colour's brightness sets a face's tone (1 = white petals light, stem and leaves darker). `mono` only: in `parts` the ramps carry the colour. */
  albedoWeight: number;
  /** `mono`: the darkest a part's base colour can make it (brightness maps to floor … 1), so dark parts keep their shading. */
  albedoFloor: number;
  /** `mono`: the tone band (0–1) each stamen part's shading is fitted into, darkest to lightest: dark stalks, lighter tips. */
  stalkDark: number;
  stalkLight: number;
  tipDark: number;
  tipLight: number;
  /** `mono`: grows each stamen tip by this many cells (0 or 1), so the tips read as dots. */
  tipGrow: number;
  /** `mono`: how much the stalks shade by depth (lighter toward the tips, darker down in the throat) as well as by the light. */
  stalkDepthShade: number;
  /** `mono`: taken off flower cells just outside each (grown) tip, a dark ring that makes the dot read. */
  tipHalo: number;
  /** `mono`: taken off flower cells beside a stamen stalk, outlining it (−1 … 1; below 0 lightens them, a light rim round dark stalks). */
  stamenHalo: number;
  /** The per-frame darkest → brightest stretch, blended in (0 = off). */
  levelsStrength: number;
  /** Before the steps: a gain, and contrast about mid-grey. */
  exposure: number;
  contrast: number;
  /** Compresses the top of the range, so only the most directly lit faces reach the top step (0 = off). */
  highlightRolloff: number;
  /** The six steps' values (0–1), darkest first: grey in `mono`, the place along each ramp in `parts`. */
  steps: number[];
  /** Depth step (scene units) between a cell and its right or lower neighbour that counts as an edge, and how far an edge shifts the cell's tone (−1 … 1). */
  edgeThreshold: number;
  edgeAmount: number;
  colourMode: ColourMode;
  ramps: Record<RampId, Ramp>;
  /** How far the petals' shadow leans toward the stem's green (0 neutral grey … 1 soft green-grey); sets `ramps.petal.shadow` in the lab. */
  petalShadowTint: number;
  effect: EffectKind;
  dither: DitherParams;
  dots: DotsParams;
  blobs: BlobsParams;
  /** BLOB-PIXEL: the BLOBS shader with seams, so the flower reads as larger rectangles with gaps. */
  blobPixel: BlobsParams;
  tone: ToneParams;
  heat: HeatParams;
  target: EffectTarget;
  view: HeadPixelsView;
};

/** "#rrggbb" ↔ sRGB 0–1. */
const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const rgbToHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
/** "#rrggbb" ↔ HSL (0–1 each), for the lab's lightness sliders. */
export const hexToHsl = (hex: string): [number, number, number] => {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
};
export const hslToHex = (h: number, s: number, l: number) => {
  const k = (n: number) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return rgbToHex([f(0), f(8), f(4)]);
};
/** The same colour at another lightness. */
export const withLightness = (hex: string, l: number) => {
  const [h, s] = hexToHsl(hex);
  return hslToHex(h, s, l);
};
/** The stem's hue: the petal shadow's tint and the green ramp both use it. */
const STEM_HUE = hexToHsl(COLORS.stem)[0];
/** The petal shadow: a grey at lightness `l`, tinted toward the stem's green by `tint` (0 neutral … 1 a soft green-grey). */
export const petalShadow = (tint: number, l: number) => hslToHex(STEM_HUE, 0.3 * tint, l);

/** A ramp from a model colour: shadow = the colour darkened, highlight = the colour lifted toward white. */
const rampFrom = (hex: string, dark = 0.45, lift = 0.3): Ramp => {
  const c = hexToRgb(hex);
  return { shadow: rgbToHex(c.map((v) => v * dark)), highlight: rgbToHex(c.map((v) => v + (1 - v) * lift)) };
};

export const HEAD_PIXELS_DEFAULTS: HeadPixelsParams = {
  cellSize: 12,
  lightAzimuth: 45,
  lightElevation: 35,
  shadowStrength: 0.6,
  albedoWeight: 1,
  albedoFloor: 0.5,
  stalkDark: 0,
  stalkLight: 0.22,
  tipDark: 0.34,
  tipLight: 0.5,
  tipGrow: 0,
  stalkDepthShade: 1.5,
  tipHalo: 0,
  stamenHalo: -0.3,
  levelsStrength: 0,
  exposure: 1,
  contrast: 1,
  highlightRolloff: 0,
  steps: [0.08, 0.3, 0.55, 0.75, 0.9, 1],
  edgeThreshold: 12,
  edgeAmount: -0.25,
  colourMode: "mono",
  // From the model's own colours (lily.ts COLORS: lily.glb carries none, they come from the Spline scene),
  // in a value hierarchy: petals brightest, stamens in the middle (tips the brightest point there),
  // stem and leaves darkest.
  ramps: {
    // White, and in shadow a pale grey with a faint lean toward the stem's green.
    petal: { shadow: petalShadow(0.3, 0.75), highlight: "#ffffff" },
    // The stem's hue: deep green (15% lightness) to mid green (40%), never as light as the petal shadow.
    green: { shadow: hslToHex(STEM_HUE, 0.35, 0.15), highlight: hslToHex(STEM_HUE, 0.35, 0.4) },
    // A little darker than the plain ramp.
    stalk: rampFrom(COLORS.filament, 0.35, 0.12),
    tip: rampFrom(COLORS.anther),
  },
  petalShadowTint: 0.3,
  effect: "pixels",
  dither: {
    look: {
      // After dither-prev.png (the archived panel's dither): a fine 2 px ordered dither of the panel's own
      // shading (full albedo, farther = darker), so lit petals go solid, shadows and the green parts
      // fall to checker, deep faces to black; stamens solid.
      mono: {
        ditherScale: 2,
        patternSteps: 3,
        ditherBlackPoint: 0,
        ditherWhitePoint: 0.64,
        ditherContrast: 1.2,
        tiles: {
          3: ["empty", "dense checker", "solid"],
          4: ["empty", "grid dots", "inverse dots", "solid"],
          5: ["empty", "sparse dots", "dense checker", "inverse dots", "solid"],
          6: ["empty", "sparse dots", "grid dots", "dense checker", "inverse dots", "solid"],
        },
        fine: true,
        solidStamens: true,
        bayer: true,
        thresholdDrift: 0.2,
        albedoFloor: 0.45,
        depthDarken: 0.6,
        motifs: 0.45,
        stemShade: 0.65,
        stemNoise: 0.3,
        stemOnly: 0.55,
        tipPop: 0,
        motifPx: 2,
        hatch: 0.35,
      },
      parts: {
        ditherScale: 4,
        patternSteps: 4,
        ditherBlackPoint: 0.3,
        ditherWhitePoint: 0.8,
        ditherContrast: 1.2,
        tiles: {
          3: ["empty", "grid dots", "solid"],
          4: ["empty", "grid dots", "thick diagonal lines", "solid"],
          5: ["empty", "sparse dots", "grid dots", "thick diagonal lines", "solid"],
          6: ["empty", "sparse dots", "diagonal lines", "crosshatch", "dense checker", "solid"],
        },
        fine: false,
        solidStamens: false,
        bayer: false,
        thresholdDrift: 0,
        albedoFloor: 0,
        depthDarken: 0,
        motifs: 0,
        stemShade: 1,
        stemNoise: 0,
        stemOnly: 1,
        tipPop: 0,
        motifPx: 2,
        hatch: 0,
      },
    },
    partPatterns: false,
    ditherGround: "shadow",
    greenGround: "black",
    toneStyle: "palette",
    paletteLevels: 3,
    palettePx: 1,
  },
  dots: {
    tone: {
      // Mono: a wide curve and some jitter, so the petals use every glyph, not mostly filled discs.
      mono: { blackPoint: 0.2, whitePoint: 0.75, contrast: 1, jitter: 0.25 },
      // Parts: DITHER's parts curve.
      parts: { blackPoint: 0.3, whitePoint: 0.8, contrast: 1.2, jitter: 0 },
    },
    partGlyphScale: 0.7,
    partGlyphLevels: 4,
    partToneLift: 0.3,
    greenColour: 0.7,
    solidStamens: true,
    popsOn: true,
    popRate: 0.05,
    popOvershoot: 1,
    popHold: 250,
    tickHz: 12,
  },
  blobs: {
    maskThreshold: 0.48,
    gapW: 2,
    gapH: 3,
    gapContrast: 0,
    gapNoise: 0.2,
    seam: 0,
    faces: true,
    faceFacing: 0.5,
    faceEdge: 0.004,
    faceGapPx: 1.5,
    faceRound: 2,
    faceMeltBlur: 10,
    corner: 0.14,
    kRest: 0.08,
    kMelt: 1.3,
    dilateMax: 0.7,
    wobble: 0.35,
    wobbleFreq: 1.6,
    hotspotRadius: 0.45,
    hotspotPeriod: 8,
    hotspotPath: "sweep",
    dripAmp: 1.2,
    dripFreq: 3,
    dripSpeed: 0.4,
    melt: true,
    meltPreview: 0,
    showCells: false,
    showHotspot: false,
    showField: false,
  },
  blobPixel: {
    maskThreshold: 0.48,
    gapW: 2,
    gapH: 3,
    gapContrast: 0,
    gapNoise: 0.2,
    seam: 0.25,
    faces: false,
    faceFacing: 0.5,
    faceEdge: 0.004,
    faceGapPx: 1.5,
    faceRound: 2,
    faceMeltBlur: 10,
    corner: 0.14,
    kRest: 0.08,
    kMelt: 1.3,
    dilateMax: 0.7,
    wobble: 0.35,
    wobbleFreq: 1.6,
    hotspotRadius: 0.45,
    hotspotPeriod: 8,
    hotspotPath: "sweep",
    dripAmp: 1.2,
    dripFreq: 3,
    dripSpeed: 0.4,
    melt: true,
    meltPreview: 0,
    showCells: false,
    showHotspot: false,
    showField: false,
  },
  tone: {
    toneView: "mapped",
    normalBlur: 6,
    keyAzimuth: 30,
    keyElevation: 40,
    keyStrength: 0.8,
    depthEdgeThreshold: 0.02,
    localLight: 0.6,
    localScale: 30,
    localCentre: 0.85,
    localGain: 3,
    faceShading: 0.45,
    centreSoften: 0.8,
    centreRadius: 0.5,
    shadowsOn: true,
    shadowStrength: 0.6,
    shadowSoftness: 4,
    facetMix: 0.79,
    highlightStrength: 0.09,
    highlightSize: 0.6,
    throatDarken: 0.11,
    throatRadius: 0.5,
    aoLargeRadius: 0,
    rimStrength: 0.3,
    rimWidth: 4,
    aoStrength: 0.7,
    aoRadius: 12,
    petalGradient: 0.4,
    albedoWeight: 0.4,
    exposure: 1,
    contrast: 1,
    stamenTone: 0.35,
    stemTone: 0.4,
    leafTone: 0.4,
    toneMin: 0,
    toneMax: 1,
    toneGamma: 1,
    toneBlur: 2,
    grainAmount: 0.03,
    grainSize: 1,
    preset: "hannah-figma",
    stops: HANNAH_FIGMA.map((s) => ({ ...s })),
    darkStops: TONE_DARK_STOPS.map((s) => ({ ...s })),
    darkTint: 0.68,
    stamenStops: TONE_STAMEN_STOPS.map((s) => ({ ...s })),
    stamenTint: 0.95,
    petalShadow: "#3a2440",
    petalShadowReach: 0.35,
    clean: cloneClean(TONE_CLEAN),
    overGround: 0.45,
  },
  heat: {
    heatOn: false,
    heatDecay: 1.5,
    heatSpread: 0.3,
    heatRadius: 50,
    heatAmount: 3,
    mouseSmoothing: 0.12,
    blobThreshold: 0.2,
    blobMerge: 0.1,
    swellMerge: 0.9,
    swellDilate: 1,
    swellSag: 0.5,
    heatBrighten: 0.12,
    heatSwell: 8,
    heatSwellLight: 0.25,
    swellShape: "blob",
    shapeSwell: true,
    shapeMeltBlur: 10,
    shapeMelt: 1.5,
    shapeMeltRadius: 110,
    shapeDilate: 0.85,
    shapeWobble: 0.35,
    shapeSag: 1.2,
    shapeSeam: 0.3,
    heatView: false,
    heatSwirl: true,
    swirlAmount: 0.8,
    swirlScale: 2.5,
    swirlSpeed: 0.25,
    swirlTwist: 3,
    blobsOn: false,
    blobCell: 12,
    blobCorner: 0.14,
    blobHotShift: 0.12,
    blobEdge: 0.3,
    blobGrowSteps: 3,
    blobGrowTime: 150,
  },
  target: "all",
  view: "final",
};

// --- Capture shaders (from the archived panel capture) ---------------------------------------------

const CAPTURE_VERT = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
in vec3 position;
in vec3 normal;
out vec3 vNView;
void main() {
  vNView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CAPTURE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uAlbedo; // linear
uniform float uPart;  // PART_* id
in vec3 vNView;
layout(location = 0) out vec4 gColor;
layout(location = 1) out vec4 gNormal;

vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  // Flat-shaded boxes: one normal per face, so a face is one value.
  vec3 albedo = toSRGB(uAlbedo);
  // The base colour (what the parts ramps tint by) and the part.
  gColor = vec4(albedo, (uPart + 0.5) / 8.0);
  gNormal = vec4(normalize(vNView) * 0.5 + 0.5, dot(albedo, vec3(0.299, 0.587, 0.114)));
}
`;

// --- The effect --------------------------------------------------------------------------------------

/** The part IDs stored in the capture (colour alpha = (id + 0.5) / 8). */
const PART = { petal: 0, stalk: 1, tip: 2, stem: 3, leaf: 4 } as const;

/**
 * BLOBS' field, shared by the BLOBS effect and TONE's heat swell: the per-cell mask lookup, the
 * union of the on cells' rounded rectangles (smooth-min), and the melt over it. Needs PANEL_COMMON
 * (noise3, uTime, uSeed) before it.
 */
const BLOB_FIELD_GLSL = /* glsl */ `
uniform sampler2D uBlobCells; // per cell: r = on; texel (x, y) is cell uBlobOrigin + (x, y)
uniform vec2 uBlobOrigin;
uniform vec2 uBlobSize;
uniform int uBlobScaled;      // TONE's blobs: texel b is a cell's size (0–1, stepped); r is on only at full size
uniform vec3 uHot;            // hotspot centre (CSS px) and amount
uniform float uHotRadius;     // CSS px
uniform float uCorner;
uniform float uKRest;
uniform float uKMelt;
uniform float uDilateMax;
uniform float uWobble;
uniform float uWobbleFreq;
uniform float uDripAmp;
uniform float uDripFreq;
uniform float uDripSpeed;
uniform float uMeltPreview;
uniform float uFlowerW;       // the flower's width on screen, CSS px (noise scales)
uniform int uFaces;           // BLOBS: the model's own cube faces instead of the cell grid
uniform sampler2D uFaceSmall; // the face mask, lightly blurred (the rounded union at rest)
uniform sampler2D uFaceLarge; // and heavily blurred (the melt)
uniform vec4 uFaceRect;       // the face textures' rect on screen (CSS px)
uniform vec2 uGapBlock;  // the rectangles' size (cells), shared with the mask's gaps
uniform float uSeam;     // the black seam between rectangles (cells)
uniform int uShowCells;
uniform int uShowHotspot;
uniform int uShowField;
bool blobOn(vec2 c) {
  vec2 t = c - uBlobOrigin;
  if (any(lessThan(t, vec2(0.0))) || any(greaterThanEqual(t, uBlobSize))) return false;
  return texelFetch(uBlobCells, ivec2(t), 0).r > 0.5;
}
/** Polynomial smooth-min (BLOBS-FIX §4.2). */
float sminP(float a, float b, float k) {
  k = max(k, 1e-4);
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
/** A box with its own radius per corner: r = (+x+y, +x−y, −x+y, −x−y). */
float sdRoundBox4(vec2 p, vec2 b, vec4 r) {
  r.xy = p.x > 0.0 ? r.xy : r.zw;
  r.x = p.y > 0.0 ? r.x : r.y;
  vec2 q = abs(p) - b + r.x;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r.x;
}
/**
 * The union of the on cells' rectangles around g (cells), as the archived panel built it: only the
 * union's outer corners are rounded (a cell corner with neither neighbour on that side); the inner
 * ones are filleted by the smooth-min.
 */
float blobField(vec2 g, float k) {
  vec2 base = floor(g);
  bool on[81];
  for (int j = 0; j < 9; j++)
    for (int i = 0; i < 9; i++) on[j * 9 + i] = blobOn(base + vec2(float(i - 4), float(j - 4)));
  float d = 1e5;
  for (int j = 1; j < 8; j++) {
    for (int i = 1; i < 8; i++) {
      if (!on[j * 9 + i]) continue;
      bool r = on[j * 9 + i + 1];
      bool l = on[j * 9 + i - 1];
      bool u = on[(j + 1) * 9 + i];
      bool dn = on[(j - 1) * 9 + i];
      vec4 rad = vec4(r || u ? 0.0 : uCorner, r || dn ? 0.0 : uCorner, l || u ? 0.0 : uCorner, l || dn ? 0.0 : uCorner);
      vec2 c = base + vec2(float(i - 4), float(j - 4));
      // Each cell reaches halfway into any on neighbour, so shared edges sit deep inside the
      // union (a bare overlap antialiases to grey seams at small cells): one box across, one box
      // down, never both at once, which would also fill the corner of an off diagonal cell.
      vec2 q = g - (c + 0.5);
      float lx = l ? -1.0 : -0.5;
      float hx = r ? 1.0 : 0.5;
      float ly = dn ? -1.0 : -0.5;
      float hy = u ? 1.0 : 0.5;
      float across = sdRoundBox4(q - vec2(0.5 * (lx + hx), 0.0), vec2(0.5 * (hx - lx), 0.5), rad);
      float down = sdRoundBox4(q - vec2(0.0, 0.5 * (ly + hy)), vec2(0.5, 0.5 * (hy - ly)), rad);
      d = sminP(d, min(across, down), k);
    }
  }
  // TONE's blobs: cells growing in or shrinking out, each a rounded square at its size, alone.
  if (uBlobScaled == 1) {
    for (int j = -3; j <= 3; j++) {
      for (int i = -3; i <= 3; i++) {
        vec2 c = base + vec2(float(i), float(j));
        vec2 t = c - uBlobOrigin;
        if (any(lessThan(t, vec2(0.0))) || any(greaterThanEqual(t, uBlobSize))) continue;
        float sc = texelFetch(uBlobCells, ivec2(t), 0).b;
        if (sc <= 0.0 || sc >= 0.999) continue;
        d = sminP(d, sdRoundBox4(g - (c + 0.5), vec2(0.5 * sc), vec4(min(uCorner, 0.5 * sc))), k);
      }
    }
  }
  // Cap at the neighbourhood's reach, so the field has no jumps where it changes.
  return min(d, 3.0);
}
/** The melt's sag at px for amount h (CSS px): the shape sampled this far higher up hangs below lower edges. */
float blobSagPx(vec2 px, float h, float amp) {
  return amp * uCellPx * h * (0.6 + 0.4 * noise3(vec3(px.x / uFlowerW * uDripFreq, uTime * uDripSpeed, uSeed)));
}
/** A blurred mask v cut for melt amount h: the cut drops (and wobbles) as h rises, so the shape swells and fuses; antialiased. */
float blobMeltCut(vec2 px, float h, float v, float dilate, float wobble) {
  float t = 0.5 - h * (0.5 * dilate + 0.3 * wobble * noise3(vec3(px / uFlowerW * uWobbleFreq, uTime * 0.35 + uSeed)));
  t = clamp(t, 0.04, 0.9);
  float w = max(fwidth(v), 1e-3);
  return smoothstep(t - w, t + w, v);
}
/**
 * The BLOBS melt over the cell union at px (cell coords g), for melt amount h: the smooth-min
 * widens, the shape swells (and lobes), and the shape sampled higher up hangs below lower edges.
 */
float blobMeltField(vec2 px, vec2 g, float h) {
  float k = mix(uKRest, uKMelt, h);
  float dl = uDilateMax * h + uWobble * h * noise3(vec3(px / uFlowerW * uWobbleFreq, uTime * 0.35 + uSeed));
  float d = blobField(g, k) - dl;
  // Screen-down is +y here: the shape sampled higher up, unioned in, hangs below lower edges.
  float sag = uDripAmp * h * (0.6 + 0.4 * noise3(vec3(px.x / uFlowerW * uDripFreq, uTime * uDripSpeed, uSeed)));
  if (sag > 0.01) d = sminP(d, blobField(g - vec2(0.0, sag), k) - dl, k);
  return d;
}
`;

const EFFECT_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform vec4 uCapRect;   // the capture, CSS px: x, y, w, h
uniform vec4 uRect;      // this quad, CSS px
uniform vec2 uAnchor;    // the grid's origin, CSS px
uniform float uCellPx;
uniform int uView;       // 0 final, 1 colour, 2 normals, 3 depth
uniform float uShadowStrength;
uniform float uAlbedoWeight;
uniform float uAlbedoFloor;
uniform vec2 uStalkBand;
uniform vec2 uTipBand;
uniform int uTipGrow;
uniform float uTipHalo;
uniform vec2 uStalkDepth;      // the stalks' nearest and farthest distance from the camera
uniform float uStalkDepthShade;
uniform float uStamenHalo;
uniform float uLevelsStrength;
uniform vec2 uRange;     // the stretch: darkest, brightest shade
uniform float uExposure;
uniform float uContrast;
uniform float uRolloff;
uniform float uSteps[6];
uniform int uColourMode; // 0 mono, 1 parts
uniform vec3 uRampShadow[4];    // sRGB: petal, green (stem + leaves), stalk, tip
uniform vec3 uRampHighlight[4];
uniform vec3 uPetalBase;        // sRGB: the petal colour at full bloom (the rig tints the bud toward the stem's)
uniform vec3 uGreenBase;        // sRGB: the stem colour
#if defined(EFFECT_DITHER) || defined(EFFECT_DOTS)
uniform float uDitherPx;
uniform int uPaletteOn;       // DITHER + TONE: the palette dither
uniform float uPaletteLevels; // steps per channel
uniform float uPalettePx;     // its dots, CSS px
uniform float uThresholdDrift;
uniform vec3 uDitherCurve;    // black point, white point, contrast
uniform int uTiles[6];        // the active set's tiles, dark to light (4×4 bits)
uniform int uPatternSteps;    // how many of them
uniform int uSolidStamens;
uniform int uBayer;
uniform float uDitherAlbedoFloor;
uniform float uDepthDarkenD;
uniform float uMotifs;
uniform float uStemShade;
uniform float uStemNoise;
uniform float uStemOnly;
uniform float uTipPop;
uniform float uMotifPx;
uniform float uHatch;
// dither-prev.png's small marks, 4×4 (bit y*4+x): a ring, an x, a checker clump, a plus.
const int MOTIFS[4] = int[4](0x6996, 0x0A4A, 0x5A5A, 0x0272);
/** The archived panel's shading (for the Bayer look): light × full albedo (from a floor) × farther-is-darker. */
float bayerShade(vec2 c) {
  vec4 nt = texture(uNormal, cap(c));
  vec3 N = normalize(nt.xyz * 2.0 - 1.0);
  float light = mix(1.0, max(dot(N, uLightDir), 0.0), uShadowStrength);
  float albedo = uColourMode == 0 ? mix(uDitherAlbedoFloor, 1.0, nt.a) : 1.0;
  return light * albedo * mix(1.0, 1.0 - uDepthDarkenD, depth01(c));
}
const float BAYER4[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
uniform int uPartPatterns;
uniform int uPartTiles[18];   // petal, stem, leaf families, 6 each
uniform int uDitherGround;    // flower parts: 0 shadow colour, 1 black
uniform int uGreenGround;     // stem and leaves
#endif
#ifdef EFFECT_DOTS
${DOT_GLYPH_GLSL}
uniform float uPartGlyphScale;
uniform int uPartGlyphLevels;
uniform float uPartToneLift;
uniform int uDotsSolidStamens;
uniform float uPopRate;       // pops a second per cell (0 = off)
uniform float uPopOvershoot;  // levels
uniform float uPopHoldTicks;
uniform float uTickHz;
uniform vec3 uDotsCurve;      // black point, white point, contrast
uniform float uDotsJitter;
uniform float uDotsGreen;     // DOTS + TONE: stem and leaves lean to the green
/**
 * A cell's glyph level now: its base level, or partway through a pop. Each cell has its own timer
 * (one pop per 1/uPopRate s, at a hashed time in each period), so cells never pop together. A pop,
 * one glyph per tick: up to base + overshoot, down to empty, hold, back up to base.
 */
int popLevel(vec2 cell, int base, int maxLevel) {
  if (uPopRate <= 0.0) return base;
  float period = 1.0 / uPopRate;
  float tq = floor(uTime * uTickHz) / uTickHz;
  int peak = min(maxLevel, base + int(uPopOvershoot));
  int hold = int(uPopHoldTicks);
  float dur = float((peak - base) + peak + hold + base) / uTickHz;
  float u = tq / period + hash12(cell + uSeed * 7.0);
  float k = floor(u);
  float e = fract(u) * period - hash12(cell * 1.31 + k * 7.13 + uSeed) * max(period - dur, 0.0);
  if (e < 0.0 || e >= dur) return base;
  int i = int(floor(e * uTickHz + 1e-3));
  int up = peak - base;
  if (i < up) return base + i + 1;
  i -= up;
  if (i < peak) return peak - 1 - i;
  i -= peak;
  if (i < hold) return 0;
  i -= hold;
  return min(base, i + 1);
}
#endif
#if defined(EFFECT_TONE) || defined(TONE_OVER)
uniform sampler2D uToneTex;   // the tone image over the capture (r = tone)
uniform vec3 uToneLevels;     // min, max, gamma
uniform int uToneGrey;        // 1: show the tone image itself
uniform float uGrainAmount;
uniform float uGrainSize;
uniform float uGrainTime;
uniform int uStopCount;
uniform float uStopPos[${TONE_MAX_STOPS}];
uniform vec3 uStopCol[${TONE_MAX_STOPS}];
uniform float uDarkTint;
uniform vec4 uPetalShadow;  // sRGB colour, reach
uniform int uHeatOn;        // the heat + swell layer
uniform int uHeatDebug;     // show the heat field in grey
uniform sampler2D uHeatTex; // over uCapRect, y up
uniform sampler2D uSwellTex;
uniform vec3 uHeatLook;     // brighten, swell (CSS px), swell light
uniform vec3 uKeyDir;       // TONE's key light, view space
uniform int uBlobsOn;       // the blobs over the swell
uniform vec2 uBlobLook;     // hot shift, edge shade
uniform int uShapeSwell;    // the flower's own shapes melt under the swell
uniform vec4 uShapeMelt;    // strength, radius (CSS px), dilate, wobble
uniform float uShapeSag;    // sag (cells)
uniform float uShapeSeam;   // how dark BLOBS' face gaps read on the flower
uniform int uDarkStopCount;
uniform float uDarkStopPos[${TONE_MAX_STOPS}];
uniform vec3 uDarkStopCol[${TONE_MAX_STOPS}];
uniform int uStamenStopCount;
uniform float uStamenStopPos[${TONE_MAX_STOPS}];
uniform vec3 uStamenStopCol[${TONE_MAX_STOPS}];
uniform float uStamenTint;
/** The stamens' ramp, as gradientMap. */
vec3 stamenMap(float t) {
  if (t <= uStamenStopPos[0]) return uStamenStopCol[0];
  for (int i = 1; i < ${TONE_MAX_STOPS}; i++) {
    if (i >= uStamenStopCount) break;
    if (t <= uStamenStopPos[i]) return mix(uStamenStopCol[i - 1], uStamenStopCol[i], clamp((t - uStamenStopPos[i - 1]) / max(uStamenStopPos[i] - uStamenStopPos[i - 1], 1e-5), 0.0, 1.0));
  }
  return uStamenStopCol[uStamenStopCount - 1];
}
/** The dark parts' ramp, as gradientMap. */
vec3 darkMap(float t) {
  if (t <= uDarkStopPos[0]) return uDarkStopCol[0];
  for (int i = 1; i < ${TONE_MAX_STOPS}; i++) {
    if (i >= uDarkStopCount) break;
    if (t <= uDarkStopPos[i]) return mix(uDarkStopCol[i - 1], uDarkStopCol[i], clamp((t - uDarkStopPos[i - 1]) / max(uDarkStopPos[i] - uDarkStopPos[i - 1], 1e-5), 0.0, 1.0));
  }
  return uDarkStopCol[uDarkStopCount - 1];
}
uniform int uCleanOn;                       // the clean preset: a ramp per part
uniform ivec4 uCleanCount;                  // stops in each: petal, stalk, foliage, tip
uniform float uCleanPos[${TONE_MAX_STOPS * 4}];
uniform vec3 uCleanCol[${TONE_MAX_STOPS * 4}];
/** One of the clean ramps (k: 0 petal, 1 stalk, 2 stem + leaves, 3 tip), interpolated in sRGB. */
vec3 cleanMap(float t, int k) {
  int o = k * ${TONE_MAX_STOPS};
  int n = uCleanCount[k];
  if (t <= uCleanPos[o]) return uCleanCol[o];
  for (int i = 1; i < ${TONE_MAX_STOPS}; i++) {
    if (i >= n) break;
    if (t <= uCleanPos[o + i]) return mix(uCleanCol[o + i - 1], uCleanCol[o + i], clamp((t - uCleanPos[o + i - 1]) / max(uCleanPos[o + i] - uCleanPos[o + i - 1], 1e-5), 0.0, 1.0));
  }
  return uCleanCol[o + n - 1];
}
/** The gradient map: between the stops either side, interpolated in sRGB (as Figma does). */
vec3 gradientMap(float t) {
  if (t <= uStopPos[0]) return uStopCol[0];
  for (int i = 1; i < ${TONE_MAX_STOPS}; i++) {
    if (i >= uStopCount) break;
    if (t <= uStopPos[i]) return mix(uStopCol[i - 1], uStopCol[i], clamp((t - uStopPos[i - 1]) / max(uStopPos[i] - uStopPos[i - 1], 1e-5), 0.0, 1.0));
  }
  return uStopCol[uStopCount - 1];
}
/**
 * A tone's colour for its part (the capture's part id, per pixel, so boundaries stay crisp): the
 * clean preset's ramp for the part, or the main map with the dark parts' ramp and the petals'
 * shadow colour over it.
 */
vec3 toneColour(float t, float part) {
  if (uToneGrey == 1) return vec3(t);
  if (uCleanOn == 1) {
    int p = int(floor(part + 0.5));
    return cleanMap(t, p <= 0 ? 0 : p == 1 ? 1 : p == 2 ? 3 : 2);
  }
  vec3 col = gradientMap(t);
  // Stamens (stalks 1, tips 2): their browns and purples; stem and leaves: the dark ramp.
  if (part > 0.5 && part < 2.5) col = mix(col, stamenMap(t), uStamenTint);
  else if (part > 0.5) col = mix(col, darkMap(t), uDarkTint);
  else if (part > -0.5) col = mix(uPetalShadow.rgb, col, smoothstep(0.0, max(uPetalShadow.a, 1e-3), dot(col, vec3(0.2126, 0.7152, 0.0722))));
  return col;
}
#endif
#ifdef TONE_OVER
const bool TONE_OVER_ON = true;
uniform float uOverGround;  // the effect's ground: this far up the ramp from the tone (0 black … 1 the tone)
/** TONE's value at a capture position (grain at grain cell gp), as its final pass: luminance, levels. */
float toneAt(vec2 c, vec2 gp) {
  float t = texture(uToneTex, cap(c)).r;
  t += (hash12(gp + uGrainTime * vec2(17.31, 5.17)) - 0.5) * 2.0 * uGrainAmount;
  t = clamp(dot(vec3(t), vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  return pow(clamp((t - uToneLevels.x) / max(uToneLevels.y - uToneLevels.x, 1e-3), 0.0, 1.0), uToneLevels.z);
}
/** The part id TONE recorded there (crisp: the nearest texel). */
float tonePart(vec2 c) {
  ivec2 ts = textureSize(uToneTex, 0);
  return texelFetch(uToneTex, clamp(ivec2(cap(c) * vec2(ts)), ivec2(0), ts - 1), 0).a;
}
#else
const bool TONE_OVER_ON = false;
#endif
#if defined(EFFECT_BLOBS) || defined(EFFECT_TONE)
${BLOB_FIELD_GLSL}
#endif
uniform vec2 uStatsOrigin; // STATS: the first cell, and every uStatsStride-th one after it
uniform float uStatsStride;
uniform vec2 uStatsGrid;

vec2 toCapture(vec2 px) { return (px - uCapRect.xy) / uCapRect.zw; }
vec2 cellCapture(vec2 cell) { return toCapture(uAnchor + (cell + 0.5) * uCellPx); }

/** Distance from the camera, scene units. */
float linDepth(vec2 c) {
  float z = rawDepth(c) * 2.0 - 1.0;
  return 2.0 * uCamNear * uCamFar / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
}

int partAt(vec2 c) { return int(texture(uColor, cap(c)).a * 8.0); }

/**
 * Lighting only darkens: base brightness × shadow from the normal. In parts mode the ramps carry
 * each part's colour, so the base brightness stays out of it (every part uses its whole ramp).
 */
float shadeAt(vec2 c) {
  vec4 nt = texture(uNormal, cap(c));
  vec3 N = normalize(nt.xyz * 2.0 - 1.0);
  float lambert = max(dot(N, uLightDir), 0.0);
  float albedo = uColourMode == 0 ? mix(1.0, mix(uAlbedoFloor, 1.0, nt.a), uAlbedoWeight) : 1.0;
  return albedo * mix(1.0, lambert, uShadowStrength);
}

/** The light alone (0 facing away … 1 facing it), for fitting into a band. */
float lightAt(vec2 c) {
  vec3 N = normalize(texture(uNormal, cap(c)).xyz * 2.0 - 1.0);
  return max(dot(N, uLightDir), 0.0);
}

const vec2 SIDES[4] = vec2[4](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));
/** The cells one step outside a tip grown by one cell (two steps away, diagonals included). */
const vec2 RING[8] = vec2[8](vec2(2.0, 0.0), vec2(-2.0, 0.0), vec2(0.0, 2.0), vec2(0.0, -2.0), vec2(1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0), vec2(-1.0, -1.0));

/** Above the knee, eases toward the top, so only the most directly lit faces get there. */
float rolloff(float v) {
  const float knee = 0.5;
  if (v <= knee || uRolloff <= 0.0) return v;
  float t = (v - knee) / (1.0 - knee);
  return knee + (1.0 - knee) * pow(t, 1.0 + 3.0 * uRolloff);
}

#if defined(TONE_OVER) && defined(EFFECT_BLOBS)
/** BLOBS over TONE: the goo the flower's own mapped colour there; past the flower (swelling, drips), the nearest flower's, looking up first (where a drip hangs from). */
vec3 blobToneColour(vec2 px) {
  vec2 c = toCapture(px);
  if (isBg(c)) {
    for (int r = 1; r <= 12; r++) {
      float dr = float(r) * 0.5 * uCellPx;
      vec2 cs = toCapture(px - vec2(0.0, dr));
      if (!isBg(cs)) { c = cs; break; }
      for (int k = 0; k < 8; k++) {
        float an = float(k) * 0.7853982;
        cs = toCapture(px + vec2(cos(an), sin(an)) * dr);
        if (!isBg(cs)) { c = cs; break; }
      }
      if (!isBg(c)) break;
    }
    if (isBg(c)) return toneColour(0.5, 0.0);
  }
  return toneColour(toneAt(c, floor(px / max(uGrainSize, 0.5))), tonePart(c));
}
#endif

void main() {
#ifdef STATS
  // One texel per (sampled) cell: its shade, alpha 1 where the cell has flower under it.
  vec2 cell = uStatsOrigin + floor(vUv * uStatsGrid) * uStatsStride;
  vec2 c = cellCapture(cell);
  fragColor = isBg(c) ? vec4(0.0) : vec4(shadeAt(c), 0.0, 0.0, 1.0);
#else
  vec2 px = uRect.xy + vUv * uRect.zw;
  if (uView != 0) {
    // The raw buffers, per pixel, inside the silhouette.
    vec2 c = toCapture(px);
    if (isBg(c)) discard;
    if (uView == 1) fragColor = vec4(texture(uColor, cap(c)).rgb, 1.0);
    else if (uView == 2) fragColor = vec4(texture(uNormal, cap(c)).rgb, 1.0);
    else fragColor = vec4(vec3(1.0 - depth01(c)), 1.0);
    return;
  }
#ifdef EFFECT_TONE
  // The tone image (built in passes, see TONE_PASS_FRAG), grain last, then the gradient map on its
  // Rec. 709 luminance. The silhouette is the capture's, per pixel; transparent outside it.
  {
    // Heat + swell: the swell's slope pushes the sampling position outward (the bulge) and tilts
    // its light; the heat warms the tone. Off, or cold, this is the plain flower.
    vec2 pxS = px;
    float heat = 0.0;
    float swellLight = 0.0;
    vec2 G = vec2(0.0);
    float Hs = 0.0;
    float melt = -1.0;  // the melted shapes' coverage where the swell is (-1: none, the plain silhouette)
    float seam = 0.0;   // on the flower, where BLOBS' faces leave a gap: shaded, never a hole
    if (uHeatOn == 1) {
      vec2 hu = cap((px - uCapRect.xy) / uCapRect.zw);
      // Warmth: the cursor's heat (r) or the ambient swirl (g); the swell and blobs: the cursor's only.
      vec2 hh = texture(uHeatTex, hu).rg;
      heat = max(hh.r, hh.g);
      vec2 e = 1.0 / vec2(textureSize(uSwellTex, 0));
      float H = texture(uSwellTex, hu).r;
      // The slope, per CSS px, screen-down y.
      G = vec2(
        (texture(uSwellTex, hu + vec2(e.x, 0.0)).r - texture(uSwellTex, hu - vec2(e.x, 0.0)).r) / (2.0 * e.x * uCapRect.z),
        -(texture(uSwellTex, hu + vec2(0.0, e.y)).r - texture(uSwellTex, hu - vec2(0.0, e.y)).r) / (2.0 * e.y * uCapRect.w));
      pxS = px + G / max(length(G), 0.02) * uHeatLook.y * H;
      Hs = H;
      // Under the cursor the flower turns into BLOBS: its cube faces (BLOBS' face mask, lightly
      // blurred and cut: rounded rectangles with gaps), melting together toward the cursor (the
      // heavier blur and a lower cut: they swell, fuse and close the gaps, wobble, and sag), as
      // BLOBS' hotspot does. zone: where it's BLOBS, blending back to the plain silhouette at its
      // rim; hm: the melt amount (BLOBS' h). Both 0 once the cursor has gone.
      if (uShapeSwell == 1) {
        float dc = distance(px, uHot.xy);
        float zone = uHot.z * smoothstep(uShapeMelt.y * 1.2, uShapeMelt.y * 0.8, dc);
        if (zone > 0.002) {
          float hm = clamp(uShapeMelt.x * uHot.z * smoothstep(uShapeMelt.y, 0.0, dc), 0.0, 1.0);
          vec2 fuv = (px - uFaceRect.xy) / uFaceRect.zw;
          float v = mix(texture(uFaceSmall, fuv).r, texture(uFaceLarge, fuv).r, hm);
          float sagPx = blobSagPx(px, hm, uShapeSag);
          if (sagPx > 0.5) {
            vec2 fu2 = (px - vec2(0.0, sagPx) - uFaceRect.xy) / uFaceRect.zw;
            v = max(v, mix(texture(uFaceSmall, fu2).r, texture(uFaceLarge, fu2).r, hm));
          }
          float fa = blobMeltCut(px, hm, v, uShapeMelt.z, uShapeMelt.w);
          melt = mix(isBg(toCapture(px)) ? 0.0 : 1.0, fa, zone);
          seam = zone * (1.0 - fa);
        }
      }
      // The bulge's light: its sides tilt outward (downhill), toward or away from the key light.
      swellLight = uHeatLook.z * clamp(dot(-G * 12.0, normalize(vec2(uKeyDir.x, -uKeyDir.y) + 1e-5)), -1.0, 1.0);
      if (uHeatDebug == 1) {
        if (isBg(toCapture(px))) discard;
        fragColor = vec4(vec3(heat), 1.0);
        return;
      }
    }
    // Blobs: BLOBS' melt field over the stepped heat cells (melt hotspot at the cursor), each cell
    // the flower's own tone at its centre, pushed hotter, through the same map; an inflated edge.
    vec4 blob = vec4(0.0);
    if (uHeatOn == 1 && uBlobsOn == 1) {
      vec2 g = (px - uAnchor) / uCellPx;
      vec2 gc = floor(g);
      bool near = false;
      for (int j = -2; j <= 2; j++)
        for (int i = -2; i <= 2; i++) {
          vec2 tt = gc + vec2(float(i), float(j)) - uBlobOrigin;
          if (all(greaterThanEqual(tt, vec2(0.0))) && all(lessThan(tt, uBlobSize)) && texelFetch(uBlobCells, ivec2(tt), 0).b > 0.0) near = true;
        }
      // Within the silhouette plus one cell.
      if (near && isBg(toCapture(px))) {
        bool close = false;
        for (int k = 0; k < 8; k++) {
          float an = float(k) * 0.7853982;
          if (!isBg(toCapture(px + vec2(cos(an), sin(an)) * uCellPx))) close = true;
        }
        near = close;
      }
      if (near) {
        float h = uHot.z * smoothstep(uHotRadius, 0.0, distance(px, uHot.xy));
        float d = blobMeltField(px, g, h);
        float aa = 0.75 / uCellPx;
        float a = 1.0 - smoothstep(-aa, aa, d);
        if (a > 0.0) {
          // The cell's centre (or, past the flower, the one above: what sagged), on the flower.
          vec2 cc = toCapture(uAnchor + (gc + 0.5) * uCellPx);
          if (isBg(cc)) cc = toCapture(uAnchor + (gc + vec2(0.5, -0.5)) * uCellPx);
          if (isBg(cc)) cc = toCapture(px);
          ivec2 ts = textureSize(uToneTex, 0);
          vec4 tc = texelFetch(uToneTex, clamp(ivec2(cap(cc) * vec2(ts)), ivec2(0), ts - 1), 0);
          float tb = pow(clamp((tc.r - uToneLevels.x) / max(uToneLevels.y - uToneLevels.x, 1e-3), 0.0, 1.0), uToneLevels.z);
          tb = clamp(tb + uBlobLook.x, 0.0, 1.0);
          vec3 bc = vec3(tb);
          if (uToneGrey == 0) {
            bc = toneColour(tb, max(tc.a, 0.0));
          }
          // Inflated: darker toward the edge, most on the side away from the light (the swell's
          // slope gives the outward direction).
          vec2 n = length(G) > 1e-4 ? -normalize(G) : vec2(0.0);
          float band = smoothstep(-0.6, 0.0, d);
          bc *= 1.0 - uBlobLook.y * band * (0.6 + 0.4 * dot(n, vec2(0.6, 0.8)));
          blob = vec4(bc, a);
        }
      }
    }
    // The outline is the flower's own (at px, never the bulge's shifted sampling, so nothing is
    // carried outside it); the colour is the bulge's where that's on the flower.
    vec2 c0 = toCapture(px);
    vec2 c = toCapture(pxS);
    if (isBg(c)) c = c0;
    float cover = isBg(c0) ? 0.0 : 1.0;
    // On the flower it stays covered (the faces' gaps are shaded below, not cut out); the melt only
    // adds: past the edge and into the petal holes.
    if (melt >= 0.0 && isBg(c0)) {
      cover = melt;
      // Past the flower the melt may reach at most a cell (as the blobs): coloured by the nearest
      // flower there, else nothing.
      if (cover > 0.0 && isBg(c0)) {
        bool found = false;
        for (int r = 1; r <= 3 && !found; r++)
          for (int k = 0; k < 8 && !found; k++) {
            float an = float(k) * 0.7853982;
            vec2 cs = toCapture(px + vec2(cos(an), sin(an)) * uCellPx * float(r) / 3.0);
            if (!isBg(cs)) { c = cs; found = true; }
          }
        if (!found) cover = 0.0;
      }
    }
    if (cover <= 0.0) {
      if (blob.a <= 0.0) discard;
      fragColor = blob;
      return;
    }
    float t = texture(uToneTex, cap(c)).r;
    vec2 gp = floor(px / max(uGrainSize, 0.5));
    t += (hash12(gp + uGrainTime * vec2(17.31, 5.17)) - 0.5) * 2.0 * uGrainAmount;
    t = clamp(dot(vec3(t), vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    // Levels, just before the map.
    t = pow(clamp((t - uToneLevels.x) / max(uToneLevels.y - uToneLevels.x, 1e-3), 0.0, 1.0), uToneLevels.z);
    // Warm: hot areas up toward the hot end of the ramp; the swell's lit and shaded sides.
    if (uHeatOn == 1) t = clamp(t + heat * uHeatLook.x + swellLight, 0.0, 1.0);
    vec3 col = vec3(t);
    if (uToneGrey == 0) {
      // The part's ramp (clean), or the main map with the dark parts' ramp and petal shadows.
      ivec2 ts = textureSize(uToneTex, 0);
      float part = texelFetch(uToneTex, clamp(ivec2(cap(c) * vec2(ts)), ivec2(0), ts - 1), 0).a;
      col = toneColour(t, part);
    }
    // BLOBS' gaps between faces, as a soft darker seam of the flower's own colour.
    if (cover >= 1.0) col *= 1.0 - uShapeSeam * seam;
    col = mix(col, blob.rgb, blob.a);
    // Straight alpha: the melted shape's edge (1 elsewhere), the blobs over it.
    float alpha = max(cover, blob.a);
    fragColor = vec4(col, alpha);
    return;
  }
#endif
#ifdef EFFECT_BLOBS
  // Flat white goo: the cell union, swollen and fused under the hotspot, sagging down. Its own
  // silhouette (drips hang past the flower); transparent everywhere else.
  {
    vec2 g = (px - uAnchor) / uCellPx;
    float h = max(uHot.z * smoothstep(uHotRadius, 0.0, distance(px, uHot.xy)), uMeltPreview);
    if (uFaces == 1) {
      // The cube faces: the lightly blurred mask, thresholded, is their rounded union; under the
      // melt the heavier blur and a lower threshold swell them together and close the gaps, and
      // the shape sampled higher up hangs below lower edges.
      vec2 fuv = (px - uFaceRect.xy) / uFaceRect.zw;
      float v = mix(texture(uFaceSmall, fuv).r, texture(uFaceLarge, fuv).r, h);
      float sagPx = blobSagPx(px, h, uDripAmp);
      if (sagPx > 0.5) {
        vec2 fu2 = (px - vec2(0.0, sagPx) - uFaceRect.xy) / uFaceRect.zw;
        v = max(v, mix(texture(uFaceSmall, fu2).r, texture(uFaceLarge, fu2).r, h));
      }
      float a = blobMeltCut(px, h, v, uDilateMax, uWobble);
      vec4 col = vec4(vec3(1.0), a);
#ifdef TONE_OVER
      col.rgb = blobToneColour(px);
#endif
      if (uShowHotspot == 1) {
        float ring = abs(distance(px, uHot.xy) - uHotRadius);
        col = mix(col, vec4(0.2, 0.6, 1.0, 1.0), (1.0 - smoothstep(0.0, 1.5, ring)) * max(uHot.z, 0.3));
      }
      if (col.a <= 0.0) discard;
      fragColor = col;
      return;
    }
    float d = blobMeltField(px, g, h);
    // Seams: the union cut along the gaps' block grid, so it reads as separate larger rectangles
    // (each gap a missing one). The melt closes them.
    float seam = uSeam * (1.0 - h);
    if (seam > 0.001) {
      vec2 bc = (floor(g / uGapBlock) + 0.5) * uGapBlock;
      d = max(d, sdRoundBox4(g - bc, 0.5 * uGapBlock - 0.5 * seam, vec4(uCorner)));
    }
    float aa = max(fwidth(d), 1e-4);
    float a = 1.0 - smoothstep(-aa, aa, d);
    vec4 col = vec4(vec3(1.0), a);
#ifdef TONE_OVER
    col.rgb = blobToneColour(px);
#endif
    if (uShowField == 1) {
      float band = 0.5 + 0.5 * cos(d * 6.2831 * 4.0);
      col = mix(col, vec4(vec3(0.25 + 0.5 * band) * (d < 0.0 ? 1.0 : 0.6), 1.0), 0.7);
    }
    if (uShowCells == 1) {
      vec2 f = fract(g);
      float line = 1.0 - smoothstep(0.0, fwidth(g.x) * 1.5, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
      if (blobOn(floor(g))) col = col + vec4(0.0, 0.35, 0.0, 0.35) * (1.0 - col.a);
      col = mix(col, vec4(1.0, 0.2, 0.2, 1.0), line);
    }
    if (uShowHotspot == 1) {
      float ring = abs(distance(px, uHot.xy) - uHotRadius);
      col = mix(col, vec4(0.2, 0.6, 1.0, 1.0), (1.0 - smoothstep(0.0, 1.5, ring)) * max(uHot.z, 0.3));
    }
    if (col.a <= 0.0) discard;
    // Straight alpha (the material blends normally).
    fragColor = col;
    return;
  }
#endif
  // Square cells from the anchor; each takes the face under its centre, or nothing.
  vec2 cell = floor((px - uAnchor) / uCellPx);
  vec2 c = cellCapture(cell);
  bool bg = isBg(c);
  int part = bg ? -1 : partAt(c);
  // Mono: a cell beside a stamen tip (and not itself a stamen) shows that tip, so tips read as dots.
  if (uColourMode == 0 && uTipGrow > 0 && part != ${PART.stalk} && part != ${PART.tip}) {
    for (int i = 0; i < 4; i++) {
      vec2 cn = cellCapture(cell + SIDES[i]);
      if (!isBg(cn) && partAt(cn) == ${PART.tip} && (bg || linDepth(cn) <= linDepth(c) + uEdgeThreshold * 4.0)) {
        c = cn;
        part = ${PART.tip};
        bg = false;
        break;
      }
    }
  }
  if (bg) discard;
  bool stamen = part == ${PART.stalk} || part == ${PART.tip};

  float v = shadeAt(c);
  // The optional per-frame stretch, then exposure and contrast.
  v = mix(v, (v - uRange.x) / max(uRange.y - uRange.x, 1e-3), uLevelsStrength);
  v = (v * uExposure - 0.5) * uContrast + 0.5;
  // Depth edges: a step to the right or lower neighbour (flower on both sides) shifts the tone.
  float d0 = linDepth(c);
  vec2 cr = cellCapture(cell + vec2(1.0, 0.0));
  vec2 cd = cellCapture(cell + vec2(0.0, 1.0));
  bool edge = (!isBg(cr) && abs(linDepth(cr) - d0) > uEdgeThreshold) || (!isBg(cd) && abs(linDepth(cd) - d0) > uEdgeThreshold);
  // (Mono fits the stamens' tone itself below, so edges leave them alone there.)
  if (edge && (uColourMode == 1 || !stamen)) v += uEdgeAmount;
  if (uColourMode == 0) {
    if (stamen) {
      // Mono: each stamen part's own light, fitted into its band (dark stalks, mid-grey tips), so
      // it keeps several steps of shading.
      vec2 band = part == ${PART.stalk} ? uStalkBand : uTipBand;
      float t = lightAt(c);
      if (part == ${PART.stalk}) {
        float near = 1.0 - clamp((linDepth(c) - uStalkDepth.x) / max(uStalkDepth.y - uStalkDepth.x, 1e-3), 0.0, 1.0);
        t = mix(t, near, uStalkDepthShade);
      }
      v = mix(band.x, band.y, t);
    } else {
      // Outline the stalks: the flower cells beside one shift the other way.
      bool beside = false;
      for (int i = 0; i < 4; i++) {
        vec2 cn = cellCapture(cell + SIDES[i]);
        beside = beside || (!isBg(cn) && partAt(cn) == ${PART.stalk});
      }
      if (beside) v -= uStamenHalo;
      // Ring the tips: flower cells just outside a tip (past its growth) darken.
      bool ringed = false;
      for (int i = 0; i < 8; i++) {
        if (uTipGrow == 0 && i >= 4) break;
        vec2 o = uTipGrow == 0 ? SIDES[i] : RING[i];
        vec2 cn = cellCapture(cell + o);
        ringed = ringed || (!isBg(cn) && partAt(cn) == ${PART.tip});
      }
      if (ringed) v -= uTipHalo;
    }
  }
  // Quantize last: six even bins of the shade, each shown at its step's value.
  int bin = int(min(5.0, floor(rolloff(clamp(v, 0.0, 1.0)) * 6.0)));
  float tone = uSteps[bin];

  // The part's two ends: black and white in mono; its ramp in parts.
  vec3 lo = vec3(0.0);
  vec3 hi = vec3(1.0);
  if (uColourMode == 1) {
    int ramp = part == ${PART.petal} ? 0 : part == ${PART.stalk} ? 2 : part == ${PART.tip} ? 3 : 1;
    lo = uRampShadow[ramp];
    hi = uRampHighlight[ramp];
    if (ramp == 0) {
      // The rig tints the bud's petals toward the stem: blend toward the green ramp as far as it has.
      vec3 axis = uGreenBase - uPetalBase;
      float g = clamp(dot(texture(uColor, cap(c)).rgb - uPetalBase, axis) / max(dot(axis, axis), 1e-4), 0.0, 1.0);
      lo = mix(lo, uRampShadow[1], g);
      hi = mix(hi, uRampHighlight[1], g);
    }
  }
#ifdef TONE_OVER
  // Over TONE: the effect works from the tone (not the lighting), each mark in the flower's mapped
  // colour there; the ground the same colour lower on the ramp (overGround). DITHER: per dot.
  {
#ifdef EFFECT_DITHER
    vec2 dc = (floor((px - uAnchor) / uDitherPx) + 0.5) * uDitherPx + uAnchor;
    vec2 tc = toCapture(dc);
    if (isBg(tc)) tc = c;
    float tt = toneAt(tc, floor((px - uAnchor) / uDitherPx));
#else
    vec2 tc = c;
    float tt = toneAt(tc, cell);
#endif
    float tp = tonePart(tc);
    hi = toneColour(tt, tp);
    lo = toneColour(tt * uOverGround, tp);
    v = tt;
    tone = tt;
  }
#endif
#if defined(EFFECT_DITHER) && defined(TONE_OVER)
  if (uPaletteOn == 1) {
    // The palette dither: the cell's mapped colour (blocky, at cellSize), every channel ordered-
    // dithered to even steps on a fine 4×4 Bayer, so the flower breaks into a few flat colours
    // (pink and grey petals sprinkled with white and pale yellow, olive and grey leaves).
    vec3 col = toneColour(toneAt(c, cell), tonePart(c));
    ivec2 f = ivec2(floor((px - uAnchor) / uPalettePx));
    float b = (BAYER4[(f.y & 3) * 4 + (f.x & 3)] + 0.5) / 16.0;
    float L = uPaletteLevels - 1.0;
    fragColor = vec4(clamp(floor(col * L + b) / L, 0.0, 1.0), 1.0);
    return;
  }
#endif
#ifdef EFFECT_DITHER
  // The shade through DITHER's own curve (empty below the black point, solid above the white),
  // then one of six tiles. Dots on the anchored grid, so the tiles stay put on screen.
  vec2 dot = floor((px - uAnchor) / uDitherPx);
  float dv = (uBayer == 1 && !TONE_OVER_ON ? bayerShade(c) + (edge && !stamen ? uEdgeAmount : 0.0) : v) + uThresholdDrift * noise3(vec3(dot * 0.12, uTime * 0.2 + uSeed)); // patches ~6–8 dots across
  float t = clamp((dv - uDitherCurve.x) / max(uDitherCurve.y - uDitherCurve.x, 1e-3), 0.0, 1.0);
  t = clamp((t - 0.5) * uDitherCurve.z + 0.5, 0.0, 1.0);
  float n = float(uPatternSteps);
  int stepN = int(min(n - 1.0, floor(t * n)));
  int mask = uTiles[stepN];
  bool green = part == ${PART.stem} || part == ${PART.leaf};
  vec3 ground = (green ? uGreenGround : uDitherGround) == 1 && !TONE_OVER_ON ? vec3(0.0) : lo;
  if (stamen && (uSolidStamens == 1 || uPartPatterns == 1)) {
    // Stamens: solid steps, as PIXELS draws them; the tips lifted toward white (mono) to pop.
    float st = part == ${PART.tip} && uColourMode == 0 ? mix(tone, 1.0, uTipPop) : tone;
    fragColor = vec4(TONE_OVER_ON ? hi : mix(lo, hi, st), 1.0);
    return;
  }
  if (uPartPatterns == 1) {
    int family = part == ${PART.petal} ? 0 : part == ${PART.leaf} ? 2 : 1;
    // The families have six; fewer steps take evenly spaced ones (always empty first, solid last).
    int f6 = int(floor(float(stepN) * 5.0 / max(n - 1.0, 1.0) + 0.5));
    mask = uPartTiles[family * 6 + f6];
  }
  ivec2 q = ivec2(mod(dot, 4.0));
  bool on = ((mask >> (q.y * 4 + q.x)) & 1) == 1;
  // Or the archived ordered dither: the curved tone against the 4×4 Bayer threshold.
  // Snapped to patternSteps levels first (0, ¼, ½, ¾, 1 at 5), so areas read as solid, checker or
  // clear patterns rather than every density in between.
  float tq = floor(t * (n - 1.0) + 0.5) / (n - 1.0);
  bool stemTexture = uBayer == 1 && uPartPatterns == 0 && green && !TONE_OVER_ON;
  if (uBayer == 1 && uPartPatterns == 0) {
    on = tq > (BAYER4[q.y * 4 + q.x] + 0.5) / 16.0;
    bool midTone = tq > 0.01 && tq < 0.99;
    // Half-tone patches as diagonal hatch (2 on, 2 off) rather than checker; more on the stem and leaves.
    float hn = noise3(vec3(dot * 0.09, uSeed + 7.0));
    if (midTone && hn > 0.35 - uHatch * (green ? 1.1 : 0.6)) {
      ivec2 d = ivec2(dot);
      on = ((d.x - d.y) & 3) < 2;
    }
    // Motifs: one 4×4 mark per 6×6-dot cell where the hash picks it, in solid areas only, inked
    // against the area (black on white, white on black).
    // Drawn on their own grid (uMotifPx per mark pixel), so they can be bolder than the dither dots.
    vec2 md = floor((px - uAnchor) / max(uMotifPx, 1.0));
    vec2 mc = floor(md / 6.0);
    ivec2 mq = ivec2(md - mc * 6.0) - 1;
    float h = hash12(mc + uSeed * 13.0);
    // They drift with the threshold: the same slow noise that moves the dither decides, cell by
    // cell, whether a mark shows, so marks come and go as the patterns shift around them.
    float mn = noise3(vec3((mc * 6.0 + 3.0) * max(uMotifPx, 1.0) / max(uDitherPx, 1.0) * 0.12, uTime * 0.2 + uSeed));
    if (!stemTexture && h < uMotifs + mn * 0.6) {
      int m = MOTIFS[int(hash12(mc * 1.7 + 3.1) * 4.0) & 3];
      bool inMark = all(greaterThanEqual(mq, ivec2(0))) && all(lessThan(mq, ivec2(4)));
      bool ink = inMark && ((m >> (mq.y * 4 + mq.x)) & 1) == 1;
      if (!midTone) {
        if (ink) on = tq < 0.5;
      } else {
        // In checker and hatch the mark gets a clear white cell around it (black ink on white),
        // so it reads there too instead of disappearing into the pattern.
        on = !ink;
      }
    }
  }
  if (stemTexture) {
    // The stem and leaves: the archived DITHER panel's own dither (the one dither-prev.png was
    // made from), unchanged: its shade (ambient 0.3 + diffuse, farther darker, times the albedo, so
    // never solid) against the full 16-level 4×4 Bayer on dots half the size, with its slow drift.
    // Bayer's in-between levels are what draw the reference's diagonal lines and checker.
    ivec2 f = ivec2(floor((px - uAnchor) / max(uDitherPx * 0.75, 1.0)));
    vec2 fc = toCapture((vec2(f) + 0.5) * max(uDitherPx * 0.75, 1.0) + uAnchor); // this fine dot's own sample
    if (isBg(fc) || !(partAt(fc) == ${PART.stem} || partAt(fc) == ${PART.leaf})) fc = c;
    // (lightAt: here dot() is shadowed by the dot-grid variable.)
    float sh = (0.3 + 0.7 * lightAt(fc)) * mix(1.0, 1.0 - uDepthDarkenD, depth01(fc)) * texture(uNormal, cap(fc)).a;
    sh = sh * uStemShade * 3.6 * (partAt(fc) == ${PART.stem} ? uStemOnly : 1.0) + uThresholdDrift * noise3(vec3(vec2(f) * 0.04, uTime * 0.2 + uSeed))
       // One noise value per 4×4 Bayer tile, so each tile draws a whole pattern (grid dots, diagonal
       // lines, checker, holes) and the pattern changes tile to tile, as in the reference.
       + uStemNoise * noise3(vec3(floor(vec2(f) / 4.0) * 0.45, uTime * 0.15 + uSeed + 11.0));
    ivec2 bq = f & 3;
    float thr = (BAYER4[bq.y * 4 + bq.x] + 0.5) / 16.0;
    // In noise patches (more with hatch), a diagonal ordered matrix instead of Bayer: it fills
    // whole "\\" lines, one diagonal at a time (thin lines, 2-on-2-off stripes, 3-on-1-off), which
    // is the reference's leaf and stem hatching.
    if (noise3(vec3(floor(vec2(f) / 4.0) * 0.3, uSeed + 5.0)) > 0.35 - uHatch * 1.0) {
      const int SUB[4] = int[4](0, 2, 1, 3);
      thr = (float(((f.x - f.y) & 3) * 4 + SUB[f.x & 3]) + 0.5) / 16.0;
    }
    on = sh > thr;
  }
  fragColor = vec4(on ? hi : ground, 1.0);
#elif defined(EFFECT_DOTS)
  // One glyph per cell: the tone through DITHER's curve (the same contrast), quantized to the
  // ladder's six levels; white on black in mono, the part's ramp in parts.
  float dv = uBayer == 1 && !TONE_OVER_ON ? bayerShade(c) + (edge && !stamen ? uEdgeAmount : 0.0) : v;
  dv += uDotsJitter * noise3(vec3(cell * 0.45, uTime * 0.05 + uSeed + 19.0));
  float t = clamp((dv - uDotsCurve.x) / max(uDotsCurve.y - uDotsCurve.x, 1e-3), 0.0, 1.0);
  t = clamp((t - 0.5) * uDotsCurve.z + 0.5, 0.0, 1.0);
  bool green = part == ${PART.stem} || part == ${PART.leaf};
  vec3 ground = (green ? uGreenGround : uDitherGround) == 1 && !TONE_OVER_ON ? vec3(0.0) : lo;
  if (stamen && uDotsSolidStamens == 1) {
    fragColor = vec4(TONE_OVER_ON ? hi : mix(lo, hi, tone), 1.0);
    return;
  }
#ifdef TONE_OVER
  {
    // Over TONE: no ground at all, so the glyphs carry the whole shading. Every part gets the full
    // ladder (at least a small ring on the flower, so the silhouette holds); between two levels the
    // glyph grows with the tone, so it shades in finer steps than six; and each glyph is painted
    // pixel by pixel from the tone under it (crisp part from the cell), not one flat colour, with
    // its darkest marks kept at overGround up the ramp so the sparse rings still read on black.
    float sc = green ? uPartGlyphScale : 1.0;
    float lift = green ? uPartToneLift : 0.0; // stem and leaves: fuller glyphs, lighter colour
    float tq = clamp(t + lift, 0.0, 1.0) * float(${DOT_GLYPH_LEVELS});
    int base = clamp(int(floor(tq)), 1, ${DOT_GLYPH_LEVELS} - 1);
    float within = base == ${DOT_GLYPH_LEVELS} - 1 ? 1.0 : clamp(tq - float(base), 0.0, 1.0);
    sc *= mix(0.84, 1.1, within);
    int level = popLevel(cell, base, ${DOT_GLYPH_LEVELS} - 1);
    vec2 gp = ((px - uAnchor) / uCellPx - (cell + 0.5)) / sc;
    float minPx = 1.0 / (uCellPx * sc);
    float cov = dotGlyph(gp, level, 0.5 * max(DG_STROKE, minPx), minPx, 0.5 * fwidth(gp.x));
    if (cov <= 0.0) discard;
    vec2 pc = toCapture(px);
    float tPix = isBg(pc) ? tone : toneAt(pc, cell);
    float tCol = clamp(max(mix(tone, tPix, 0.75), uOverGround) + lift, 0.0, 1.0);
    vec3 col = toneColour(tCol, tonePart(c));
    if (green && uToneGrey == 0 && uCleanOn == 0) {
      // Stem and leaves: their own ramp only (none of the petals'), then toward its green at the
      // same lightness, so the small glyphs read green rather than grey on black.
      col = darkMap(tCol);
      vec3 g = darkMap(0.2);
      const vec3 L = vec3(0.2126, 0.7152, 0.0722);
      vec3 gl = g * (max(dot(col, L), 0.04) / max(dot(g, L), 1e-3));
      col = mix(col, clamp(gl, 0.0, 1.0), uDotsGreen);
    }
    fragColor = vec4(col, cov);
    return;
  }
#endif
  // Stem and leaves: the first few glyphs only, smaller.
  int n = green ? clamp(uPartGlyphLevels, 2, ${DOT_GLYPH_LEVELS}) : ${DOT_GLYPH_LEVELS};
  if (green) t = clamp(t + uPartToneLift, 0.0, 1.0);
  int base = min(n - 1, int(floor(t * float(n))));
  if (green) base = max(base, 1); // stem and leaves: always at least a small ring
  int level = popLevel(cell, base, n - 1);
  float sc = green ? uPartGlyphScale : 1.0;
  vec2 gp = ((px - uAnchor) / uCellPx - (cell + 0.5)) / sc;
  // Strokes and the centre dot at least 1 CSS px; edges softened over about a device pixel.
  float minPx = 1.0 / (uCellPx * sc);
  float hw = 0.5 * max(DG_STROKE, minPx);
  float aa = 0.5 * fwidth(gp.x);
  float cov = dotGlyph(gp, level, hw, minPx, aa);
  // Parts: just the glyphs, nothing behind them. Mono: white on the black ground.
  if (uColourMode == 1 && !TONE_OVER_ON) {
    if (cov <= 0.0) discard;
    fragColor = vec4(hi, cov);
  } else fragColor = vec4(mix(ground, hi, cov), 1.0);
#else
  fragColor = vec4(TONE_OVER_ON ? hi : mix(lo, hi, tone), 1.0);
#endif
#endif
}
`;

/**
 * BLOBS pre-pass: one texel per cell (texel (x, y) is cell uBlobOrigin + (x, y)), on when at least
 * half the cell is flower (3×3 samples) and their mean shade is above the threshold; g marks the
 * head's cells. The shade is
 * the light (and farther a little darker), not the base colour, so the green bud and the stem stay
 * in; dark faces become holes.
 */
const BLOB_MASK_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform vec4 uCapRect;
uniform vec2 uAnchor;
uniform float uCellPx;
uniform vec2 uBlobOrigin;
uniform float uShadowStrength;
uniform float uMaskThreshold;
uniform vec2 uGapBlock;      // the gaps' rectangle, in cells
uniform float uGapContrast;  // a block this much darker than the flower round it is a gap
uniform float uGapNoise;
uniform int uBlobMaskSource;  // 0: the flower (coverage × shade); 1: TONE's heat (on above uBlobThreshold)
uniform sampler2D uHeatTex;   // over uCapRect, y up
uniform float uBlobThreshold;
vec2 toCapture(vec2 px) { return (px - uCapRect.xy) / uCapRect.zw; }
float lightAt(vec2 c) {
  vec3 N = normalize(texture(uNormal, cap(c)).xyz * 2.0 - 1.0);
  return mix(1.0, max(dot(N, uLightDir), 0.0), uShadowStrength) * mix(1.0, 0.7, depth01(c));
}
/** A block's mean light (x) and whether all of it is flower (y), from one sample per cell. */
vec2 blockLight(vec2 b) {
  float n = 0.0;
  float sum = 0.0;
  float cells = uGapBlock.x * uGapBlock.y;
  for (int j = 0; j < 6; j++) {
    for (int i = 0; i < 6; i++) {
      if (float(i) >= uGapBlock.x || float(j) >= uGapBlock.y) continue;
      vec2 c = toCapture(uAnchor + (b * uGapBlock + vec2(float(i), float(j)) + 0.5) * uCellPx);
      if (isBg(c)) continue;
      n += 1.0;
      sum += lightAt(c);
    }
  }
  // Jittered per block, so flat shading still picks out some blocks.
  return vec2(sum / max(n, 1.0) + uGapNoise * (hash12(b + uSeed * 3.1) - 0.5), n >= cells ? 1.0 : 0.0);
}
void main() {
  vec2 cell = uBlobOrigin + floor(gl_FragCoord.xy);
  if (uBlobMaskSource == 1) {
    // The heat at the cell's centre, inside the flower.
    vec2 c = toCapture(uAnchor + (cell + 0.5) * uCellPx);
    bool hot = !isBg(c) && texture(uHeatTex, cap(c)).r > uBlobThreshold;
    fragColor = vec4(hot ? 1.0 : 0.0, 0.0, 0.0, 1.0);
    return;
  }
  float covered = 0.0;
  float sum = 0.0;
  float head = 0.0;
  for (int j = 0; j < 3; j++) {
    for (int i = 0; i < 3; i++) {
      vec2 c = toCapture(uAnchor + (cell + (vec2(float(i), float(j)) + 0.5) / 3.0) * uCellPx);
      if (isBg(c)) continue;
      covered += 1.0;
      if (int(texture(uColor, cap(c)).a * 8.0) <= ${PART.tip}) head += 1.0;
      sum += lightAt(c);
    }
  }
  bool on = covered >= 4.5 && sum / max(covered, 1.0) > uMaskThreshold;
  // Gaps inside the flower: a whole block (all flower) darker than its four side neighbours, and
  // by gapContrast under its neighbourhood's mean, goes off. Gaps never share a side, so the union
  // reads as larger rectangles with rectangular slots between them.
  if (on) {
    vec2 b = floor((cell + 0.5) / uGapBlock);
    vec2 own = blockLight(b);
    if (own.y > 0.5) {
      float n = 0.0;
      float sum2 = 0.0;
      bool darkest = true;
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          if (i == 0 && j == 0) continue;
          vec2 o = blockLight(b + vec2(float(i), float(j)));
          if (o.y < 0.5) continue;
          n += 1.0;
          sum2 += o.x;
          if (o.x <= own.x && (i == 0 || j == 0)) darkest = false;
        }
      }
      if (n > 0.0 && darkest && own.x < sum2 / n - uGapContrast) on = false;
    }
  }
  // g: the cell is mostly flower head (petals, stalks, tips), for the hotspot's path.
  fragColor = vec4(on ? 1.0 : 0.0, head >= 4.5 ? 1.0 : 0.0, 0.0, 1.0);
}
`;
/**
 * BLOBS' faces: one texel per CSS px over the effect's quad. On where the flower's surface turns to
 * the camera and is lit; off on side faces, in shadow and along depth breaks between cubes, so the
 * cube faces come out as separate rectangles.
 */
const FACE_MASK_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform vec4 uCapRect;
uniform vec4 uFaceRect;
uniform float uShadowStrength;
uniform float uMaskThreshold;
uniform float uFaceFacing;
uniform float uFaceEdge;
uniform float uFaceGapPx;
vec2 toCapture(vec2 px) { return (px - uCapRect.xy) / uCapRect.zw; }
float linDepthF(vec2 c) {
  float z = rawDepth(c) * 2.0 - 1.0;
  return 2.0 * uCamNear * uCamFar / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
}
void main() {
  vec2 px = uFaceRect.xy + gl_FragCoord.xy;
  vec2 c = toCapture(px);
  bool on = false;
  if (!isBg(c)) {
    vec3 N = normalize(texture(uNormal, cap(c)).xyz * 2.0 - 1.0);
    float light = mix(1.0, max(dot(N, uLightDir), 0.0), uShadowStrength) * mix(1.0, 0.7, depth01(c));
    on = N.z > uFaceFacing && light > uMaskThreshold;
    // A face is flat, so its depth runs straight across it: where it bends (a step to another
    // cube, or round onto a side face) within faceGapPx, it's a gap between the rectangles.
    // Relative to the depth, so it holds at any scale.
    float d0 = linDepthF(c);
    for (int k = 0; k < 2; k++) {
      vec2 o = (k == 0 ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) * uFaceGapPx;
      vec2 ca = toCapture(px + o);
      vec2 cb = toCapture(px - o);
      if (isBg(ca) || isBg(cb)) continue;
      if (abs(linDepthF(ca) + linDepthF(cb) - 2.0 * d0) > uFaceEdge * d0) on = false;
    }
  }
  fragColor = vec4(on ? 1.0 : 0.0, 0.0, 0.0, 1.0);
}
`;
/** A separable Gaussian blur of a texture's red channel. */
const FACE_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uBlurSrc;
uniform vec2 uBlurDir;
uniform float uBlurSigma;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(uBlurSrc, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  int r = int(ceil(uBlurSigma * 2.5));
  float sum = 0.0;
  float wsum = 0.0;
  for (int i = -40; i <= 40; i++) {
    if (i < -r || i > r) continue;
    ivec2 q = clamp(p + ivec2(uBlurDir) * i, ivec2(0), size - 1);
    float w = exp(-0.5 * float(i * i) / max(uBlurSigma * uBlurSigma, 1e-3));
    sum += texelFetch(uBlurSrc, q, 0).r * w;
    wsum += w;
  }
  fragColor = vec4(sum / wsum, 0.0, 0.0, 1.0);
}
`;
// --- TONE's passes, one texel per capture texel (gl_FragCoord = the capture's texel) ------------

/** Linear depth, 0 (near) … 1 (far) across the capture camera's range, premultiplied by coverage: (d·cov, cov, raw depth, part id; -1 off the flower). */
const TONE_DEPTH_FRAG = /* glsl */ `
${PANEL_COMMON}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float d = texelFetch(uDepth, p, 0).r;
  if (d > 0.99999) { fragColor = vec4(0.0, 0.0, 0.0, -1.0); return; }
  float z = d * 2.0 - 1.0;
  float lin = 2.0 * uCamNear * uCamFar / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
  float l01 = (lin - uCamNear) / (uCamFar - uCamNear);
  fragColor = vec4(l01, 1.0, l01, floor(texelFetch(uColor, p, 0).a * 8.0));
}
`;
/**
 * A separable Gaussian. Mode 0: of (d·cov, cov), so the depth is averaged only over the flower and
 * carries on smoothly past its edge; on the flower, only from the same part within uDepthEdge of the
 * centre's depth, so it doesn't smear across a depth jump or from one part onto another. Mode 1 (the tone's smoothing): of the tone, over the flower,
 * weighted down across depth steps, so the silhouette and overlaps stay sharp.
 */
const TONE_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uTBSrc;
uniform vec2 uTBDir;
uniform float uTBSigma;  // texels
uniform int uTBMode;
uniform float uDepthEdge;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(uTBSrc, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c0 = texelFetch(uTBSrc, p, 0);
  if (uTBMode == 1 && c0.g < 0.5) { fragColor = c0; return; }
  bool onFlower = uTBMode == 0 && c0.a >= 0.0;
  float r = ceil(uTBSigma * 2.5);
  float stride = max(1.0, ceil(r / 32.0));
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int i = -32; i <= 32; i++) {
    float o = float(i) * stride;
    if (abs(o) > r) continue;
    ivec2 q = clamp(p + ivec2(uTBDir * o), ivec2(0), size - 1);
    vec4 s = texelFetch(uTBSrc, q, 0);
    float w = exp(-0.5 * o * o / max(uTBSigma * uTBSigma, 1e-3));
    if (uTBMode == 1) {
      float dz = (s.b - c0.b) / 0.015;
      w *= s.g * exp(-dz * dz);
    }
    if (onFlower) w *= step(0.0, s.a) * step(abs(s.a - c0.a), 0.5) * step(abs(s.b - c0.b), uDepthEdge);
    sum += s * w;
    wsum += w;
  }
  if (uTBMode == 1) fragColor = vec4(sum.r / max(wsum, 1e-5), c0.gba);
  else if (onFlower) fragColor = vec4(sum.r / max(sum.g, 1e-5), 1.0, c0.b, c0.a);
  else fragColor = vec4(sum.rg / max(wsum, 1e-5), 0.0, -1.0);
}
`;
/**
 * The tone image: (tone, coverage, raw depth 0–1, 1). Smooth normals from the blurred depth, lit by
 * the key light; × ambient occlusion × the petal gradient × base brightness; + rim; then exposure
 * and contrast. Grain and the map come in the effect pass.
 */
const TONE_PASS_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform sampler2D uToneDepth;  // the blurred (d·cov, cov)
uniform mat4 uCapProjInv;
uniform vec4 uCapRect;         // CSS px
uniform float uToneDpr;        // capture texels per CSS px
uniform vec3 uKeyDir;          // view space
uniform float uKeyStrength;
uniform float uRimStrength;
uniform float uRimPx;
uniform float uAoStrength;
uniform float uAoPx;
uniform float uPxWorld;        // view units per CSS px, per unit of distance
uniform float uPetalGradient;
uniform vec2 uHeadC;           // CSS px
uniform float uHeadR;
uniform float uToneAlbedo;
uniform float uToneExposure;
uniform float uToneContrast;
uniform float uDepthEdge;
uniform vec3 uPartTone;  // stamens, stem, leaves
uniform vec4 uLocal;     // amount, scale (CSS px), centre, gain
uniform float uFaceShading;
uniform float uFacetMix;
uniform vec2 uHighlight;       // strength, size (0 tight … 1 broad)
uniform sampler2D uShadowMap;  // the key light's depth (orthographic), 0–1
uniform mat4 uShadowMat;       // capture view space → the key light's clip space
uniform vec4 uCastShadow;      // on, strength, softness (shadow-map texels), shadow-map size
uniform vec3 uAnchorView;      // the top of the stem (the head's base), view space
uniform vec3 uThroat;          // darken, radius (share of the head's radius), the head's radius (view units)
uniform float uAoLargePx;
uniform vec2 uCentreSoften;  // amount, radius (share of the head's reach)
ivec2 gSize;
float gD0;      // the centre's raw depth and part
float gPart;
/** The part id at q (-1 off the flower). */
float partAt(ivec2 q) {
  q = clamp(q, ivec2(0), gSize - 1);
  return texelFetch(uDepth, q, 0).r > 0.99999 ? -1.0 : floor(texelFetch(uColor, q, 0).a * 8.0);
}
float zRange() { return uCamFar - uCamNear; }
/** Raw linear depth 0–1, or -1 off the flower. */
float rawD(ivec2 q) {
  q = clamp(q, ivec2(0), gSize - 1);
  float d = texelFetch(uDepth, q, 0).r;
  if (d > 0.99999) return -1.0;
  float z = d * 2.0 - 1.0;
  float lin = 2.0 * uCamNear * uCamFar / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
  return (lin - uCamNear) / zRange();
}
/** The blurred depth 0–1, or -1 where nothing of the flower is near. */
float smoothD(ivec2 q) {
  vec2 rg = texelFetch(uToneDepth, clamp(q, ivec2(0), gSize - 1), 0).rg;
  return rg.g > 1e-3 ? rg.r / rg.g : -1.0;
}
/** The view-space point at texel q, depth d (0–1). */
vec3 viewPos(vec2 q, float d) {
  vec2 ndc = (q + 0.5) / vec2(gSize) * 2.0 - 1.0;
  vec4 v = uCapProjInv * vec4(ndc, 1.0, 1.0);
  vec3 ray = v.xyz / v.w;
  ray /= -ray.z;
  return ray * (uCamNear + d * zRange());
}
/** The blurred depth at q, or -1 if q is another part or a depth jump away (off the flower, the blur carries on past the edge). */
float sameD(ivec2 q) {
  float pq = partAt(q);
  if (pq >= 0.0 && (abs(pq - gPart) > 0.5 || abs(rawD(q) - gD0) > uDepthEdge)) return -1.0;
  return smoothD(q);
}
/** The difference along one axis: central, or one-sided where a side is off the flower or steps away. */
vec3 diffAlong(ivec2 p, ivec2 o, vec3 P0) {
  float da = sameD(p + o);
  float db = sameD(p - o);
  vec3 a = da < 0.0 ? P0 : viewPos(vec2(p + o), da);
  vec3 b = db < 0.0 ? P0 : viewPos(vec2(p - o), db);
  vec3 fa = a - P0;
  vec3 fb = P0 - b;
  if (da < 0.0) return fb;
  if (db < 0.0) return fa;
  return abs(fa.z) < abs(fb.z) ? fa : fb;
}
void main() {
  gSize = textureSize(uDepth, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  float d0 = rawD(p);
  if (d0 < 0.0) { fragColor = vec4(0.0, 0.0, 1.0, -1.0); return; }
  gD0 = d0;
  gPart = partAt(p);
  float s0 = smoothD(p);
  if (s0 < 0.0) s0 = d0;
  vec3 P0 = viewPos(vec2(p), s0);

  // 1. Smooth lighting: the normal of the blurred depth.
  vec3 N = normalize(cross(diffAlong(p, ivec2(1, 0), P0), diffAlong(p, ivec2(0, 1), P0)));
  if (N.z < 0.0) N = -N;
  // The cube face's own flat normal, mixed in so each rectangle shades a little on its own.
  vec3 Nf = normalize(texelFetch(uNormal, p, 0).xyz * 2.0 - 1.0);
  vec3 Nmix = normalize(mix(N, Nf, uFaceShading));
  float lit = max(dot(Nmix, uKeyDir), 0.0);
  // Local lighting: against the surface's overall normal (the blurred depth's slope over
  // localScale, same part only), so each petal gets its own spread around localCentre.
  if (uLocal.x > 0.0) {
    int R = max(1, int(uLocal.y * uToneDpr));
    vec3 axes[2];
    for (int k = 0; k < 2; k++) {
      ivec2 o = (k == 0 ? ivec2(1, 0) : ivec2(0, 1)) * R;
      float pa = partAt(p + o), pb = partAt(p - o);
      float da = abs(pa - gPart) < 0.5 ? smoothD(p + o) : -1.0;
      float db = abs(pb - gPart) < 0.5 ? smoothD(p - o) : -1.0;
      vec3 fa = da < 0.0 ? vec3(0.0) : viewPos(vec2(p + o), da) - P0;
      vec3 fb = db < 0.0 ? vec3(0.0) : P0 - viewPos(vec2(p - o), db);
      axes[k] = da < 0.0 ? fb : db < 0.0 ? fa : 0.5 * (fa + fb);
    }
    vec3 Nl = N;
    if (dot(axes[0], axes[0]) > 0.0 && dot(axes[1], axes[1]) > 0.0) {
      Nl = normalize(cross(axes[0], axes[1]));
      if (Nl.z < 0.0) Nl = -Nl;
    }
    float litLocal = clamp(uLocal.z + (lit - max(dot(Nl, uKeyDir), 0.0)) * uLocal.w, 0.0, 1.0);
    lit = mix(lit, litLocal, uLocal.x);
  }
  // Faceted: each voxel face's own light, half-Lambert (tops light, sides mid, undersides dark).
  if (uFacetMix > 0.0) lit = mix(lit, clamp(0.5 + 0.5 * dot(Nf, uKeyDir), 0.0, 1.0), uFacetMix);
  // Near the centre, on petals, the key's shading fades out (the dark at the stamens' base).
  vec2 cssC = uCapRect.xy + vec2(float(p.x) + 0.5, float(gSize.y - p.y) - 0.5) / uToneDpr;
  float nearC = gPart < 0.5 ? uCentreSoften.x * (1.0 - smoothstep(0.3 * uCentreSoften.y, uCentreSoften.y, distance(cssC, uHeadC) / max(uHeadR / 0.75, 1.0))) : 0.0;
  float key = mix(1.0, lit, uKeyStrength * (1.0 - nearC));

  // Cast shadows: this point (nudged off its face) in the key light's shadow map, PCF 5×5.
  vec3 Praw = viewPos(vec2(p), d0);
  if (uCastShadow.x > 0.5) {
    float pxW = uPxWorld * (uCamNear + d0 * zRange()) / uToneDpr;  // one texel, view units
    vec4 lp = uShadowMat * vec4(Praw + Nf * pxW * 2.0, 1.0);
    vec3 sp = lp.xyz / lp.w * 0.5 + 0.5;
    if (all(greaterThan(sp.xy, vec2(0.0))) && all(lessThan(sp.xy, vec2(1.0)))) {
      float texel = uCastShadow.z / uCastShadow.w;
      float litN = 0.0;
      for (int y = -2; y <= 2; y++)
        for (int x = -2; x <= 2; x++) {
          float sd = texture(uShadowMap, sp.xy + vec2(float(x), float(y)) * 0.5 * texel).r;
          litN += sp.z - 0.0015 <= sd ? 1.0 : 0.0;
        }
      key *= 1.0 - uCastShadow.y * (1.0 - litN / 25.0);
    }
  }
  // 3. Ambient occlusion: samples in a disc that stand in front of the local (smoothed) surface.
  // The plane through the blurred depth is the baseline, so slopes don't occlude themselves.
  float lin0 = uCamNear + d0 * zRange();
  float rWorld = uAoPx * uPxWorld * lin0 / zRange();   // the radius, as depth 0–1
  vec2 grad = vec2(sameD(p + ivec2(1, 0)) - sameD(p - ivec2(1, 0)), sameD(p + ivec2(0, 1)) - sameD(p - ivec2(0, 1))) * 0.5;
  if (sameD(p + ivec2(1, 0)) < 0.0 || sameD(p - ivec2(1, 0)) < 0.0 || sameD(p + ivec2(0, 1)) < 0.0 || sameD(p - ivec2(0, 1)) < 0.0) grad = vec2(0.0);
  float occ = 0.0;
  float rot = hash12(vec2(p)) * 6.2831853;
  const int AO_N = 16;
  for (int i = 0; i < AO_N; i++) {
    float f = (float(i) + 0.5) / float(AO_N);
    float a = rot + float(i) * 2.3999632;
    vec2 off = vec2(cos(a), sin(a)) * sqrt(f) * uAoPx * uToneDpr;
    float ds = rawD(p + ivec2(off));
    // Only from the same surface: not across parts or depth jumps.
    if (ds < 0.0 || abs(partAt(p + ivec2(off)) - gPart) > 0.5 || abs(ds - d0) > uDepthEdge) continue;
    float diff = (s0 + dot(grad, off)) - ds;
    occ += smoothstep(0.0, rWorld, diff) * (1.0 - smoothstep(rWorld * 2.0, rWorld * 6.0, diff));
  }
  float ao = 1.0 - uAoStrength * clamp(occ / float(AO_N) * 2.0, 0.0, 1.0);
  // Wide-range AO, for deep areas (the throat): any part in front, within aoLargeRadius.
  if (uAoLargePx > 0.0) {
    float rL = uAoLargePx * uPxWorld * lin0 / zRange();
    float occL = 0.0;
    const int AOL_N = 16;
    for (int i = 0; i < AOL_N; i++) {
      float f = (float(i) + 0.5) / float(AOL_N);
      float a = rot * 1.7 + float(i) * 2.3999632;
      float ds = rawD(p + ivec2(vec2(cos(a), sin(a)) * sqrt(f) * uAoLargePx * uToneDpr));
      if (ds < 0.0) continue;
      float diff = d0 - ds;
      occL += smoothstep(0.0, rL * 0.5, diff) * (1.0 - smoothstep(rL * 1.5, rL * 3.0, diff));
    }
    ao *= 1.0 - uAoStrength * clamp(occL / float(AOL_N) * 2.0, 0.0, 1.0);
  }

  // 2. Rim: the share of a ring rimWidth out that's off the flower or well behind it.
  float rim = 0.0;
  if (uRimPx > 0.0) {
    float out_ = 0.0;
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5235988;
      float ds = rawD(p + ivec2(vec2(cos(a), sin(a)) * uRimPx * uToneDpr));
      if (ds < 0.0 || ds > d0 + 0.04) out_ += 1.0;
    }
    rim = clamp(out_ / 12.0 * 2.0, 0.0, 1.0);
  }

  // 4. Petal gradient: by distance from the head's centre, petals only.
  vec2 css = uCapRect.xy + vec2(float(p.x) + 0.5, float(gSize.y - p.y) - 0.5) / uToneDpr;
  float part = gPart;
  float g = 1.0;
  if (part < 0.5) g = mix(1.0, mix(0.3, 1.0, smoothstep(0.1, 1.0, distance(css, uHeadC) / max(uHeadR, 1.0))), uPetalGradient);

  // 5. Base brightness.
  float alb = mix(1.0, texelFetch(uNormal, p, 0).a, uToneAlbedo);

  // Throat: darker toward the head's base, where it meets the stem (in 3D).
  float throat = uThroat.x * (1.0 - smoothstep(0.0, max(uThroat.y * uThroat.z, 1e-3), distance(Praw, uAnchorView)));
  // Soft highlight: broad, matte, per face (the face-mixed normal).
  float hl = 0.0;
  if (uHighlight.x > 0.0) {
    vec3 H = normalize(uKeyDir + normalize(-Praw));
    float e = mix(40.0, 3.0, clamp(uHighlight.y, 0.0, 1.0));
    hl = uHighlight.x * smoothstep(0.0, 1.0, pow(max(dot(Nmix, H), 0.0), e));
  }
  float t = (key * ao * g * alb * uToneExposure + hl) * (1.0 - throat) + uRimStrength * rim;
  // The stamens and the stem, darker.
  if (part > 0.5 && part < 2.5) t *= uPartTone.x;
  else if (part > 2.5 && part < 3.5) t *= uPartTone.y;
  else if (part > 3.5) t *= uPartTone.z;
  t = (t - 0.5) * uToneContrast + 0.5;
  fragColor = vec4(clamp(t, 0.0, 1.0), 1.0, d0, part);
}
`;
// --- TONE's heat and swell --------------------------------------------------------------------

/** The heat field's resolution (texels a side), over the capture's rect. */
const HEAT_RES = 256;
/**
 * The heat, one step: last frame's (re-placed if the bounds moved), spread a little to its
 * neighbours, faded, plus a soft spot at the cursor; nothing outside the flower.
 */
const HEAT_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform vec4 uCapRect;
uniform sampler2D uHeatPrev;
uniform vec4 uHeatPrevRect;   // last frame's rect (CSS px)
uniform vec4 uHeatSpot;       // cursor (CSS px), radius (CSS px), amount to add this frame
uniform float uHeatFade;      // this frame's fade multiplier
uniform float uHeatSpread;    // this frame's share taken from the neighbours
uniform vec4 uSwirl;          // ambient swirl: amount (0 off), scale, speed, twist
vec2 toCapture(vec2 px) { return (px - uCapRect.xy) / uCapRect.zw; }
// The ambient heat (g): soft warm bands swirling slowly round the flower's middle, turning faster
// near it; analytic in time, so it never builds up. Only warms (the swell stays the cursor's).
float swirlHeat(vec2 px) {
  vec2 p = (px - (uCapRect.xy + 0.5 * uCapRect.zw)) / max(uCapRect.z, uCapRect.w);
  float r = length(p);
  float a = uTime * uSwirl.z + uSwirl.w * (0.6 - r);
  vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p * uSwirl.y;
  q += 0.45 * vec2(noise3(vec3(q, uTime * 0.11 + uSeed)), noise3(vec3(q + 5.2, uTime * 0.11 + uSeed)));
  float n = 0.5 + 0.5 * noise3(vec3(q * 1.3, uTime * 0.07 + uSeed + 3.0));
  return uSwirl.x * smoothstep(0.35, 0.8, n);
}
void main() {
  vec2 uv = gl_FragCoord.xy / ${HEAT_RES}.0;
  vec2 px = uCapRect.xy + vec2(uv.x, 1.0 - uv.y) * uCapRect.zw;
  vec2 pu = (px - uHeatPrevRect.xy) / uHeatPrevRect.zw;
  float h = 0.0;
  if (all(greaterThanEqual(pu, vec2(0.0))) && all(lessThanEqual(pu, vec2(1.0)))) {
    vec2 tu = cap(pu);
    float e = 1.0 / ${HEAT_RES}.0;
    float c = texture(uHeatPrev, tu).r;
    float nb = 0.25 * (texture(uHeatPrev, tu + vec2(e, 0.0)).r + texture(uHeatPrev, tu - vec2(e, 0.0)).r + texture(uHeatPrev, tu + vec2(0.0, e)).r + texture(uHeatPrev, tu - vec2(0.0, e)).r);
    h = mix(c, nb, uHeatSpread);
  }
  h *= uHeatFade;
  float d = distance(px, uHeatSpot.xy);
  float r = max(uHeatSpot.z, 1.0) * 0.5;
  h += uHeatSpot.w * exp(-0.5 * d * d / (r * r));
  float sw = uSwirl.x > 0.0 ? swirlHeat(px) : 0.0;
  if (isBg(toCapture(px))) { h = 0.0; sw = 0.0; }
  fragColor = vec4(clamp(h, 0.0, 1.0), clamp(sw, 0.0, 1.0), 0.0, 1.0);
}
`;
/**
 * The swell's height (0–1) over the capture's rect: BLOBS' melt field over the heat-driven cell mask
 * (melt hotspot at the cursor), softened, and faded with the heat so it goes back to nothing; or,
 * for comparison, round (the heat itself).
 */
const SWELL_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform vec4 uCapRect;
uniform vec2 uAnchor;
uniform float uCellPx;
uniform sampler2D uHeatTex;
uniform vec2 uSwellSize;      // this target, texels
uniform float uBlobThreshold;
uniform int uSwellRound;
${BLOB_FIELD_GLSL}
void main() {
  vec2 uv = gl_FragCoord.xy / uSwellSize;
  vec2 px = uCapRect.xy + vec2(uv.x, 1.0 - uv.y) * uCapRect.zw;
  float heat = texture(uHeatTex, cap((px - uCapRect.xy) / uCapRect.zw)).r;
  float H;
  if (uSwellRound == 1) H = smoothstep(0.0, 1.0, clamp(heat / max(2.0 * uBlobThreshold, 1e-3), 0.0, 1.0));
  else {
    float h = uHot.z * smoothstep(uHotRadius, 0.0, distance(px, uHot.xy));
    float d = blobMeltField(px, (px - uAnchor) / uCellPx, h);
    H = (1.0 - smoothstep(-1.0, 0.35, d)) * clamp(heat / max(2.0 * uBlobThreshold, 1e-3), 0.0, 1.0);
  }
  fragColor = vec4(H, 0.0, 0.0, 1.0);
}
`;

/**
 * TONE's blob cells, one texel a cell: each cell's progress (g, 0–1) steps toward on while the heat
 * at its centre is above the threshold (inside the flower), and back otherwise, at uGrowRate a
 * frame; its size (b) is that progress in uGrowSteps steps; r: at full size (BLOBS' on).
 */
const BLOB_STATE_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform vec4 uCapRect;
uniform vec2 uAnchor;
uniform float uCellPx;
uniform vec2 uBlobOrigin;
uniform sampler2D uHeatTex;
uniform float uBlobThreshold;
uniform sampler2D uCellPrev;
uniform vec2 uCellPrevOrigin;
uniform float uGrowRate;
uniform float uGrowSteps;
vec2 toCapture(vec2 px) { return (px - uCapRect.xy) / uCapRect.zw; }
void main() {
  vec2 cell = uBlobOrigin + floor(gl_FragCoord.xy);
  vec2 c = toCapture(uAnchor + (cell + 0.5) * uCellPx);
  bool hot = !isBg(c) && texture(uHeatTex, cap(c)).r > uBlobThreshold;
  vec2 pt = cell - uCellPrevOrigin;
  vec2 ps = vec2(textureSize(uCellPrev, 0));
  float prog = 0.0;
  if (all(greaterThanEqual(pt, vec2(0.0))) && all(lessThan(pt, ps))) prog = texelFetch(uCellPrev, ivec2(pt), 0).g;
  prog = clamp(prog + (hot ? uGrowRate : -uGrowRate), 0.0, 1.0);
  float size = prog <= 0.0 ? 0.0 : ceil(prog * uGrowSteps - 1e-3) / uGrowSteps;
  fragColor = vec4(size >= 0.999 ? 1.0 : 0.0, prog, size, 1.0);
}
`;

/** BLOBS' mask: at most this many cells a side. */
const MAX_BLOB_CELLS = 256;
/** Cells of margin round the flower's bounds for BLOBS (swelling and drips reach past it). */
const BLOB_MARGIN = 4;

/** Pixels of padding round the projected bounds, so edge cells find their centres inside the capture. */
const PAD = 4;
const MAX_SIZE = 4096;
/** The range readback: at most this many cells a side (sampled more sparsely past it), every few frames. */
const STATS_MAX = 128;
const STATS_EVERY = 3;
/** How far the smoothed range moves toward each new reading (0–1). */
const RANGE_EASE = 0.25;

/** Which part a mesh is, for the capture's part ID. */
function partOf(mesh: THREE.Object3D): number {
  if (isPetal(mesh)) return PART.petal;
  if (isAnther(mesh)) return PART.tip;
  if (isHeadPart(mesh)) return PART.stalk; // the rest of the head: the stamen stalks
  if (isStemPart(mesh)) return PART.stem;
  if (isStemOrLeaf(mesh)) return PART.leaf;
  return PART.petal;
}

/** A material's base colour (lit share + emissive share, as lily.ts splits each hex), linear. */
const baseColour = (m: THREE.Material, into: THREE.Color) => {
  const s = m as THREE.MeshStandardMaterial;
  return into.copy(s.color).add(s.emissive ?? new THREE.Color(0));
};

export class HeadPixels {
  params: HeadPixelsParams = { ...HEAD_PIXELS_DEFAULTS };

  private readonly target: THREE.WebGLRenderTarget;
  private readonly statsTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private statsPixels = new Uint8Array(4);
  private frame = 0;
  /** The smoothed shade range (null until the first reading). */
  private range: { lo: number; hi: number } | null = null;
  private readonly capCam = new THREE.PerspectiveCamera();
  private readonly captureMats = new Map<THREE.Material, THREE.RawShaderMaterial>();
  /** Draws nothing, but still casts shadows (shadow maps don't use the mesh's colour or depth writes). */
  private readonly hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  private readonly overlay = new THREE.Scene();
  private readonly overlayCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial>;
  /** One material per effect (a #define each), all on the same uniforms. */
  private readonly effectMaterials = new Map<EffectKind, THREE.RawShaderMaterial>();
  private effectMaterial: THREE.RawShaderMaterial;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly perm = new THREE.DataTexture(NOISE_PERM, 256, 1, THREE.RedFormat, THREE.UnsignedByteType);
  private readonly clock = performance.now();
  private readonly statsMaterial: THREE.RawShaderMaterial;
  private readonly blobTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
  private readonly blobMaskMaterial: THREE.RawShaderMaterial;
  /** BLOBS' faces: the mask, a blur scratch, and the light and heavy blurs. */
  private readonly faceTargets = [0, 1, 2, 3].map(
    () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        generateMipmaps: false,
      }),
  );
  private readonly faceMaskMaterial: THREE.RawShaderMaterial;
  private readonly faceBlurMaterial: THREE.RawShaderMaterial;
  /** TONE: depth (float: prepared, then blurred back into it) and the tone image (half: built, then smoothed back into it), with a scratch each. */
  private readonly toneDepthTargets = [0, 1].map(
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }),
  );
  private readonly toneTargets = [0, 1].map(
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }),
  );
  private readonly toneDepthMaterial: THREE.RawShaderMaterial;
  private readonly toneBlurMaterial: THREE.RawShaderMaterial;
  private readonly tonePassMaterial: THREE.RawShaderMaterial;
  private readonly headBox = new THREE.Box3();
  /** TONE's heat: ping-pong fields over the capture's rect, the swell's height and its blur scratch, the swell's cell mask. */
  private readonly heatTargets = [0, 1].map(
    () => new THREE.WebGLRenderTarget(HEAT_RES, HEAT_RES, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }),
  );
  private readonly swellTargets = [0, 1].map(
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }),
  );
  private readonly swellCells = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private readonly heatMaterial: THREE.RawShaderMaterial;
  /** TONE's blob cells: ping-pong state (progress, stepped size), one texel a cell, and last frame's cell origin. */
  private readonly blobStateTargets = [0, 1].map(
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }),
  );
  private readonly blobStateMaterial: THREE.RawShaderMaterial;
  private blobStateIndex = 0;
  private blobStateOrigin: THREE.Vector2 | null = null;
  private blobStateCell = 0;
  private readonly swellMaterial: THREE.RawShaderMaterial;
  private heatIndex = 0;
  private heatRect: THREE.Vector4 | null = null;
  private heatClock = 0;
  /** The cursor (CSS px, over the canvas) and whether it's over it (a finger: while touching); smoothed. */
  private readonly pointer = { x: 0, y: 0, active: false };
  private readonly pointerSmooth = new THREE.Vector2();
  private pointerFresh = true;
  private hotAmount = 0;
  /** TONE's cast shadows: the key light's orthographic camera, its depth map, and a depth-only material. */
  private readonly shadowCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private readonly shadowTarget = (() => {
    const t = new THREE.WebGLRenderTarget(2048, 2048, { depthBuffer: true });
    t.depthTexture = new THREE.DepthTexture(2048, 2048, THREE.UnsignedIntType);
    t.depthTexture.minFilter = t.depthTexture.magFilter = THREE.NearestFilter;
    return t;
  })();
  private readonly shadowDepthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  /** The flower head's box on screen (CSS px), read back from the mask every few frames: the melt travels through it. */
  private blobHead: { x: number; y: number; w: number; h: number } | null = null;
  private blobReadFrame = 0;
  private blobPixels = new Uint8Array(4);
  private readonly members: { mesh: THREE.Mesh; part: number }[] = [];
  private readonly saved: (THREE.Material | THREE.Material[])[] = [];
  private readonly anchor = new THREE.Vector3();
  /** The stem's meshes, and the top of the stem now (the head's base; it rises as the stem grows). */
  private readonly stemMeshes: THREE.Object3D[] = [];
  private readonly stemTop = new THREE.Vector3();
  private readonly stemBox = new THREE.Box3();
  private readonly box = new THREE.Box3();
  private readonly v = new THREE.Vector3();
  private readonly light = new THREE.Vector3();
  private readonly colour = new THREE.Color();
  private memberTarget: EffectTarget | null = null;
  /** prefers-reduced-motion: DOTS pops stay off. */
  private reducedMotion = false;
  private readonly motionQuery = typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)");
  private readonly onMotion = () => (this.reducedMotion = !!this.motionQuery?.matches);

  constructor(private readonly root: THREE.Object3D) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.UnsignedByteType, depthBuffer: true });
    for (const t of this.target.textures) {
      t.generateMipmaps = false;
      t.minFilter = THREE.NearestFilter;
      t.magFilter = THREE.NearestFilter;
    }
    this.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.target.depthTexture.minFilter = THREE.NearestFilter;
    this.target.depthTexture.magFilter = THREE.NearestFilter;
    this.capCam.layers.set(EFFECT_LAYER);
    this.onMotion();
    this.motionQuery?.addEventListener("change", this.onMotion);

    // The grid's anchor: the base of the stem, which stays put as the flower opens and the stem
    // grows (components/lily/flowerConfig.ts), so the cells don't swim.
    const stem = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && isStemPart(mesh) && !isHeadPart(mesh)) {
        stem.expandByObject(mesh);
        this.stemMeshes.push(mesh);
      }
    });
    if (!stem.isEmpty()) this.anchor.set((stem.min.x + stem.max.x) / 2, stem.min.y, (stem.min.z + stem.max.z) / 2);

    this.perm.minFilter = this.perm.magFilter = THREE.NearestFilter;
    this.perm.needsUpdate = true;

    // One set of uniforms for every effect and the range readback.
    const uniforms = {
      uPerm: { value: this.perm },
      uTime: { value: 0 },
      uSeed: { value: 0 },
      uDitherPx: { value: 3 },
      uThresholdDrift: { value: 0 },
      uDitherCurve: { value: new THREE.Vector3(0.3, 0.8, 1.2) },
      uTiles: { value: new Array<number>(6).fill(0) },
      uPartPatterns: { value: 0 },
      uPartTiles: { value: [...PART_FAMILIES.petal, ...PART_FAMILIES.stem, ...PART_FAMILIES.leaf] },
      uDitherGround: { value: 0 },
      uGreenGround: { value: 1 },
      uPatternSteps: { value: 4 },
      uSolidStamens: { value: 0 },
      uPaletteOn: { value: 0 },
      uPaletteLevels: { value: 3 },
      uPalettePx: { value: 1 },
      uBayer: { value: 0 },
      uDitherAlbedoFloor: { value: 0 },
      uDepthDarkenD: { value: 0 },
      uMotifs: { value: 0 },
      uStemShade: { value: 1 },
      uStemNoise: { value: 0 },
      uStemOnly: { value: 1 },
      uTipPop: { value: 0 },
      uMotifPx: { value: 2 },
      uHatch: { value: 0 },
      uBlobCells: { value: null as THREE.Texture | null },
      uBlobOrigin: { value: new THREE.Vector2() },
      uBlobSize: { value: new THREE.Vector2(1, 1) },
      uHot: { value: new THREE.Vector3() },
      uHotRadius: { value: 100 },
      uCorner: { value: 0.14 },
      uKRest: { value: 0.08 },
      uKMelt: { value: 0.9 },
      uDilateMax: { value: 0.45 },
      uWobble: { value: 0.25 },
      uWobbleFreq: { value: 1.6 },
      uDripAmp: { value: 0.6 },
      uDripFreq: { value: 3 },
      uDripSpeed: { value: 0.4 },
      uMeltPreview: { value: 0 },
      uFlowerW: { value: 300 },
      uShowCells: { value: 0 },
      uShowHotspot: { value: 0 },
      uShowField: { value: 0 },
      uMaskThreshold: { value: 0.35 },
      uGapBlock: { value: new THREE.Vector2(2, 3) },
      uGapContrast: { value: 1 },
      uGapNoise: { value: 0 },
      uSeam: { value: 0 },
      uFaces: { value: 0 },
      uFaceSmall: { value: null as THREE.Texture | null },
      uFaceLarge: { value: null as THREE.Texture | null },
      uFaceRect: { value: new THREE.Vector4() },
      uFaceFacing: { value: 0.5 },
      uFaceEdge: { value: 0.004 },
      uFaceGapPx: { value: 1.5 },
      uBlurDir: { value: new THREE.Vector2() },
      uBlurSigma: { value: 2 },
      uBlurSrc: { value: null as THREE.Texture | null },
      uToneTex: { value: null as THREE.Texture | null },
      uToneLevels: { value: new THREE.Vector3(0, 1, 1) },
      uDepthEdge: { value: 0.02 },
      uPartTone: { value: new THREE.Vector3(1, 1, 1) },
      uLocal: { value: new THREE.Vector4() },
      uFaceShading: { value: 0 },
      uCentreSoften: { value: new THREE.Vector2(0, 0.5) },
      uFacetMix: { value: 0 },
      uHeatOn: { value: 0 },
      uHeatDebug: { value: 0 },
      uHeatTex: { value: null as THREE.Texture | null },
      uSwellTex: { value: null as THREE.Texture | null },
      uHeatLook: { value: new THREE.Vector3() },
      uHeatPrev: { value: null as THREE.Texture | null },
      uHeatPrevRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uHeatSpot: { value: new THREE.Vector4() },
      uHeatFade: { value: 1 },
      uHeatSpread: { value: 0 },
      uSwellSize: { value: new THREE.Vector2(1, 1) },
      uSwellRound: { value: 0 },
      uBlobMaskSource: { value: 0 },
      uBlobScaled: { value: 0 },
      uShapeSwell: { value: 0 },
      uShapeMelt: { value: new THREE.Vector4() },
      uShapeSag: { value: 0 },
      uShapeSeam: { value: 0 },
      uSwirl: { value: new THREE.Vector4() },
      uCellPrev: { value: null as THREE.Texture | null },
      uCellPrevOrigin: { value: new THREE.Vector2() },
      uGrowRate: { value: 1 },
      uGrowSteps: { value: 3 },
      uBlobsOn: { value: 0 },
      uBlobLook: { value: new THREE.Vector2() },
      uBlobThreshold: { value: 0.2 },
      uHighlight: { value: new THREE.Vector2(0, 0.5) },
      uShadowMap: { value: null as THREE.Texture | null },
      uShadowMat: { value: new THREE.Matrix4() },
      uCastShadow: { value: new THREE.Vector4(0, 0, 1, 2048) },
      uAnchorView: { value: new THREE.Vector3() },
      uThroat: { value: new THREE.Vector3(0, 0.5, 1) },
      uAoLargePx: { value: 0 },
      uPetalShadow: { value: new THREE.Vector4(0, 0, 0, 0) },
      uDarkTint: { value: 0 },
      uStamenStopCount: { value: 2 },
      uStamenStopPos: { value: new Array<number>(TONE_MAX_STOPS).fill(1) },
      uStamenStopCol: { value: Array.from({ length: TONE_MAX_STOPS }, () => new THREE.Vector3()) },
      uStamenTint: { value: 0 },
      uCleanOn: { value: 0 },
      uOverGround: { value: 0.45 },
      uCleanCount: { value: [2, 2, 2, 2] },
      uCleanPos: { value: new Array<number>(TONE_MAX_STOPS * 4).fill(1) },
      uCleanCol: { value: Array.from({ length: TONE_MAX_STOPS * 4 }, () => new THREE.Vector3()) },
      uDarkStopCount: { value: 2 },
      uDarkStopPos: { value: new Array<number>(TONE_MAX_STOPS).fill(1) },
      uDarkStopCol: { value: Array.from({ length: TONE_MAX_STOPS }, () => new THREE.Vector3()) },
      uToneGrey: { value: 1 },
      uGrainAmount: { value: 0 },
      uGrainSize: { value: 1 },
      uGrainTime: { value: 0 },
      uStopCount: { value: 2 },
      uStopPos: { value: new Array<number>(TONE_MAX_STOPS).fill(1) },
      uStopCol: { value: Array.from({ length: TONE_MAX_STOPS }, () => new THREE.Vector3()) },
      uTBSrc: { value: null as THREE.Texture | null },
      uTBDir: { value: new THREE.Vector2() },
      uTBSigma: { value: 1 },
      uTBMode: { value: 0 },
      uToneDepth: { value: null as THREE.Texture | null },
      uCapProjInv: { value: new THREE.Matrix4() },
      uToneDpr: { value: 1 },
      uKeyDir: { value: new THREE.Vector3(0, 0, 1) },
      uKeyStrength: { value: 0.8 },
      uRimStrength: { value: 0 },
      uRimPx: { value: 0 },
      uAoStrength: { value: 0 },
      uAoPx: { value: 10 },
      uPxWorld: { value: 0.001 },
      uPetalGradient: { value: 0 },
      uHeadC: { value: new THREE.Vector2() },
      uHeadR: { value: 100 },
      uToneAlbedo: { value: 0 },
      uToneExposure: { value: 1 },
      uToneContrast: { value: 1 },
      uPartGlyphScale: { value: 0.7 },
      uPartGlyphLevels: { value: 4 },
      uPartToneLift: { value: 0 },
      uDotsSolidStamens: { value: 1 },
      uPopRate: { value: 0 },
      uPopOvershoot: { value: 1 },
      uPopHoldTicks: { value: 3 },
      uTickHz: { value: 12 },
      uDotsCurve: { value: new THREE.Vector3(0.15, 1.05, 1) },
      uDotsJitter: { value: 0 },
      uDotsGreen: { value: 0.7 },
      uColor: { value: this.target.textures[0] },
      uNormal: { value: this.target.textures[1] },
      uDepth: { value: this.target.depthTexture },
      uRect: { value: new THREE.Vector4() },
      uCapRect: { value: new THREE.Vector4() },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uAnchor: { value: new THREE.Vector2() },
      uCellPx: { value: 12 },
      uView: { value: 0 },
      uZ: { value: 0 },
      uTilt: { value: new THREE.Vector4(0, 0, 0.5, 0.5) },
      uPersp: { value: 0 },
      uLightDir: { value: new THREE.Vector3(0, 0, 1) },
      uAmbient: { value: 0 }, // unused (PANEL_COMMON declares it)
      uShadowStrength: { value: 0.6 },
      uLevelsStrength: { value: 0 },
      uSteps: { value: [...HEAD_PIXELS_DEFAULTS.steps] },
      uColourMode: { value: 0 },
      uRampShadow: { value: Array.from({ length: 4 }, () => new THREE.Vector3()) },
      uRampHighlight: { value: Array.from({ length: 4 }, () => new THREE.Vector3()) },
      uPetalBase: { value: new THREE.Vector3(...hexToRgb(COLORS.petal)) },
      uGreenBase: { value: new THREE.Vector3(...hexToRgb(COLORS.stem)) },
      uAlbedoWeight: { value: 0.3 },
      uAlbedoFloor: { value: 0.5 },
      uStalkBand: { value: new THREE.Vector2() },
      uTipBand: { value: new THREE.Vector2() },
      uTipGrow: { value: 1 },
      uTipHalo: { value: 0 },
      uStalkDepth: { value: new THREE.Vector2(0, 1) },
      uStalkDepthShade: { value: 0.5 },
      uStamenHalo: { value: 0.35 },
      uRange: { value: new THREE.Vector2(0, 1) },
      uExposure: { value: 1 },
      uContrast: { value: 1 },
      uRolloff: { value: 0.5 },
      uEdgeThreshold: { value: 12 },
      uEdgeAmount: { value: -0.25 },
      uStatsOrigin: { value: new THREE.Vector2() },
      uStatsStride: { value: 1 },
      uStatsGrid: { value: new THREE.Vector2(1, 1) },
      uDepthDarken: { value: 0 },
      uNear: { value: 0 },
      uFar: { value: 1 },
      uLevels: { value: 6 }, // unused (PANEL_COMMON declares it)
      uCamNear: { value: 1 },
      uCamFar: { value: 2 },
    };
    this.uniforms = uniforms;
    const material = this.effectFor("pixels");
    this.statsMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PANEL_VERT,
      fragmentShader: EFFECT_FRAG,
      defines: { STATS: "" },
      depthTest: false,
      depthWrite: false,
      uniforms,
    });
    uniforms.uBlobCells.value = this.blobTarget.texture;
    this.blobMaskMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PANEL_VERT,
      fragmentShader: BLOB_MASK_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms,
    });
    const pass = (fragmentShader: string) =>
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PANEL_VERT, fragmentShader, depthTest: false, depthWrite: false, uniforms });
    this.faceMaskMaterial = pass(FACE_MASK_FRAG);
    this.faceBlurMaterial = pass(FACE_BLUR_FRAG);
    this.toneDepthMaterial = pass(TONE_DEPTH_FRAG);
    this.toneBlurMaterial = pass(TONE_BLUR_FRAG);
    this.tonePassMaterial = pass(TONE_PASS_FRAG);
    this.heatMaterial = pass(HEAT_FRAG);
    this.blobStateMaterial = pass(BLOB_STATE_FRAG);
    this.swellMaterial = pass(SWELL_FRAG);
    this.effectMaterial = material;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.quad.frustumCulled = false;
    this.overlay.add(this.quad);
  }

  /** The effect's material, compiled on first use. */
  private effectFor(kind: EffectKind) {
    let m = this.effectMaterials.get(kind);
    if (!m) {
      m = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PANEL_VERT,
        fragmentShader: EFFECT_FRAG,
        defines: {
          ...(baseKind(kind) === "pixels" ? {} : { [`EFFECT_${isBlobKind(kind) ? "BLOBS" : baseKind(kind).toUpperCase()}`]: "" }),
          ...(isToneOver(kind) ? { TONE_OVER: "" } : {}),
        },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: this.uniforms,
      });
      this.effectMaterials.set(kind, m);
    }
    return m;
  }

  /** The cursor over the canvas (CSS px from its top left), and whether it's there (a finger: while touching). */
  setPointer(x: number, y: number, active: boolean) {
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.active = active;
  }

  setParams(params: Partial<HeadPixelsParams>) {
    this.params = { ...this.params, ...params };
  }

  /** Puts the effect's meshes (and only them) on EFFECT_LAYER. */
  private syncMembers() {
    if (this.memberTarget === this.params.target) return;
    this.memberTarget = this.params.target;
    this.members.length = 0;
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Markers are hidden placeholders (castShadow false, visible false); never members.
      const isMember = mesh.visible && mesh.castShadow && (this.params.target === "all" || isHeadPart(mesh));
      if (!isMember) {
        mesh.layers.disable(EFFECT_LAYER);
        return;
      }
      mesh.layers.enable(EFFECT_LAYER);
      this.members.push({ mesh, part: partOf(mesh) });
    });
  }

  private captureMaterial(source: THREE.Material, part: number) {
    let m = this.captureMats.get(source);
    if (!m) {
      m = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: CAPTURE_VERT,
        fragmentShader: CAPTURE_FRAG,
        uniforms: {
          uAlbedo: { value: new THREE.Color() },
          uPart: { value: part },
        },
      });
      this.captureMats.set(source, m);
    }
    // Read every frame: the bloom rig tints the petals.
    baseColour(source, m.uniforms.uAlbedo.value);
    m.uniforms.uPart.value = part;
    return m;
  }

  /** The stalks' nearest and farthest distance from `cam` (along its view), into `out`. */
  private stalkDepth(cam: THREE.Camera, out: THREE.Vector2) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const { mesh, part } of this.members) {
      if (part !== PART.stalk) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const { min, max } = mesh.geometry.boundingBox!;
      for (let i = 0; i < 8; i++) {
        this.v.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
        const d = -this.v.applyMatrix4(mesh.matrixWorld).applyMatrix4(cam.matrixWorldInverse).z;
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
    }
    if (Number.isFinite(lo)) out.set(lo, hi);
  }

  /** The members' bounds on screen through `cam`, CSS px (null if off screen). */
  private screenBounds(cam: THREE.Camera, size: { width: number; height: number }) {
    this.box.makeEmpty();
    for (const { mesh } of this.members) {
      let shown = true;
      for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (!p.visible) shown = false;
      if (shown) this.box.expandByObject(mesh);
    }
    if (this.box.isEmpty()) return null;
    const { min, max } = this.box;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      this.v.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(cam);
      const px = ((this.v.x + 1) / 2) * size.width;
      const py = ((1 - this.v.y) / 2) * size.height;
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
    x0 = Math.max(0, Math.floor(x0 - PAD));
    y0 = Math.max(0, Math.floor(y0 - PAD));
    x1 = Math.min(size.width, Math.ceil(x1 + PAD));
    y1 = Math.min(size.height, Math.ceil(y1 + PAD));
    if (x1 - x0 < 2 || y1 - y0 < 2) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /**
   * The darkest and brightest raw shade among the visible cells: every cell's shade into a small
   * target (one texel a cell, sparser past STATS_MAX), read back. Eased toward each reading.
   */
  private updateRange(renderer: THREE.WebGLRenderer, rect: { x: number; y: number; w: number; h: number }, ax: number, ay: number, cell: number) {
    const c0 = Math.floor((rect.x - ax) / cell);
    const r0 = Math.floor((rect.y - ay) / cell);
    const cols = Math.floor((rect.x + rect.w - ax) / cell) - c0 + 1;
    const rows = Math.floor((rect.y + rect.h - ay) / cell) - r0 + 1;
    const stride = Math.max(1, Math.ceil(Math.max(cols, rows) / STATS_MAX));
    const gw = Math.ceil(cols / stride);
    const gh = Math.ceil(rows / stride);
    if (this.statsTarget.width !== gw || this.statsTarget.height !== gh) this.statsTarget.setSize(gw, gh);
    if (this.statsPixels.length !== gw * gh * 4) this.statsPixels = new Uint8Array(gw * gh * 4);
    const u = this.statsMaterial.uniforms;
    u.uStatsOrigin.value.set(c0, r0);
    u.uStatsStride.value = stride;
    u.uStatsGrid.value.set(gw, gh);
    // The quad fills the stats target: its own "viewport" is the grid.
    const rectWas = u.uRect.value.clone();
    const viewportWas = u.uViewport.value.clone();
    u.uRect.value.set(0, 0, gw, gh);
    u.uViewport.value.set(gw, gh);
    this.quad.material = this.statsMaterial;
    renderer.setRenderTarget(this.statsTarget);
    renderer.render(this.overlay, this.overlayCam);
    renderer.readRenderTargetPixels(this.statsTarget, 0, 0, gw, gh, this.statsPixels);
    renderer.setRenderTarget(null);
    this.quad.material = this.effectMaterial;
    u.uRect.value.copy(rectWas);
    u.uViewport.value.copy(viewportWas);

    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < this.statsPixels.length; i += 4) {
      if (this.statsPixels[i + 3] < 128) continue;
      const s = this.statsPixels[i] / 255;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    if (!Number.isFinite(lo)) return;
    if (!this.range) this.range = { lo, hi };
    else {
      this.range.lo += (lo - this.range.lo) * RANGE_EASE;
      this.range.hi += (hi - this.range.hi) * RANGE_EASE;
    }
  }

  /** Renders the frame: capture, the scene with the members invisible, then the effect on top. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, size: { width: number; height: number }) {
    this.syncMembers();
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const rect = this.screenBounds(camera, size);
    if (!rect) {
      renderer.render(scene, camera);
      return;
    }
    const p = this.params;

    // 1. Capture: same pose and lens, cropped to the bounds, near/far hugging the members.
    const cam = this.capCam;
    cam.fov = camera.fov;
    cam.zoom = camera.zoom;
    cam.aspect = camera.aspect;
    camera.matrixWorld.decompose(cam.position, cam.quaternion, cam.scale);
    const sphere = this.box.getBoundingSphere(new THREE.Sphere());
    const dist = cam.position.distanceTo(sphere.center);
    cam.near = Math.max(1, dist - sphere.radius * 1.05);
    cam.far = dist + sphere.radius * 1.05;
    cam.setViewOffset(size.width, size.height, rect.x, rect.y, rect.w, rect.h);
    cam.updateMatrixWorld(true);
    const dpr = renderer.getPixelRatio();
    const w = Math.max(1, Math.min(MAX_SIZE, Math.round(rect.w * dpr)));
    const h = Math.max(1, Math.min(MAX_SIZE, Math.round(rect.h * dpr)));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);

    this.saved.length = 0;
    for (const { mesh, part } of this.members) {
      this.saved.push(mesh.material);
      mesh.material = this.captureMaterial(Array.isArray(mesh.material) ? mesh.material[0] : mesh.material, part);
    }
    const shadowAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false; // the capture needs no shadow pass
    const clearColor = renderer.getClearColor(this.colour);
    const clearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColor, clearAlpha);
    renderer.shadowMap.autoUpdate = shadowAuto;

    // 2. The scene, with the members drawn invisibly (their shadows stay).
    for (const { mesh } of this.members) mesh.material = this.hidden;
    renderer.render(scene, camera);
    this.members.forEach(({ mesh }, i) => (mesh.material = this.saved[i]));

    // The effect's uniforms (shared with the range readback).
    this.v.copy(this.anchor).project(camera);
    const ax = ((this.v.x + 1) / 2) * size.width;
    const ay = ((1 - this.v.y) / 2) * size.height;
    this.effectMaterial = this.effectFor(p.effect);
    this.quad.material = this.effectMaterial;
    const dither = baseKind(p.effect) === "dither";
    const look = p.dither.look[p.colourMode];
    const ditherPx = THREE.MathUtils.clamp(look.ditherScale, 1, 12);
    // The tone's grid: the cells, or with DITHER's `fine`, the dither dots.
    const cell = dither && look.fine ? ditherPx : Math.max(1, p.cellSize);
    const u = this.quad.material.uniforms;
    u.uTime.value = (performance.now() - this.clock) / 1000;
    const d = p.dither;
    u.uDitherPx.value = ditherPx;
    u.uPaletteOn.value = p.effect === "dither-tone" && (d.toneStyle ?? "palette") === "palette" ? 1 : 0;
    u.uPaletteLevels.value = THREE.MathUtils.clamp(Math.round(d.paletteLevels ?? 3), 2, 8);
    u.uPalettePx.value = Math.max(0.5, d.palettePx ?? 1);
    u.uThresholdDrift.value = look.thresholdDrift;
    u.uDitherCurve.value.set(look.ditherBlackPoint, look.ditherWhitePoint, look.ditherContrast);
    const steps = THREE.MathUtils.clamp(Math.round(look.patternSteps), 3, 6);
    u.uPatternSteps.value = steps;
    (look.tiles[steps] ?? []).forEach((name, i) => (u.uTiles.value[i] = DITHER_TILES[name] ?? 0));
    u.uSolidStamens.value = look.solidStamens ? 1 : 0;
    u.uBayer.value = look.bayer ? 1 : 0;
    u.uDitherAlbedoFloor.value = look.albedoFloor;
    u.uDepthDarkenD.value = look.depthDarken;
    u.uMotifs.value = look.motifs;
    u.uStemShade.value = look.stemShade;
    u.uStemNoise.value = look.stemNoise;
    u.uStemOnly.value = look.stemOnly;
    u.uTipPop.value = look.tipPop;
    u.uMotifPx.value = look.motifPx;
    u.uHatch.value = look.hatch;
    u.uPartPatterns.value = d.partPatterns ? 1 : 0;
    u.uDitherGround.value = d.ditherGround === "black" ? 1 : 0;
    u.uGreenGround.value = d.greenGround === "black" ? 1 : 0;
    const dots = p.dots;
    const tickHz = Math.max(1, dots.tickHz);
    u.uPartGlyphScale.value = dots.partGlyphScale;
    u.uPartGlyphLevels.value = Math.round(dots.partGlyphLevels);
    u.uPartToneLift.value = dots.partToneLift;
    u.uDotsSolidStamens.value = dots.solidStamens ? 1 : 0;
    u.uPopRate.value = dots.popsOn && !this.reducedMotion ? Math.max(0, dots.popRate) : 0;
    u.uPopOvershoot.value = Math.round(dots.popOvershoot);
    u.uPopHoldTicks.value = Math.round((dots.popHold / 1000) * tickHz);
    u.uTickHz.value = tickHz;
    const dt = dots.tone[p.colourMode];
    u.uDotsCurve.value.set(dt.blackPoint, dt.whitePoint, dt.contrast);
    u.uDotsJitter.value = dt.jitter;
    u.uDotsGreen.value = dots.greenColour ?? 0.7;
    // One quad over the bounds, grown by a cell so edge cells aren't cut off (BLOBS: by its margin,
    // for the swelling and the drips).
    const grow = isBlobKind(p.effect) ? BLOB_MARGIN * cell : cell;
    u.uRect.value.set(rect.x - grow, rect.y - grow, rect.w + 2 * grow, rect.h + 2 * grow);
    u.uCapRect.value.set(rect.x, rect.y, rect.w, rect.h);
    u.uViewport.value.set(size.width, size.height);
    u.uAnchor.value.set(ax, ay);
    u.uCellPx.value = cell;
    u.uView.value = ["final", "colour", "normals", "depth"].indexOf(p.view);
    u.uShadowStrength.value = p.shadowStrength;
    u.uLevelsStrength.value = p.levelsStrength;
    p.steps.forEach((v, i) => (u.uSteps.value[i] = v));
    u.uColourMode.value = p.colourMode === "parts" ? 1 : 0;
    (["petal", "green", "stalk", "tip"] as const).forEach((id, i) => {
      u.uRampShadow.value[i].set(...hexToRgb(p.ramps[id].shadow));
      u.uRampHighlight.value[i].set(...hexToRgb(p.ramps[id].highlight));
    });
    u.uAlbedoWeight.value = p.albedoWeight;
    u.uAlbedoFloor.value = p.albedoFloor;
    u.uStalkBand.value.set(p.stalkDark, p.stalkLight);
    u.uTipBand.value.set(p.tipDark, p.tipLight);
    u.uTipGrow.value = Math.round(p.tipGrow);
    u.uTipHalo.value = p.tipHalo;
    u.uStalkDepthShade.value = p.stalkDepthShade;
    this.stalkDepth(camera, u.uStalkDepth.value);
    u.uStamenHalo.value = p.stamenHalo;
    u.uExposure.value = p.exposure;
    u.uContrast.value = p.contrast;
    u.uRolloff.value = p.highlightRolloff;
    u.uEdgeThreshold.value = p.edgeThreshold;
    u.uEdgeAmount.value = p.edgeAmount;
    u.uCamNear.value = cam.near;
    u.uCamFar.value = cam.far;
    // The light in world space (azimuth round y from +z, elevation up), into view space as the normals are.
    const az = THREE.MathUtils.degToRad(p.lightAzimuth);
    const el = THREE.MathUtils.degToRad(p.lightElevation);
    this.light.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).transformDirection(camera.matrixWorldInverse);
    u.uLightDir.value.copy(this.light);

    // 3. The range, every few frames, only when the stretch is in use.
    if (p.levelsStrength > 0) {
      if (!this.range || this.frame++ % STATS_EVERY === 0) this.updateRange(renderer, rect, ax, ay, cell);
      if (this.range) u.uRange.value.set(this.range.lo, this.range.hi);
    } else this.range = null;

    if (isBlobKind(p.effect)) this.updateBlobs(renderer, rect, ax, ay, cell, grow);
    if (isToneOver(p.effect)) this.updateTone(renderer, scene, camera, rect, size);
    u.uOverGround.value = p.tone.overGround ?? 0.45;
    if (p.effect === "tone") {
      this.updateTone(renderer, scene, camera, rect, size);
      this.updateHeat(renderer, rect, ax, ay, Math.max(2, p.heat?.blobCell ?? p.cellSize));
    }

    // 4. The effect.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.overlay, this.overlayCam);
    renderer.autoClear = autoClear;
  }

  /**
   * BLOBS: its uniforms, the hotspot, and the cell mask (one texel per cell over the flower's
   * bounds plus a margin) from the capture. The hotspot runs on the effect's own clock, which never
   * stops, so each time blobs show they're at a different moment of the melt.
   */
  private updateBlobs(renderer: THREE.WebGLRenderer, rect: { x: number; y: number; w: number; h: number }, ax: number, ay: number, cell: number, grow: number) {
    const q = this.params.effect === "blob-pixel" ? this.params.blobPixel : this.params.blobs;
    const u = this.uniforms;
    // Its own cell mask (TONE's blobs bind theirs), at full size only.
    u.uBlobCells.value = this.blobTarget.texture;
    u.uBlobScaled.value = 0;
    const c0 = Math.floor((rect.x - ax) / cell) - BLOB_MARGIN;
    const r0 = Math.floor((rect.y - ay) / cell) - BLOB_MARGIN;
    const gw = Math.min(MAX_BLOB_CELLS, Math.ceil((rect.x + rect.w - ax) / cell) + BLOB_MARGIN - c0);
    const gh = Math.min(MAX_BLOB_CELLS, Math.ceil((rect.y + rect.h - ay) / cell) + BLOB_MARGIN - r0);
    u.uBlobOrigin.value.set(c0, r0);
    u.uBlobSize.value.set(gw, gh);
    u.uMaskThreshold.value = q.maskThreshold;
    u.uGapBlock.value.set(THREE.MathUtils.clamp(Math.round(q.gapW), 1, 6), THREE.MathUtils.clamp(Math.round(q.gapH), 1, 6));
    u.uGapContrast.value = q.gapContrast;
    u.uGapNoise.value = q.gapNoise;
    u.uSeam.value = q.seam;
    u.uFaces.value = q.faces ? 1 : 0;
    u.uCorner.value = q.corner;
    u.uKRest.value = q.kRest;
    u.uKMelt.value = q.kMelt;
    u.uDilateMax.value = q.dilateMax;
    u.uWobble.value = q.wobble;
    u.uWobbleFreq.value = q.wobbleFreq;
    u.uDripAmp.value = q.dripAmp;
    u.uDripFreq.value = q.dripFreq;
    u.uDripSpeed.value = q.dripSpeed;
    u.uMeltPreview.value = q.meltPreview;
    u.uFlowerW.value = Math.max(1, rect.w);
    u.uShowCells.value = q.showCells ? 1 : 0;
    u.uShowHotspot.value = q.showHotspot ? 1 : 0;
    u.uShowField.value = q.showField ? 1 : 0;
    const head = this.blobHead ?? rect;
    u.uHotRadius.value = q.hotspotRadius * head.w;
    // The hotspot's path through the head (BLOBS-FIX §4.4): a left↔right sweep that also travels
    // up and down the head, or a wander on the shared noise. Reduced motion: no melt.
    const seed = 53;
    const t = u.uTime.value / Math.max(1, q.hotspotPeriod) + seed * 0.137;
    let hx: number;
    let hy: number;
    let ha: number;
    if (q.hotspotPath === "wander") {
      hx = 0.5 + 0.45 * noise(t * 1.3, 0, seed);
      hy = 0.5 + 0.4 * noise(0, t * 1.3, seed);
      const a = THREE.MathUtils.clamp(0.5 + 0.9 * noise(t * 0.9, 5.1, seed), 0, 1);
      ha = a * a * (3 - 2 * a);
    } else {
      const th = t * Math.PI * 2;
      hx = 0.5 + 0.38 * Math.sin(th) + 0.05 * noise(t * 3, 1.3, seed);
      hy = 0.5 + 0.35 * Math.sin(2 * th + 1.1) + 0.05 * noise(1.7, t * 3, seed);
      ha = 0.92 + 0.08 * noise(t * 2.3, 8.1, seed);
    }
    u.uHot.value.set(head.x + hx * head.w, head.y + hy * head.h, this.reducedMotion || !q.melt ? 0 : ha);
    if (this.reducedMotion) u.uMeltPreview.value = 0;

    if (q.faces) this.renderFaces(renderer, rect, grow, q);

    // The mask pass: the quad fills the (tiny) cell target.
    if (this.blobTarget.width !== gw || this.blobTarget.height !== gh) this.blobTarget.setSize(gw, gh);
    const rectWas = u.uRect.value.clone();
    const viewportWas = u.uViewport.value.clone();
    u.uRect.value.set(0, 0, gw, gh);
    u.uViewport.value.set(gw, gh);
    this.quad.material = this.blobMaskMaterial;
    renderer.setRenderTarget(this.blobTarget);
    renderer.render(this.overlay, this.overlayCam);
    // Every 15th frame (a small sync read): the head cells' box, for next frames' hotspot.
    if (this.blobReadFrame++ % 15 === 0) {
      if (this.blobPixels.length !== gw * gh * 4) this.blobPixels = new Uint8Array(gw * gh * 4);
      renderer.readRenderTargetPixels(this.blobTarget, 0, 0, gw, gh, this.blobPixels);
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          if (this.blobPixels[(y * gw + x) * 4 + 1] < 128) continue;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x + 1);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y + 1);
        }
      }
      this.blobHead = x1 > x0 ? { x: ax + (c0 + x0) * cell, y: ay + (r0 + y0) * cell, w: (x1 - x0) * cell, h: (y1 - y0) * cell } : null;
    }
    renderer.setRenderTarget(null);
    this.quad.material = this.effectMaterial;
    u.uRect.value.copy(rectWas);
    u.uViewport.value.copy(viewportWas);
  }

  /**
   * BLOBS' faces: the face mask over the effect's quad (one texel per CSS px), then a light and a
   * heavy blur of it (separable Gaussians), for the effect to threshold.
   */
  private renderFaces(renderer: THREE.WebGLRenderer, rect: { x: number; y: number; w: number; h: number }, grow: number, q: BlobsParams) {
    const u = this.uniforms;
    const w = Math.min(2048, Math.ceil(rect.w + 2 * grow));
    const h = Math.min(2048, Math.ceil(rect.h + 2 * grow));
    const [mask, tmp, small, large] = this.faceTargets;
    for (const t of this.faceTargets) if (t.width !== w || t.height !== h) t.setSize(w, h);
    u.uFaceRect.value.set(rect.x - grow, rect.y - grow, w, h);
    u.uFaceFacing.value = q.faceFacing;
    u.uFaceEdge.value = q.faceEdge;
    u.uFaceGapPx.value = q.faceGapPx;
    const rectWas = u.uRect.value.clone();
    const viewportWas = u.uViewport.value.clone();
    u.uRect.value.set(0, 0, w, h);
    u.uViewport.value.set(w, h);
    const draw = (m: THREE.RawShaderMaterial, to: THREE.WebGLRenderTarget) => {
      this.quad.material = m;
      renderer.setRenderTarget(to);
      renderer.render(this.overlay, this.overlayCam);
    };
    const blur = (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, sigma: number) => {
      u.uBlurSigma.value = Math.max(0.01, sigma);
      u.uBlurSrc.value = from.texture;
      u.uBlurDir.value.set(1, 0);
      draw(this.faceBlurMaterial, tmp);
      u.uBlurSrc.value = tmp.texture;
      u.uBlurDir.value.set(0, 1);
      draw(this.faceBlurMaterial, to);
    };
    draw(this.faceMaskMaterial, mask);
    blur(mask, small, q.faceRound);
    blur(mask, large, Math.min(16, q.faceMeltBlur));
    u.uFaceSmall.value = small.texture;
    u.uFaceLarge.value = large.texture;
    renderer.setRenderTarget(null);
    this.quad.material = this.effectMaterial;
    u.uRect.value.copy(rectWas);
    u.uViewport.value.copy(viewportWas);
  }

  /**
   * TONE: builds the tone image over the capture, one texel per capture texel: linear depth, its
   * coverage-normalized blur (normalBlur), the tone pass, then the edge-preserving smoothing
   * (toneBlur). Grain and the gradient map are in the effect pass.
   */
  private updateTone(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    rect: { x: number; y: number; w: number; h: number },
    size: { width: number; height: number },
  ) {
    const t = this.params.tone;
    const u = this.uniforms;
    const w = this.target.width;
    const h = this.target.height;
    const dpr = w / rect.w;
    for (const r of [...this.toneDepthTargets, ...this.toneTargets]) if (r.width !== w || r.height !== h) r.setSize(w, h);
    const [dA, dB] = this.toneDepthTargets;
    const [tA, tB] = this.toneTargets;

    // The key light, as the cells' light: world azimuth/elevation into view space.
    const az = THREE.MathUtils.degToRad(t.keyAzimuth);
    const el = THREE.MathUtils.degToRad(t.keyElevation);
    u.uKeyDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).transformDirection(camera.matrixWorldInverse);
    u.uKeyStrength.value = t.keyStrength;
    u.uRimStrength.value = t.rimStrength;
    u.uRimPx.value = t.rimWidth;
    u.uAoStrength.value = t.aoStrength;
    u.uAoPx.value = Math.max(0.5, t.aoRadius);
    u.uPxWorld.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / (camera.zoom * size.height);
    u.uPetalGradient.value = t.petalGradient;
    u.uToneAlbedo.value = t.albedoWeight;
    u.uToneExposure.value = t.exposure;
    u.uToneContrast.value = t.contrast;
    u.uDepthEdge.value = t.depthEdgeThreshold;
    u.uPartTone.value.set(t.stamenTone, t.stemTone, t.leafTone);
    u.uLocal.value.set(t.localLight ?? 0, t.localScale ?? 30, t.localCentre ?? 0.65, t.localGain ?? 2);
    u.uFaceShading.value = t.faceShading ?? 0;
    u.uFacetMix.value = t.facetMix ?? 0;
    u.uHighlight.value.set(t.highlightStrength ?? 0, t.highlightSize ?? 0.6);
    u.uAoLargePx.value = t.aoLargeRadius ?? 0;
    u.uCentreSoften.value.set(t.centreSoften ?? 0, t.centreRadius ?? 0.5);
    u.uToneLevels.value.set(t.toneMin, t.toneMax, Math.max(0.05, t.toneGamma));
    u.uToneDpr.value = dpr;
    u.uCapProjInv.value.copy(this.capCam.projectionMatrixInverse);
    // The head's centre: the top of the stem (the bloom rig's pivot; it rises as the stem grows); its
    // reach: the head's farthest corner on screen. (The grid's anchor is the stem's base.)
    this.stemBox.makeEmpty();
    for (const m of this.stemMeshes) this.stemBox.expandByObject(m);
    if (this.stemBox.isEmpty()) this.stemTop.copy(this.anchor);
    else this.stemTop.set((this.stemBox.min.x + this.stemBox.max.x) / 2, this.stemBox.max.y, (this.stemBox.min.z + this.stemBox.max.z) / 2);
    this.v.copy(this.stemTop).project(camera);
    const hx = ((this.v.x + 1) / 2) * size.width;
    const hy = ((1 - this.v.y) / 2) * size.height;
    this.headBox.makeEmpty();
    for (const { mesh, part } of this.members) if (part <= PART.tip) this.headBox.expandByObject(mesh);
    let reach = 0;
    if (!this.headBox.isEmpty()) {
      const { min, max } = this.headBox;
      for (let i = 0; i < 8; i++) {
        this.v.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(camera);
        reach = Math.max(reach, Math.hypot(((this.v.x + 1) / 2) * size.width - hx, ((1 - this.v.y) / 2) * size.height - hy));
      }
    }
    u.uHeadC.value.set(hx, hy);
    u.uHeadR.value = reach * 0.75 || rect.w / 2;
    // Throat: the head's base (the top of the stem) in view space, and the head's radius.
    u.uAnchorView.value.copy(this.stemTop).applyMatrix4(camera.matrixWorldInverse);
    const headR = this.headBox.isEmpty() ? 1 : this.headBox.getBoundingSphere(new THREE.Sphere()).radius;
    u.uThroat.value.set(t.throatDarken ?? 0, t.throatRadius ?? 0.5, headR);

    // Cast shadows: the members' depth from the key light (orthographic, fitted to their bounds).
    u.uCastShadow.value.set(t.shadowsOn ? 1 : 0, t.shadowStrength ?? 0.6, t.shadowSoftness ?? 3, this.shadowTarget.width);
    if (t.shadowsOn && !this.box.isEmpty()) {
      const sphere = this.box.getBoundingSphere(new THREE.Sphere());
      const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
      const sc = this.shadowCam;
      const r = sphere.radius * 1.05;
      sc.left = -r;
      sc.right = r;
      sc.top = r;
      sc.bottom = -r;
      sc.near = r * 0.05;
      sc.far = r * 3;
      sc.position.copy(sphere.center).addScaledVector(dir, r * 1.5);
      sc.up.set(Math.abs(dir.y) > 0.99 ? 1 : 0, Math.abs(dir.y) > 0.99 ? 0 : 1, 0);
      sc.lookAt(sphere.center);
      sc.layers.set(EFFECT_LAYER);
      sc.updateMatrixWorld(true);
      sc.updateProjectionMatrix();
      const override = scene.overrideMaterial;
      const background = scene.background;
      const shadowAuto = renderer.shadowMap.autoUpdate;
      scene.overrideMaterial = this.shadowDepthMaterial;
      scene.background = null;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.shadowTarget);
      renderer.clear(true, true, false);
      renderer.render(scene, sc);
      renderer.setRenderTarget(null);
      scene.overrideMaterial = override;
      scene.background = background;
      renderer.shadowMap.autoUpdate = shadowAuto;
      u.uShadowMap.value = this.shadowTarget.depthTexture;
      // Capture view space → world (the camera's pose) → the light's clip space.
      u.uShadowMat.value.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse).multiply(camera.matrixWorld);
    }

    // Grain and the map.
    u.uToneGrey.value = t.toneView === "grey" ? 1 : 0;
    u.uGrainAmount.value = t.grainAmount;
    u.uGrainSize.value = t.grainSize;
    u.uGrainTime.value = this.reducedMotion ? 0 : Math.floor(u.uTime.value * 8) % 64;
    const ramp = (list: ToneStop[], count: THREE.IUniform, pos: THREE.IUniform, col: THREE.IUniform) => {
      const stops = [...list].sort((a, b) => a.pos - b.pos).slice(0, TONE_MAX_STOPS);
      if (stops.length === 0) stops.push({ pos: 0, color: "#000000" }, { pos: 1, color: "#ffffff" });
      count.value = stops.length;
      stops.forEach((s, i) => {
        pos.value[i] = s.pos;
        col.value[i].set(...hexToRgb(s.color));
      });
    };
    ramp(t.stops, u.uStopCount, u.uStopPos, u.uStopCol);
    ramp(t.darkStops ?? TONE_DARK_STOPS, u.uDarkStopCount, u.uDarkStopPos, u.uDarkStopCol);
    u.uDarkTint.value = t.darkTint;
    ramp(t.stamenStops ?? TONE_STAMEN_STOPS, u.uStamenStopCount, u.uStamenStopPos, u.uStamenStopCol);
    u.uStamenTint.value = t.stamenTint ?? 0.95;
    // The clean preset: its four ramps, packed one after another.
    u.uCleanOn.value = t.preset === "clean" ? 1 : 0;
    if (t.preset === "clean") {
      const c = t.clean ?? TONE_CLEAN;
      const counts: number[] = [];
      [c.petal, c.stalk, c.foliage, c.tip].forEach((list, k) => {
        const stops = [...list].sort((a, b) => a.pos - b.pos).slice(0, TONE_MAX_STOPS);
        if (stops.length === 0) stops.push({ pos: 0, color: "#000000" }, { pos: 1, color: "#ffffff" });
        counts.push(stops.length);
        stops.forEach((st, i) => {
          u.uCleanPos.value[k * TONE_MAX_STOPS + i] = st.pos;
          u.uCleanCol.value[k * TONE_MAX_STOPS + i].set(...hexToRgb(st.color));
        });
      });
      u.uCleanCount.value = counts;
    }
    u.uPetalShadow.value.set(...hexToRgb(t.petalShadow ?? "#000000"), t.petalShadowReach ?? 0);

    const rectWas = u.uRect.value.clone();
    const viewportWas = u.uViewport.value.clone();
    u.uRect.value.set(0, 0, w, h);
    u.uViewport.value.set(w, h);
    const draw = (m: THREE.RawShaderMaterial, to: THREE.WebGLRenderTarget) => {
      this.quad.material = m;
      renderer.setRenderTarget(to);
      renderer.render(this.overlay, this.overlayCam);
    };
    const blur = (a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget, sigma: number, mode: number) => {
      u.uTBSigma.value = sigma;
      u.uTBMode.value = mode;
      u.uTBSrc.value = a.texture;
      u.uTBDir.value.set(1, 0);
      draw(this.toneBlurMaterial, b);
      u.uTBSrc.value = b.texture;
      u.uTBDir.value.set(0, 1);
      draw(this.toneBlurMaterial, a);
    };
    draw(this.toneDepthMaterial, dA);
    if (t.normalBlur > 0) blur(dA, dB, t.normalBlur * dpr, 0);
    u.uToneDepth.value = dA.texture;
    draw(this.tonePassMaterial, tA);
    if (t.toneBlur > 0) blur(tA, tB, t.toneBlur * dpr, 1);
    u.uToneTex.value = tA.texture;
    renderer.setRenderTarget(null);
    this.quad.material = this.effectMaterial;
    u.uRect.value.copy(rectWas);
    u.uViewport.value.copy(viewportWas);
  }

  /**
   * TONE's heat + swell, each frame: the smoothed cursor; the heat field (faded by time, spread,
   * a spot at the cursor, only on the flower); BLOBS' cell mask from the heat and its melt field
   * with the hotspot at the cursor, as the swell's height. Off (or reduced motion): nothing.
   */
  private updateHeat(renderer: THREE.WebGLRenderer, rect: { x: number; y: number; w: number; h: number }, ax: number, ay: number, cell: number) {
    const q = this.params.heat;
    const u = this.uniforms;
    const now = performance.now() / 1000;
    const dt = this.heatClock ? Math.min(0.1, now - this.heatClock) : 0;
    this.heatClock = now;
    u.uHeatDebug.value = q?.heatView ? 1 : 0;
    if (!q?.heatOn || this.reducedMotion) {
      u.uHeatOn.value = 0;
      u.uBlobsOn.value = 0;
      this.heatRect = null;
      this.blobStateOrigin = null;
      this.hotAmount = 0;
      this.pointerFresh = true;
      return;
    }
    u.uHeatOn.value = 1;

    // The cursor, smoothed (time-based); snapped on arrival.
    const ptr = this.pointer;
    if (ptr.active && this.pointerFresh) this.pointerSmooth.set(ptr.x, ptr.y);
    this.pointerFresh = !ptr.active;
    const follow = 1 - Math.exp(-dt / Math.max(0.005, q.mouseSmoothing));
    if (ptr.active) this.pointerSmooth.lerp(new THREE.Vector2(ptr.x, ptr.y), follow);
    const fade = Math.exp(-Math.max(0, q.heatDecay) * dt);
    this.hotAmount = ptr.active ? 1 - (1 - this.hotAmount) * (1 - follow) : this.hotAmount * fade;

    const rectWas = u.uRect.value.clone();
    const viewportWas = u.uViewport.value.clone();
    const draw = (m: THREE.RawShaderMaterial, to: THREE.WebGLRenderTarget, w: number, h: number) => {
      u.uRect.value.set(0, 0, w, h);
      u.uViewport.value.set(w, h);
      this.quad.material = m;
      renderer.setRenderTarget(to);
      renderer.render(this.overlay, this.overlayCam);
    };

    // 1. Heat: last frame's, re-placed onto this frame's rect (none on the first frame).
    const [prev, next] = this.heatIndex === 0 ? this.heatTargets : [this.heatTargets[1], this.heatTargets[0]];
    if (!this.heatRect) {
      renderer.setRenderTarget(prev);
      renderer.clear(true, false, false);
      this.heatRect = new THREE.Vector4(rect.x, rect.y, rect.w, rect.h);
    }
    u.uHeatPrev.value = prev.texture;
    u.uHeatPrevRect.value.copy(this.heatRect);
    u.uHeatFade.value = fade;
    u.uSwirl.value.set(q.heatSwirl ? q.swirlAmount : 0, q.swirlScale, q.swirlSpeed, q.swirlTwist);
    u.uHeatSpread.value = THREE.MathUtils.clamp(q.heatSpread * dt * 30, 0, 1);
    u.uHeatSpot.value.set(this.pointerSmooth.x, this.pointerSmooth.y, q.heatRadius, ptr.active ? q.heatAmount * dt : 0);
    draw(this.heatMaterial, next, HEAT_RES, HEAT_RES);
    this.heatRect.set(rect.x, rect.y, rect.w, rect.h);
    this.heatIndex = 1 - this.heatIndex;
    u.uHeatTex.value = next.texture;

    // The blobs' grid (shared by the swell's cells).
    u.uCellPx.value = cell;
    u.uBlobScaled.value = 0;
    // 2. The swell's cells: BLOBS' mask, from the heat.
    const c0 = Math.floor((rect.x - ax) / cell) - BLOB_MARGIN;
    const r0 = Math.floor((rect.y - ay) / cell) - BLOB_MARGIN;
    const gw = Math.min(MAX_BLOB_CELLS, Math.ceil((rect.x + rect.w - ax) / cell) + BLOB_MARGIN - c0);
    const gh = Math.min(MAX_BLOB_CELLS, Math.ceil((rect.y + rect.h - ay) / cell) + BLOB_MARGIN - r0);
    if (this.swellCells.width !== gw || this.swellCells.height !== gh) this.swellCells.setSize(gw, gh);
    u.uBlobOrigin.value.set(c0, r0);
    u.uBlobSize.value.set(gw, gh);
    u.uBlobMaskSource.value = 1;
    u.uBlobThreshold.value = q.blobThreshold;
    draw(this.blobMaskMaterial, this.swellCells, gw, gh);
    u.uBlobMaskSource.value = 0;

    // 3. The swell's height: BLOBS' melt over those cells, its hotspot the smoothed cursor.
    u.uBlobCells.value = this.swellCells.texture;
    u.uCorner.value = q.blobCorner ?? 0.14;
    u.uKRest.value = q.blobMerge;
    u.uKMelt.value = q.swellMerge;
    u.uDilateMax.value = q.swellDilate;
    u.uWobble.value = 0.2;
    u.uWobbleFreq.value = 1.6;
    u.uDripAmp.value = q.swellSag;
    u.uDripFreq.value = 3;
    u.uDripSpeed.value = 0.4;
    u.uFlowerW.value = Math.max(1, rect.w);
    u.uHot.value.set(this.pointerSmooth.x, this.pointerSmooth.y, this.hotAmount);
    u.uHotRadius.value = q.heatRadius * 1.5;
    u.uSwellRound.value = q.swellShape === "round" ? 1 : 0;
    const sw = Math.max(1, Math.min(1024, Math.ceil(rect.w / 2)));
    const sh = Math.max(1, Math.min(1024, Math.ceil(rect.h / 2)));
    for (const t of this.swellTargets) if (t.width !== sw || t.height !== sh) t.setSize(sw, sh);
    u.uSwellSize.value.set(sw, sh);
    const [sA, sB] = this.swellTargets;
    draw(this.swellMaterial, sA, sw, sh);
    // Softened (the face blur, 2 texels = 4 CSS px).
    u.uBlurSigma.value = 2;
    u.uBlurSrc.value = sA.texture;
    u.uBlurDir.value.set(1, 0);
    draw(this.faceBlurMaterial, sB, sw, sh);
    u.uBlurSrc.value = sB.texture;
    u.uBlurDir.value.set(0, 1);
    draw(this.faceBlurMaterial, sA, sw, sh);
    u.uBlobCells.value = this.blobTarget.texture;
    u.uSwellTex.value = sA.texture;
    // The shapes' melt: BLOBS' own face mask and blurs (its settings; the melt blur this layer's).
    u.uShapeSwell.value = q.shapeSwell ? 1 : 0;
    if (q.shapeSwell) {
      u.uShapeMelt.value.set(q.shapeMelt, q.shapeMeltRadius, q.shapeDilate, q.shapeWobble);
      u.uShapeSag.value = q.shapeSag;
      u.uShapeSeam.value = q.shapeSeam;
      const b = this.params.blobs;
      u.uMaskThreshold.value = b.maskThreshold;
      this.renderFaces(renderer, rect, Math.ceil(2 * cell), { ...b, faceMeltBlur: q.shapeMeltBlur });
    }
    u.uHeatLook.value.set(q.heatBrighten, q.heatSwell, q.heatSwellLight);

    // 4. The blobs' cells: each steps toward on while hot, back while not (time-based), in steps;
    // last frame's state re-placed if the grid moved, dropped if the cell size changed.
    u.uBlobsOn.value = q.blobsOn ? 1 : 0;
    if (q.blobsOn) {
      const [prevS, nextS] = this.blobStateIndex === 0 ? this.blobStateTargets : [this.blobStateTargets[1], this.blobStateTargets[0]];
      if (!this.blobStateOrigin || this.blobStateCell !== cell) {
        prevS.setSize(1, 1);
        renderer.setRenderTarget(prevS);
        renderer.clear(true, false, false);
        this.blobStateOrigin = new THREE.Vector2(c0, r0);
        this.blobStateCell = cell;
      }
      if (nextS.width !== gw || nextS.height !== gh) nextS.setSize(gw, gh);
      u.uCellPrev.value = prevS.texture;
      u.uCellPrevOrigin.value.copy(this.blobStateOrigin);
      u.uGrowRate.value = dt / Math.max(0.001, q.blobGrowTime / 1000);
      u.uGrowSteps.value = Math.max(1, Math.round(q.blobGrowSteps));
      u.uBlobOrigin.value.set(c0, r0);
      u.uBlobSize.value.set(gw, gh);
      draw(this.blobStateMaterial, nextS, gw, gh);
      this.blobStateOrigin.set(c0, r0);
      this.blobStateIndex = 1 - this.blobStateIndex;
      // The effect pass draws them: BLOBS' field over these cells, sizes stepped.
      u.uBlobCells.value = nextS.texture;
      u.uBlobScaled.value = 1;
      u.uBlobLook.value.set(q.blobHotShift, q.blobEdge);
    } else this.blobStateOrigin = null;

    renderer.setRenderTarget(null);
    this.quad.material = this.effectMaterial;
    u.uRect.value.copy(rectWas);
    u.uViewport.value.copy(viewportWas);
  }

  /** Takes the members off the effect layer and frees the GPU resources. */
  dispose() {
    for (const { mesh } of this.members) mesh.layers.disable(EFFECT_LAYER);
    this.members.length = 0;
    this.motionQuery?.removeEventListener("change", this.onMotion);
    // React's dev hot reload can reuse a disposed instance: make the next render rebuild the members
    // (and the GPU resources, which three recreates on use).
    this.memberTarget = null;
    this.range = null;
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.statsTarget.dispose();
    this.blobTarget.dispose();
    this.blobMaskMaterial.dispose();
    for (const t of this.faceTargets) t.dispose();
    this.faceMaskMaterial.dispose();
    this.faceBlurMaterial.dispose();
    for (const t of [...this.toneDepthTargets, ...this.toneTargets]) t.dispose();
    this.toneDepthMaterial.dispose();
    for (const t of [...this.heatTargets, ...this.swellTargets, this.swellCells]) t.dispose();
    this.heatMaterial.dispose();
    for (const t of this.blobStateTargets) t.dispose();
    this.blobStateMaterial.dispose();
    this.blobStateOrigin = null;
    this.swellMaterial.dispose();
    this.heatRect = null;
    this.shadowTarget.depthTexture?.dispose();
    this.shadowTarget.dispose();
    this.shadowDepthMaterial.dispose();
    this.toneBlurMaterial.dispose();
    this.tonePassMaterial.dispose();
    for (const m of this.captureMats.values()) m.dispose();
    this.hidden.dispose();
    this.quad.geometry.dispose();
    for (const m of this.effectMaterials.values()) m.dispose();
    this.perm.dispose();
    this.statsMaterial.dispose();
  }
}
