# BLOBS-FIX — "Building Radio's Future" panel

Supersedes section 4.6 (BLOBS) of `flower-panels-motion-spec.md`. Put this file at `reference/blob-reference/BLOBS-FIX.md`. There is no reference video: section 3 is the full motion description.

**Scope: change the BLOBS panel only.** Do not touch the other panels, the capture pass, layout or the lab shell.

---

## 1. What went wrong

The current build draws a grid of **bevelled, specular, chrome-like tiles** (each cell has its own bump and highlight) with a raw flower crop showing inside the panel. That is not the design.

Remove all of the following from the BLOBS shader:
- height-map normals, bevels, per-cell bumps
- specular, rim and any lighting on the goo surface
- grey tones of any kind
- the raw flower colour showing through the panel

---

## 2. Target look (rest state)

Match the Figma **Union** shape: file `MAeeEAh3liNy9GGgvPD6eK`, frame `BLOBS` (node `1310:549`), shape `Union` (node `1309:514`). Pull a screenshot with the Figma MCP and use it as the visual target.

It is:
- **A union of rectangles** that together form a blocky silhouette of the flower: the cells of a coarse grid, merged into one shape.
- **Flat pure white** on pure black. Nothing else.
- **Rounded corners**, both outer (convex) and inner (concave), with a small radius (about 12–15% of a cell).
- **Rectangular holes** inside the silhouette (black slots) where cells are off.
- **Rotated** about −35° (the crop is tilted, so the whole grid of rectangles is tilted).
- **Coarse:** roughly 6–9 cells across the panel. Much coarser than the PIXELS panel.
- **Smooth anti-aliased edges.** This panel is vector-like, not pixelated. Render it at **full resolution**, not the half-res nearest-neighbour effects layer.
- The shape may **overhang the bottom edge** of the panel slightly, as it does in Figma (`overflow` slider). Otherwise it is clipped to the panel rect.

---

## 3. Target motion

The motion is modelled on a white wordmark on black that melts locally and recovers. In words:

1. Most of the time the shape is **crisp**: its true rest shape.
2. A **melt hotspot**, a soft region about 40% of the shape's width, **travels slowly across the shape** (left part, then right part, then back), about an **8 s loop**.
3. Inside the hotspot the shape **swells and liquefies**: strokes thicken, neighbours **merge**, holes **shrink and close** (counters of a and b fill in), corners round off heavily, edges bulge into lobes.
4. The **bottom edge sags and drips**: it becomes a wavy puddle with lobes hanging below the baseline, strongest under the hotspot.
5. When the hotspot moves on, that area **returns exactly to its crisp rest shape**. No drift or accumulation.
6. Motion is **smooth and continuous**. This panel is the **one exception** to the stepped-motion rule. Run it at full frame rate while the panel is visible. The underlying cell mask stays fixed; only the goo moves.

**One 8 s loop, beat by beat** (times approximate; tune in the lab):

| Time | What the viewer sees |
|---|---|
| 0.0–1.0 s | Crisp rest shape. Bottom edge already slightly wavy on the left. |
| 1.0–2.5 s | Hotspot on the left third. Left rectangles swell and fuse into one mass; the slots there shrink to small ovals, then close. Bottom-left sags into a lumpy puddle. |
| 2.5–3.5 s | Left side recovers to crisp rectangles while the hotspot slides right. |
| 3.5–5.5 s | Hotspot on the right third. Right rectangles bulge upward into a rounded lobe; right-side slots shrink; the bottom sags under it. |
| 5.5–6.5 s | Hotspot passes back through the middle: middle slots briefly close and the middle rectangles fuse. |
| 6.5–8.0 s | Everything returns to crisp; a little leftover wave on the bottom-left, then the loop repeats. |

Feel: thick and slow, like warm wax, not splashy. Holes close by **shrinking**, never by sliding. Nothing ever detaches as a separate droplet.

Applied to our panel: the rest state is the Figma Union. The hotspot wanders across the rectangles, merging neighbouring rectangles, closing the black slots, and making the lower edge sag in screen-space "down", then everything snaps back to the clean rectangles.

---

## 4. How to build it

### 4.1 Cell mask (CPU or a tiny pre-pass, computed once)
- Take the flower capture through this panel's crop (`cropX/Y/zoom`, `cropRot` ≈ −35°).
- Divide into a **coarse** grid (`cellsAcross` ≈ 8). Each cell is **on** if the flower's coverage (alpha / non-background depth) × shade is above `maskThreshold`. Shadowed or gap cells become holes; this is how the 3D shading shows up here.
- Store as a small texture or a uniform array. With a static flower this is computed once.

