"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { LiquidGlass } from "apple-liquid-glass-webgl";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import GlassWindows, { type Artboard } from "./GlassWindows";
import { HoverFigTreeProvider, useHoverFigTree, type HoverOverlayId } from "../spline/HoverFigTreeContext";
import {
  HoverPlaygroundClickCatcher,
  HoverPlaygroundLinks,
  HoverPlaygroundVisual,
} from "../spline/HoverPlayground";
import { PlaygroundVideoOverlay } from "../spline/PlaygroundVideoOverlay";
import { HoverAboutClickCatcher, HoverAboutLinks } from "../spline/HoverAbout";
import { isAnther, isPetal, isStemPart, MODEL_URL, prepareLily } from "./lily";
import { HoverFigTreeCard } from "./HoverFigTreeCard";
import { HoverRadioCard } from "./HoverRadioCard";
import { HoverAboutCard } from "./HoverAboutCard";
import {
  ABOUT_ANTHERS,
  ABOUT_POLAR_DEG,
  FIG_TREE_SHIFT,
  FIGMA_ANTHERS,
  FIGMA_PETALS,
  FLOWER_SWEEP_VAR,
  NAV_WINDOWS,
  RADIO_SHIFT,
} from "./navWindows";

// The homepage lily in plain three.js (it replaced the Spline scene in
// components/spline/FlowerScene.tsx, which is kept but no longer used).
// Framing, lighting and cursor follow mirror the Spline version. The glass
// nav windows (GlassWindows) float over it, refracting the live scene.
// Also mounted on /lab/flower as a test bed.

// --- Camera: same numbers as cameraFollow.ts, except the zoom ---------------
const MAX_SWEEP_DEGREES = 35;
const FOLLOW_DAMPING = 0.08;
/** Camera distance as a share of the authored one; lower = closer = bigger flower (the old Spline homepage used 0.7). The glass windows scale with it. */
const ZOOM_FACTOR = 0.68;
const VERTICAL_PAN = -150;
export const BASELINE_CAMERA = new THREE.Vector3(
  81.698,
  1449.223 + VERTICAL_PAN,
  1104.988,
);
const BASELINE_TARGET = new THREE.Vector3(
  -6.742,
  718.736 + VERTICAL_PAN,
  122.155,
);
/**
 * Where the homepage camera actually points. cameraFollow.ts orbits around
 * BASELINE_TARGET and calls lookAt() on it, but Spline's own OrbitControls
 * re-aims the camera at the scene's authored orbit target every time it
 * renders, so what's on screen looks here instead (read from the live
 * Spline camera). Matching it keeps the flower framed the same.
 */
export const RENDERED_LOOK_AT = new THREE.Vector3(5.6, 731.62, 140.05);

// --- Lighting: read from the live Spline scene's three.js objects ----------
// (The GLB's exported light pointed the wrong way — this is what Spline
// actually renders with.) Intensities are three.js units, as Spline uses them.

/** Spline's "ambient" is a hemisphere light: light grey from above, mid grey from below — that's what separates upward faces from side/under faces. */
export const HEMI = { sky: "#d3d3d3", ground: "#828282", intensity: 0.75 * Math.PI };
/**
 * The sun: high and slightly front-right, aimed at the world origin, with
 * Spline's shadow box. Spline's own intensity is 0.7π; 0.85π keeps the block
 * tops pure white now that less flat glow is lifting them (see LIT_SHARE).
 */
const SUN = {
  intensity: 0.85 * Math.PI,
  position: new THREE.Vector3(257.888, 1153.215, 272.834),
  target: new THREE.Vector3(0, 0, 0),
  shadow: {
    half: 1000,
    near: 300,
    far: 1350,
    mapSize: 1024,
    bias: 0,
    normalBias: 1,
    radius: 1,
  },
};
/**
 * Tone mapping and overall brightness. Spline's scene file asks for ACES, but
 * its live renderer runs with none — and ACES is what flattened this
 * version (it pulls bright tops down and dark sides up until the blocks blend).
 */
export const TONE_MAPPING = THREE.NoToneMapping;
export const EXPOSURE = 1;

const degToRad = (d: number) => (d * Math.PI) / 180;

