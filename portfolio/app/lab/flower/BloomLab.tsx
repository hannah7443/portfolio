"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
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
  EFFECT_CELL_SIZE,
  baseKind,
  isToneOver,
  HEAD_PIXELS_DEFAULTS,
  HeadPixels,
  type ColourMode,
  type DitherLook,
  type DitherParams,
  type DitherTile,
  type DotsParams,
  type BlobsParams,
  TONE_MAX_STOPS,
  TONE_PRESETS,
  TONE_DARK_STOPS,
  TONE_STAMEN_STOPS,
  TONE_CLEAN,
  cloneClean,
  type ToneCleanRamps,
  type ToneParams,
  type HeatParams,
  type ToneStop,
  type EffectKind,
  type EffectTarget,
  type HeadPixelsParams,
  type RampId,
  type HeadPixelsView,
} from "../../components/lily/headPixels";
import { isAnther, isPetal, MODEL_URL, prepareLily } from "../../components/lily/lily";
import { setFlowerOpenness, stageAt, STAGES, type Stage } from "../../components/lily/flowerConfig";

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

/** An effect's saved cell size: its own, or the shared default. */
const cellSizeOf = (k: EffectKind) => EFFECT_CELL_SIZE[k] ?? HEAD_PIXELS_DEFAULTS.cellSize;

