"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useHoverFigTree, type HoverOverlayId } from "../spline/HoverFigTreeContext";

// The case-study card a work window's hover screen shows beside the flower (FlowerThree slides the
// flower the other way): HoverFigTreeCard on the left, HoverRadioCard on the right. It comes in as
// Figma's "card animation" (1180:18472): small and turned ~48° on Y, growing to full size, then
// turning to face the front, mirrored on the right. It stays up until another window's screen
// replaces it. Clicking it opens the case study; over it, the cursor becomes a "VIEW CASE STUDY" pill.

/**
 * Every card shares the fig tree card's scale (Figma group 1180:18454, 635×922), so they come out
 * the same size: as tall as CARD_HEIGHT of the screen, unless that would make the fig tree card
 * wider than CARD_MAX_WIDTH of it.
 */
const SCALE_BY = { w: 635, h: 922 };
const CARD_HEIGHT = 0.92;
const CARD_MAX_WIDTH = 0.47;
/** The card's centre, as a share of the screen's width from its side (Figma's is ~0.28), kept CARD_MIN_EDGE in from that edge. */
const CARD_CENTRE_X = 0.27;
const CARD_MIN_EDGE = 0.03;

/** The cursor pill: olive green by default (a card can pass its own `cursorColor`), IBM Plex Mono. */
const CURSOR_OLIVE = "#55611f";
const PLEX = 'var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace';

type Placement = { k: number; left: number; top: number };

type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
/** Where a corner of `frame` (Figma px inside the card) sits; the whole card without one. */
const cornerAt = (corner: Corner, frame: Tether["frame"]): CSSProperties => {
  const right = corner.endsWith("right");
  const bottom = corner.startsWith("bottom");
  if (!frame) return { left: right ? "100%" : 0, top: bottom ? "100%" : 0 };
  return { left: frame.x + (right ? frame.w : 0), top: frame.y + (bottom ? frame.h : 0) };
};

/**
 * White lines from corners of the card to a corner of a glass window (by its `data-node`), redrawn
 * every frame while the screen is up, so they stretch out with the card's entrance and follow the
 * window as it moves.
 */
export type Tether = {
  node: string;
  to: Corner;
  from: Corner[];
  /** The card's visible frame, in Figma px, when its corners aren't the card's own (content sticks out past it). */
  frame?: { x: number; y: number; w: number; h: number };
};

/** Page px per Figma px of the card a component sits in: for faces that draw their own pixels (ShaderCanvas). */
const CardScale = createContext(1);
export const useCardScale = () => useContext(CardScale);

/** Where the card goes on screen: its top-left in page px, and page px per Figma px. */
function useCardPlacement(ref: React.RefObject<HTMLDivElement | null>, size: { w: number; h: number }, side: "left" | "right") {
  const [s, setS] = useState<Placement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect;
      const k = Math.min((CARD_HEIGHT * h) / SCALE_BY.h, (CARD_MAX_WIDTH * w) / SCALE_BY.w);
      const fromEdge = Math.max(CARD_MIN_EDGE * w, CARD_CENTRE_X * w - (size.w * k) / 2);
      setS({
        k,
        left: side === "left" ? fromEdge : w - fromEdge - size.w * k,
        top: (h - size.h * k) / 2,
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, size.w, size.h, side]);
  return s;
}

/**
 * Above the hover screens' click-catchers (z-5) and links (z-6), below the glass windows
 * (z-10), so the card takes its own clicks without covering the flower's windows.
 * `size` is the card's own Figma size; `children` its face, laid out in Figma px.
 */
