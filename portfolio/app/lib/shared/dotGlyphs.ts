// The DOTS glyph ladder (app/reference/dots-reference/DOTS-FIX.md), shared by the name's dots
// (lab/name/_lib/renderers/dots.ts, canvas) and the flower's DOTS (components/lily/headPixels.ts,
// GLSL), so the two always draw the same six glyphs in the same order:
//
//   L0 empty · L1 small ring · L2 large ring · L3 large ring + centre dot ·
//   L4 large ring + inner "c" · L5 filled disc with the inner "c" knocked out

/** How many glyphs on the ladder (L0 … L5). */
export const DOT_GLYPH_LEVELS = 6;

/** Glyph geometry in cell units (cell = 1): radii and stroke width. */
export const DOT_GLYPH = {
  ringSmall: 0.26,
  ringLarge: 0.42,
  stroke: 0.05,
  dot: 0.07,
  arcR: 0.17,
  disc: 0.45,
  /** The inner "c": drawn from 50° to 310° (y down), so its gap faces right. */
  arcStartDeg: 50,
  arcEndDeg: 310,
} as const;

const f = (n: number) => n.toFixed(4);

/**
 * GLSL: `float dotGlyph(vec2 p, int level, float hw, float minDot, float aa)` — the coverage (0–1)
 * of glyph `level` at `p` (cell units from the cell's centre, y down), with half-stroke `hw`, the
 * centre dot's smallest radius `minDot` and an edge softness `aa` (all cell units). Same geometry
 * and order as the canvas renderer.
 */
export const DOT_GLYPH_GLSL = /* glsl */ `
const float DG_RING_SMALL = ${f(DOT_GLYPH.ringSmall)};
const float DG_RING_LARGE = ${f(DOT_GLYPH.ringLarge)};
const float DG_STROKE = ${f(DOT_GLYPH.stroke)};
const float DG_DOT = ${f(DOT_GLYPH.dot)};
const float DG_ARC_R = ${f(DOT_GLYPH.arcR)};
const float DG_DISC = ${f(DOT_GLYPH.disc)};
const float DG_ARC_START = ${f(DOT_GLYPH.arcStartDeg)};
const float DG_ARC_END = ${f(DOT_GLYPH.arcEndDeg)};
float dgRing(float r, float radius, float hw, float aa) { return 1.0 - smoothstep(hw - aa, hw + aa, abs(r - radius)); }
float dgDisc(float r, float radius, float aa) { return 1.0 - smoothstep(radius - aa, radius + aa, r); }
float dgArc(vec2 p, float hw, float aa) {
  float a = degrees(atan(p.y, p.x));
  if (a < 0.0) a += 360.0;
  return a >= DG_ARC_START && a <= DG_ARC_END ? dgRing(length(p), DG_ARC_R, hw, aa) : 0.0;
}
float dotGlyph(vec2 p, int level, float hw, float minDot, float aa) {
  float r = length(p);
  if (level <= 0) return 0.0;
  if (level == 1) return dgRing(r, DG_RING_SMALL, hw, aa);
  if (level < 5) {
    float c = dgRing(r, DG_RING_LARGE, hw, aa);
    if (level == 3) c = max(c, dgDisc(r, max(minDot, DG_DOT), aa));
    if (level == 4) c = max(c, dgArc(p, hw, aa));
    return c;
  }
  return min(dgDisc(r, DG_DISC, aa), 1.0 - dgArc(p, hw, aa));
}
`;