/**
 * The scene's directional light, with Spline's shadow settings. The shadow
 * camera's bounds are set here and its projection explicitly refreshed —
 * three.js doesn't do that on its own, and without it the shadow area stays
 * at its tiny default and almost nothing casts a shadow.
 */
export function Sun() {
  const light = useRef<THREE.DirectionalLight>(null);
  const scene = useThree((s) => s.scene);
  useLayoutEffect(() => {
    const l = light.current;
    if (!l) return;
    l.target.position.copy(SUN.target);
    scene.add(l.target);
    const { half, near, far, mapSize, bias, normalBias, radius } = SUN.shadow;
    const cam = l.shadow.camera;
    Object.assign(cam, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near,
      far,
    });
    cam.updateProjectionMatrix();
    l.shadow.mapSize.set(mapSize, mapSize);
    Object.assign(l.shadow, { bias, normalBias, radius });
    l.shadow.map?.dispose();
    l.shadow.map = null;
    return () => {
      scene.remove(l.target);
    };
  }, [scene]);
  return (
    <directionalLight
      ref={light}
      position={SUN.position.toArray()}
      intensity={SUN.intensity}
      castShadow
    />
  );
}

/** The camera's orbit around BASELINE_TARGET: distance, angle down from overhead (polar) and resting turn (theta). */
const RIG = (() => {
  const d = BASELINE_CAMERA.clone().sub(BASELINE_TARGET);
  const authored = d.length();
  return {
    radius: authored * ZOOM_FACTOR,
    polar: Math.acos(THREE.MathUtils.clamp(d.y / authored, -1, 1)),
    initialTheta: Math.atan2(d.x, d.z),
  };
})();
/** The about screen's overhead angle (see ABOUT_POLAR_DEG). */
const ABOUT_POLAR = degToRad(ABOUT_POLAR_DEG);
/** How fast the camera rises over the flower and settles back, per frame: the windows' and the about card's ~1s. */
const LIFT_DAMPING = 0.06;

/** Puts `camera` on the orbit at `polar` and `theta`, looking where the homepage camera looks. */
function placeOnRig(camera: THREE.Camera, polar: number, theta: number) {
  const ring = RIG.radius * Math.sin(polar);
  camera.position.set(
    BASELINE_TARGET.x + ring * Math.sin(theta),
    BASELINE_TARGET.y + RIG.radius * Math.cos(polar),
    BASELINE_TARGET.z + ring * Math.cos(theta),
  );
  camera.lookAt(RENDERED_LOOK_AT);
}

/** Page px the overhead view's picture moves by, so the flower lands where the about frame has it (see Lily). */
type Shift = { x: number; y: number };

/**
 * `overhead`: the about screen is up, so the camera rises to ABOUT_POLAR and the picture slides
 * by `overheadShift`, both eased (`lift` 0 → 1), so the flower tips toward the viewer and drops.
 */