export function HoverCard({
  overlay,
  href,
  label,
  side,
  size,
  tether,
  cursorColor = CURSOR_OLIVE,
  children,
}: {
  overlay: HoverOverlayId;
  href: string;
  /** Accessible name, e.g. "Fig Tree". */
  label: string;
  side: "left" | "right";
  size: { w: number; h: number };
  tether?: Tether;
  /** The "VIEW CASE STUDY" pill's background. */
  cursorColor?: string;
  children: ReactNode;
}) {
  const { active } = useHoverFigTree();
  const isActive = active === overlay;
  const box = useRef<HTMLDivElement | null>(null);
  const place = useCardPlacement(box, size, side);
  const router = useRouter();
  const cursor = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState(false);

  // Each time the screen opens, a new key replays the entrance; nothing (not even the videos)
  // loads until the first time.
  const [runs, setRuns] = useState(0);
  const [wasActive, setWasActive] = useState(isActive);
  if (isActive !== wasActive) {
    setWasActive(isActive);
    if (isActive) setRuns((n) => n + 1);
    else setHover(false);
  }

  // The tether lines: zero-size markers ride the card's corners through its 3D entrance, so
  // their on-screen spots are the corners as drawn.
  const markers = useRef<(HTMLSpanElement | null)[]>([]);
  const lines = useRef<(SVGLineElement | null)[]>([]);
  useEffect(() => {
    if (!isActive || !tether) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const host = box.current;
      const pane = host?.parentElement?.querySelector(`[data-node="${tether.node}"]`);
      if (!host || !pane) return;
      const origin = host.getBoundingClientRect();
      const r = pane.getBoundingClientRect();
      const x2 = (tether.to.endsWith("right") ? r.right : r.left) - origin.left;
      const y2 = (tether.to.startsWith("bottom") ? r.bottom : r.top) - origin.top;
      tether.from.forEach((_, i) => {
        const m = markers.current[i]?.getBoundingClientRect();
        const line = lines.current[i];
        if (!m || !line) return;
        line.setAttribute("x1", String(m.left - origin.left));
        line.setAttribute("y1", String(m.top - origin.top));
        line.setAttribute("x2", String(x2));
        line.setAttribute("y2", String(y2));
        line.style.visibility = "visible";
      });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [isActive, runs, tether]);

  const moveCursor = (e: React.PointerEvent) => {
    const c = cursor.current;
    if (c) c.style.transform = `translate(${e.clientX + 16}px, ${e.clientY + 16}px)`;
  };

  return (
    <div
      ref={box}
      className="pointer-events-none absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none!"
      style={{ zIndex: 7, opacity: isActive ? 1 : 0 }}
      inert={!isActive}
      aria-hidden={!isActive}
      data-name={`hover-${overlay}`}
    >
      {tether && runs > 0 && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {tether.from.map((corner, i) => (
            <line
              key={corner}
              ref={(el) => {
                lines.current[i] = el;
              }}
              stroke="white"
              strokeWidth={1}
              style={{ visibility: "hidden" }}
            />
          ))}
        </svg>
      )}
      {runs > 0 && place && (
        <div
          className="absolute"
          style={{
            left: place.left,
            top: place.top,
            width: size.w,
            height: size.h,
            transform: `scale(${place.k})`,
            transformOrigin: "0 0",
            perspective: 2000,
          }}
        >
          <a
            key={runs}
            href={href}
            aria-label={`${label} — view case study`}
            className="hover-card-in pointer-events-auto absolute inset-0 block outline-none focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-white"
            style={{
              cursor: "none",
              transformOrigin: "50% 50%",
              // The fig tree card (left) turns its right edge away; the right-hand card is its mirror.
              ["--card-turn" as string]: side === "left" ? "47.835deg" : "-47.835deg",
            }}
            onClick={(e) => {
              e.preventDefault();
              router.push(href);
            }}
            onPointerEnter={(e) => {
              moveCursor(e);
              setHover(true);
            }}
            onPointerMove={moveCursor}
            onPointerLeave={() => setHover(false)}
          >
            <CardScale.Provider value={place.k}>{children}</CardScale.Provider>
            {tether?.from.map((corner, i) => (
              <span
                key={corner}
                ref={(el) => {
                  markers.current[i] = el;
                }}
                aria-hidden
                className="pointer-events-none absolute h-0 w-0"
                style={cornerAt(corner, tether.frame)}
              />
            ))}
          </a>
        </div>
      )}
      {/* Outside the scaled card, so `fixed` follows the screen rather than the card's transform. */}
      <div
        ref={cursor}
        aria-hidden
        className="pointer-events-none fixed left-0 top-0 z-50 whitespace-nowrap px-3 py-2 text-white"
        style={{
          background: cursorColor,
          fontFamily: PLEX,
          fontSize: 14,
          fontWeight: 500,
          letterSpacing: "0.02em",
          opacity: hover && isActive ? 1 : 0,
          transition: "opacity 150ms ease",
        }}
      >
        VIEW CASE STUDY
      </div>
    </div>
  );
}
