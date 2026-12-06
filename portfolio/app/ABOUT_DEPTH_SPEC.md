# About page: clusters at different depths

Build the About page as one real 3D scene. The six content clusters sit at different depths around a center card. Clicking a cluster swaps its card into the center.

**Reference implementation:** `about-depth-reference.html` (single file, three.js r128 + a DOM overlay). It already follows section 0: photos, squares, sketch lines and the grid room are in one WebGL scene, and labels plus the card are a flat DOM overlay. **Port it directly** into the site's framework (for example a React component that owns the canvas and overlay), and keep the math and tuning values. Notes for the port:
- Swap the global `THREE` script for an npm import. On current three.js, set `texture.colorSpace = THREE.SRGBColorSpace` and `renderer.outputColorSpace = THREE.SRGBColorSpace`, and check that the photo colors still match.
- Dispose of textures, geometries and materials on unmount.
- Earlier versions of the prototype used CSS `preserve-3d` and flickered. That approach is retired.

**Figma:** file `MAeeEAh3liNy9GGgvPD6eK`
- `about-3d` (node `1197:483`): the layout, in a 1728 × 1117 frame. All coordinates below are in this frame's space.
- Cards that replace the center card on click: `duke card` (1210:589 and 1223:630, the same card at two photo sizes), `piano card` (1210:597), `art card` (1210:598), `dj card` (1210:605), `figma cl card` (1210:612), `cafe card` (1210:619). The intro card is `ABOUT-CARD` (1197:510).
- The two duke card frames are the model for how **every** card resizes per photo (§7a).

---

## 0. Rendering architecture (read first)

### Why the CSS version flickers

The prototype puts about 40 photos and labels, hundreds of squares and five huge grid-room planes into CSS 3D (`transform-style: preserve-3d`). The browser has to depth-sort all of those elements with no depth buffer. Planes that are close in z, or that intersect, are split and reordered every frame. The result is photos flashing or vanishing, the center card disappearing, and squares glitching while the camera moves or the mouse hovers. These patterns make it worse, and CSS tweaks can't fully fix it:
- `filter: blur()` on elements inside a 3D context
- `will-change`
- hover transforms
- coplanar squares sitting near photos

**Fix: render all spatial content in WebGL with a real depth buffer, and keep text in the DOM.**

### Layers (bottom to top)

1. **three.js `<canvas>` (`WebGLRenderer`, antialias on, `aria-hidden="true"`).** It holds:
   - the perspective grid room (§2a)
   - every photo, as a textured plane
   - every square cell (§6)
   - the hover sketch lines (§6d)

   With depth testing on, occlusion is always correct, so there's nothing to sort and nothing to flicker.
2. **DOM overlay** (absolutely positioned over the canvas, same letterboxed 1728 × 1117 box). It holds the **label boxes** and the **center card**. These are plain 2D elements: no `preserve-3d`, no 3D transforms, no filters except the label blur.
   - **Labels:** each frame, project the label's 3D anchor through the camera and place it with `transform: translate(x, y) scale(k)`, in the style of `CSS2DRenderer`.
   - **Center card:** sits at z = 0 in the middle, so it barely moves. Project its center the same way, or leave it fixed.

   The overlay always draws above the canvas. That's correct by design, because the placement rules (§6c) never put anything in front of a label or the card. Text stays crisp and selectable, and screen readers can reach it.

### Camera and coordinates

- Use `PerspectiveCamera(fov, 1728/1117, 1, 20000)` with `fov = 2·atan(558.5 / 1600)` in degrees (about 38.5°). Put the camera at `(0, 0, 1600)` looking at the origin. This matches the CSS `perspective: 1600px`, so all the math and z values below carry over unchanged.
- **Frame → three coordinates:** `x₃ = X − 864`, `y₃ = −(Y − 558)` (y flips), `z₃ = z`. CSS `scale(k)` becomes `object.scale.setScalar(k)`.
- **Mouse/idle motion:** rotate one root `Group` (`scene.add(world)`) by `world.rotation.set(rx, ry, 0)`, using the same angles as §8. The grid room is a child of `world` too. No separate context is needed anymore.
- **Fitting:** size the renderer to the letterboxed 1728 × 1117 box (`min(vw/1728, vh/1117)`). Use `setPixelRatio(min(devicePixelRatio, 2))`.

