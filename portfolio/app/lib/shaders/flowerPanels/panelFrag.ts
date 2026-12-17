import { PANEL_COMMON } from "./panelCommon";

// One fragment shader, compiled once per effect with a #define (spec §3.3: no runtime switch).
// Every effect: background (depth = far) is transparent; cells inside the flower that are "off"
// paint the page's black so the panel reads as a window.

export type EffectDefine = "EFFECT_UNDERLAY" | "EFFECT_PLAIN" | "EFFECT_PIXELS" | "EFFECT_DITHER" | "EFFECT_DOTS" | "EFFECT_GLASS" | "EFFECT_BLOBS" | "EFFECT_SOLID";

const INK = "vec3(1.0)";
const PAPER = "vec4(0.0, 0.0, 0.0, 1.0)";

export const PANEL_FRAG = /* glsl */ `
${PANEL_COMMON}

#if defined(EFFECT_PIXELS)
uniform float uBreathAmp;
uniform float uBreathK;
#endif

#if defined(EFFECT_DITHER)
uniform float uBayerSize;
uniform float uDitherPx;
uniform float uThresholdDrift;
const float BAYER4[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
float bayer(vec2 cell) {
  ivec2 p = ivec2(mod(cell, uBayerSize));
  if (uBayerSize < 5.0) return (BAYER4[p.y * 4 + p.x] + 0.5) / 16.0;
  ivec2 r = p % 4;
  ivec2 q = p / 4;
  const float B2[4] = float[4](0., 2., 3., 1.);
  return (4.0 * BAYER4[r.y * 4 + r.x] + B2[q.y * 2 + q.x] + 0.5) / 64.0;
}
#endif

#if defined(EFFECT_DOTS)
// The name's dots (app/lab/name/_lib/renderers/dots.ts, DOTS-FIX.md): cells never move or grow;
// each steps between six glyphs, picked by a domain-warped noise field on the shared noise.
uniform float uFieldSpeed;   // name: 1.4
uniform float uWarpSpeed;    // name: 0.6
uniform float uNoiseContrast; // name: 1.7
uniform float uDensity;      // name: 0.12
uniform float uShadeWeight;  // the flower's stand-in for the name's rim/lower structure: lit faces denser
uniform float uRimWeight;    // cells on the flower's silhouette denser, like the letters' rims

const vec3 GLYPH = vec3(0.922); // #EBEBEB, as the name

/** Coverage of a stroked circle (radius r, width w) at distance d, antialiased by aa. */
float ringCov(float d, float r, float w, float aa) { return 1.0 - smoothstep(w * 0.5 - aa, w * 0.5 + aa, abs(d - r)); }
float discCov(float d, float r, float aa) { return 1.0 - smoothstep(r - aa, r + aa, d); }
/** The inner "c": an arc of radius 0.17, its gap facing right (drawn 50° → 310°). */
float cCov(vec2 p, float d, float w, float aa) {
  float ang = abs(atan(p.y, p.x));
  float inArc = smoothstep(radians(50.0) - aa * 6.0, radians(50.0) + aa * 6.0, ang);
  return ringCov(d, 0.17, w, aa) * inArc;
}
#endif

#if defined(EFFECT_GLASS)
// The homepage's glass windows: apple-liquid-glass-webgl's V2 shader (FS_GLASS_V2) for one square
// rect, with GlassWindows' settings. Lengths are device px, as there. The backdrop is the flower
// capture (magnified by the crop zoom) over nothing, premultiplied, so the colour maths reads as
// glass over the black page and alpha carries how much of it covers what's behind the panel.
uniform float uDpr;
uniform float uCapTexPerPx; // capture texels per CSS px
uniform float uFrost;       // softness ratio, as the homepage windows'
uniform float uTint;
uniform float uHairline;
uniform float uHairWidth;
uniform float uRim;
uniform float uHighlight;
uniform float uDispersion;
uniform vec2 uGlassLight;   // y down
uniform float uRefraction;
uniform float uEdgeReach;
uniform float uEdgeWidth;
uniform float uBody;
uniform float uAbsorption;
uniform float uReflection;
uniform float uEcho;

float glassLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec4 bgTap(vec2 p, float lod) {
  vec2 c = panelToCapture(p / (uPanelPx * uDpr));
  return inCapture(c) ? textureLod(uColor, cap(c), lod) : vec4(0.0);
}
/** The library's softBackdrop: a 5-tap blur from the mips, radius in device px. */
vec4 softBg(vec2 p, float radius) {
  float lod = log2(max(radius * uCapTexPerPx / uDpr * 0.9, 1.0));
  float r = max(radius * 0.42, 0.35);
  return bgTap(p, lod) * 0.44 +
    (bgTap(p + vec2(r, 0.0), lod) + bgTap(p - vec2(r, 0.0), lod) + bgTap(p + vec2(0.0, r), lod) + bgTap(p - vec2(0.0, r), lod)) * 0.14;
}
float softMax(float a, float b, float k) { return 0.5 * (a + b + sqrt((a - b) * (a - b) + k * k)) - k * 0.5; }
/** The rect's field with a rounded interior ridge, for normals. */
float glassField(vec2 p, vec2 b, float k) {
  vec2 q = abs(p) - b;
  return min(softMax(q.x, q.y, k), 0.0) + length(max(q, 0.0));
}
#endif

#if defined(EFFECT_UNDERLAY)
// The plain 3D flower under everything, wherever no effect panel's card covers it.
uniform vec4 uRect;
uniform vec2 uQuads[20]; // each card's corners on screen (container px), clockwise from top-left
uniform int uQuadCount;
float crossZ(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
bool inQuad(vec2 p, int i) {
  float s0 = crossZ(uQuads[i * 4 + 1] - uQuads[i * 4], p - uQuads[i * 4]);
  float s1 = crossZ(uQuads[i * 4 + 2] - uQuads[i * 4 + 1], p - uQuads[i * 4 + 1]);
  float s2 = crossZ(uQuads[i * 4 + 3] - uQuads[i * 4 + 2], p - uQuads[i * 4 + 2]);
  float s3 = crossZ(uQuads[i * 4] - uQuads[i * 4 + 3], p - uQuads[i * 4 + 3]);
  return (s0 >= 0.0 && s1 >= 0.0 && s2 >= 0.0 && s3 >= 0.0) || (s0 <= 0.0 && s1 <= 0.0 && s2 <= 0.0 && s3 <= 0.0);
}
#endif

#if defined(EFFECT_SOLID)
// The name's Solid (app/lab/name/_lib/renderers/solid.ts) on the flower: each cell's signed
// distance to the shape's edge (in cells, from the cell mask) re-thresholded by a slow breathing
// value plus a fine per-cell flicker, so edge cells pop on and off by whole cells.
uniform sampler2D uBlobCells; // the cell mask, with SOLID_PAD cells of margin on every side
uniform float uBreathSpeed;
uniform float uBreathAmp;
uniform float uFlickerAmount;
uniform float uFlickerScale;
uniform float uFlickerSpeed;
const int SOLID_PAD = 3;
bool solidOn(vec2 cell) {
  ivec2 t = ivec2(cell) + SOLID_PAD;
  ivec2 size = ivec2(uCells) + 2 * SOLID_PAD;
  if (any(lessThan(t, ivec2(0))) || any(greaterThanEqual(t, size))) return false;
  return texelFetch(uBlobCells, ivec2(t.x, size.y - 1 - t.y), 0).r > 0.5;
}
#endif

#if defined(EFFECT_BLOBS)
uniform sampler2D uBlobCells; // per cell: r = on
// BLOBS-FIX: a coarse grid, tilted by uGridRot (radians, visual counter-clockwise), centred on
// the panel. Grid coordinates are in cells; the mask texture holds cell (c) at texel c + uMaskM.
uniform float uGridRot;
uniform float uCellPx;
uniform float uMaskM;

vec2 toGrid(vec2 fromCentre) {
  float cs = cos(uGridRot);
  float sn = sin(uGridRot);
  return vec2(dot(fromCentre, vec2(cs, -sn)), dot(fromCentre, vec2(sn, cs))) / uCellPx;
}
vec2 fromGrid(vec2 g) {
  float cs = cos(uGridRot);
  float sn = sin(uGridRot);
  return (g.x * vec2(cs, -sn) + g.y * vec2(sn, cs)) * uCellPx;
}
uniform float uQuadH;       // the quad's height: the panel's plus the overflow below it (px)
uniform vec3 uHot;          // hotspot centre (panel px) and amount
uniform float uHotRadius;   // px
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
uniform float uShowCells;
uniform float uShowHotspot;
uniform float uShowField;

bool cellOn(vec2 c) {
  vec2 t = c + uMaskM;
  if (any(lessThan(t, vec2(0.0))) || any(greaterThanEqual(t, vec2(2.0 * uMaskM)))) return false;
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
 * The union of the on cells' rects around p (panel px), in cell units. Only a union's convex
 * corners are rounded (a cell corner with neither neighbour on that side); its concave corners
 * are filleted by the smooth-min. The rects overlap a hair so their shared edges don't show.
 */
float blobField(vec2 p, float k) {
  vec2 g = toGrid(p - 0.5 * uPanelPx);
  vec2 base = floor(g);
  bool on[81];
  for (int j = 0; j < 9; j++)
    for (int i = 0; i < 9; i++) on[j * 9 + i] = cellOn(base + vec2(float(i - 4), float(j - 4)));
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
      d = sminP(d, sdRoundBox4(g - (c + 0.5), vec2(0.502), rad), k);
    }
  }
  // Cells past the 7×7 neighbourhood are at least 3 away: cap there, so the field has no jumps
  // where the neighbourhood changes (they read as hairlines through the antialiasing).
  return min(d, 3.0);
}
float hotAt(vec2 p) {
  float h = uHot.z * smoothstep(uHotRadius, 0.0, distance(p, uHot.xy));
  return max(h, uMeltPreview);
}
#endif

void main() {
  vec4 col;

#if defined(EFFECT_UNDERLAY)
  vec2 p = uRect.xy + vUv * uRect.zw;
  for (int i = 0; i < 5; i++) {
    if (i >= uQuadCount) break;
    if (inQuad(p, i)) discard;
  }
  vec2 c = panelToCapture(vUv);
  if (isBg(c)) discard;
  col = vec4(texture(uColor, cap(c)).rgb, 1.0);

#elif defined(EFFECT_PLAIN)
  vec2 c = panelToCapture(vUv);
  if (isBg(c)) discard;
  col = vec4(texture(uColor, cap(c)).rgb, 1.0);

#elif defined(EFFECT_PIXELS)
  // Grey cells on the ladder; edge cells breathe in and out with the name's Solid threshold.
  vec2 cell = cellOf(vUv, uCells);
  vec2 c = panelToCapture(cellCenter(cell, uCells));
  if (isBg(c)) discard;
  float s = cellShade(cell, uCells);
  float breath = 0.5 + uBreathAmp * noise3(vec3(uSeed, 0.0, uTime * 0.35));
  float thr = (breath - 0.5) * uBreathK + 0.06 * noise3(vec3(cell * 0.35, uTime * 0.5 + uSeed));
  if (s < thr) discard;
  col = withGrid(vec4(vec3(ladder(s)), 1.0), uCells);

#elif defined(EFFECT_DITHER)
  // Ordered dither of the lit value (not raw colour), so dot density follows the form.
  vec2 cells = uPanelPx / uDitherPx;
  vec2 cell = cellOf(vUv, cells);
  vec2 c = panelToCapture(cellCenter(cell, cells));
  if (isBg(c)) discard;
  float s = cellShade(cell, cells);
  s += uThresholdDrift * noise3(vec3(cell * 0.04, uTime * 0.2 + uSeed));
  col = withGrid(s > bayer(cell) ? vec4(${INK}, 1.0) : ${PAPER}, uCells);

#elif defined(EFFECT_DOTS)
  vec2 cell = cellOf(vUv, uCells);
  vec2 c = panelToCapture(cellCenter(cell, uCells));
  if (isBg(c)) discard;
  // Field, as the name: warp, then contrast-stretched noise, then structure biases.
  float t = uTime;
  float x = cell.x;
  float y = cell.y;
  float warpX = noise3(vec3(x * 0.12, y * 0.12, t * uWarpSpeed + uSeed)) * 4.0;
  float warpY = noise3(vec3(x * 0.12 + 31.7, y * 0.12, t * uWarpSpeed + uSeed)) * 4.0;
  float n = clamp(0.5 + 0.5 * uNoiseContrast * noise3(vec3((x + warpX) * 0.18, (y + warpY) * 0.18, t * uFieldSpeed + uSeed)), 0.0, 1.0);
  float s = cellShade(cell, uCells);
  float rim = 0.0;
  if (isBg(panelToCapture(cellCenter(cell + vec2(1.0, 0.0), uCells))) || isBg(panelToCapture(cellCenter(cell - vec2(1.0, 0.0), uCells))) ||
      isBg(panelToCapture(cellCenter(cell + vec2(0.0, 1.0), uCells))) || isBg(panelToCapture(cellCenter(cell - vec2(0.0, 1.0), uCells)))) rim = 1.0;
  float v = clamp(n + uShadeWeight * (s - 0.5) + uRimWeight * (rim - 0.3) + uDensity, 0.0, 1.0);
  int level = int(min(5.0, floor(v * 6.0)));

  // Glyph, in cell units (cell = 1), antialiased to about one device pixel.
  vec2 p = fract(vUv * uCells) - 0.5;
  vec2 px = uPanelPx / uCells;
  p *= px / min(px.x, px.y);
  float d = length(p);
  float aa = max(fwidth(p.x), fwidth(p.y)) * 0.75;
  float w = max(0.05, 2.0 * aa); // stroke 0.05, at least ~1px
  float cov = 0.0;
  if (level == 1) cov = ringCov(d, 0.26, w, aa);
  else if (level >= 2 && level <= 4) {
    cov = ringCov(d, 0.42, w, aa);
    if (level == 3) cov = max(cov, discCov(d, max(0.07, aa * 1.5), aa));
    if (level == 4) cov = max(cov, cCov(p, d, w, aa));
  } else if (level == 5) cov = discCov(d, 0.45, aa) * (1.0 - cCov(p, d, w, aa));
  col = withGrid(vec4(GLYPH * cov, 1.0), uCells);

#elif defined(EFFECT_GLASS)
  vec2 res = uPanelPx * uDpr;
  vec2 point = vUv * res;
  vec2 halfSize = res * 0.5;
  vec2 pc = point - halfSize;
  float minHalf = min(halfSize.x, halfSize.y);
  float d = sdRoundBox(pc, halfSize, 0.0);
  float edgeAA = max(fwidth(d), 0.72);

  float k = clamp(minHalf * 0.08, 1.5, 12.0);
  float e = 1.35;
  vec2 normal = normalize(vec2(glassField(pc + vec2(e, 0.0), halfSize, k) - glassField(pc - vec2(e, 0.0), halfSize, k),
                               glassField(pc + vec2(0.0, e), halfSize, k) - glassField(pc - vec2(0.0, e), halfSize, k)) + vec2(0.0001));
  float depth = clamp(-d / max(12.0, minHalf * 0.62), 0.0, 1.0);
  float refractionSupport = max(14.0, minHalf * 0.50);
  float edgeCurve = pow(1.0 - smoothstep(0.0, refractionSupport, -d), 2.2);
  vec2 local = pc / max(halfSize, vec2(1.0));

  float edgeDepth = max(-d, 0.0);
  float causticSupport = max(8.0, minHalf * uEdgeWidth);
  float captureX = clamp(edgeDepth / causticSupport, 0.0, 1.0);
  float causticT = 1.0 - smoothstep(0.0, causticSupport, edgeDepth);
  float causticShade = causticT * causticT * (3.0 - 2.0 * causticT);
  float captureProfile = pow(1.0 - captureX, 1.64);
  float refractionProfile = pow(1.0 - clamp(edgeDepth / refractionSupport, 0.0, 1.0), 2.2);
  // The optical field is a sixth-order superellipse, separate from the square silhouette.
  vec2 q6 = pc / max(halfSize, vec2(1.0));
  vec2 optical = normalize(vec2(sign(q6.x) * pow(abs(q6.x), 5.0) / halfSize.x, sign(q6.y) * pow(abs(q6.y), 5.0) / halfSize.y) + normal * 0.0001);
  vec2 bendNormal = normalize(mix(normal, optical, smoothstep(0.12, 0.55, captureX)));
  float captureDistance = uEdgeReach * minHalf * 2.0 * 1.24 * captureProfile;
  vec2 lensShift = -bendNormal * (uRefraction * refractionProfile * 0.32 + captureDistance);
  lensShift += -local * (uRefraction * 0.035) * smoothstep(0.16, 0.92, depth);
  vec2 chromaShift = bendNormal * uDispersion * (0.32 + edgeCurve * 0.95);
  vec2 pR = point + lensShift * (1.0 + uDispersion * 0.009) + chromaShift;
  vec2 pG = point + lensShift;
  vec2 pB = point + lensShift * (1.0 - uDispersion * 0.011) - chromaShift;
  float causticBlur = min(0.7 + 1.13 * uDpr, 0.7 + captureDistance * 0.026);
  float preBlur = clamp(uFrost, 0.0, 1.0) * minHalf * 2.0 * 0.05;

  vec4 sr = softBg(pR, preBlur);
  vec4 sg = softBg(pG, preBlur);
  vec4 sb = softBg(pB, preBlur);
  float causticMix = causticShade * 0.18;
  if (causticMix > 0.001 && causticBlur > preBlur) {
    sr = mix(sr, softBg(pR, causticBlur), causticMix);
    sg = mix(sg, softBg(pG, causticBlur), causticMix);
    sb = mix(sb, softBg(pB, causticBlur), causticMix);
  }
  vec3 color = vec3(sr.r, sg.g, sb.b);
  float alpha = max(sr.a, max(sg.a, sb.a));

  // Body, absorption and the dark tint: each a layer over what came before (colour and alpha mix together).
  vec3 bodyTarget = mix(vec3(0.030, 0.031, 0.038), vec3(0.94, 0.95, 0.97), smoothstep(0.58, 0.82, glassLum(color)));
  float bodyMix = clamp(uBody * (0.034 + edgeCurve * 0.012), 0.0, 0.11);
  color = mix(color, bodyTarget, bodyMix);
  alpha = mix(alpha, 1.0, bodyMix);
  color = mix(vec3(glassLum(color)), color, 1.0 - uBody * 0.045);
  color *= exp(-vec3(0.018, 0.011, 0.004) * (0.26 + sqrt(depth) * 0.74) * 2.4 * uAbsorption);
  float tintMix = smoothstep(0.0, 1.5, uTint) * 0.78 * (0.88 + depth * 0.12);
  color = mix(color, vec3(0.055, 0.057, 0.066), tintMix); // tintTone "dark"
  alpha = mix(alpha, 1.0, tintMix);

  float mask = 1.0 - smoothstep(0.0, 1.35, d);
  float thinRim = exp(-pow((d + 0.65) / 1.4, 2.0));
  float innerRim = exp(-pow((d + 6.2) / 3.8, 2.0));
  float fresnel = pow(clamp(edgeCurve, 0.0, 1.0), 0.72);
  vec2 lightDir = normalize(uGlassLight + vec2(0.0001));
  float key = pow(max(dot(normal, lightDir), 0.0), 7.0) * fresnel;
  float opposite = pow(max(dot(normal, -lightDir), 0.0), 5.0) * innerRim;
  float rimMix = clamp((thinRim * 0.42 + innerRim * 0.18 + fresnel * 0.10) * uRim * uReflection, 0.0, 0.72);
  if (rimMix > 0.0005) {
    vec3 reflected = softBg(point + normal * (8.0 + uRefraction * 0.17), max(5.2, preBlur)).rgb;
    vec3 adaptiveRim = reflected * 1.45 + vec3(0.06, 0.035, 0.08);
    adaptiveRim = mix(adaptiveRim, vec3(0.96, 0.97, 1.0), 0.24);
    adaptiveRim = mix(adaptiveRim, vec3(0.035, 0.025, 0.045), smoothstep(0.78, 0.98, glassLum(reflected)) * 0.48);
    color = mix(color, adaptiveRim, rimMix);
    alpha = mix(alpha, 1.0, rimMix);
  }
  color += vec3(1.0, 0.82, 0.92) * key * 0.30 * uRim * uHighlight;
  color *= 1.0 - opposite * 0.12 * uRim;
  float echoMix = exp(-pow((d + 11.0) / 5.5, 2.0)) * 0.075 * uRim * uEcho;
  if (echoMix > 0.0005) {
    vec4 echo = softBg(point - normal * 11.0, preBlur);
    color = mix(color, echo.rgb * 1.12, echoMix);
    alpha = mix(alpha, echo.a, echoMix);
  }

  // The hairline: a contrast line against what's outside (light over the dark page), white on the lit arc.
  float lineWidth = mix(0.34, 1.08, clamp(uHairWidth, 0.0, 1.0));
  float hairlineCov = 1.0 - smoothstep(-edgeAA * 0.72, edgeAA * 0.72, abs(d + 0.10) - lineWidth * 0.5);
  float hairAlpha = clamp(hairlineCov * uHairline * (0.22 + uRim * 0.20), 0.0, 1.0);
  vec3 hairColor = vec3(0.0);
  if (hairAlpha > 0.0) {
    float radius = max(2.0, preBlur);
    vec3 outside = softBg(point + normal * 1.8, radius).rgb;
    vec3 inside = softBg(point - normal * 1.8, radius).rgb;
    float outsideLight = max(glassLum(outside), max(outside.r, max(outside.g, outside.b)) * 0.72);
    float insideLight = max(glassLum(inside), max(inside.r, max(inside.g, inside.b)) * 0.72);
    hairColor = mix(vec3(0.92, 0.93, 0.96), vec3(0.014, 0.013, 0.018), smoothstep(0.40, 0.61, outsideLight * 0.68 + insideLight * 0.32));
    hairColor = mix(hairColor, vec3(0.985, 0.99, 1.0), clamp(key * uHighlight * 2.5 * (0.65 + uRim * 0.60), 0.0, 0.96));
  }

  color = clamp(color, 0.0, 1.0);
  alpha = max(alpha, max(color.r, max(color.g, color.b))); // keep it a valid premultiplied colour
  col = vec4(hairColor * hairAlpha + color * mask * (1.0 - hairAlpha), hairAlpha + alpha * mask * (1.0 - hairAlpha));

#elif defined(EFFECT_SOLID)
  vec2 cell = cellOf(vUv, uCells);
  bool on = solidOn(cell);
  // Distance to the nearest cell of the other state, as the name's SDF (a boundary cell is ±0.5).
  float best = 99.0;
  for (int j = -SOLID_PAD; j <= SOLID_PAD; j++) {
    for (int i = -SOLID_PAD; i <= SOLID_PAD; i++) {
      vec2 o = vec2(float(i), float(j));
      if (solidOn(cell + o) != on) best = min(best, dot(o, o));
    }
  }
  float d = sqrt(best) - 0.5;
  if (on) d = -d;
  float v = 0.5 + uBreathAmp * noise3(vec3(uSeed, 0.0, uTime * uBreathSpeed));
  float flicker = uFlickerAmount * noise3(vec3(cell * uFlickerScale, uTime * uFlickerSpeed + uSeed));
  if (d >= (v - 0.5) * 3.0 + flicker) discard;
  col = withGrid(vec4(1.0), uCells);

#elif defined(EFFECT_BLOBS)
  // Flat white goo: the cell union, swollen and fused under the hotspot, sagging down in screen space.
  vec2 p = vUv * vec2(uPanelPx.x, uQuadH);
  float h = hotAt(p);
  float k = mix(uKRest, uKMelt, h);
  float dl = uDilateMax * h;
  // Organic lobes where it melts (the reference's bulges), on the shared noise.
  dl += uWobble * h * noise3(vec3(p / uPanelPx.x * uWobbleFreq, uTime * 0.35 + uSeed));
  float d = blobField(p, k) - dl;
  float sag = uDripAmp * uCellPx * h * (0.6 + 0.4 * noise3(vec3(p.x / uPanelPx.x * uDripFreq, uTime * uDripSpeed, uSeed)));
  if (sag > 0.05) d = sminP(d, blobField(p - vec2(0.0, sag), k) - dl, k);
  float aa = max(fwidth(d), 1e-4);
  float a = 1.0 - smoothstep(-aa, aa, d);
  col = vec4(vec3(a), a);

  // Debug overlays (lab only).
  if (uShowField > 0.5) {
    float band = 0.5 + 0.5 * cos(d * 6.2831 * 4.0);
    col = mix(col, vec4(vec3(0.25 + 0.5 * band) * (d < 0.0 ? 1.0 : 0.6), 1.0), 0.7);
  }
  if (uShowCells > 0.5) {
    vec2 g = toGrid(p - 0.5 * uPanelPx);
    vec2 f = fract(g);
    float line = 1.0 - smoothstep(0.0, fwidth(g.x) * 1.5, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
    vec4 tint = cellOn(floor(g)) ? vec4(0.0, 0.35, 0.0, 0.35) : vec4(0.0);
    col = col + tint * (1.0 - col.a);
    col = mix(col, vec4(1.0, 0.2, 0.2, 1.0), line);
  }
  if (uShowHotspot > 0.5) {
    float ring = abs(distance(p, uHot.xy) - uHotRadius);
    col = mix(col, vec4(0.2, 0.6, 1.0, 1.0), (1.0 - smoothstep(0.0, 1.5, ring)) * max(uHot.z, 0.3));
  }
#endif

  fragColor = col;
}
`;

