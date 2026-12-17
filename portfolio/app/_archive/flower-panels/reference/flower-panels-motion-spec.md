# Flower Panels — shader windows spec

Build target: the flower on the portfolio home page (React, deployed on Vercel), plus a sandbox route at `/lab/flower` for tuning. The home page and the lab import the **same** module; the lab just adds the adjuster panel.

Design source: Figma file `Portfolio` (file key `MAeeEAh3liNy9GGgvPD6eK`), page **V3**, frame **`panel`** (node `1298-21`). Pull it with the Figma MCP (`get_metadata` / `get_screenshot` / `get_design_context`).

Companion spec: `hannah-shin-motion-spec.md` (the name at the bottom of the page). This piece must share that spec's motion language — see section 2.

> **Before writing code:** inspect the repo to find how the existing 3D flower is built (three.js vs react-three-fiber, how voxels are meshed, whether it already animates). Adapt the plan below to what's there. Do not rebuild the flower. **The stem stays exactly as it is.**

---

## 1. Concept

The flower head is broken into **five floating panels**, each a window into part of the existing 3D flower with its own computational-media effect. Each panel is still a nav link (same destinations as the current panels). Thin wireframe lines join panel corners, like the TouchDesigner "Dynamic Planar Instancing with Procedural Labels" reference. Clicking a panel brings it to the front and the others rearrange.

Do **not** copy the reference's free-floating 3D drift. Our motion is **stepped and grid-snapped**, like the name.

| Figma frame | Label (link) | Effect |
|---|---|---|
| `GLASS` (1310:548) | FIG TREE | Glass bricks: refraction, colour split, blur, specular |
| `BLOBS` (1310:549) | BUILDING RADIO'S FUTURE | Goo: cells merged with smooth-min, lit as a puffy surface |
| `DOTS` (1310:547) | PLAYGROUND | Circles that pop, sized by lighting |
| `DITHER` (1310:546) | ABOUT | Ordered dither of the lit value |
| `PIXELS` (1310:545) | CONTACT | Grey cells on the 6-level ladder, lit per voxel face |
| `Center` (1309:542) | — | Plain, unaffected view of the flower core (no link) |

Connector vectors in the frame: `Vector 1–5` (1310:550–556).

---

## 2. Shared language with the name (reuse the system, not the effects)

- **Same seeded noise + same clock.** Port the name's seeded 3D simplex `noise(x, y, t)` to GLSL. Same seed, same `t` source, so flower and name breathe together. Put shared code in a module both pieces import (e.g. move noise/PRNG out of `lab/name/_lib/` into a shared `_lib`).
- **Discrete steps, never tweens.** Cells flip, sizes jump between levels, layout changes step. No smooth easing on effect values.
- **The 6-level ladder** from `reference/dots-reference/DOTS-FIX.md`. PIXELS greys and DOTS radii both quantize to it.
- **Grid.** Panel cell sizes are integer multiples of the name's letter cell size.
- **Palette.** Same ink and background as the name. Accents used sparingly.
- **Don't double up.** When the name's timeline is in unified `dots`, the DOTS panel should be in a calm state (low pop rate) so the two don't read as copies. Expose the name's current phase to the flower via a shared store.

---

## 3. Architecture: capture → decide → paint

```
[3D flower head] --(1 geometry pass, MRT)--> colorTex, normalTex, depthTex   (rarely)
[JS timeline / layout / input] ------------> uniforms                         (cheap)
[5 panel quads, fragment shaders] ---------> effects canvas                   (per tick)
[DOM buttons + SVG connectors] ------------> labels, focus, clicks, lines
```

### 3.1 Capture (GPU, rarely)
- Render **only the flower head** (put the head on its own layer; stem stays in the normal scene) into one `WebGLRenderTarget` with **2 colour attachments** (`count: 2`): `colorTex` (albedo/lit colour) and `normalTex` (view-space normals packed `n * 0.5 + 0.5`). Attach a `DepthTexture` for `depthTex`. One draw of the geometry gives all three.
- Panels must never be rendered into this target (no feedback loop).
- Voxels must be an `InstancedMesh` or merged geometry — not hundreds of meshes.
- **Static-flower rule:** if the flower and camera don't move, render this target **once** and again only on resize or when the flower/camera changes. Lighting lives in the panel shaders, so a moving light does not require re-capture.
- Resolution: `captureScale` (default 0.5 of the effects canvas). No MSAA on the target. Generate mipmaps on `colorTex` (needed by GLASS blur).

### 3.2 Decide (JS)
Owns: `uTime`, tick counter, panel order, slot positions, per-panel seeds, light direction, hover/active state, quality tier. Writes uniforms only. Never reads pixels back (`readPixels` is banned).

