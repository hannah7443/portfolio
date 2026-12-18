"use client";

import { Canvas, useFrame, useLoader } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { BASELINE_CAMERA, EXPOSURE, HEMI, RENDERED_LOOK_AT, Sun, TONE_MAPPING } from "../../components/lily/FlowerThree";
import {
  DITHER_TILE_NAMES,
  hexToHsl,
  petalShadow,
  withLightness,
  EFFECT_KINDS,
  HEAD_PIXELS_DEFAULTS,
  HeadPixels,
  type ColourMode,
  type DitherLook,
  type DitherParams,
  type DitherTile,
  type DotsParams,
  type BlobsParams,
  type EffectKind,
  type EffectTarget,
  type HeadPixelsParams,
  type RampId,
  type HeadPixelsView,
} from "../../components/lily/headPixels";
import { BLOOM_PRESETS, getBloomRig, isAnther, isPetal, MODEL_URL, prepareLily } from "../../components/lily/lily";

// The bloom rig (components/lily/lily.ts) with the PIXELS effect over the flower head
// (components/lily/headPixels.ts), lit as on the homepage. URL params set the starting state (also
// used for screenshots): ?openness=0.2&camera=close|home&effect=0|1&cell=20&view=final&target=head&mode=parts&fx=dither&ui=0

type CameraMode = "close" | "home";

/** The homepage's resting view direction and zoom (FlowerThree's ZOOM_FACTOR). */
const HOME_ZOOM = 0.68;
/** Close-up: the homepage camera's lens and direction, moved in until the head fills the view (with this margin). */
const CLOSE_FOV = 45;
const CLOSE_MARGIN = 1;

const VIEWS: HeadPixelsView[] = ["final", "colour", "normals", "depth"];
const RAMP_IDS: RampId[] = ["petal", "green", "stalk", "tip"];

function readParams() {
  const q = new URLSearchParams(window.location.search);
  const o = Number(q.get("openness"));
  return {
    openness: q.has("openness") && Number.isFinite(o) ? THREE.MathUtils.clamp(o, 0, 1) : 1,
    camera: (q.get("camera") === "home" ? "home" : "close") as CameraMode,
    ui: q.get("ui") !== "0",
    effectOn: q.get("effect") !== "0",
    effect: {
      ...HEAD_PIXELS_DEFAULTS,
      ...(q.has("cell") && Number.isFinite(Number(q.get("cell"))) ? { cellSize: Number(q.get("cell")) } : {}),
      ...(q.get("target") === "head" ? { target: "head" as const } : {}),
      ...(q.get("mode") === "parts" ? { colourMode: "parts" as const } : {}),
      ...(EFFECT_KINDS.includes(q.get("fx") as EffectKind) ? { effect: q.get("fx") as EffectKind } : {}),
      ...(q.get("pp") === "1" || q.get("ground") === "black"
        ? { dither: { ...HEAD_PIXELS_DEFAULTS.dither, partPatterns: q.get("pp") === "1", ...(q.get("ground") === "black" ? { ditherGround: "black" as const, greenGround: "black" as const } : {}) } }
        : {}),
      ...(VIEWS.includes(q.get("view") as HeadPixelsView) ? { view: q.get("view") as HeadPixelsView } : {}),
    },
  };
}

/** The head's box (petals and showing stamens), in world space. */
function headBox(scene: THREE.Object3D, box: THREE.Box3) {
  box.makeEmpty();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !(isPetal(mesh) || isAnther(mesh))) return;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (!p.visible) return;
    box.expandByObject(mesh);
  });
  return box;
}