### Materials: opaque only, no transparency sorting

- **Photos:** `PlaneGeometry(w, h)` with a `ShaderMaterial`:
  - `gl_FragColor = texture2D(map, uv, uBias) * uBright`.
  - The **mipmap bias** gives the depth softness: `uBias ≈ blurPx × 0.9`. It's cheap, needs no post-processing, and replaces CSS `blur()`.
  - On hover, tween `uBias → 0` and `uBright → 1` over 0.45s (focus pull).
  - Use the LinearMipmapLinear min filter and `colorSpace = SRGBColorSpace`.
  - The 1px white outline goes in the same shader, at uv-space border width.
  - Photos within a cluster keep their +10px z steps, so they never z-fight.
- **Squares:** colors are **opaque grays**, never alpha. On black, "white at 60%" is just `#999`. Use `gray = alpha` from §5. This removes all transparent-object sorting.
- **Room and sketch lines:** `LineBasicMaterial` / `ShaderMaterial` with `depthTest: true`, `depthWrite: false`, with the room at `renderOrder = −1`.
  - Add `scene.fog = new THREE.Fog(0x000000, 2500, 7600)` so the room's far lines fade like the reference image.
  - Set `fog: false` on the photos and squares, which use their own depth shading.

### Squares as instanced meshes

- **One `InstancedMesh` per group** (or one global mesh with per-instance group matrices), using a unit-quad `PlaneGeometry`.
- **Per-instance attributes:** `aOn` (0/1), `aFill` (0/1), `aStroke` (stroke width as a fraction of the cell), `aGray`.
- **Fragment shader:**
  - `if (aOn < .5) discard;`
  - if inside the border band, output gray;
  - else if `aFill`, output gray;
  - else `discard`.

  Outlined cells are hollow, and photos behind them show through correctly with no blending.
- **Pops and fill flips:** write to `aOn`/`aFill` and set `needsUpdate = true`. No DOM, no transitions, so it's naturally "stepped".
- **Group transform:** goes on the mesh. Squares stay coplanar and touching (§6a). Neighboring cells share edges at the same depth, in the same color, so overlapping pixels are harmless.
- **Lids (§6a):** separate quads parented to the group mesh, rotated ±90° about their hinge edge.

### Hover and click without DOM hit-testing

- **Photos:** a `Raycaster` against the photo meshes on `pointermove`, throttled to one per animation frame. A hit sets `hoverCluster` and drives the focus pull and sketch. A click on a hit calls `select(id)`.
- **Labels:** these are DOM, so they use normal `pointerenter`/`click` handlers.
- **Square-group proximity (§6d):** project each group's 4 corners with `vector.project(camera)` and test the pointer against that box ±26px. Don't raycast thin lines.
- Never put DOM elements in the 3D scene. The old "z = 0 plane swallows clicks" problem goes away.

### Sketch lines (§6d) in WebGL

- On sketch-on, build one `LineSegments` per group from the face rules in §6d, in group-local 3D coordinates: a depth edge goes from `(x, y, 0)` to `(x, y, ±d)`.
- **Per-vertex attributes:**
  - `aT`: 0 at one end, 1 at the other; flip it for lines that "draw from the far end"
  - `aStart`: delay
  - `aDur`: duration
- **Fragment shader:** `if (aT > clamp((uTime − aStart) / aDur, 0., 1.)) discard;`. Each line grows from its origin.
- **Un-hover:** play `uTime` backward over 0.22s with no stagger. Then dispose the geometry.

### Center card swap (DOM)

Replace the CSS `translateZ/rotateY` out-animation with a 2D one: `opacity 0` + `scale(.97)` over 160ms, swap the content and width, then back over 200ms. The `.pulse` on the clicked cluster becomes a 1.035× scale tween on its photo meshes.

### Fallback

If `WebGLRenderer` can't be created, or the visitor prefers reduced motion, render the flat Figma layout as plain DOM images with `depthK = 0`, no camera motion and no pops.

### Order of work for Claude Code