### 3.3 Paint (GPU)
- Five quads (one per panel), not full-screen passes.
- Shared GLSL chunk `panelCommon.glsl`: noise, hash, `ladder()`, cell snapping, crop mapping, `shade()`.
- Each effect is a **separate compiled variant** via `#define EFFECT_*` — no runtime `switch`.
- Draw **front-to-back** with depth test so pixels hidden behind the front panel are skipped. Set `renderOrder` from panel order.
- Effects canvas renders at `effectScale` (default 0.5) and is upscaled with **nearest-neighbour** (`image-rendering: pixelated`, or a final blit with `NearestFilter`). GLASS is the exception (see 4.5) — if half-res glass looks bad, render the GLASS panel to its own full-res target.

### 3.4 Each panel's window into the flower
Each panel has `uCrop` = `(x, y, w, h)` in capture-texture UV, plus `uCropRot`. The crop is **near but not equal to** what's physically behind the panel (offset / zoomed / slightly rotated), giving the fragmented-window look. Starting values come from the Figma frame (DITHER's mock is visibly a rotated crop). Tune in the lab.

```glsl
vec2 panelToCapture(vec2 uv) {
  vec2 c = uv - 0.5;
  c = mat2(cos(uCropRot), -sin(uCropRot), sin(uCropRot), cos(uCropRot)) * c;
  return uCrop.xy + (c + 0.5) * uCrop.zw;
}
```

---

## 4. Shading (the 3D look) and effects

### 4.1 Shared shading
Light **first**, quantize **last**. Sample at the **cell centre** so each cell takes one voxel face's normal.

```glsl
vec2  cellOf(vec2 uv, vec2 cells)    { return floor(uv * cells); }
vec2  cellCenter(vec2 cell, vec2 cells) { return (cell + 0.5) / cells; }

float shade(vec2 cuv) {
  vec3  N = texture(uNormal, cuv).xyz * 2.0 - 1.0;
  float d = linearDepth(texture(uDepth, cuv).r);
  float diffuse = max(dot(N, uLightDir), 0.0);
  float s = uAmbient + (1.0 - uAmbient) * diffuse;          // shadow side stays readable
  s *= mix(1.0, uDepthDarken, smoothstep(uNear, uFar, d));   // farther = darker
  s *= luma(texture(uColor, cuv).rgb);                       // petal vs stamen vs leaf
  return s;
}

float ladder(float v) { return floor(clamp(v, 0.0, 0.9999) * uLevels) / (uLevels - 1.0); } // uLevels = 6
```

**Depth-edge outlines (all cell effects):** compare the depth of the current cell with its right and down neighbours. Above `uEdgeThreshold`, brighten or darken the cell by `uEdgeAmount`. This keeps petal silhouettes visible when both sides land on the same grey.

**Light:** `uLightDir` drifts slowly with shared noise (`lightDriftAmp`, `lightDriftSpeed`). On the front panel it can follow the cursor (`lightFollowsCursor`). Shading that changes while the shape holds still is what sells the 3D.

Background pixels (depth = far) are transparent in every effect.