function Lily({
  openness,
  onSize,
  effect,
}: {
  openness: number;
  onSize: (s: { w: number; h: number }) => void;
  /** The PIXELS effect's settings, or null for the plain lily. */
  effect: HeadPixelsParams | null;
}) {
  const gltf = useLoader(GLTFLoader, MODEL_URL);
  const scene = useMemo(() => {
    prepareLily(gltf.scene);
    return gltf.scene;
  }, [gltf]);
  useEffect(() => {
    getBloomRig(scene)?.setOpenness(openness);
    scene.updateMatrixWorld(true);
    const b = headBox(scene, new THREE.Box3());
    const size = b.getSize(new THREE.Vector3());
    onSize({ w: Math.max(size.x, size.z), h: size.y });
  }, [scene, openness, onSize]);
  // The model is cached and shared with the homepage scene: leave it in full bloom on the way out.
  useEffect(() => () => getBloomRig(scene)?.setOpenness(1), [scene]);
  return (
    <>
      <primitive object={scene} />
      {effect && <EffectPass root={scene} params={effect} />}
    </>
  );
}

/** While mounted, renders every frame through the effect (priority 1 takes over R3F's own render). */
function EffectPass({ root, params }: { root: THREE.Object3D; params: HeadPixelsParams }) {
  const [effect] = useState(() => new HeadPixels(root));
  useEffect(() => () => effect.dispose(), [effect]);
  useEffect(() => effect.setParams(params), [effect, params]);
  useFrame(({ gl, scene, camera, size }) => effect.render(gl, scene, camera as THREE.PerspectiveCamera, size), 1);
  return null;
}

function CameraRig({ mode, snap }: { mode: CameraMode; snap: boolean }) {
  const state = useRef({
    box: new THREE.Box3(),
    target: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    look: RENDERED_LOOK_AT.clone(),
    first: true,
  });
  useFrame(({ camera, scene }) => aim(camera as THREE.PerspectiveCamera, scene, state.current, mode, snap));
  return null;
}

function aim(
  camera: THREE.PerspectiveCamera,
  scene: THREE.Object3D,
  state: { box: THREE.Box3; target: THREE.Vector3; pos: THREE.Vector3; look: THREE.Vector3; first: boolean },
  mode: CameraMode,
  snap: boolean,
) {
  const home = BASELINE_CAMERA.clone().sub(RENDERED_LOOK_AT);
  let fov = 45;
  if (mode === "home") {
    state.target.copy(RENDERED_LOOK_AT);
    state.pos.copy(RENDERED_LOOK_AT).addScaledVector(home, HOME_ZOOM);
  } else {
    fov = CLOSE_FOV;
    const box = headBox(scene, state.box);
    if (box.isEmpty()) return;
    const centre = box.getCenter(new THREE.Vector3());
    // Fit the head's bounding sphere, whatever the aspect, looking from where the homepage looks.
    const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    const half = THREE.MathUtils.degToRad(fov / 2);
    const halfAcross = Math.atan(Math.tan(half) * Math.min(1, camera.aspect));
    const dist = (radius / Math.sin(halfAcross)) * CLOSE_MARGIN;
    state.target.copy(centre);
    state.pos.copy(centre).addScaledVector(home.normalize(), dist);
  }
  const k = snap || state.first ? 1 : 0.15;
  state.first = false;
  camera.position.lerp(state.pos, k);
  state.look.lerp(state.target, k);
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  camera.lookAt(state.look);
}

const button = "border border-white/40 px-2 py-1 text-left hover:bg-white/10";