1. Build the canvas, the camera and the root `world`, then the room. Check that the vanishing point is centered.
2. Add the photos at their §4 depths using §3 placement. Check that the layout matches Figma at rest.
3. Add the DOM overlay for labels and the card, with projection each frame.
4. Add the square groups (originals + floating planes) as instanced meshes, then pops and flicker.
5. Add the raycast hover, focus pull, sketch lines and click/card swap.
6. Check: move the mouse in fast circles for 30s over every cluster, in Chrome, Safari and Firefox on a real GPU. **Zero** flashes or disappearing photos, card or squares.

## 1. Why the flat Figma version doesn't read as depth

Before this change, every cluster was drawn at the same scale, sharpness and brightness. A few of the pillar squares used Figma 3D rotations, each with its own improvised perspective. Nothing agreed on a single camera, so the eye read it all as one flat plane.

Depth reads when **everything is projected by one camera**:

1. **Real z-positions and one shared perspective.** The photos, squares and grid live in one WebGL scene under one camera, and the labels and card follow it through projection, so they all shift together.
2. **Motion parallax.** The camera tilts slightly with the mouse, and drifts slowly when idle. Near layers move more than far ones. This is the strongest cue, and a static Figma frame can't show it.
3. **Atmospheric cues scaled by z.** Far layers are slightly smaller, dimmer and softer (blurred). Near layers are slightly larger and a touch soft. The hero plane (z = 0) is the only fully sharp one.
4. **Square planes woven between the images.** Your original groups sit slightly in front of or behind their cluster's photos, with a tilt. Dozens of extra tilted grid planes pop on and off around each cluster at different depths, some overlapping the photos and some hidden behind them, like the reference video. The occlusion makes the photos read as objects in 3D space. On hover, wireframe cube faces sketch out of the squares.
5. **Focus pull on hover.** Hovering a cluster removes its blur/dimming. It does **not** move the cluster in z. An earlier z-lift made photos pass through nearby square planes and flicker.

## 2. Scene setup

```
<div class="about-stage">   letterboxed 1728×1117, centered
 ├ <canvas>                 three.js — scene
 │   └ world (Group)        rotation ← mouse/idle (§8)
 │      ├ room (LineSegments, renderOrder −1, fogged)
 │      ├ cluster Groups ×6 (position/scale from §3; photo meshes at +10px z steps)
 │      ├ square groups (InstancedMesh each; originals parented to their cluster or world, floating planes in world)
 │      └ sketch LineSegments (built on hover)
 └ <div class="overlay">    DOM, pointer-events only on labels/card
     ├ .lab ×6              projected each frame (CSS2D-style)
     └ .card                center card (z = 0)
```

### 2a. Perspective grid room (background)

The whole scene sits inside a centered wireframe tunnel. Its vanishing point is screen center, modeled on a classic one-point-perspective grid room. In WebGL it's simply part of `world`, and the depth buffer keeps it behind everything, with no separate layer needed.

```
ROOM = { hw: 1500, hh: 1000, front: 300, back: -6000, cell: 250 }   // half-width, half-height, z range, grid cell (three units = px)
```

- **Geometry:** one `LineSegments`, three coordinates around the frame center.
  - **Floor (y = −hh) and ceiling (y = +hh):** lines along z every `cell` in x, plus lines across x every `cell` in z, for z from `front` to `back`.
  - **Left (x = −hw) and right (x = +hw) walls:** lines along z every `cell` in y, plus cross lines every `cell` in z.
  - **Back opening (z = back):** only its rectangle outline, no grid, so the far end reads as an open window like the reference.
- **Look:** `LineBasicMaterial({ color: 0x444444 })`, which is about 26% white on black as an opaque gray. Use `depthWrite: false`, `renderOrder: −1` and scene fog (2500 → 7600) so the rings fade toward the back. Equal 3D spacing produces the reference's compressing rings and radiating lines automatically.
- **Size:** the room must contain all content. The farthest floating planes (z ≈ −1100) are pushed outward by the placement compensation, up to about 1.7× from center, so `hw`/`hh` must exceed `864 × 1.7` and `558 × 1.7`. `front` (300) must be in front of the nearest content (about +260).
- **Toggle:** `room.visible`.

## 3. Placement math (keeps the Figma layout while adding depth)

Each element has a target screen position (sx, sy) taken from Figma and a depth z (negative = farther away). Place it in world space like this:

