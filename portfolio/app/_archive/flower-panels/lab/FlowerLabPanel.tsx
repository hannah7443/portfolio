"use client";

import { useEffect, useState } from "react";
import { DEBUG_VIEWS, type FlowerPanelsEngine } from "../engine";
import { FLOWER_DEFAULTS, PANEL_IDS, type FlowerParams } from "../flowerConfig";

// The flower lab's adjuster panel (flower spec §8), in the name lab's style (DebugPanel): the
// engine's params are mutated in place and the engine told; the panel polls to stay current.
// Keys: 1–5 force the front panel (PIXELS, DITHER, DOTS, GLASS, BLOBS), 0 back to automatic,
// Space pause, G grid, V cycle the debug view.

type Control =
  | { key: string; kind: "range"; min: number; max: number; step: number }
  | { key: string; kind: "toggle" }
  | { key: string; kind: "select"; options: readonly (string | number)[] };

type Folder = {
  title: string;
  get: (p: FlowerParams) => Record<string, unknown>;
  controls: Control[];
  /** Changes here re-run the layout. */
  layout?: boolean;
  open?: boolean;
};

const range = (key: string, min: number, max: number, step = 0.01): Control => ({ key, kind: "range", min, max, step });
const toggle = (key: string): Control => ({ key, kind: "toggle" });
const select = (key: string, options: readonly (string | number)[]): Control => ({ key, kind: "select", options });

const COMMON: Control[] = [
  toggle("enabled"),
  range("cropX", -1, 1),
  range("cropY", -1, 1),
  range("cropZoom", 0.25, 4),
  range("cropRot", -180, 180, 1),
  range("cellSize", 1, 8, 1),
  range("depth", 0.5, 1.6),
  range("yaw", -60, 60, 1),
  range("pitch", -60, 60, 1),
  range("seed", 0, 100, 1),
];