### 4.2 Field (fragment shader, full res)
In crop space (rotated with the grid), for each pixel, loop over the **5×5 neighbouring cells** and combine **rounded-rect SDFs** with polynomial smooth-min:

```glsl
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float h  = hotspot(pScreen, uTime);          // 0..1, soft travelling region
float k  = mix(uKRest, uKMelt, h);            // small at rest -> rounded inner corners only
float dl = uDilateMax * h;                    // swelling inside the hotspot

float d = 1e5;
for (int j = -2; j <= 2; j++)
for (int i = -2; i <= 2; i++) {
  vec2 c = baseCell + vec2(i, j);
  if (!cellOn(c)) continue;
  vec2 q = pCell - (c + 0.5);
  d = smin(d, sdRoundBox(q, vec2(0.5 - uCorner), uCorner), k);
}
d -= dl;
```

- At rest (`h = 0`) a small `uKRest` plus `uCorner` reproduces the Figma look: crisp rectangles, softly rounded inner and outer corners, holes intact.
- In the hotspot, a larger `k` and the dilation make rectangles flow together and holes close.

### 4.3 Sag and drip
Union the shape with a copy of itself shifted **down in screen space** by a wavy amount, so material hangs below lower edges:

```glsl
float sag = uDripAmp * h * (0.6 + 0.4 * noise(pScreen.x * uDripFreq, uTime * uDripSpeed));
float dDown = field(pScreen - vec2(0.0, sag));   // same field, sampled higher up
d = smin(d, dDown, k);
```

(Compute `field()` once as a function and call it twice. It's still cheap: ~330×260 px × 50 SDFs.)

### 4.4 Hotspot
- Centre moves along a slow path across the panel: by default a left↔right sweep with a little vertical noise, `uHotspotPeriod` ≈ 8 s. A `wander` mode follows shared noise instead.
- Falloff: `h = smoothstep(uHotspotRadius, 0.0, distance(p, centre))`, eased so it fades in and out.
- Per-panel seed so it doesn't line up with other motion.

### 4.5 Output
```glsl
float aa = fwidth(d);
float a  = 1.0 - smoothstep(-aa, aa, d);
gl_FragColor = vec4(vec3(1.0), a);   // white goo, transparent elsewhere (black page shows through)
```

### 4.6 Front panel and interaction
- When BLOBS is the front panel: slower hotspot, slightly larger `uKMelt`.
- Hover: the hotspot moves toward the cursor (`followCursor`).
- Reduced motion: `h = 0` everywhere (crisp Figma shape, no melt).

---

## 5. Lab controls (`/lab/flower` → BLOBS folder)

Replace the old BLOBS controls with:

| Control | Range | Default |
|---|---|---|
| `cellsAcross` | 4–16 | 8 |
| `cropX`, `cropY`, `cropZoom` | — | from Figma |
| `cropRot` | −90–90° | −35° |
| `maskThreshold` | 0–1 | 0.35 |
| `corner` (radius, cell units) | 0–0.5 | 0.14 |
| `kRest` | 0–0.5 | 0.08 |
| `kMelt` | 0–2 | 0.9 |
| `dilateMax` (cell units) | 0–1 | 0.45 |
| `hotspotRadius` (panel widths) | 0.1–1 | 0.4 |
| `hotspotPeriod` (s) | 2–20 | 8 |
| `hotspotPath` | sweep / wander | sweep |
| `dripAmp` (cell units) | 0–2 | 0.6 |
| `dripFreq` | 0–10 | 3 |
| `dripSpeed` | 0–2 | 0.4 |
| `overflow` (px below panel) | 0–80 | 34 |
| `followCursor` | toggle | on |
| `meltPreview` | 0–1 | — (forces `h` everywhere; for tuning) |

Debug toggles: `showCells` (grid + on/off cells), `showHotspot` (circle), `showField` (SDF as greyscale bands).

---

## 6. Done when

1. With `meltPreview = 0` and the hotspot paused, a side-by-side with the Figma `Union` (node `1309:514`) matches: flat white, tilted rectangles, rounded corners, black slots, similar cell count. No bevels, no highlights, no grey, no flower colour.
2. Playing, the motion follows the beat table in section 3: a region melts, rectangles merge, slots close, the bottom sags into wavy lobes, and the area returns exactly to the crisp shape after the hotspot passes.
3. Nothing outside the BLOBS panel changed.
4. Panel GPU time is still within budget (check with the perf overlay).

Show the Figma screenshot and the lab render side by side, and list any differences, before calling it done.