```js
const P = 1600, CX = 864, CY = 558, SIZE_COMP = 0.35;
function place(sx, sy, z, w, h) {
  const f = (P - z) / P;              // perspective will scale by P/(P-z); pre-multiply by f so it lands on (sx,sy)
  const k = Math.pow(f, SIZE_COMP);   // partial size compensation: far = a bit smaller, near = a bit bigger
  const X = CX + (sx - CX) * f, Y = CY + (sy - CY) * f;
  return { x: X - CX, y: -(Y - CY), z, scale: k };   // three.js: object.position.set(x, y, z); object.scale.setScalar(scale)
}
```

(The prototype returns a CSS `translate3d … scale` string. Same numbers; above is the three.js form, with y flipped and the object centered on (sx, sy).)

The result is that at rest the page matches the Figma composition. Depth only shows through size, the cues and parallax. `SIZE_COMP` sets how much size changes with depth: 0 is full perspective shrink, 1 means no size change.

A global `depthK` multiplier on every z (slider in the reference, default 1) lets you dial the whole effect up or down. At `depthK = 0` you get the flat Figma layout back.

## 4. Clusters (Figma coords, starting z)

| id | z | bbox [x0,y0,x1,y1] | photos (key, x, y, w, h) | label (x, y, w, h) |
|---|---|---|---|---|
| intro (hero card) | 0 | 527,361,1200,700 | — | — |
| duke | −280 | 82,87,480,377 | duke1 208,87,271,204 · duke2 82,158,173,219 | 237,250,172,86 |
| piano | −460 | 692,58,1107,301 | piano 692,58,314,207 | 892,188,215,113 |
| figma | +90 | 1305,210,1692,575 | figma1 1305,210,209,209 · figma3 1501,221,191,143 · figma2 1511,364,172,211 | 1337,400,189,107 |
| dj | +230 | 141,656,451,995 | wxduvid 182,656,124,221 · wxdu2 141,820,131,175 · wxdu 272,848,179,134 | 287,780,153,68 |
| art | −170 | 677,748,1093,1085 | art1 849,760,244,325 · art2 677,788,187,249 | 771,748,223,122 |
| cafe | −560 | 1378,723,1675,1057 | cafe2 1378,836,166,221 · cafe1 1507,723,168,224 | 1462,925,162,97 |

Photo order is bottom to top, matching the Figma layer order. Keep at least one far cluster and one near cluster on each side of the hero so the parallax is visible in every direction. Store the z values as data so they're easy to tune.

## 5. Depth cues per cluster (from its effective z)

```js
blur   = z < 0 ? -z/400 : z/520            // "px" of softness → photo shader mipmap bias ≈ blur × 0.9; hero forced to 0
bright = clamp(1 + z/1300, 0.5, 1.06)      // photo shader uBright
gray   = clamp(0.95 + z/1600, 0.55, 1)     // square stroke + fill color (opaque gray, NOT alpha)
```

- **Photos:** uniforms on the photo `ShaderMaterial` (§0). Hover tweens bias → 0 and bright → 1 over 0.45s (focus pull), with no z movement.
- **Labels (DOM):** may keep `filter: blur(blur·0.6px) brightness(bright)`. They are flat 2D overlay elements, so filters are safe there. Clear the filter on hover.

## 6. Squares (from Figma) + random fill-in

### 6a. Original squares: one rigid plane per group

The data is the `SQUARES` array in the reference file, pulled from the Plugin API. Each entry has:
- `w`, `h`
- `m`: the Figma `absoluteTransform` relative to the frame, `[t00, t01, tx, t10, t11, ty]`
- `fill`: whether it's white-filled in the design
- `sw`: stroke weight
- `t3`: present only on the three "lid" squares
- `grp`: its Figma group
- `own`: who it belongs to (below)

**Every group is a single rigid plane.** All of a group's squares are instances of one `InstancedMesh` (§0). Depth and tilt go on the mesh, never on individual squares. That's what keeps edges lined up and touching at every camera angle.

Within the group, each instance is positioned at its Figma axis-aligned box center. Its instance matrix includes its 2D rotation `[[t00, t01], [t10, t11]]` (y flipped for three.js).

**Changes from the Figma file:**
- **Gaps closed:** squares that the Figma version separated with slanted connector faces now snap so their edges touch:
  - 1228:834 moves under 1228:831
  - 1228:816 moves right of 1228:813
  - 1228:825 moves left of 1228:822
