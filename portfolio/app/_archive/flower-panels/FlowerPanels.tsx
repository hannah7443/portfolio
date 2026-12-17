"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { useHoverFigTree } from "../../components/spline/HoverFigTreeContext";
import type { Artboard } from "../../components/lily/GlassWindows";
import type { FlowerBridge } from "./bridge";
import { FlowerPanelsEngine } from "./engine";
import { FLOWER_DEFAULTS, PANEL_IDS, type FlowerParams, type PanelId, type WindowId } from "./flowerConfig";
import { CONNECTORS, PANEL_META, projectPoint, tiltCss, unprojectPoint, type LabelCorner, type Layout } from "./panelLayout";

// The flower head as five shader windows plus a plain centre (app/flower-panels-motion-spec.md).
// One effects canvas (half resolution, nearest-neighbour upscale), with real links laid over each
// panel, and SVG connector lines between panel corners. Positions are written straight to the DOM
// on each layout step, so stepping never re-renders React.
//
// First click (or Enter) on a panel brings it to the front; a second click on the front panel opens
// it: its page, or for PLAYGROUND and CONTACT their hover screen.

const CHIP_CORNER: Record<LabelCorner, string> = {
  "top-left": "left-0 top-0",
  "top-right": "right-0 top-0",
  "bottom-left": "bottom-0 left-0",
  "bottom-right": "bottom-0 right-0",
};

const PANEL_BORDER = "rgba(255, 255, 255, 0.7)";