/**
 * BLOBS pre-pass (BLOBS-FIX §4.1): one texel per cell of the tilted grid, on when the flower's
 * coverage × shade over the cell (3×3 samples) is above the threshold.
 */
export const BLOB_CELLS_FRAG = /* glsl */ `
${PANEL_COMMON}
// BLOBS-FIX: a coarse grid, tilted by uGridRot (radians, visual counter-clockwise), centred on
// the panel. Grid coordinates are in cells; the mask texture holds cell (c) at texel c + uMaskM.
uniform float uGridRot;
uniform float uCellPx;
uniform float uMaskM;

vec2 toGrid(vec2 fromCentre) {
  float cs = cos(uGridRot);
  float sn = sin(uGridRot);
  return vec2(dot(fromCentre, vec2(cs, -sn)), dot(fromCentre, vec2(sn, cs))) / uCellPx;
}
vec2 fromGrid(vec2 g) {
  float cs = cos(uGridRot);
  float sn = sin(uGridRot);
  return (g.x * vec2(cs, -sn) + g.y * vec2(sn, cs)) * uCellPx;
}
uniform float uMaskThreshold;
void main() {
  vec2 c = floor(gl_FragCoord.xy) - uMaskM;
  // The silhouette from coverage (at least half the cell), holes from the shading (dark cells).
  float covered = 0.0;
  float sum = 0.0;
  for (int j = 0; j < 3; j++) {
    for (int i = 0; i < 3; i++) {
      vec2 g = c + (vec2(float(i), float(j)) + 0.5) / 3.0;
      vec2 cc = panelToCapture(0.5 + fromGrid(g) / uPanelPx);
      if (isBg(cc)) continue;
      covered += 1.0;
      sum += shade(cc);
    }
  }
  bool on = covered >= 4.5 && sum / max(covered, 1.0) > uMaskThreshold;
  fragColor = vec4(on ? 1.0 : 0.0, 0.0, 0.0, 1.0);
}
`;

