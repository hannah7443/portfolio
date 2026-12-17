# Flower panels (archived)

The flower head shown as five shader panels plus a plain Center window, instead of the glass windows:

| Panel | Effect | Window |
|---|---|---|
| GLASS | glass, from the homepage, slightly magnified | FIG TREE |
| BLOBS | solid cells with pops, as in the name; the "goo" style is kept too | BUILDING RADIO'S FUTURE |
| DOTS | dots | PLAYGROUND |
| DITHER | dither | ABOUT |
| PIXELS | pixels, hung under Center | CONTACT |

The last version had tilted 3D cards at staggered depths (modelled on `depth.png`, which is no longer
here) with the plain 3D flower drawn wherever no card covers it.

`app/_archive` is a private folder, so Next.js makes no route from it. It is also left out of `tsconfig.json` and
ESLint, so nothing here is type-checked, linted or built.

## What's where

- **Shaders: still live, for reuse** in `app/lib/shaders/flowerPanels/`
  - `panelCommon.ts`: the shared GLSL (uniforms, noise, ladder) and `PANEL_VERT`, a vertex shader with optional perspective tilt (`uTilt`, `uPersp`).
  - `panelFrag.ts`: `PANEL_FRAG`, a fragment shader with one effect per `#define EFFECT_*`: PIXELS, DITHER, DOTS, GLASS, BLOBS (goo), SOLID and UNDERLAY. It also has `BLOB_CELLS_FRAG`, `SOLID_CELLS_FRAG`, `BLIT_FRAG` and `DEBUG_FRAG`.
- **Archived here**
  - `engine.ts`: the renderer. It captures the head, runs the cell-effect and full-resolution passes, adds the underlay and keeps time.
  - `flowerConfig.ts`: all parameters and their defaults.
  - `panelLayout.ts`: the layout, plus `projectPoint`, `unprojectPoint` and `tiltCss`.
  - `capture.ts`: the head capture.
  - `bridge.ts`: hands the live scene and camera from `FlowerThree` to the engine.
  - `FlowerPanels.tsx`: the DOM side (borders, labels, links and connector lines).
  - `lab/`: the `/lab/flower` page, its client and its adjuster panel (`FlowerLabPanel.tsx`), as they were with the panels.
  - `integration.patch`: the changes to `components/lily/FlowerThree.tsx`, `lib/featureFlags.ts` (`FEATURE_FLOWER_PANELS`) and the `/lab/flower` route that wired the panels in.
  - `reference/`: the motion spec, BLOBS-FIX and the blob motion reference video.

## Restoring

1. Move the files here back to `components/lily/flower/`, and the shaders to `components/lily/flower/shaders/`, or keep the shaders in `lib` and fix the imports.
2. Move `lab/FlowerLabPanel.tsx` back to `app/lab/flower/`.
3. From the repo root, run `git apply portfolio/app/_archive/flower-panels/integration.patch`. It updates `FlowerThree.tsx`, `featureFlags.ts`, `lab/flower/page.tsx` and `lab/flower/FlowerLabClient.tsx`.
4. The imports in the archived files were rewritten for this folder (they point into `components/` and `lib/`), so update them to match wherever you put the files.