function CameraFollow({
  container,
  overhead,
  overheadShift,
}: {
  container: React.RefObject<HTMLDivElement | null>;
  overhead: boolean;
  overheadShift: Shift | null;
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const rig = RIG;
  const theta = useRef({ target: rig.initialTheta, current: rig.initialTheta });
  // Starts lifted if the page opens on the about screen (/about), rather than rising on arrival.
  const lift = useRef(overhead ? 1 : 0);

  useEffect(() => {
    // With reduced motion the camera holds its default angle instead of following the cursor.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const onMove = (e: PointerEvent) => {
      const rect = container.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return;
      const x = THREE.MathUtils.clamp(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -1,
        1,
      );
      theta.current.target = rig.initialTheta + x * degToRad(MAX_SWEEP_DEGREES);
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [container, rig]);

  const lastSweep = useRef(NaN);
  useFrame(() => {
    const th = theta.current;
    th.current += (th.target - th.current) * FOLLOW_DAMPING;
    // The sweep (−1 … 1, as eased as the camera) for the page around the flower: the about card's
    // side photos lean with it (see FLOWER_SWEEP_VAR).
    const sweep = Math.round(((th.current - rig.initialTheta) / degToRad(MAX_SWEEP_DEGREES)) * 1000) / 1000;
    if (sweep !== lastSweep.current) {
      lastSweep.current = sweep;
      container.current?.style.setProperty(FLOWER_SWEEP_VAR, String(sweep));
    }
    const goal = overhead ? 1 : 0;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    lift.current = reduced || Math.abs(goal - lift.current) < 1e-4 ? goal : lift.current + (goal - lift.current) * LIFT_DAMPING;
    const t = lift.current;
    placeOnRig(camera, THREE.MathUtils.lerp(rig.polar, ABOUT_POLAR, t), th.current);
    // Slide the picture itself (not the camera) so the flower drops without changing its angle.
    const cam = camera as THREE.PerspectiveCamera;
    const dx = (overheadShift?.x ?? 0) * t;
    const dy = (overheadShift?.y ?? 0) * t;
    if (dx || dy) cam.setViewOffset(size.width, size.height, -dx, -dy, size.width, size.height);
    else if (cam.view?.enabled) cam.clearViewOffset();
  });
  return null;
}

/**
 * Renders the scene ourselves (priority 1 takes over R3F's own render) and
 * tells the glass to repaint straight after, while the WebGL canvas still
 * holds this frame — a WebGL canvas is cleared once the frame is shown, so
 * the glass reading it later would see black.
 */
function RenderThenRefreshGlass() {
  useFrame(({ gl, scene, camera }) => {
    gl.render(scene, camera);
    LiquidGlass.refreshAll();
  }, 1);
  return null;
}

/**
 * The "stem in front" window (see NavWindow.stemInFront): glass is a flat
 * layer over the scene, so it can't really sit between petals and stem in
 * depth. Instead, right after the main render (priority 2 runs after 1),
 * this redraws the scene from the same camera into a second, transparent
 * canvas stacked above the glass and clipped to that one window — with every
 * non-stem mesh swapped for an invisible depth-only material, so only the
 * stamens and stem show, still hidden wherever a petal is in front of them.
 * Inside that window: petals frosted behind the glass, stem crisp in front.
 */
function StemInFrontPass({ canvas }: { canvas: React.RefObject<HTMLCanvasElement | null> }) {
  const { gl, scene, size } = useThree();
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  const depthOnly = useMemo(() => new THREE.MeshBasicMaterial({ colorWrite: false }), []);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const r = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true });
    r.setClearColor(0x000000, 0);
    r.toneMapping = TONE_MAPPING;
    r.toneMappingExposure = EXPOSURE;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    renderer.current = r;
    return () => {
      r.dispose();
      renderer.current = null;
    };
  }, [canvas]);

  useEffect(() => {
    renderer.current?.setPixelRatio(gl.getPixelRatio());
    renderer.current?.setSize(size.width, size.height, false);
  }, [gl, size.width, size.height]);

  useFrame(({ camera }) => {
    const r = renderer.current;
    if (!r) return;
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible || isStemPart(mesh)) return;
      swapped.push([mesh, mesh.material]);
      mesh.material = depthOnly;
    });
    r.render(scene, camera);
    for (const [mesh, material] of swapped) mesh.material = material;
  }, 2);
  return null;
}

/**
 * The camera at its default (no cursor) angle — what the glass windows are laid out against — or,
 * with `polar`, at another height on the same orbit.
 */
function baselineCamera(aspect: number, polar = RIG.polar) {
  const cam = new THREE.PerspectiveCamera(45, aspect, 70, 100000);
  placeOnRig(cam, polar, RIG.initialTheta);
  cam.updateMatrixWorld();
  return cam;
}

/** The stamen tips' centroid on screen, in page px, through `cam`. */
function antherCentroid(scene: THREE.Object3D, cam: THREE.Camera, width: number, height: number) {
  const v = new THREE.Vector3();
  let x = 0;
  let y = 0;
  let n = 0;
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || !isAnther(mesh)) return;
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).project(cam);
      x += ((v.x + 1) / 2) * width;
      y += ((1 - v.y) / 2) * height;
      n++;
    }
  });
  return n ? { x: x / n, y: y / n } : null;
}