- **Connector faces removed:** 1228:832, 1228:814 and 1228:823 are gone. Real 3D replaces what they were faking.
- **Lids become real faces:** the three lids (1228:818, 1228:827, 1228:836) are hinged to the edge of the nearest square in their group and folded back 90° (rotate the lid quad ±90° about that edge's axis, going into −z). They now read as the top face of a cube under the shared perspective. At `depthK = 0` they appear edge-on.

**Ownership and depth:**

| Figma group | own | placement |
|---|---|---|
| Group 74, Group 75 (radio) | dj | inside the cluster, at its depth |
| Group 78, Group 76 | duke | inside the cluster |
| Group 80 | piano | inside the cluster |
| Group 77 | figma | inside the cluster |
| Group 75 (artist) | art | inside the cluster |
| pillar-1, Group 79 | ~duke | bridge plane |
| pillar-3 | ~piano | bridge plane |
| pillar-2 | ~cafe | bridge plane |

**Bridge planes:** a bridge group sits at the average of the depths at its two ends. The depth at a point is `target.z × d(p, heroBox) / (d(p, heroBox) + d(p, targetBox))`, using point-to-box distance. The whole plane is then tilted with `rotate3d(−u.y, u.x, 0, θ)`:
- `u` is the unit vector from the hero center to the target center.
- `θ = atan2(−Δz, span)`, clamped to `±MAX_TILT` (24°).
- `span` is the group's extent along `u`.

The near end leans toward the card's depth and the far end toward the cluster's, while the squares stay coplanar and touching.

### 6b. Original groups: tilted, offset and flickering

Each original group that belongs to a cluster gets:
- a z-offset from its cluster's photos, either in front (+90 to +140px) or behind (−70 to −150px). The gap keeps the squares clear of the photo layers, so they never z-fight. The radio cluster's own groups are always behind (−70 to −140px), so the video covers them instead of the other way around.
- the same shared `TILT` as the floating planes (6c), which is 0, so they face the camera

This puts the cluster's own squares on a slightly different plane from its photos, so the photos look like they sit inside a 3D space.

Bridge groups also use the shared `TILT` (at their mid depth) instead of the lean described in 6a, so every square plane on the page faces the same way.

**Flicker:** every 0.7–2.2s, pick one random original group and blink it fully off and back on, 1–2 times. Each off lasts 70–140ms. The blink is instant, with no fade.

### 6c. Floating square planes: the main depth effect

This is modeled on the reference video. Flat square grids float at many depths and angles, tucked in front of and behind the images, popping on and off. Keep `PLANES_LIVE = 24` alive at once.

**Plane styles:**
- **Table (45%):** start from a 3–7 × 3–7 outlined grid, then carve 22–45% of its cells off the edges so the silhouette is never a plain rectangle. About 28% of the remaining cells are filled. Cells are 11–22px.
  - **Carving:** repeatedly remove an edge cell, preferring corners and ends (cells with ≤ 2 neighbors) 80% of the time. Undo any removal that would split the shape (BFS connectivity check). This produces stepped, notched outlines like the reference video.
- **Blocks (55%):** a 4-connected walk of 2–8 squares, about 70% filled. Cells are 16–44px. 35% of these are biased into 2-wide vertical strips.

Neighboring cells overlap by one stroke width (cell pitch = cell − stroke), so lines are shared and edges always line up. The stroke is 4.5% of the cell size, with a 0.6px minimum. Each plane is one rigid `InstancedMesh`.

**Tilt:** none of their own. Every plane faces the camera (`TILT = { x: 0, y: 0 }`), parallel to the photos. When the camera is centered, every square is a true square, just scaled by its depth. All the apparent tilt comes from the shared camera rotation (mouse and idle sway), so planes and photos always skew together and match the scene's perspective. Variety comes from depth and position only. `TILT` stays in the code as a single global knob if you ever want a constant lean.

**Placement** (screen-space target, then `place()` with perspective compensation):
- **62% hug an image cluster.**
  - Pick the cluster with `CLUSTER_WEIGHT` (dj = 0.35, everything else = 1), so the busy radio cluster gets fewer planes.
  - Pick a random edge of the cluster's bounding box and a point 10–90% along it.
  - Push the plane outward by −35% to +55% of its own size, so it straddles the edge and partly overlaps the photos.
  - Depth is 50/50 **in front** (`cluster.z + 100…180`) or **behind** (`cluster.z − 100…280`). Planes always stay at least about 70px in z from any photo layer, to avoid z-fighting.
  - Planes in front overlap photo corners. Planes behind get partly hidden by the opaque photos. That occlusion is what makes the image clusters themselves read as 3D.
- **13% peek out from behind the center card,** always at `z = −120…−340`, never in front of it.
- **25% float free** anywhere outside the cluster boxes, at `z = −1100…+260`. These give the deep background field.

**Rejection rules:**
- Reject any plane whose box, padded by 28% of its size to account for tilt, touches a label.
- Reject anything that touches a `KEEP_CLEAR` rect (padded the same way). Currently that's only the WXDU radio video, the top image of the radio cluster: `[170, 644, 318, 889]`.
- Reject anything in front of the card zone.
- **Keep square clusters apart:** grow the candidate's box by 10px and compare it against every live group, original or floating. Reject it if more than `MAX_PLANE_OVERLAP` (8%) of the smaller box is covered. This uses screen-target boxes, so it applies regardless of depth. Planes may still overlap photos, which is the point.
- If no valid spot is found in 90 tries, retry the spawn 0.6–1.4s later, so the live count recovers when space frees up.
- Reject anything off-frame.

**Lifecycle:**
1. **Pop on:** the cells snap on (`aOn = 1`) in random order, 18–45ms apart. Each cell gets its fill state as it appears. Use no fades or transitions, so it feels stepped like the video.
2. **Live:** stay up for 2.6–7s. While the plane is up, the global ambient loop flips one visible cell every 120ms, keeping the fill ratio steady. Flip by writing `aFill` and setting `needsUpdate`.
3. **Pop off:** cells snap off (`aOn = 0`) in random order, 14–32ms apart. Remove the plane and dispose its geometry, then spawn a new one somewhere else 0.15–1.3s later.

Use an `epoch` counter so a reseed cancels all pending timers. On build, stagger the first spawns over 0.2–2.2s.

**Hover:** planes anchored to a cluster count as that cluster's groups. Hovering the cluster fills them and runs the wireframe sketch (6d) on them too.

### 6d. Hover sketch: random faces etched out in lines

This is inspired by shopify.design's 3D mode. It's pure line work, with no filled faces, and hovering does **not** change any square's fill.

**Triggers:**
- Hovering a cluster's photo or label sketches that cluster's groups, its bridge and the planes anchored to it.
- Hovering within 26px of any other group's projected box sketches that group. Project the 4 corners with `vector.project(camera)` once per animation frame.

**Geometry: partial faces, not cubes.** Every time a group is sketched, rebuild its lines with fresh randomness, so each hover looks different. All lines live in one `LineSegments` parented to the group mesh, in group-local coordinates, so they follow the plane. For each square (corners `(x, y)` in local coords):
- **30%** stay flat and grow no lines.
- **The rest** grow 1 face (60%) or 2 faces (40%), chosen from top, right, bottom and left. Each side face is 3 segments: the two depth edges from that side's front corners, `(x, y, 0) → (x, y, dir·d)`, plus the matching edge of the square shifted to `z = dir·d`.
- **18%** also get the whole shifted square outline (4 segments).
- **Direction:** `dir = −1` (back into the screen) 72% of the time, `+1` (toward the viewer) 28%. Depth is `d = min(w, h) × 0.55–1.15`.
- Duplicate segments within a square are merged.

**The "drawing" look (randomized):**
- **Per-segment attributes:** `aT` is 0 → 1 along the segment; for 50% of segments it's flipped, so they draw from the far end. Duration is 0.28–0.6s.
- **Timing:** each square starts at a random time between 0 and 0.7s. Its segments are shuffled, and segment k starts at `t0 + k × random(0.05–0.16) + random(0–0.12)`.
- **Fragment shader:** discards where `aT > progress`, so each line visibly grows. Color is a light gray at about 0.9× the group's gray, `depthTest: true`.
- **Un-hover:** retract all lines over 0.22s with no stagger, then dispose them.

The result is lines appearing scattered across the group in no set pattern, like someone etching them in by hand.

## 7. Click → swap center card

- Clicking a photo (raycast hit) or a label (DOM) in a cluster calls `select(id, photoKey)`.
  - **Clicking a photo** opens that cluster's card on **that photo** in the carousel.
  - **Clicking a label** opens it on the first photo.
  - **Clicking a different photo of the already-open cluster** jumps the carousel to it.
  - **Clicking the active cluster's label again,** the card's "← back" link, or pressing Esc returns to `intro`.
- Selection sequence:
  1. Mark the cluster active. Its DOM label tag inverts to white on black.
  2. Tween the cluster's photo meshes to 1.035× scale and back (300ms), with no z change.
  3. The center card (DOM) animates out: opacity 0 + `scale(.97)`, 160ms. Keep it 2D.
  4. Swap the content, then animate the card back in (200ms).
- Card layout: the photo pane is on the left, and the text pane on the right has the title at the top (Redaction 50 Italic, 34px) and the body (about 12.4px) at the bottom. **The card height is fixed at 339px.**

### 7a. Photo carousel + per-photo resizing

Every card is a carousel through **all the photos of its cluster**. The card resizes to each photo, exactly like the two Figma duke card frames:
- chapel photo: 451 × 339 photo + 222 text pane = **673** wide (1210:589)
- portrait photo: 268 × 339 photo + 226 text pane = **494** wide (1223:630)

**Rule:**
- `photoPaneWidth = round(339 × photoAspect)`
- `cardWidth = photoPaneWidth + textPaneWidth`

The **text pane width is fixed per card**, and the card stays centered on the hero center. On slide change:
- animate the photo pane width and card width together (0.3s, `cubic-bezier(.3,0,.2,1)`)
- crossfade the image (out 0.14s, swap `src`, in)

Text never reflows mid-animation, because the text pane width doesn't change.

**Slides** (`[image, aspect = width/height]`, in order; the first slide is the card's own photo from Figma):

| card | text pane | slides |
|---|---|---|
| intro | 224 | hero (449/337) |
| duke | 222 | duke1 chapel (271/204), duke2 portrait (173/219) |
| piano | 268 | card_piano (449/339) |
| figma | 342 | card_figma classroom (450/338), figma1 campus-leader graphic (1/1), figma2 "introducing" graphic (172/211) |
| dj | 470 | card_dj radio video (180/339), wxdu2 booth (131/175), wxdu storefront (179/134) |
| art | 420 | card_art sketchbook (254/339), art1 gallery (244/325) |
| cafe | 300 | card_cafe bingsoo (254/339), cafe2 laptop (166/221) |

- **Aspect ratios:** use the real exported image dimensions in production. The numbers above come from the Figma frames.
- **Aliases:** a cluster photo that already appears as a card crop opens that slide (`piano→card_piano`, `figma3→card_figma`, `wxduvid→card_dj`, `art2→card_art`, `cafe1→card_cafe`).

**Controls.** Show these only when a card has more than one slide:
- **Arrows:** simple white `<` and `>` in **Geist Sans Light, 40px** (no background, soft dark text-shadow for legibility, about 12px × 10px padding for a comfortable hit area), vertically centered at the left and right edges of the **photo pane**. Use real `<button>`s with `aria-label="Previous photo"` / `"Next photo"`.
- **Dots:** centered at the bottom of the photo pane, 10px up. They're 6px circles: white for the current slide, white at 45% for the others, with a faint shadow. Clicking a dot jumps to that slide.
- **Keyboard:** ← and → cycle through the slides of the open card, wrapping around.
- For the **dj** card, the first slide will be the radio **video**. Autoplay it muted and looped when it's the current slide, and pause it when you leave the slide.

**Card zone:** the widest possible card is dj with the storefront slide: 453 + 470 = 923px. `CARD_ZONE` (used to keep square planes off the card) must be computed from the **widest slide of every card**, plus 24px margin, not from the current card.

Card copy for each card is in the reference file (`CARDS`). Duke card copy comes from Figma (1210:589). Check all copy against Figma before shipping.

## 8. Camera motion

- **Mouse:** `rotateY = (mx − .5) × 9°`, `rotateX = −(my − .5) × 6°`, eased by 0.06 per frame. Apply it to `world.rotation` in radians. The DOM overlay re-projects its anchors after the rotation each frame.
- **Idle** (no pointer movement for 2.5s): slow sine drift, ±3.2° on Y and ±1.6° on X, so the depth shows even before the visitor moves the mouse.
- **`prefers-reduced-motion`:** no drift, no pops and no transitions. The static depth cues still apply. (Or use the flat fallback from §0.)
- **Touch/mobile:** use device tilt only if it's cheap to add. Otherwise keep a gentle idle drift. Below about 800px wide, consider stacking the clusters vertically and dropping the 3D entirely.

## 9. Assets

Export from Figma at 2× as JPEG to `/public/about/`, using these names: `hero, duke1, duke2, piano, figma1, figma2, figma3, wxduvid, wxdu2, wxdu, art1, art2, cafe1, cafe2, card_piano, card_figma, card_art, card_dj, card_cafe`.

The reference prototype used low-res crops. Production needs the real exports. The `card_*` images are the photo halves of the card frames.

## 10. Fonts

- **Card titles:** **Redaction 50 Italic**, 34px, the same font as the Figma cards ("Hi, I'm Hannah!" and "@ Duke" use `Redaction 50 / Italic / 34.07px`). It's free (OFL). Install with `@fontsource/redaction-50` and import `latin-400-italic.css`. The family name is `"Redaction 50"`.
- **Carousel arrows:** **Geist Sans Light (300)**, 40px, white `<` / `>`. Install with `@fontsource/geist-sans` and import `latin-300.css`.
- **Label tags:** a mono font (the reference uses Space Mono).
- **Body text:** the Figma cards use **Geist Medium 14px / 110%**. The reference still uses Inter at about 12.4px. Switch to Geist Medium 14px if it fits the text panes, otherwise keep the width and step down to 13px.

## 11. Acceptance checklist

- [ ] At rest, with the mouse centered and `depthK = 1`, the layout matches `about-3d` within a few px. Near and far clusters differ visibly in size, softness and brightness.
- [ ] Moving the mouse produces clear parallax: dj and figma move opposite to piano and cafe relative to the hero.
- [ ] At `depthK = 0` every original square sits where it does in `about-3d`, except the three snapped squares (compare screenshots). Within every group, edges touch at every camera angle and depth setting.
- [ ] Hovering a cluster, or near any square group, etches random partial faces (not full cubes) out of some of its squares, in a random hand-drawn order, with no fills. Each hover draws a different set. Moving away retracts them.
- [ ] Square clusters never pile on top of each other (at most a small kiss of overlap), at any depth.
- [ ] Nothing ever covers the WXDU radio video. The radio cluster has noticeably fewer planes than the others.
- [ ] Tilted square planes pop on and off continuously (stepped, no fades). They sit both in front of and behind the image clusters, overlapping photo corners or peeking from behind them, and never touch a label or the front of the card.
- [ ] The original groups flicker off and on now and then.
- [ ] Hovering a far cluster makes it sharp.
- [ ] **No flicker, ever:** move the mouse in fast circles for 30s over every cluster and square group, in Chrome, Safari and Firefox on a real GPU. Photos, the center card and squares never flash, disappear or glitch.
- [ ] Rendering uses one WebGL canvas (depth buffer) for photos, squares, sketch lines and the room. Labels and the card are a flat DOM overlay. There's no `preserve-3d` anywhere.
- [ ] Clicking every cluster swaps in the right card, and back/Esc/re-click return to intro. Clicking a specific photo opens the carousel on that photo.
- [ ] Every card with more than one photo shows `<` `>` arrows and dots and cycles through all of its cluster's photos (←/→ keys work too). The card resizes to each photo (fixed 339 height, photo width from its aspect, fixed text pane), matching the two Figma duke card frames.
- [ ] No generated square group covers the center card at any card width.
- [ ] Every cluster is clickable through raycasting, including the far ones (piano, cafe) and through gaps in hollow squares.
- [ ] A centered perspective grid room surrounds everything. Its vanishing point is at screen center when the camera is centered, and it swings with the camera.
- [ ] Runs at 60fps on a laptop: about 35 instanced draw calls for squares, about 14 photo planes and one room `LineSegments`. Reduced-motion and the no-WebGL fallback both work.

## 12. Optional upgrades (not required)

- Animate the camera toward the selected cluster on click, a small dolly of about 40px plus a rotate bias, before the card swap.