const FOLDERS: Folder[] = [
  {
    title: "Global",
    get: (p) => p.global,
    open: true,
    controls: [
      toggle("paused"),
      range("timeScale", 0, 3),
      range("scrubT", 0, 60),
      range("tickHz", 2, 60, 1),
      select("qualityTier", ["auto", "high", "medium", "low", "static"]),
      range("effectScale", 0.25, 1),
      range("captureScale", 0.25, 1),
      range("dprCap", 1, 3, 0.25),
      toggle("coupleToName"),
      toggle("reducedMotionPreview"),
    ],
  },
  {
    title: "Light & shading",
    get: (p) => p.light,
    controls: [
      range("lightAzimuth", 0, 360, 1),
      range("lightElevation", -90, 90, 1),
      range("lightDriftAmp", 0, 45, 1),
      range("lightDriftSpeed", 0, 1),
      toggle("lightFollowsCursor"),
      range("ambient", 0, 1),
      range("depthDarken", 0, 1),
      range("near", 0, 1),
      range("far", 0, 1),
      range("levels", 2, 8, 1),
      range("edgeThreshold", 0, 0.5, 0.005),
      range("edgeAmount", -1, 1),
    ],
  },
  { title: "PIXELS · contact", get: (p) => p.panels.pixels, layout: true, controls: [...COMMON, range("breathAmp", 0, 1), range("breathK", 0, 2)] },
  {
    title: "DITHER · about",
    get: (p) => p.panels.dither,
    layout: true,
    controls: [...COMMON, select("bayerSize", [4, 8]), range("ditherPx", 1, 8, 0.5), range("thresholdDrift", 0, 0.5)],
  },
  {
    title: "DOTS · playground",
    get: (p) => p.panels.dots,
    layout: true,
    controls: [
      ...COMMON,
      range("fieldSpeed", 0, 4),
      range("warpSpeed", 0, 2),
      range("noiseContrast", 0.5, 3),
      range("density", -0.5, 0.5),
      range("shadeWeight", 0, 1.5),
      range("rimWeight", 0, 1),
    ],
  },
  {
    title: "GLASS · fig tree",
    get: (p) => p.panels.glass,
    layout: true,
    controls: [
      ...COMMON,
      range("magnify", 1, 1.6),
      range("frost", 0, 80, 1),
      range("tint", 0, 1.5),
      range("hairline", 0, 1.5),
      range("hairWidth", 0, 1),
      range("rim", 0, 1),
      range("highlight", 0, 1.5),
      range("dispersion", 0, 7, 0.1),
      range("lightAngle", -180, 180, 1),
      range("refraction", 0, 110, 1),
      range("edgeReach", 0, 1.6),
      range("edgeWidth", 0, 0.55),
      range("body", 0, 1.5),
      range("absorption", 0, 2),
      range("reflection", 0, 1.5),
      range("echo", 0, 1.5),
    ],
  },
  {
    title: "BLOBS · radio",
    get: (p) => p.panels.blobs,
    layout: true,
    controls: [
      toggle("enabled"),
      select("style", ["solid", "goo"]),
      range("cellSize", 1, 8, 1),
      range("depth", 0.5, 1.6),
      range("yaw", -60, 60, 1),
      range("pitch", -60, 60, 1),
      range("solidBreathSpeed", 0, 2),
      range("solidBreathAmp", 0, 0.5),
      range("solidFlickerAmount", 0, 1),
      range("solidFlickerScale", 0.1, 3),
      range("solidFlickerSpeed", 0, 4),
      range("solidThreshold", 0, 1),
      // goo
      range("cellsAcross", 4, 40, 1),
      toggle("fitToUnion"),
      range("cropX", -1, 1),
      range("cropY", -1, 1),
      range("cropZoom", 0.25, 4),
      range("cropRot", -90, 90, 1),
      range("maskThreshold", 0, 1),
      range("corner", 0, 20, 0.5),
      range("kRest", 0, 20, 0.5),
      range("kMelt", 0, 60, 1),
      range("dilateMax", 0, 40, 1),
      range("wobble", 0, 30, 0.5),
      range("wobbleFreq", 0, 10, 0.1),
      range("hotspotRadius", 0.1, 1),
      range("hotspotPeriod", 2, 20, 0.5),
      select("hotspotPath", ["loop", "wander"]),
      range("dripAmp", 0, 60, 1),
      range("dripFreq", 0, 10, 0.1),
      range("dripSpeed", 0, 2),
      range("overflow", 0, 80, 1),
      toggle("followCursor"),
      range("meltPreview", 0, 1),
      range("seed", 0, 100, 1),
      toggle("showCells"),
      toggle("showHotspot"),
      toggle("showField"),
    ],
  },
  {
    title: "Layout",
    get: (p) => p.layout,
    layout: true,
    controls: [
      select("frontPanel", ["auto", ...PANEL_IDS]),
      range("layoutSteps", 1, 12, 1),
      range("layoutDuration", 0, 1000, 10),
      range("layoutGrid", 1, 32, 1),
      toggle("showConnectors"),
      range("connectorOpacity", 0, 1),
      range("offsetX", -200, 200, 1),
      range("offsetY", -200, 200, 1),
      range("scale", 0.5, 1.5),
      range("spread", 0.8, 2),
      range("panelSize", 0.4, 1.4),
      range("perspective", 200, 3000, 10),
      toggle("coverFlower"),
      select("narrowMode", ["three", "stack"]),
    ],
  },
  {
    title: "Debug",
    get: (p) => p.debug,
    open: true,
    layout: true,
    controls: [select("view", DEBUG_VIEWS), toggle("showGrid"), toggle("showCropRects"), toggle("showPanelBounds"), toggle("perfOverlay")],
  },
];