function Lily({
  onArtboard,
  onOverheadShift,
}: {
  onArtboard: (a: Artboard) => void;
  onOverheadShift: (s: Shift) => void;
}) {
  const gltf = useLoader(GLTFLoader, MODEL_URL);
  const scene = useMemo(() => {
    prepareLily(gltf.scene);
    return gltf.scene;
  }, [gltf]);
  const size = useThree((s) => s.size);

  // Map the Figma frame onto the page: project the petals and stamen tips at the default
  // camera angle, take the scale from the petals' width and the position from the tips.
  useEffect(() => {
    if (!size.width || !size.height) return;
    const cam = baselineCamera(size.width / size.height);
    scene.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    let minX = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let tipX = 0;
    let tipY = 0;
    let tips = 0;
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      const petal = isPetal(mesh);
      const anther = isAnther(mesh);
      if (!petal && !anther) return;
      const pos = mesh.geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i)
          .applyMatrix4(mesh.matrixWorld)
          .project(cam);
        const x = ((v.x + 1) / 2) * size.width;
        const y = ((1 - v.y) / 2) * size.height;
        if (petal) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        } else {
          tipX += x;
          tipY += y;
          tips++;
        }
      }
    });
    if (!Number.isFinite(minX) || !tips) return;
    // Horizontal: petal width. Vertical: stamen tips → lowest petal point. The two differ
    // because the Figma flower was captured from a slightly different camera angle.
    const sx = (maxX - minX) / (FIGMA_PETALS.right - FIGMA_PETALS.left);
    const ty = tipY / tips;
    const sy = (maxY - ty) / (FIGMA_PETALS.bottom - FIGMA_ANTHERS.y);
    const board = { left: tipX / tips - FIGMA_ANTHERS.x * sx, top: ty - FIGMA_ANTHERS.y * sy, sx, sy };
    onArtboard(board);

    // The about screen's overhead view: where the stamen tips fall from up there, and how far the
    // picture must slide to put them where the about frame does (same frame-to-page mapping).
    const up = antherCentroid(scene, baselineCamera(size.width / size.height, ABOUT_POLAR), size.width, size.height);
    if (up)
      onOverheadShift({
        x: board.left + ABOUT_ANTHERS.x * sx - up.x,
        y: board.top + ABOUT_ANTHERS.y * sy - up.y,
      });
  }, [scene, size.width, size.height, onArtboard, onOverheadShift]);

  return <primitive object={scene} />;
}

/** How long the flower and its windows take to fade in once `revealed`. */
const REVEAL_FADE = "opacity 900ms ease";
/** The flower's slide right (and back) as the fig tree screen opens (and closes). */
/** How far (Figma px) the flower slides aside for each screen that shows a case-study card beside it. */
const CARD_SHIFTS: Partial<Record<HoverOverlayId, number>> = { "fig-tree": FIG_TREE_SHIFT, radio: RADIO_SHIFT };

const SHIFT_SLIDE = "transform 1100ms cubic-bezier(0.65, 0, 0.35, 1)";
/** With reduced motion they appear at once (beats the inline transition). */
const NO_FADE_IF_REDUCED = "motion-reduce:transition-none!";

/**
 * `background` is drawn behind everything (the flower, the playground
 * screen) — on the homepage, the "hannah shin" name strip.
 *
 * `onReady` fires once the lily has loaded and been measured; until
 * `revealed`, the flower, glass and stem layer stay invisible (still
 * rendering underneath) — the homepage holds them back for its intro.
 */
export default function FlowerThree({
  restingOverlay = null,
  ...props
}: {
  background?: ReactNode;
  onReady?: () => void;
  revealed?: boolean;
  /** The hover screen showing while no other is (see HoverFigTreeProvider). */
  restingOverlay?: HoverOverlayId | null;
}) {
  return (
    <HoverFigTreeProvider resting={restingOverlay}>
      <FlowerStage {...props} />
    </HoverFigTreeProvider>
  );
}