function readParams() {
  const q = new URLSearchParams(window.location.search);
  const o = Number(q.get("openness"));
  return {
    openness: q.has("openness") && Number.isFinite(o) ? THREE.MathUtils.clamp(o, 0, 1) : 1,
    camera: (q.get("camera") === "home" ? "home" : "close") as CameraMode,
    ui: q.get("ui") !== "0",
    // The stages pick the effect from the openness, unless ?fx= names one (or ?lock=0).
    stageLock: !EFFECT_KINDS.includes(q.get("fx") as EffectKind) && q.get("lock") !== "0",
    // Each effect's own cell size; ?cell= sets them all.
    cellSizes: Object.fromEntries(
      EFFECT_KINDS.map((k) => [k, q.has("cell") && Number.isFinite(Number(q.get("cell"))) ? Number(q.get("cell")) : cellSizeOf(k)]),
    ) as Record<EffectKind, number>,
    effectOn: q.get("effect") !== "0",
    effect: {
      ...HEAD_PIXELS_DEFAULTS,
      ...(q.get("target") === "head" ? { target: "head" as const } : {}),
      ...(q.get("mode") === "parts" ? { colourMode: "parts" as const } : {}),
      ...(EFFECT_KINDS.includes(q.get("fx") as EffectKind) ? { effect: q.get("fx") as EffectKind } : {}),
      ...(q.get("pp") === "1" || q.get("ground") === "black"
        ? { dither: { ...HEAD_PIXELS_DEFAULTS.dither, partPatterns: q.get("pp") === "1", ...(q.get("ground") === "black" ? { ditherGround: "black" as const, greenGround: "black" as const } : {}) } }
        : {}),
      ...(VIEWS.includes(q.get("view") as HeadPixelsView) ? { view: q.get("view") as HeadPixelsView } : {}),
      ...(q.get("heat") === "1"
        ? { heat: { ...HEAD_PIXELS_DEFAULTS.heat, heatOn: true, heatView: q.get("hv") === "1", blobsOn: q.get("blobs") === "1" } }
        : {}),
      ...(q.get("tv") === "mapped" || q.get("tp")
        ? {
            tone: {
              ...HEAD_PIXELS_DEFAULTS.tone,
              ...(q.get("tv") === "mapped" ? { toneView: "mapped" as const } : {}),
              ...(q.get("tp") ? { preset: q.get("tp") as string } : {}),
              ...(TONE_PRESETS[q.get("tp") ?? ""] ? { stops: TONE_PRESETS[q.get("tp") as string].map((x) => ({ ...x })) } : {}),
            },
          }
        : {}),
      ...(q.get("melt") === "0"
        ? { blobs: { ...HEAD_PIXELS_DEFAULTS.blobs, melt: false }, blobPixel: { ...HEAD_PIXELS_DEFAULTS.blobPixel, melt: false } }
        : {}),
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
    setFlowerOpenness(scene, openness);
    scene.updateMatrixWorld(true);
    const b = headBox(scene, new THREE.Box3());
    const size = b.getSize(new THREE.Vector3());
    onSize({ w: Math.max(size.x, size.z), h: size.y });
  }, [scene, openness, onSize]);
  // The model is cached and shared with the homepage scene: leave it in full bloom, the stem at its
  // full height, on the way out.
  useEffect(() => () => setFlowerOpenness(scene, 1, 1), [scene]);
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
  // The cursor for TONE's heat: hovering with a mouse; a finger while it touches.
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    const at = (e: PointerEvent, active: boolean) => {
      const r = canvas.getBoundingClientRect();
      effect.setPointer(e.clientX - r.left, e.clientY - r.top, active);
    };
    const move = (e: PointerEvent) => at(e, e.pointerType === "mouse" || e.buttons > 0 || e.pressure > 0);
    const down = (e: PointerEvent) => at(e, true);
    const up = (e: PointerEvent) => at(e, e.pointerType === "mouse");
    const leave = (e: PointerEvent) => at(e, false);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", leave);
    canvas.addEventListener("pointerleave", leave);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", leave);
      canvas.removeEventListener("pointerleave", leave);
    };
  }, [canvas, effect]);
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
  const [effectState, setEffect] = useState<HeadPixelsParams>(initial.effect);
  const [stages, setStages] = useState<Stage[]>(() => STAGES.map((st) => ({ ...st })));
  const [stageLock, setStageLock] = useState(initial.stageLock);
  const [cellSizes, setCellSizes] = useState(initial.cellSizes);
  const stage = stageAt(stages, openness);
  // The effect showing: the stage's (a hard cut at the midpoint between stages) or the one picked,
  // at its own cell size.
  const kind = stageLock ? stage.effect : effectState.effect;
  const effect = useMemo(() => ({ ...effectState, effect: kind, cellSize: cellSizes[kind] }), [effectState, kind, cellSizes]);
  const setStage = (i: number, patch: Partial<Stage>) => setStages((all) => all.map((st, j) => (j === i ? { ...st, ...patch } : st)));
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
  const tone = effect.tone;
  const heat = effect.heat;
  const setHeat = (patch: Partial<HeatParams>) => setEffect((e) => ({ ...e, heat: { ...e.heat, ...patch } }));
  const setTone = (patch: Partial<ToneParams>) => setEffect((e) => ({ ...e, tone: { ...e.tone, ...patch } }));
  // Editing a stop makes the ramp custom.
  const setStops = (stops: ToneStop[]) => setTone({ stops, preset: "custom" });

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
            {stages.map((st, i) => (
              <button
                key={st.id}
                type="button"
                className={`${button} ${st === stage ? "bg-white/15" : ""}`}
                onClick={() => {
                  setOpenness(st.openness);
                  if (!stageLock) set({ effect: st.effect });
                }}
              >
                {i + 1}. {st.label}
                <span className="block opacity-60">
                  {st.openness} · {st.effect}
                </span>
              </button>
            ))}
          </div>
          <details className="flex flex-col gap-2 border border-white/20 p-2">
            <summary className="cursor-pointer">STAGES</summary>
            <div className="mt-2 flex flex-col gap-2">
              <label className="flex items-center justify-between">
                <span>stageLock</span>
                <input type="checkbox" checked={stageLock} onChange={(e) => setStageLock(e.target.checked)} />
              </label>
              <span className="opacity-60">
                {stageLock ? "the openness picks the effect (cut halfway between stages)" : "any effect at any openness: pick it below"}
              </span>
              {stages.map((st, i) => (
                <div key={st.id} className="flex flex-col gap-1 border-t border-white/20 pt-2">
                  <span>
                    {i + 1}. {st.label}
                  </span>
                  <Slider label="openness" min={0} max={1} step={0.01} value={st.openness} onChange={(v) => setStage(i, { openness: v })} />
                  <label className="flex items-center justify-between">
                    <span>effect</span>
                    <select className="bg-black" value={st.effect} onChange={(e) => setStage(i, { effect: e.target.value as EffectKind })}>
                      {EFFECT_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
              <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(JSON.stringify(stages, null, 2))}>
                Copy STAGES as JSON
              </button>
              <button type="button" className={button} onClick={() => setStages(STAGES.map((st) => ({ ...st })))}>
                reset stages
              </button>
            </div>
          </details>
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
              <select
                className="bg-black disabled:opacity-50"
                value={effect.effect}
                disabled={stageLock}
                title={stageLock ? "set by the stage: turn stageLock off to pick" : undefined}
                onChange={(e) => set({ effect: e.target.value as EffectKind })}
              >
                {EFFECT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            {baseKind(effect.effect) === "dither" && (
              <details open className="flex flex-col gap-2 border border-white/20 p-2">
                <summary className="cursor-pointer">DITHER</summary>
                <div className="mt-2 flex flex-col gap-2">
                  {effect.effect === "dither-tone" && (
                    <>
                      <label className="flex items-center justify-between">
                        <span>toneStyle</span>
                        <select className="bg-black" value={effect.dither.toneStyle} onChange={(e) => setDither({ toneStyle: e.target.value as DitherParams["toneStyle"] })}>
                          <option value="palette">palette (Figma)</option>
                          <option value="tiles">tiles</option>
                        </select>
                      </label>
                      {effect.dither.toneStyle === "palette" && (
                        <>
                          <span className="opacity-60">blocks: cellSize below; the settings under here are for tiles</span>
                          <Slider label="paletteLevels" min={2} max={8} step={1} value={effect.dither.paletteLevels} onChange={(v) => setDither({ paletteLevels: v })} />
                          <Slider label="palettePx" min={0.5} max={4} step={0.5} value={effect.dither.palettePx} unit="px" onChange={(v) => setDither({ palettePx: v })} />
                        </>
                      )}
                    </>
                  )}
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
            {baseKind(effect.effect) === "dots" && (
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
                  {effect.effect === "dots-tone" && (
                    <Slider label="greenColour" min={0} max={1} step={0.01} value={effect.dots.greenColour} onChange={(v) => setDots({ greenColour: v })} />
                  )}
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
            {(baseKind(effect.effect) === "blobs" || effect.effect === "blob-pixel") && (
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
                  {(["melt", "faces", "showCells", "showHotspot", "showField"] as const).map((k) => (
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
            {(effect.effect === "tone" || isToneOver(effect.effect)) && (
              <details open className="flex flex-col gap-2 border border-white/20 p-2">
                <summary className="cursor-pointer">TONE</summary>
                <div className="mt-2 flex flex-col gap-2">
                  <label className="flex items-center justify-between">
                    <span>toneView</span>
                    <select className="bg-black" value={tone.toneView} onChange={(e) => setTone({ toneView: e.target.value as ToneParams["toneView"] })}>
                      <option value="grey">greyscale tone</option>
                      <option value="mapped">gradient-mapped</option>
                    </select>
                  </label>
                  <span className="opacity-60">lengths in CSS px; key light is its own (not lightAzimuth below)</span>
                  <label className="flex items-center justify-between">
                    <span>shadowsOn (cast shadows)</span>
                    <input type="checkbox" checked={tone.shadowsOn} onChange={(e) => setTone({ shadowsOn: e.target.checked })} />
                  </label>
                  {(
                    [
                      ["depthEdgeThreshold", 0.002, 0.1, 0.001],
                      ["normalBlur", 0, 20, 0.5],
                      ["keyAzimuth", -180, 180, 1],
                      ["keyElevation", -30, 90, 1],
                      ["keyStrength", 0, 1, 0.01],
                      ["localLight", 0, 1, 0.01],
                      ["localScale", 5, 80, 1],
                      ["localCentre", 0, 1, 0.01],
                      ["localGain", 0, 5, 0.05],
                      ["faceShading", 0, 1, 0.01],
                      ["facetMix", 0, 1, 0.01],
                      ["highlightStrength", 0, 1, 0.01],
                      ["highlightSize", 0, 1, 0.01],
                      ["shadowStrength", 0, 1, 0.01],
                      ["shadowSoftness", 0, 8, 0.25],
                      ["throatDarken", 0, 1, 0.01],
                      ["throatRadius", 0.05, 1.5, 0.01],
                      ["aoLargeRadius", 0, 120, 1],
                      ["centreSoften", 0, 1, 0.01],
                      ["centreRadius", 0.1, 1, 0.01],
                      ["rimStrength", 0, 1, 0.01],
                      ["rimWidth", 0, 20, 0.5],
                      ["aoStrength", 0, 1, 0.01],
                      ["aoRadius", 1, 40, 0.5],
                      ["petalGradient", 0, 1, 0.01],
                      ["albedoWeight", 0, 1, 0.01],
                      ["exposure", 0, 2, 0.01],
                      ["contrast", 0, 3, 0.01],
                      ["toneBlur", 0, 12, 0.5],
                      ["stamenTone", 0, 1, 0.01],
                      ["stemTone", 0, 1, 0.01],
                      ["leafTone", 0, 1, 0.01],
                      ["toneMin", 0, 1, 0.01],
                      ["toneMax", 0, 1, 0.01],
                      ["toneGamma", 0.2, 3, 0.01],
                      ["grainAmount", 0, 0.2, 0.005],
                      ["grainSize", 0.5, 4, 0.5],
                    ] as const
                  ).map(([k, min, max, step]) => (
                    <Slider key={k} label={k} min={min} max={max} step={step} value={tone[k]} onChange={(v) => setTone({ [k]: v })} />
                  ))}
                  {isToneOver(effect.effect) && (
                    <>
                      <span className="opacity-60 border-t border-white/20 pt-2">{baseKind(effect.effect)} over tone</span>
                      <Slider label={effect.effect === "dots-tone" ? "overGround (darkest dot colour)" : "overGround"} min={0} max={1} step={0.01} value={tone.overGround} onChange={(v) => setTone({ overGround: v })} />
                    </>
                  )}
                  {effect.effect === "tone" && (
                    <>
                  <span className="opacity-60 border-t border-white/20 pt-2">heat + swell (hover the flower)</span>
                  {(["heatOn", "heatSwirl", "shapeSwell", "heatView"] as const).map((k) => (
                    <label key={k} className="flex items-center justify-between">
                      <span>{k === "heatView" ? "heatView (debug: heat in grey)" : k}</span>
                      <input type="checkbox" checked={heat[k]} onChange={(e) => setHeat({ [k]: e.target.checked })} />
                    </label>
                  ))}
                  <label className="flex items-center justify-between">
                    <span>swellShape</span>
                    <select className="bg-black" value={heat.swellShape} onChange={(e) => setHeat({ swellShape: e.target.value as HeatParams["swellShape"] })}>
                      <option value="blob">blob</option>
                      <option value="round">round</option>
                    </select>
                  </label>
                  {(
                    [
                      ["heatDecay", 0, 6, 0.05],
                      ["heatSpread", 0, 1, 0.01],
                      ["heatRadius", 5, 150, 1],
                      ["heatAmount", 0, 10, 0.1],
                      ["mouseSmoothing", 0, 0.6, 0.01],
                      ["blobThreshold", 0.01, 1, 0.01],
                      ["blobMerge", 0, 1, 0.01],
                      ["swellMerge", 0, 2, 0.01],
                      ["swellDilate", 0, 2, 0.05],
                      ["swellSag", 0, 2, 0.05],
                      ["heatBrighten", 0, 0.5, 0.005],
                      ["swirlAmount", 0, 1.5, 0.01],
                      ["swirlScale", 0.5, 8, 0.1],
                      ["swirlSpeed", 0, 1.5, 0.01],
                      ["swirlTwist", 0, 10, 0.1],
                      ["heatSwell", 0, 30, 0.5],
                      ["heatSwellLight", 0, 1, 0.01],
                      ["shapeMeltBlur", 1, 16, 0.5],
                      ["shapeMelt", 0, 4, 0.05],
                      ["shapeMeltRadius", 10, 300, 1],
                      ["shapeDilate", 0, 1.8, 0.01],
                      ["shapeWobble", 0, 1, 0.01],
                      ["shapeSag", 0, 3, 0.05],
                      ["shapeSeam", 0, 1, 0.01],
                    ] as const
                  ).map(([k, min, max, step]) => (
                    <Slider key={k} label={k} min={min} max={max} step={step} value={heat[k]} onChange={(v) => setHeat({ [k]: v })} />
                  ))}
                  <span className="opacity-60 border-t border-white/20 pt-2">blobs (over the swell)</span>
                  <label className="flex items-center justify-between">
                    <span>blobsOn</span>
                    <input type="checkbox" checked={heat.blobsOn} onChange={(e) => setHeat({ blobsOn: e.target.checked })} />
                  </label>
                  {(
                    [
                      ["blobCell", 4, 40, 1],
                      ["blobThreshold", 0.01, 1, 0.01],
                      ["blobCorner", 0, 0.5, 0.01],
                      ["blobMerge", 0, 1, 0.01],
                      ["blobHotShift", 0, 0.5, 0.005],
                      ["blobEdge", 0, 1, 0.01],
                      ["blobGrowSteps", 1, 8, 1],
                      ["blobGrowTime", 0, 1000, 10],
                    ] as const
                  ).map(([k, min, max, step]) => (
                    <Slider key={`b-${k}`} label={k} min={min} max={max} step={step} value={heat[k]} onChange={(v) => setHeat({ [k]: v })} />
                  ))}
                  <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(JSON.stringify(heat, null, 2))}>
                    copy heat + blob params as JSON
                  </button>
                    </>
                  )}
                  <span className="opacity-60 border-t border-white/20 pt-2">gradient map</span>
                  <label className="flex items-center justify-between">
                    <span>preset</span>
                    <select
                      className="bg-black"
                      value={tone.preset}
                      onChange={(e) => {
                        const k = e.target.value;
                        // clean and custom keep the main ramp as it is (custom: your tuned one).
                        if (k === "clean" || k === "custom") setTone({ preset: k });
                        else if (TONE_PRESETS[k]) setTone({ preset: k, stops: TONE_PRESETS[k].map((x) => ({ ...x })) });
                      }}
                    >
                      <option value="hannah-figma">hannah-figma</option>
                      <option value="clean">clean</option>
                      <option value="purple">purple</option>
                      <option value="earthy">earthy</option>
                      <option value="custom">custom (your tuned ramp)</option>
                    </select>
                  </label>
                  {tone.preset === "clean" && (
                    <>
                      {(
                        [
                          ["petal", "petals"],
                          ["stalk", "stamen stalks"],
                          ["foliage", "stem + leaves"],
                          ["tip", "stamen tips"],
                        ] as const
                      ).map(([k, label]) => (
                        <div key={k} className="flex flex-col gap-1 border-t border-white/10 pt-2">
                          <span className="opacity-60">clean: {label}</span>
                          <StopsEditor
                            stops={(tone.clean ?? TONE_CLEAN)[k]}
                            onChange={(list) => setTone({ clean: { ...(tone.clean ?? cloneClean(TONE_CLEAN)), [k]: list } as ToneCleanRamps })}
                          />
                          {notLighter((tone.clean ?? TONE_CLEAN)[k]) && <span className="text-amber-300">⚠ {notLighter((tone.clean ?? TONE_CLEAN)[k])}</span>}
                        </div>
                      ))}
                      <button type="button" className={button} onClick={() => setTone({ clean: cloneClean(TONE_CLEAN) })}>
                        reset clean ramps
                      </button>
                    </>
                  )}
                  {tone.preset !== "clean" && <StopsEditor stops={tone.stops} onChange={setStops} />}
                  <span className="opacity-60 border-t border-white/20 pt-2">petal shadows (instead of black)</span>
                  <label className="flex items-center justify-between">
                    <span>petalShadow</span>
                    <span className="flex items-center gap-2">
                      <span className="opacity-60">{tone.petalShadow}</span>
                      <input type="color" value={tone.petalShadow} onChange={(e) => setTone({ petalShadow: e.target.value })} />
                    </span>
                  </label>
                  <Slider label="petalShadowReach" min={0} max={1} step={0.01} value={tone.petalShadowReach} onChange={(v) => setTone({ petalShadowReach: v })} />
                  <span className="opacity-60 border-t border-white/20 pt-2">stamen ramp (stalks + tips): browns and purples</span>
                  <Slider label="stamenTint" min={0} max={1} step={0.01} value={tone.stamenTint} onChange={(v) => setTone({ stamenTint: v })} />
                  <StopsEditor stops={tone.stamenStops} onChange={(stamenStops) => setTone({ stamenStops })} />
                  <button type="button" className={button} onClick={() => setTone({ stamenStops: TONE_STAMEN_STOPS.map((x) => ({ ...x })) })}>
                    reset stamen ramp
                  </button>
                  <span className="opacity-60 border-t border-white/20 pt-2">dark ramp (stem, leaves)</span>
                  <Slider label="darkTint" min={0} max={1} step={0.01} value={tone.darkTint} onChange={(v) => setTone({ darkTint: v })} />
                  <StopsEditor stops={tone.darkStops} onChange={(darkStops) => setTone({ darkStops })} />
                  <button type="button" className={button} onClick={() => setTone({ darkStops: TONE_DARK_STOPS.map((x) => ({ ...x })) })}>
                    reset dark ramp
                  </button>
                  <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(JSON.stringify(tone, null, 2))}>
                    copy params as JSON
                  </button>
                </div>
              </details>
            )}
            <Slider label="cellSize" min={2} max={40} step={1} value={effect.cellSize} unit="px" onChange={(v) => setCellSizes((c) => ({ ...c, [kind]: v }))} />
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

/** A gradient ramp's stops: a preview strip, each stop's position (%) and colour, add and remove. */
/** Where a ramp stops getting lighter (Rec. 709 luminance, stop to stop by position), or null. */
function notLighter(stops: ToneStop[]): string | null {
  const lum = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  };
  const sorted = [...stops].sort((a, b) => a.pos - b.pos);
  for (let i = 1; i < sorted.length; i++)
    if (lum(sorted[i].color) <= lum(sorted[i - 1].color)) return `not lighter at ${Math.round(sorted[i].pos * 100)}% (${sorted[i].color}): highlights would darken`;
  return null;
}

/** "#rrggbb" from typed or pasted text ("fbaea6", "#FBAEA6", "#fae"), or null. */
function parseHex(text: string) {
  const m = text.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{6}$/.test(m)) return `#${m}`;
  if (/^[0-9a-f]{3}$/.test(m)) return `#${[...m].map((c) => c + c).join("")}`;
  return null;
}

/** A hex code field: type or paste a colour (with or without "#"); applied once it's a whole code. */
function HexInput({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const bad = draft !== null && parseHex(draft) === null;
  return (
    <input
      type="text"
      spellCheck={false}
      className={`w-[4.75rem] bg-black px-1 font-mono ${bad ? "text-red-400" : "opacity-80"} focus:opacity-100`}
      value={draft ?? value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setDraft(e.target.value);
        const hex = parseHex(e.target.value);
        if (hex && e.target.value.replace(/^#/, "").trim().length === 6) onChange(hex);
      }}
      onBlur={() => {
        const hex = draft === null || cancelled.current ? null : parseHex(draft);
        cancelled.current = false;
        if (hex) onChange(hex);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function StopsEditor({ stops, onChange }: { stops: ToneStop[]; onChange: (stops: ToneStop[]) => void }) {
  // Rows in gradient order (by position). ↑/↓ swap a colour with its neighbour's, the positions
  // staying put, so the gradient's order of colours changes and its spacing doesn't.
  const order = stops.map((_, i) => i).sort((a, b) => stops[a].pos - stops[b].pos);
  const swap = (a: number, b: number) =>
    onChange(stops.map((x, j) => (j === a ? { ...x, color: stops[b].color } : j === b ? { ...x, color: stops[a].color } : x)));
  const arrow = "w-4 opacity-60 hover:opacity-100 disabled:opacity-20";
  return (
    <>
      <div
        className="h-3 w-full"
        style={{
          background: `linear-gradient(to right, ${[...stops]
            .sort((a, b) => a.pos - b.pos)
            .map((x) => `${x.color} ${(x.pos * 100).toFixed(1)}%`)
            .join(", ")})`,
        }}
      />
      {order.map((i, n) => {
        const stop = stops[i];
        return (
        <div key={i} className="flex items-center gap-2">
          <span className="flex flex-col leading-none">
            <button type="button" className={arrow} title="move this colour up the gradient (earlier)" disabled={n === 0} onClick={() => swap(i, order[n - 1])}>
              ↑
            </button>
            <button type="button" className={arrow} title="move this colour down the gradient (later)" disabled={n === order.length - 1} onClick={() => swap(i, order[n + 1])}>
              ↓
            </button>
          </span>
          <input
            type="number"
            className="w-14 bg-black"
            min={0}
            max={100}
            step={1}
            value={Math.round(stop.pos * 1000) / 10}
            onChange={(e) => onChange(stops.map((x, j) => (j === i ? { ...x, pos: Math.min(1, Math.max(0, Number(e.target.value) / 100)) } : x)))}
          />
          <span>%</span>
          <input type="color" value={stop.color} onChange={(e) => onChange(stops.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} />
          <HexInput value={stop.color} onChange={(hex) => onChange(stops.map((x, j) => (j === i ? { ...x, color: hex } : x)))} />
          <button type="button" className="ml-auto opacity-60 hover:opacity-100" disabled={stops.length <= 2} onClick={() => onChange(stops.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
        );
      })}
      <button
        type="button"
        className="border border-white/40 px-2 py-1 text-left hover:bg-white/10"
        disabled={stops.length >= TONE_MAX_STOPS}
        onClick={() => onChange([...stops, { pos: 0.5, color: "#808080" }])}
      >
        add stop
      </button>
    </>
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