/** Debug views (spec §8.1): a capture texture over the capture rect, crop rects drawn on top. */
export const DEBUG_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uTex;
uniform int uMode;          // 0 colour, 1 normals, 2 depth, 3 blob cells
uniform float uCamNear;
uniform float uCamFar;
uniform vec4 uCrops[6];     // per panel crop (capture coords)
uniform float uCropRots[6];
uniform vec2 uCropAspects[6];
uniform int uCropCount;
uniform vec2 uTexelPx;      // capture rect size, CSS px
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec4 t = texture(uTex, vec2(vUv.x, 1.0 - vUv.y));
  vec3 c;
  if (uMode == 0) c = t.rgb;
  else if (uMode == 1) c = t.a > 0.0 ? t.rgb : vec3(0.0);
  else if (uMode == 2) {
    float z = t.r * 2.0 - 1.0;
    float lin = 2.0 * uCamNear * uCamFar / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
    c = t.r > 0.99999 ? vec3(0.0) : vec3(1.0 - (lin - uCamNear) / (uCamFar - uCamNear));
  } else c = vec3(t.r, t.g, 0.0);
  // Crop outlines: map back into each panel's UV and draw its border.
  for (int i = 0; i < 6; i++) {
    if (i >= uCropCount) break;
    vec4 cr = uCrops[i];
    vec2 q = (vUv - cr.xy) / cr.zw - 0.5;
    vec2 a = uCropAspects[i];
    float cs = cos(-uCropRots[i]);
    float sn = sin(-uCropRots[i]);
    q = (mat2(cs, -sn, sn, cs) * (q * a)) / a;
    vec2 edge = abs(q) - 0.5;
    vec2 w = 1.5 / (cr.zw * uTexelPx);
    if (max(edge.x, edge.y) < 0.0 && (edge.x > -w.x || edge.y > -w.y)) c = vec3(1.0, 0.25, 0.25);
  }
  fragColor = vec4(c, 1.0);
}
`;

/** Copies the low-resolution cell pass up to the canvas, nearest-neighbour, carrying its depth. */
export const BLIT_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uLowColor;
uniform sampler2D uLowDepth;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec2 t = vec2(vUv.x, 1.0 - vUv.y);
  vec4 c = texture(uLowColor, t);
  if (c.a < 0.5) discard;
  gl_FragDepth = texture(uLowDepth, t).r;
  fragColor = c;
}
`;

/** SOLID pre-pass: one texel per cell (plus a 3-cell margin, so edges see past the panel): on where the flower is and lit. */
export const SOLID_CELLS_FRAG = /* glsl */ `
${PANEL_COMMON}
uniform float uMaskThreshold;
void main() {
  vec2 size = uCells + 6.0;
  vec2 cell = vec2(floor(gl_FragCoord.x), size.y - 1.0 - floor(gl_FragCoord.y)) - 3.0;
  vec2 c = panelToCapture(cellCenter(cell, uCells));
  bool on = !isBg(c) && cellShade(cell, uCells) > uMaskThreshold;
  fragColor = vec4(on ? 1.0 : 0.0, 0.0, 0.0, 1.0);
}
`;