function FlowerStage({
  background,
  onReady,
  revealed = true,
}: {
  background?: ReactNode;
  onReady?: () => void;
  revealed?: boolean;
}) {
  const { active } = useHoverFigTree();
  const container = useRef<HTMLDivElement | null>(null);
  const [artboard, setArtboard] = useState<Artboard | null>(null);
  const onArtboard = useCallback((a: Artboard) => setArtboard(a), []);
  const [overheadShift, setOverheadShift] = useState<Shift | null>(null);
  const onOverheadShift = useCallback((s: Shift) => setOverheadShift(s), []);
  const overhead = active === "about";
  const stemCanvas = useRef<HTMLCanvasElement | null>(null);
  const [stemClip, setStemClip] = useState<string | null>(null);
  // While a case-study card is up, the flower, its glass and the stem layer all slide aside
  // together (right for the fig tree, left for radio). Moving the three layers by the same screen offset keeps the glass lined up with
  // the canvas it refracts (the glass measures both on screen every frame).
  const cardShift = active ? CARD_SHIFTS[active] : undefined;
  const shift = cardShift !== undefined && artboard ? cardShift * artboard.sx : 0;
  const reveal = {
    opacity: revealed ? 1 : 0,
    transform: `translateX(${shift}px)`,
    transition: `${REVEAL_FADE}, ${SHIFT_SLIDE}`,
  };

  const ready = artboard !== null;
  useEffect(() => {
    if (ready) onReady?.();
  }, [ready, onReady]);

  // Clip the stem-in-front layer to its window, re-measured whenever the windows move.
  useEffect(() => {
    const node = NAV_WINDOWS.find((w) => w.stemInFront)?.node;
    const box = container.current;
    if (!node || !box || !artboard) return;
    const raf = requestAnimationFrame(() => {
      const el = box.querySelector(`[data-node="${node}"]`);
      if (!el) return;
      // Relative to the stem canvas itself, which slides with the windows (see `shift`).
      const c = stemCanvas.current?.getBoundingClientRect() ?? box.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      setStemClip(`inset(${r.top - c.top}px ${c.right - r.right}px ${c.bottom - r.bottom}px ${r.left - c.left}px)`);
    });
    return () => cancelAnimationFrame(raf);
  }, [artboard]);

  return (
    <>
      <div ref={container} className="relative h-full w-full overflow-hidden">
        {/* The case-study card screens and the about screen have no "hannah shin" behind them: the
          name fades out while one is up. */}
        <div
          className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${NO_FADE_IF_REDUCED}`}
          style={{ opacity: cardShift !== undefined || overhead ? 0 : 1 }}
        >
          {background}
        </div>
        {/* The PLAYGROUND window's full-screen hover screen, stacked as on the old homepage: its
          visual behind the flower, click-catchers (z-5, click closes) above it, glass windows
          (z-10) above that. */}
        <HoverPlaygroundVisual />
        <Canvas
          style={reveal}
          className={NO_FADE_IF_REDUCED}
          shadows="percentage"
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          onCreated={({ gl }) => {
            // Renderer properties, not constructor options, so set once it exists.
            gl.toneMapping = TONE_MAPPING;
            gl.toneMappingExposure = EXPOSURE;
          }}
          camera={{
            fov: 45,
            near: 70,
            far: 100000,
            position: BASELINE_CAMERA.toArray(),
          }}
        >
          <hemisphereLight args={[HEMI.sky, HEMI.ground, HEMI.intensity]} />
          <Sun />
          <CameraFollow container={container} overhead={overhead} overheadShift={overheadShift} />
          <RenderThenRefreshGlass />
          <StemInFrontPass canvas={stemCanvas} />
          <Suspense fallback={null}>
            <Lily onArtboard={onArtboard} onOverheadShift={onOverheadShift} />
          </Suspense>
        </Canvas>

        <HoverPlaygroundClickCatcher />
        <HoverAboutClickCatcher />
        <HoverAboutLinks />
        <HoverPlaygroundLinks />
        {/* z-10 here too, so the windows keep their place in the stack (see GlassWindows).
          inert until revealed, so the invisible windows can't be hovered, clicked or tabbed to. */}
        <div className={`pointer-events-none absolute inset-0 z-10 ${NO_FADE_IF_REDUCED}`} style={reveal} inert={!revealed}>
          {artboard && <GlassWindows artboard={artboard} />}
        </div>
        {/* Above the glass (z-10), clipped to the stem-in-front window; hidden until measured. */}
        <canvas
          ref={stemCanvas}
          aria-hidden
          className={`pointer-events-none absolute inset-0 z-[11] h-full w-full ${NO_FADE_IF_REDUCED}`}
          // Off on the about screen: its window (with ABOUT) hides there.
          style={{ ...reveal, clipPath: (!overhead && stemClip) || "inset(100%)" }}
        />
        <HoverFigTreeCard />
        <HoverRadioCard />
        {artboard && <HoverAboutCard artboard={artboard} revealed={revealed} />}
        <PlaygroundVideoOverlay />
      </div>
    </>
  );
}