export default function FlowerLabPanel({ engine }: { engine: FlowerPanelsEngine }) {
  const [, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);
  const [copied, setCopied] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 200);
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && !["range", "checkbox"].includes(e.target.type)) return;
      if (e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if (e.key === " ") {
        e.preventDefault();
        engine.togglePause();
      } else if (e.key === "0") engine.forceFront("auto");
      else if (e.key >= "1" && e.key <= "5") engine.forceFront(PANEL_IDS[Number(e.key) - 1]);
      else if (k === "g") engine.update((p) => void (p.debug.showGrid = !p.debug.showGrid));
      else if (k === "v") engine.update((p) => void (p.debug.view = DEBUG_VIEWS[(DEBUG_VIEWS.indexOf(p.debug.view) + 1) % DEBUG_VIEWS.length]));
      else return;
      setTick((n) => n + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [engine]);

  const set = (folder: Folder, key: string, value: unknown) => {
    if (folder.title === "Layout" && key === "frontPanel") {
      engine.forceFront(value as never);
      refresh();
      return;
    }
    if (folder.title === "Global" && key === "paused") {
      if (value !== engine.params.global.paused) engine.togglePause();
      refresh();
      return;
    }
    engine.update(
      (p) => {
        folder.get(p)[key] = value;
        // Scrubbing pauses, like the name lab.
        if (folder.title === "Global" && key === "scrubT") p.global.paused = true;
      },
      { layout: folder.layout },
    );
    refresh();
  };

  const copy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(engine.params, null, 2));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const s = engine.stats;
  return (
    <>
      {engine.params.debug.perfOverlay && (
        <div className="pointer-events-none absolute left-4 top-4 z-50 rounded-md bg-black/80 p-2 font-mono text-[11px] leading-relaxed text-white">
          <div>tier {s.tier} · tick {s.tickHz} Hz</div>
          <div>gpu {s.gpuMs === null ? "n/a" : `${s.gpuMs.toFixed(2)} ms`} · cpu {s.cpuMs.toFixed(2)} ms</div>
          <div>
            renders {s.rendersPerSec}/s · captures {s.captures}
          </div>
          <div>t = {engine.time.toFixed(2)}s · front {engine.front ?? "center"}</div>
        </div>
      )}
      <div className="absolute bottom-4 right-4 top-4 z-50 flex w-72 flex-col rounded-md bg-black/80 font-mono text-[11px] leading-relaxed text-white">
        <div className="flex items-center justify-between border-b border-white/20 px-3 py-2">
          <span>
            flower · {engine.params.global.paused ? "paused" : "playing"} · front {engine.front ?? "center"}
          </span>
          <button type="button" className="opacity-70 hover:opacity-100" onClick={() => setHidden((h) => !h)}>
            {hidden ? "show" : "hide"}
          </button>
        </div>
        {!hidden && (
          <div className="flex-1 overflow-y-auto px-3 py-2">
            <div className="mb-2 flex flex-wrap gap-2">
              <ActionButton onClick={copy}>{copied ? "copied" : "Copy params as JSON"}</ActionButton>
              <ActionButton
                onClick={() => {
                  engine.setParams(FLOWER_DEFAULTS);
                  refresh();
                }}
              >
                Reset to defaults
              </ActionButton>
              <ActionButton onClick={() => engine.recapture()}>Re-capture flower</ActionButton>
            </div>
            {FOLDERS.map((folder) => (
              <details key={folder.title} open={folder.open} className="mb-1 border-b border-white/10 pb-1">
                <summary className="cursor-pointer select-none py-1 opacity-80">{folder.title}</summary>
                {folder.controls.map((c) => (
                  <ControlRow key={c.key} control={c} value={folder.get(engine.params)[c.key]} onChange={(v) => set(folder, c.key, v)} />
                ))}
              </details>
            ))}
            <div className="mt-2 opacity-60">1–5 front panel · 0 auto · space pause · G grid · V view</div>
          </div>
        )}
      </div>
    </>
  );
}

function ActionButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded border border-white/30 px-2 py-0.5 hover:bg-white/10">
      {children}
    </button>
  );
}

function ControlRow({ control, value, onChange }: { control: Control; value: unknown; onChange: (v: unknown) => void }) {
  if (control.kind === "toggle")
    return (
      <label className="flex items-center justify-between gap-2">
        <span>{control.key}</span>
        <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
      </label>
    );
  if (control.kind === "select")
    return (
      <label className="flex items-center justify-between gap-2">
        <span>{control.key}</span>
        <select
          className="bg-black text-white"
          value={String(value)}
          onChange={(e) => {
            const opt = control.options.find((o) => String(o) === e.target.value);
            onChange(opt);
          }}
        >
          {control.options.map((o) => (
            <option key={String(o)} value={String(o)}>
              {String(o)}
            </option>
          ))}
        </select>
      </label>
    );
  const n = Number(value);
  return (
    <label className="block">
      <span className="flex justify-between">
        <span>{control.key}</span>
        <span className="opacity-70">{Number.isInteger(control.step) ? n : n.toFixed(3)}</span>
      </span>
      <input
        type="range"
        className="w-full"
        min={control.min}
        max={control.max}
        step={control.step}
        value={n}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={control.key}
      />
    </label>
  );
}