export default function FlowerPanels({
  artboard,
  bridge,
  params = FLOWER_DEFAULTS,
  onEngine,
}: {
  artboard: Artboard;
  bridge: FlowerBridge;
  params?: FlowerParams;
  /** The lab takes the engine to drive its controls. */
  onEngine?: (engine: FlowerPanelsEngine | null) => void;
}) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<FlowerPanelsEngine | null>(null);
  const panelEls = useRef<Partial<Record<WindowId, HTMLElement | null>>>({});
  const lineEls = useRef<(SVGLineElement | null)[]>([]);
  const maskHole = useRef<SVGRectElement | null>(null);
  const maskId = `flower-center-mask-${useId().replace(/:/g, "")}`;
  const [front, setFront] = useState<PanelId | null>(null);
  const { activate } = useHoverFigTree();
  // The engine is created once; params changes after that go through the lab.
  const initialParams = useRef(params);
  const latestArtboard = useRef(artboard);

  useEffect(() => {
    latestArtboard.current = artboard;
    engineRef.current?.setArtboard(artboard);
  }, [artboard]);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const engine = new FlowerPanelsEngine(el, bridge, initialParams.current);
    engineRef.current = engine;

    const offLayout = engine.onLayout((layout: Layout, f: PanelId | null) => {
      setFront(f);
      const p = engine.params;
      // While the centre window is on top (the default), it sits over everything: the other panels'
      // borders and labels are clipped out where they pass under it, and so are the connector lines.
      const center = layout.get("center");
      const centerOnTop = center?.order === 0 ? center.rect : null;
      const hole = maskHole.current;
      if (hole) {
        const r = centerOnTop ?? { x: -10, y: -10, w: 0, h: 0 };
        hole.setAttribute("x", String(r.x));
        hole.setAttribute("y", String(r.y));
        hole.setAttribute("width", String(r.w));
        hole.setAttribute("height", String(r.h));
      }
      for (const id of [...PANEL_IDS, "center"] as WindowId[]) {
        const node = panelEls.current[id];
        if (!node) continue;
        const slot = layout.get(id);
        if (!slot) {
          node.style.display = "none";
          continue;
        }
        const { x, y, w, h } = slot.rect;
        const tilt = slot.tilt;
        node.style.display = "";
        // The card's 3D turn (depth.png), exactly as the WebGL panel draws it (panelLayout projectPoint).
        node.style.transform = `translate(${x}px, ${y}px) ${tiltCss(tilt)}`;
        node.style.transformOrigin = tilt ? `${tilt.ox * 100}% ${tilt.oy * 100}%` : "";
        node.style.width = `${w}px`;
        node.style.height = `${h}px`;
        node.style.zIndex = String(20 - slot.order);
        node.style.outline = p.debug.showPanelBounds ? "1px dashed #ff4040" : "";
        const c = id !== "center" ? centerOnTop : null;
        const overlaps = c && c.x < x + w && c.x + c.w > x && c.y < y + h && c.y + c.h > y;
        // The hole is the centre window's rect as it falls on this (possibly turned) card.
        const hole = c && [
          [c.x, c.y],
          [c.x + c.w, c.y],
          [c.x + c.w, c.y + c.h],
          [c.x, c.y + c.h],
        ].map(([X, Y]) => (tilt ? unprojectPoint(slot.rect, tilt, X, Y) : { x: X - x, y: Y - y }));
        node.style.clipPath =
          overlaps && hole
            ? `path(evenodd, "M0 0H${w}V${h}H0Z M${hole.map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(" L")}Z")`
            : "";
      }
      CONNECTORS.forEach(([a, ca, b, cb], i) => {
        const line = lineEls.current[i];
        if (!line) return;
        const sa = layout.get(a);
        const sb = layout.get(b);
        if (!sa || !sb || !p.layout.showConnectors) {
          line.style.display = "none";
          return;
        }
        // To the cards' corners as they're drawn, turned and foreshortened.
        const corner = (slot: NonNullable<typeof sa>, c: string) => projectPoint(slot.rect, slot.tilt, c[1] === "l" ? 0 : 1, c[0] === "t" ? 0 : 1);
        const pa = corner(sa, ca);
        const pb = corner(sb, cb);
        line.style.display = "";
        line.setAttribute("x1", String(pa.x));
        line.setAttribute("y1", String(pa.y));
        line.setAttribute("x2", String(pb.x));
        line.setAttribute("y2", String(pb.y));
        line.setAttribute("stroke-opacity", String(p.layout.connectorOpacity));
      });
    });

    const resize = () => {
      const r = box.getBoundingClientRect();
      engine.resize(r.width, r.height);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    resize();
    engine.setArtboard(latestArtboard.current);
    const io = new IntersectionObserver(([entry]) => engine.setOnScreen(entry.isIntersecting));
    io.observe(box);
    const onMove = (e: PointerEvent) => {
      const r = box.getBoundingClientRect();
      engine.setCursor(e.clientX - r.left, e.clientY - r.top);
    };
    const onLeave = () => engine.setCursor(null);
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeave);
    onEngine?.(engine);

    return () => {
      onEngine?.(null);
      offLayout();
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      engine.dispose();
      engineRef.current = null;
    };
  }, [bridge, onEngine]);

  const onActivate = (e: MouseEvent, id: PanelId) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.front !== id) {
      e.preventDefault();
      engine.bringToFront(id);
      return;
    }
    const overlay = PANEL_META[id].overlay;
    if (overlay) {
      e.preventDefault();
      activate(overlay);
    }
    // Otherwise the link navigates.
  };

  const hover = (id: PanelId | null) => engineRef.current?.setHover(id);

  const base: CSSProperties = { position: "absolute", left: 0, top: 0, display: "none", border: `1px solid ${PANEL_BORDER}` };

  return (
    <div ref={wrap} className="pointer-events-none absolute inset-0" style={{ ["--s" as string]: artboard.sx }}>
      {/* Full resolution: the cell effects are drawn at effectScale and copied up nearest-neighbour inside (see engine). */}
      <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
      <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" style={{ zIndex: 30 }}>
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="-10000" y="-10000" width="20000" height="20000">
            <rect x="-10000" y="-10000" width="20000" height="20000" fill="white" />
            <rect ref={maskHole} fill="black" />
          </mask>
        </defs>
        <g mask={`url(#${maskId})`}>
        {CONNECTORS.map((_, i) => (
          <line
            key={i}
            ref={(el) => {
              lineEls.current[i] = el;
            }}
            stroke="#ffffff"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            style={{ display: "none" }}
          />
        ))}
        </g>
      </svg>
      <div
        aria-hidden
        ref={(el) => {
          panelEls.current.center = el;
        }}
        style={{ ...base, boxSizing: "border-box" }}
      />
      {PANEL_IDS.map((id) => {
        const meta = PANEL_META[id];
        const isFront = front === id;
        const label = isFront ? `${meta.label} \u2192` : meta.label;
        const common = {
          ref: (el: HTMLElement | null) => {
            panelEls.current[id] = el;
          },
          style: { ...base, boxSizing: "border-box" } as CSSProperties,
          className:
            "pointer-events-auto block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
          "aria-label": meta.ariaLabel,
          onPointerEnter: () => hover(id),
          onPointerLeave: () => hover(null),
          onFocus: () => hover(id),
          onBlur: () => hover(null),
        };
        const chip = <Chip label={label} corner={meta.labelAt} />;
        return meta.href ? (
          <Link key={id} href={meta.href} {...common} onClick={(e) => onActivate(e, id)}>
            {chip}
          </Link>
        ) : (
          <button key={id} type="button" {...common} onClick={(e) => onActivate(e, id)}>
            {chip}
          </button>
        );
      })}
    </div>
  );
}

/** The nav label chip, as on the glass windows: monospace, white chip, grey type. */
function Chip({ label, corner }: { label: string; corner: LabelCorner }) {
  return (
    <span
      className={`absolute ${CHIP_CORNER[corner]} whitespace-nowrap text-center uppercase bg-white text-[#6d6d6d]`}
      style={{
        fontFamily: '"ABC Favorit Mono", var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace',
        fontWeight: 500,
        fontSize: "calc(16px * var(--s))",
        letterSpacing: "-0.04em",
        lineHeight: "normal",
        padding: "0 calc(4px * var(--s))",
      }}
    >
      {label}
    </span>
  );
}