export default function BloomLab() {
  const [initial] = useState(readParams);
  const [openness, setOpenness] = useState(initial.openness);
  const [camera, setCamera] = useState<CameraMode>(initial.camera);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [effectOn, setEffectOn] = useState(initial.effectOn);
  const [effect, setEffect] = useState<HeadPixelsParams>(initial.effect);
  const set = (patch: Partial<HeadPixelsParams>) => setEffect((e) => ({ ...e, ...patch }));
  const setRamp = (id: RampId, end: "shadow" | "highlight", hex: string) =>
    setEffect((e) => ({ ...e, ramps: { ...e.ramps, [id]: { ...e.ramps[id], [end]: hex } } }));
  const look = effect.dither.look[effect.colourMode];
  const setLook = (patch: Partial<DitherLook>) =>
    setEffect((e) => ({
      ...e,
      dither: { ...e.dither, look: { ...e.dither.look, [e.colourMode]: { ...e.dither.look[e.colourMode], ...patch } } },
    }));
  const setDither = (patch: Partial<DitherParams>) => setEffect((e) => ({ ...e, dither: { ...e.dither, ...patch } }));
  const setDots = (patch: Partial<DotsParams>) => setEffect((e) => ({ ...e, dots: { ...e.dots, ...patch } }));
  // BLOBS and BLOB-PIXEL share one folder, each with its own settings.
  const blobKey = effect.effect === "blob-pixel" ? "blobPixel" : "blobs";
  const blobs = effect[blobKey];
  const setBlobs = (patch: Partial<BlobsParams>) => setEffect((e) => ({ ...e, [blobKey]: { ...e[blobKey], ...patch } }));

  return (
    <div className="relative h-full w-full">
      <Canvas
        shadows="percentage"
        dpr={[1, 2]}
        gl={{ antialias: true, preserveDrawingBuffer: !initial.ui }}
        onCreated={({ gl }) => {
          gl.toneMapping = TONE_MAPPING;
          gl.toneMappingExposure = EXPOSURE;
          gl.setClearColor("#000000", 1);
        }}
        camera={{ fov: 45, near: 10, far: 100000, position: BASELINE_CAMERA.toArray() }}
      >
        <hemisphereLight args={[HEMI.sky, HEMI.ground, HEMI.intensity]} />
        <Sun />
        <CameraRig mode={camera} snap={!initial.ui} />
        <Suspense fallback={null}>
          <Lily openness={openness} onSize={setSize} effect={effectOn ? effect : null} />
        </Suspense>
      </Canvas>

      {initial.ui && (
        <div className="absolute top-4 right-4 flex max-h-[calc(100%-2rem)] w-64 flex-col gap-3 overflow-y-auto bg-black/80 p-3 font-mono text-xs text-white">
          <label className="flex flex-col gap-1">
            <span className="flex justify-between">
              <span>openness</span>
              <span>{openness.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={openness}
              onChange={(e) => setOpenness(Number(e.target.value))}
            />
          </label>
          <div className="grid grid-cols-2 gap-1">
            {BLOOM_PRESETS.map((p) => (
              <button key={p.id} type="button" className={button} onClick={() => setOpenness(p.openness)}>
                {p.label}
                <span className="block opacity-60">{p.openness}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between">
            <span>camera</span>
            <select className="bg-black" value={camera} onChange={(e) => setCamera(e.target.value as CameraMode)}>
              <option value="close">close-up on the head</option>
              <option value="home">homepage angle</option>
            </select>
          </label>
          <div className="flex flex-col gap-2 border-t border-white/20 pt-3">
            <label className="flex items-center justify-between">
              <span>effectOn</span>
              <input type="checkbox" checked={effectOn} onChange={(e) => setEffectOn(e.target.checked)} />
            </label>
            <label className="flex items-center justify-between">
              <span>effect</span>
              <select className="bg-black" value={effect.effect} onChange={(e) => set({ effect: e.target.value as EffectKind })}>
                {EFFECT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            {effect.effect === "dither" && (
              <details open className="flex flex-col gap-2 border border-white/20 p-2">
                <summary className="cursor-pointer">DITHER</summary>
                <div className="mt-2 flex flex-col gap-2">
                  <span className="opacity-60">look for {effect.colourMode}</span>
                  {/* Copies this mode's settings as JSON, to paste into HEAD_PIXELS_DEFAULTS (headPixels.ts). */}
                  <button
                    type="button"
                    className={button}
                    onClick={() => void navigator.clipboard.writeText(JSON.stringify(look, null, 2))}
                  >
                    copy {effect.colourMode} look
                  </button>
                  {(
                    [
                      ["ditherBlackPoint", 0, 1],
                      ["ditherWhitePoint", 0, 1.5],
                      ["ditherContrast", 0.25, 3],
                    ] as const
                  ).map(([k, min, max]) => (
                    <Slider key={k} label={k} min={min} max={max} step={0.01} value={look[k]} onChange={(v) => setLook({ [k]: v })} />
                  ))}
                  <Slider label="ditherScale" min={1} max={6} step={1} value={look.ditherScale} unit="px" onChange={(v) => setLook({ ditherScale: v })} />
                  <Slider label="patternSteps" min={3} max={6} step={1} value={look.patternSteps} onChange={(v) => setLook({ patternSteps: v })} />
                  <label className="flex items-center justify-between">
                    <span>fine (tone per dot)</span>
                    <input type="checkbox" checked={look.fine} onChange={(e) => setLook({ fine: e.target.checked })} />
                  </label>
                  <Slider label="thresholdDrift" min={0} max={0.5} step={0.01} value={look.thresholdDrift} onChange={(v) => setLook({ thresholdDrift: v })} />
                  <label className="flex items-center justify-between">
                    <span>bayer (instead of tiles)</span>
                    <input type="checkbox" checked={look.bayer} onChange={(e) => setLook({ bayer: e.target.checked })} />
                  </label>
                  {look.bayer && (
                    <>
                      <Slider label="albedoFloor (bayer)" min={0} max={1} step={0.01} value={look.albedoFloor} onChange={(v) => setLook({ albedoFloor: v })} />
                      <Slider label="depthDarken (bayer)" min={0} max={1} step={0.01} value={look.depthDarken} onChange={(v) => setLook({ depthDarken: v })} />
                      <Slider label="motifs (bayer)" min={0} max={1} step={0.01} value={look.motifs} onChange={(v) => setLook({ motifs: v })} />
                      <Slider label="mark size px (bayer)" min={1} max={5} step={0.5} value={look.motifPx} onChange={(v) => setLook({ motifPx: v })} />
                      <Slider label="stem+leaf shade (bayer)" min={0} max={1} step={0.01} value={look.stemShade} onChange={(v) => setLook({ stemShade: v })} />
                      <Slider label="stemNoise (bayer)" min={0} max={0.6} step={0.01} value={look.stemNoise} onChange={(v) => setLook({ stemNoise: v })} />
                      <Slider label="stem only (bayer)" min={0.2} max={1} step={0.01} value={look.stemOnly} onChange={(v) => setLook({ stemOnly: v })} />
                      <Slider label="tip pop (solid stamens)" min={0} max={1} step={0.01} value={look.tipPop} onChange={(v) => setLook({ tipPop: v })} />
                      <Slider label="hatch (bayer)" min={0} max={1} step={0.01} value={look.hatch} onChange={(v) => setLook({ hatch: v })} />
                    </>
                  )}
                  <label className="flex items-center justify-between">
                    <span>solidStamens</span>
                    <input type="checkbox" checked={look.solidStamens} onChange={(e) => setLook({ solidStamens: e.target.checked })} />
                  </label>
                  <span className="opacity-60">tiles for {look.patternSteps} steps (darkest → lightest)</span>
                  {(look.tiles[look.patternSteps] ?? []).map((t, i, set) => (
                    <label key={i} className="flex items-center justify-between">
                      <span>step {i}</span>
                      <select
                        className="bg-black"
                        value={t}
                        onChange={(e) =>
                          setLook({ tiles: { ...look.tiles, [look.patternSteps]: set.map((x, j) => (j === i ? (e.target.value as DitherTile) : x)) } })
                        }
                      >
                        {DITHER_TILE_NAMES.map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <span className="opacity-60 border-t border-white/20 pt-2">both modes</span>
                  <label className="flex items-center justify-between">
                    <span>partPatterns</span>
                    <input type="checkbox" checked={effect.dither.partPatterns} onChange={(e) => setDither({ partPatterns: e.target.checked })} />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>ground: petals + stamens</span>
                    <select
                      className="bg-black"
                      value={effect.dither.ditherGround}
                      onChange={(e) => setDither({ ditherGround: e.target.value as DitherParams["ditherGround"] })}
                    >
                      <option value="shadow">shadow colour</option>
                      <option value="black">black</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between">
                    <span>ground: stem + leaves</span>
                    <select
                      className="bg-black"
                      value={effect.dither.greenGround}
                      onChange={(e) => setDither({ greenGround: e.target.value as DitherParams["greenGround"] })}
                    >
                      <option value="shadow">shadow colour</option>
                      <option value="black">black</option>
                    </select>
                  </label>
                </div>
              </details>
            )}
            {effect.effect === "dots" && (
              <details open className="flex flex-col gap-2 border border-white/20 p-2">
                <summary className="cursor-pointer">DOTS</summary>
                <div className="mt-2 flex flex-col gap-2">
                  <span className="opacity-60">tone for {effect.colourMode} (cell: cellSize below)</span>
                  {(
                    [
                      ["blackPoint", 0, 1, 0.01],
                      ["whitePoint", 0.2, 1.5, 0.01],
                      ["contrast", 0.5, 2, 0.05],
                      ["jitter", 0, 0.5, 0.01],
                    ] as const
                  ).map(([k, min, max, step]) => (
                    <Slider
                      key={k}
                      label={k}
                      min={min}
                      max={max}
                      step={step}
                      value={effect.dots.tone[effect.colourMode][k]}
                      onChange={(v) =>
                        setDots({ tone: { ...effect.dots.tone, [effect.colourMode]: { ...effect.dots.tone[effect.colourMode], [k]: v } } })
                      }
                    />
                  ))}
                  <Slider label="partGlyphScale" min={0.3} max={1} step={0.05} value={effect.dots.partGlyphScale} onChange={(v) => setDots({ partGlyphScale: v })} />
                  <Slider label="partGlyphLevels" min={2} max={6} step={1} value={effect.dots.partGlyphLevels} onChange={(v) => setDots({ partGlyphLevels: v })} />
                  <Slider label="partToneLift" min={0} max={0.8} step={0.01} value={effect.dots.partToneLift} onChange={(v) => setDots({ partToneLift: v })} />
                  <label className="flex items-center justify-between">
                    <span>solidStamens</span>
                    <input type="checkbox" checked={effect.dots.solidStamens} onChange={(e) => setDots({ solidStamens: e.target.checked })} />
                  </label>
                  <span className="opacity-60 border-t border-white/20 pt-2">pops</span>
                  <label className="flex items-center justify-between">
                    <span>popsOn</span>
                    <input type="checkbox" checked={effect.dots.popsOn} onChange={(e) => setDots({ popsOn: e.target.checked })} />
                  </label>
                  <Slider label="popRate (per cell /s)" min={0} max={0.5} step={0.01} value={effect.dots.popRate} onChange={(v) => setDots({ popRate: v })} />
                  <Slider label="popOvershoot" min={0} max={2} step={1} value={effect.dots.popOvershoot} unit=" levels" onChange={(v) => setDots({ popOvershoot: v })} />
                  <Slider label="popHold" min={0} max={1000} step={10} value={effect.dots.popHold} unit="ms" onChange={(v) => setDots({ popHold: v })} />
                  <Slider label="tickHz" min={2} max={30} step={1} value={effect.dots.tickHz} onChange={(v) => setDots({ tickHz: v })} />
                  <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(JSON.stringify(effect.dots, null, 2))}>
                    copy dots params
                  </button>
                </div>
              </details>
            )}
            {(effect.effect === "blobs" || effect.effect === "blob-pixel") && (
              <details open className="flex flex-col gap-2 border border-white/20 p-2">
                <summary className="cursor-pointer">{effect.effect === "blob-pixel" ? "BLOB-PIXEL" : "BLOBS"}</summary>
                <div className="mt-2 flex flex-col gap-2">
                  <span className="opacity-60">white in both modes; lengths in cells (cell: cellSize below)</span>
                  <Slider label="meltPreview" min={0} max={1} step={0.01} value={blobs.meltPreview} onChange={(v) => setBlobs({ meltPreview: v })} />
                  {(
                    [
                      ["maskThreshold", 0, 1, 0.01],
                      ["gapW", 1, 6, 1],
                      ["gapH", 1, 6, 1],
                      ["gapContrast", -0.1, 0.3, 0.005],
                      ["gapNoise", 0, 0.3, 0.005],
                      ["seam", 0, 0.6, 0.01],
                      ["faceFacing", 0, 1, 0.01],
                      ["faceEdge", 0, 0.03, 0.0005],
                      ["faceGapPx", 0, 4, 0.1],
                      ["faceRound", 0, 8, 0.1],
                      ["faceMeltBlur", 1, 16, 0.5],
                      ["corner", 0, 0.5, 0.01],
                      ["kRest", 0, 0.5, 0.01],
                      ["kMelt", 0, 2, 0.01],
                      ["dilateMax", 0, 1, 0.01],
                      ["wobble", 0, 1, 0.01],
                      ["wobbleFreq", 0, 5, 0.1],
                      ["hotspotRadius", 0.1, 1, 0.01],
                      ["hotspotPeriod", 2, 20, 0.5],
                      ["dripAmp", 0, 2, 0.01],
                      ["dripFreq", 0, 10, 0.1],
                      ["dripSpeed", 0, 2, 0.01],
                    ] as const
                  ).map(([k, min, max, step]) => (
                    <Slider key={k} label={k} min={min} max={max} step={step} value={blobs[k]} onChange={(v) => setBlobs({ [k]: v })} />
                  ))}
                  <label className="flex items-center justify-between">
                    <span>hotspotPath</span>
                    <select
                      className="bg-black"
                      value={blobs.hotspotPath}
                      onChange={(e) => setBlobs({ hotspotPath: e.target.value as BlobsParams["hotspotPath"] })}
                    >
                      <option value="sweep">sweep</option>
                      <option value="wander">wander</option>
                    </select>
                  </label>
                  {(["faces", "showCells", "showHotspot", "showField"] as const).map((k) => (
                    <label key={k} className="flex items-center justify-between">
                      <span>{k}</span>
                      <input type="checkbox" checked={blobs[k]} onChange={(e) => setBlobs({ [k]: e.target.checked })} />
                    </label>
                  ))}
                  <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(JSON.stringify(blobs, null, 2))}>
                    copy blobs params
                  </button>
                </div>
              </details>
            )}
            <Slider label="cellSize" min={2} max={40} step={1} value={effect.cellSize} unit="px" onChange={(v) => set({ cellSize: v })} />
            <label className="flex items-center justify-between">
              <span>colourMode</span>
              <select className="bg-black" value={effect.colourMode} onChange={(e) => set({ colourMode: e.target.value as ColourMode })}>
                <option value="mono">mono</option>
                <option value="parts">parts</option>
              </select>
            </label>
            <Slider label="lightAzimuth" min={-180} max={180} step={1} value={effect.lightAzimuth} unit="°" onChange={(v) => set({ lightAzimuth: v })} />
            <Slider label="lightElevation" min={-30} max={90} step={1} value={effect.lightElevation} unit="°" onChange={(v) => set({ lightElevation: v })} />
            <Slider label="shadowStrength" min={0} max={1} step={0.01} value={effect.shadowStrength} onChange={(v) => set({ shadowStrength: v })} />
            <Slider label="albedoWeight (mono)" min={0} max={1} step={0.01} value={effect.albedoWeight} onChange={(v) => set({ albedoWeight: v })} />
            <Slider label="albedoFloor (mono)" min={0} max={1} step={0.01} value={effect.albedoFloor} onChange={(v) => set({ albedoFloor: v })} />
            <Slider label="stalkDark (mono)" min={0} max={1} step={0.01} value={effect.stalkDark} onChange={(v) => set({ stalkDark: v })} />
            <Slider label="stalkLight (mono)" min={0} max={1} step={0.01} value={effect.stalkLight} onChange={(v) => set({ stalkLight: v })} />
            <Slider label="tipDark (mono)" min={0} max={1} step={0.01} value={effect.tipDark} onChange={(v) => set({ tipDark: v })} />
            <Slider label="tipLight (mono)" min={0} max={1} step={0.01} value={effect.tipLight} onChange={(v) => set({ tipLight: v })} />
            <Slider label="tipGrow (mono)" min={0} max={1} step={1} value={effect.tipGrow} unit=" cell" onChange={(v) => set({ tipGrow: v })} />
            <Slider label="stalkDepthShade (mono)" min={0} max={1} step={0.01} value={effect.stalkDepthShade} onChange={(v) => set({ stalkDepthShade: v })} />
            <Slider label="tipHalo (mono)" min={-1} max={1} step={0.01} value={effect.tipHalo} onChange={(v) => set({ tipHalo: v })} />
            <Slider label="stamenHalo (mono)" min={-1} max={1} step={0.01} value={effect.stamenHalo} onChange={(v) => set({ stamenHalo: v })} />
            <Slider label="levelsStrength" min={0} max={1} step={0.01} value={effect.levelsStrength} onChange={(v) => set({ levelsStrength: v })} />
            <Slider label="exposure" min={0.25} max={2} step={0.01} value={effect.exposure} onChange={(v) => set({ exposure: v })} />
            <Slider label="contrast" min={0.25} max={2} step={0.01} value={effect.contrast} onChange={(v) => set({ contrast: v })} />
            <Slider label="highlightRolloff" min={0} max={1} step={0.01} value={effect.highlightRolloff} onChange={(v) => set({ highlightRolloff: v })} />
            <Slider label="edgeThreshold" min={0} max={80} step={1} value={effect.edgeThreshold} onChange={(v) => set({ edgeThreshold: v })} />
            <Slider label="edgeAmount" min={-1} max={1} step={0.01} value={effect.edgeAmount} onChange={(v) => set({ edgeAmount: v })} />
            <div className="flex flex-col gap-2 border-t border-white/20 pt-2">
              <span className="opacity-60">steps (darkest → lightest)</span>
              {effect.steps.map((v, i) => (
                <Slider
                  key={i}
                  label={`step ${i}`}
                  min={0}
                  max={1}
                  step={0.01}
                  value={v}
                  onChange={(nv) => set({ steps: effect.steps.map((x, j) => (j === i ? nv : x)) })}
                />
              ))}
            </div>
            <div className="flex flex-col gap-1 border-t border-white/20 pt-2">
              <span className="opacity-60">ramps (parts): shadow → highlight</span>
              {RAMP_IDS.map((id) => (
                <div key={id} className="flex flex-col gap-1">
                  <label className="flex items-center justify-between">
                    <span>{id}</span>
                    <span className="flex gap-1">
                      {(["shadow", "highlight"] as const).map((end) => (
                        <input
                          key={end}
                          type="color"
                          className="h-5 w-8 bg-transparent"
                          value={effect.ramps[id][end]}
                          onChange={(e) => setRamp(id, end, e.target.value)}
                        />
                      ))}
                    </span>
                  </label>
                  {(["shadow", "highlight"] as const).map((end) => (
                    <Slider
                      key={end}
                      label={`${id} ${end} lightness`}
                      min={0}
                      max={1}
                      step={0.01}
                      value={Math.round(hexToHsl(effect.ramps[id][end])[2] * 100) / 100}
                      onChange={(v) => setRamp(id, end, withLightness(effect.ramps[id][end], v))}
                    />
                  ))}
                </div>
              ))}
              <Slider
                label="petalShadowTint"
                min={0}
                max={1}
                step={0.01}
                value={effect.petalShadowTint}
                onChange={(v) =>
                  set({
                    petalShadowTint: v,
                    ramps: { ...effect.ramps, petal: { ...effect.ramps.petal, shadow: petalShadow(v, hexToHsl(effect.ramps.petal.shadow)[2]) } },
                  })
                }
              />
            </div>
            <label className="flex items-center justify-between">
              <span>effectTarget</span>
              <select className="bg-black" value={effect.target} onChange={(e) => set({ target: e.target.value as EffectTarget })}>
                <option value="head">head only</option>
                <option value="all">head + stem + leaves</option>
              </select>
            </label>
            <label className="flex items-center justify-between">
              <span>debug view</span>
              <select className="bg-black" value={effect.view} onChange={(e) => set({ view: e.target.value as HeadPixelsView })}>
                {VIEWS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {size && (
            <div className="opacity-60">
              head {Math.round(size.w)} wide × {Math.round(size.h)} tall ({(size.h / size.w).toFixed(2)}×)
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  unit = "",
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex justify-between">
        <span>{label}</span>
        <span>
          {step < 1 ? value.toFixed(2) : value}
          {unit}
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
