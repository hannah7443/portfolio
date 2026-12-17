import { NOISE_GLSL } from "../../shared/noiseGlsl";

// Shared GLSL for every panel (flower spec §3.3, §4.1): uniforms, noise, the 6-level ladder,
// cell snapping, crop mapping and shade(). Light first, quantize last; sample at cell centres so
// a cell takes one voxel face's normal.
//
// Conventions: panel UV is 0–1 with y DOWN (vUv). Capture coordinates are 0–1 across the capture
// rect, also y down; cap() flips them for texture lookups.

export const PANEL_COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uPerm;
uniform sampler2D uColor;
uniform sampler2D uNormal;
uniform sampler2D uDepth;

uniform float uTime;
uniform float uSeed;
uniform vec4 uCrop;      // x, y, w, h in capture coordinates
uniform float uCropRot;  // radians
uniform vec2 uCells;     // cell count across the panel
uniform vec2 uPanelPx;   // panel size, CSS px
uniform vec3 uLightDir;  // view space, normalized
uniform float uAmbient;
uniform float uDepthDarken;
uniform float uNear;
uniform float uFar;
uniform float uLevels;
uniform float uEdgeThreshold;
uniform float uEdgeAmount;
uniform float uCamNear;
uniform float uCamFar;
uniform float uFront;    // 1 on the front panel
uniform int uQuality;    // 0 low, 1 medium, 2 high
uniform vec2 uCursor;    // panel UV, or -1 when the cursor isn't over this panel
uniform float uShowGrid;

in vec2 vUv;
out vec4 fragColor;

${NOISE_GLSL}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

/** Panel UV → capture coordinates: offset / zoomed / rotated crop (spec §3.4), aspect-correct. */
vec2 panelToCapture(vec2 uv) {
  vec2 aspect = vec2(uPanelPx.x / max(uPanelPx.y, 1.0), 1.0);
  vec2 c = (uv - 0.5) * aspect;
  float cs = cos(uCropRot);
  float sn = sin(uCropRot);
  c = mat2(cs, -sn, sn, cs) * c;
  c /= aspect;
  return uCrop.xy + (c + 0.5) * uCrop.zw;
}

vec2 cap(vec2 c) { return vec2(c.x, 1.0 - c.y); }
bool inCapture(vec2 c) { return all(greaterThanEqual(c, vec2(0.0))) && all(lessThanEqual(c, vec2(1.0))); }

float rawDepth(vec2 c) { return inCapture(c) ? texture(uDepth, cap(c)).r : 1.0; }
bool isBg(vec2 c) { return rawDepth(c) > 0.99999; }

/** Depth 0 (nearest point of the head) … 1 (farthest); 1 for background. */
float depth01(vec2 c) {
  float d = rawDepth(c);
  if (d > 0.99999) return 1.0;
  float z = d * 2.0 - 1.0;
  float lin = 2.0 * uCamNear * uCamFar / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
  return clamp((lin - uCamNear) / (uCamFar - uCamNear), 0.0, 1.0);
}

float shade(vec2 c) {
  vec4 nt = texture(uNormal, cap(c));
  vec3 N = normalize(nt.xyz * 2.0 - 1.0);
  float diffuse = max(dot(N, uLightDir), 0.0);
  float s = uAmbient + (1.0 - uAmbient) * diffuse;           // shadow side stays readable
  s *= mix(1.0, 1.0 - uDepthDarken, smoothstep(uNear, uFar, depth01(c))); // farther = darker
  s *= nt.a;                                                  // petal vs stamen
  return s;
}

float ladder(float v) { return floor(clamp(v, 0.0, 0.9999) * uLevels) / (uLevels - 1.0); }

vec2 cellOf(vec2 uv, vec2 cells) { return floor(uv * cells); }
vec2 cellCenter(vec2 cell, vec2 cells) { return (cell + 0.5) / cells; }

/** shade() at a cell's centre, with the depth-edge outline: brighten/darken where depth jumps to the right or below. */
float cellShade(vec2 cell, vec2 cells) {
  vec2 c0 = panelToCapture(cellCenter(cell, cells));
  float s = shade(c0);
  float d0 = depth01(c0);
  float dr = depth01(panelToCapture(cellCenter(cell + vec2(1.0, 0.0), cells)));
  float dd = depth01(panelToCapture(cellCenter(cell + vec2(0.0, 1.0), cells)));
  if (max(abs(d0 - dr), abs(d0 - dd)) > uEdgeThreshold) s += uEdgeAmount;
  return clamp(s, 0.0, 1.0);
}

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float smin(float a, float b, float k) {
  k = max(k, 1e-4);
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

/** Debug: thin red lines on the cell grid. */
vec4 withGrid(vec4 col, vec2 cells) {
  if (uShowGrid < 0.5) return col;
  vec2 f = fract(vUv * cells);
  vec2 px = uPanelPx / cells;
  if (f.x * px.x < 1.0 || f.y * px.y < 1.0) return vec4(1.0, 0.2, 0.2, 1.0);
  return col;
}
`;

export const PANEL_VERT = /* glsl */ `
precision highp float;
uniform vec4 uRect;      // x, y, w, h in container CSS px
uniform vec2 uViewport;  // container CSS px
uniform float uZ;        // clip-space depth: front panels nearer
uniform vec4 uTilt;      // yaw, pitch (radians), origin (share of the rect): the card's 3D turn
uniform float uPersp;    // px; 0 = flat
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = vec2(uv.x, 1.0 - uv.y);
  // As CSS draws the card (panelLayout projectPoint): rotateY, rotateX, perspective about the origin.
  vec2 o = uRect.xy + uTilt.zw * uRect.zw;
  vec2 q = (vUv - uTilt.zw) * uRect.zw;
  float x1 = q.x * cos(uTilt.x);
  float z1 = -q.x * sin(uTilt.x);
  float y2 = q.y * cos(uTilt.y) - z1 * sin(uTilt.y);
  float z2 = q.y * sin(uTilt.y) + z1 * cos(uTilt.y);
  float w = uPersp > 0.0 ? max(0.05, 1.0 - z2 / uPersp) : 1.0;
  vec2 px = o + vec2(x1, y2) / w;
  // Clip w = w keeps the card's texture perspective-correct; depth stays the panel's own uZ.
  gl_Position = vec4(px.x / uViewport.x * 2.0 - 1.0, 1.0 - px.y / uViewport.y * 2.0, uZ, 1.0) * w;
}
`;