### 4.2 PIXELS — CONTACT
- Snap to cells. Grey = `ladder(shade(cellCenter))`.
- Threshold breathing (from the name's Solid style): `v = 0.5 + amp * noise(seed, t * 0.35)`. Cells whose shade is below `(v - 0.5) * k` drop out, so edge cells flip on and off.
- Matches the Figma mock: blocky grey levels, with streaky leaf rows at the bottom.

### 4.3 DITHER — ABOUT
- Ordered Bayer dither (`uBayerSize` 4 or 8) of the **lit value**, not raw colour, so dot density follows the form.
- Dither pixel size `uDitherPx` (3–4 px at 1× so it reads).
- Threshold drift on the shared noise, slow.

### 4.4 DOTS — PLAYGROUND
- One circle per cell. Base radius = `ladder(shade) * uRadiusMax` (floor `uRadiusMin`). The 6-level ladder sizes, same as DOTS-FIX.
- **Pop:** each cell has a hashed timer (`hash(cell + seed)`) controlling phase. A pop overshoots to `1 + uPopOvershoot`, shrinks to 0, then regrows, in discrete steps. Rate `uPopRate` (pops/cell/sec). JS only supplies `uTime`.
- Optional (quality tier high): fake sphere normal per dot, lit by `uLightDir`, so dots read as beads. Optional depth shrink.

### 4.5 GLASS — FIG TREE
- A small grid of rounded-box "bricks" (`uBrickCount`, `uBrickSize`, `uBrickRadius`), like the current site's glass panels.
- Brick normal from the rounded-box SDF gradient. Bend the sample UV along it (`uRefract`).
- Chromatic aberration: sample R, G, B with offsets scaled by `uChroma`.
- Blur via `textureLod(uColor, uv, uBlurLod)` on the mipmapped texture — **one sample, no loops**.
- Specular highlight and dark rim on each brick from its own normal and `uLightDir` (`uSpec`, `uRim`).
- Front-panel bonus: one brick acts as a lens following the cursor.

### 4.6 BLOBS — BUILDING RADIO'S FUTURE
- **Pre-pass:** a tiny cell texture (`cellsX × cellsY`, ~64×64) storing per-cell `shade` and on/off (`shade > uBlobThreshold`). The blob shader reads from this, not the capture.
- Each on-cell is a rounded-rect SDF with its centre jittered by noise (`uJitterAmp`, stepped at the tick rate). Combine the 3×3 neighbourhood with polynomial `smin(a, b, uSminK)` so neighbours merge into goo (the Figma `Union` shape).
- Treat the merged field as a height map: normal from the SDF gradient, lit with a soft highlight (`uGooSpec`) so it looks puffy. Inside the blob, blend in the flower's own shade (`uGooFlowerMix`).

---

## 5. Layout, click-to-front, connectors

### 5.1 Slots
- Design **five layouts in Figma**, one per "panel X in front". Each layout gives every panel a rect and a z-order. Until they exist, derive layout 0 from the `panel` frame and generate the others by rotating panels through its positions.
- All rects snap to the grid (`layoutGrid`, default 8 px).

### 5.2 Click behaviour
- **First click** on a non-front panel: it becomes front. All panels move to the new layout in **`layoutSteps` discrete steps** (default 5) over **`layoutDuration`** (default 300 ms), grid-snapped each step — like the outline gallop, no smooth spring.
- The front panel's effect calms down (larger cells, lower pop rate, less jitter) via a `uFront` uniform.
- **Second click** on the front panel navigates. Its label changes to `LABEL →`.
- Hover: a one-step nudge (1 grid unit) and a faster tick on that panel.

### 5.3 DOM layer (required)
- Each panel has a real `<a>` (or `<button>` that then navigates) absolutely positioned over its quad, with the label text visible in the same style as now (monospace, white chip, grey text).
- Keyboard: Tab moves between panels. Enter = bring to front, Enter again = open. Visible focus ring.
- `aria-label` = destination name. The canvas is `aria-hidden`.

### 5.4 Connectors
- SVG overlay. Lines join corresponding corners of neighbouring panels (match `Vector 1–5` in Figma). Recompute at each layout step. 1 px, white at ~70%.

---

## 6. Timing

- **Tick rate:** effects update at `tickHz` (default 12). Use on-demand rendering (`frameloop="demand"` in r3f, or manual `invalidate()`): request a frame on each tick, at each layout step, and on input. **No continuous 60 fps loop.**
- `uTime` is time-based (from `performance.now()` through the shared clock), not frame-based.
- Per-panel seeds offset the noise so panels never move in sync.
- Phase coupling with the name is optional (`coupleToName` toggle): when the name hard-cuts, the panels can step their tick once at the same moment.

---

## 7. Performance

Budgets (measure, don't guess): panel layer ≲ 2 ms GPU on a MacBook Air–class machine, ≲ 6 ms on a mid-range phone.

Rules:
1. One geometry pass (MRT) for capture; re-capture only when needed.
2. On-demand rendering at the tick rate.
3. Effects at half resolution with nearest upscale. DPR cap 1.5 for the effects canvas.
4. BLOBS reads the per-cell texture. GLASS blurs with `textureLod`, no loops.
5. Quads only, front-to-back, depth-tested, `#define` variants.
6. Pause when offscreen (IntersectionObserver) or the tab is hidden.
7. No per-frame allocations. No `readPixels`.

**Quality tiers** (auto via drei `PerformanceMonitor`, override in the lab):

| Tier | Changes |
|---|---|
| high | everything, sphere-shaded dots, goo lighting, cursor lens |
| medium | flat dots, goo lit by flower shade only, `effectScale` 0.5 |
| low | `effectScale` 0.33, `tickHz` 8, glass without chroma split, 3 panels on narrow screens |
| static | one still render of the panels, no ticking (very weak devices) |

**Drop order if over budget:** flower rotation/parallax → glass blur (keep refraction) → sphere dots → goo lighting → panel count on mobile. **Never drop:** the normals buffer, the moving light, stepped motion.

**Reduced motion** (`prefers-reduced-motion: reduce`): freeze `uTime`, no pops, layout changes are instant (one step). Shading and the 3D look stay.

**Mobile / narrow:** 3 panels (CONTACT, ABOUT, PLAYGROUND by default) or a vertical stack; decide in the lab.

---

## 8. Lab: `/lab/flower`

A sandbox route that renders the real flower module plus an adjuster panel. Use `leva` (or match whatever the name lab uses — check `/lab/name` first and reuse its panel component and styling so both labs feel the same). Dev and preview builds only; excluded from production nav.

### 8.1 Controls

**Global**
- `paused` (toggle), `timeScale` (0–3), `scrubT` (slider, scrubs `uTime`)
- `tickHz` (2–60)
- `qualityTier` (auto / high / medium / low / static)
- `effectScale` (0.25–1), `captureScale` (0.25–1), `dprCap` (1–3)
- `coupleToName` (toggle)
- `reducedMotionPreview` (toggle)

**Light & shading**
- `lightAzimuth` (0–360°), `lightElevation` (−90–90°)
- `lightDriftAmp` (0–45°), `lightDriftSpeed` (0–1)
- `lightFollowsCursor` (toggle)
- `ambient` (0–1), `depthDarken` (0–1), `near` / `far`
- `levels` (2–8, default 6)
- `edgeThreshold`, `edgeAmount` (−1–1)

**Per panel** (folder per panel: PIXELS, DITHER, DOTS, GLASS, BLOBS)
- `enabled`
- `cropX`, `cropY`, `cropZoom`, `cropRot`
- `cellSize` (in multiples of the name's cell size)
- `seed`
- PIXELS: `breathAmp`, `breathK`
- DITHER: `bayerSize` (4/8), `ditherPx`, `thresholdDrift`
- DOTS: `radiusMin`, `radiusMax`, `popRate`, `popOvershoot`, `sphereShade` (toggle)
- GLASS: `brickCount`, `brickSize`, `brickRadius`, `refract`, `chroma`, `blurLod`, `spec`, `rim`, `cursorLens` (toggle)
- BLOBS: `blobThreshold`, `sminK`, `jitterAmp`, `gooSpec`, `gooFlowerMix`

**Layout**
- `frontPanel` (select) — forces a layout
- `layoutSteps` (1–12), `layoutDuration` (0–1000 ms), `layoutGrid` (1–32 px)
- `showConnectors` (toggle), `connectorOpacity`

**Debug views**
- `view`: final / colorTex / normalTex / depthTex / blobCellTex
- `showGrid` (toggle), `showCropRects` (draws each panel's crop on the capture view), `showPanelBounds`
- `perfOverlay` (toggle; `stats-gl` or `r3f-perf`)

**Actions**
- `Copy params as JSON` — copies current values so they can be pasted into `flowerConfig.ts` (the defaults the home page ships with).
- `Reset to defaults`
- `Re-capture flower` (forces the capture pass)

### 8.2 Keys (match the name lab)
- `1`–`5` force the front panel (PIXELS, DITHER, DOTS, GLASS, BLOBS)
- `0` resume automatic behaviour
- Space pause
- `G` toggle grid, `V` cycle debug view

---

## 9. File layout (suggested; adapt to the repo)

```
_lib/shared/          noise.ts, prng.ts, ladder.ts, noise.glsl (shared with the name)
flower/
  FlowerPanels.tsx    capture + quads + DOM + connectors
  capture.ts          MRT target, re-capture logic
  layout.ts           slots, stepped transitions, front state
  flowerConfig.ts     shipped defaults (pasted from the lab)
  shaders/
    panelCommon.glsl
    panel.vert
    panel.frag        #ifdef EFFECT_PIXELS / DITHER / DOTS / GLASS / BLOBS
    blobCells.frag    per-cell pre-pass
app/lab/flower/page.tsx   lab route with adjusters
```

---

## 10. Build order

1. Inspect the existing flower. Split head from stem (layers). Capture pass with MRT + depth. Lab route with the debug views (colorTex / normalTex / depthTex).
2. One panel quad showing a plain crop. `uCrop` controls in the lab.
3. Shared shading + PIXELS. Light controls. Check that voxel faces read as distinct greys.
4. Tick clock + on-demand rendering + perf overlay.
5. DOM buttons, slots, stepped click-to-front, connectors.
6. DITHER, then DOTS.
7. BLOBS (cell pre-pass first).
8. GLASS.
9. Quality tiers, reduced motion, mobile layout.
10. Tune in the lab, "Copy params as JSON" into `flowerConfig.ts`, swap in the Figma-designed slot layouts.

---

## 11. Decisions for Hannah

- Does the flower stay static (cheapest), or keep a slight rotation / cursor parallax?
- Click behaviour: two-click (front, then open) as specced, or one-click opens immediately?
- Which 3 panels on mobile, or a stacked layout?
- How strongly to couple the flower's ticks to the name's timeline.
