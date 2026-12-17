"use client";

import { LiquidGlass } from "apple-liquid-glass-webgl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useHoverFigTree, type HoverOverlayId } from "../spline/HoverFigTreeContext";
import {
  DEFAULT_FROST,
  FLOWER_LEAN,
  FIGMA_ANTHERS,
  FIGMA_FRAME,
  FIGMA_PETALS,
  NAV_WINDOWS,
  type LabelCorner,
  type NavWindow,
} from "./navWindows";

// The glass nav windows over the flower, rebuilt with apple-liquid-glass-webgl
// (Figma's native Glass effect has no CSS export). One LiquidGlass instance on
// the artboard draws every window on a single shared WebGL canvas (`targets`)
// — the three.js scene already holds one context, and browsers cap them.
// Its default `backdrop: 'auto'` paints the three.js <canvas> underneath;
// FlowerThree calls LiquidGlass.refreshAll() right after each render so the
// glass keeps up with the animating scene.

/**
 * Where the Figma frame sits on the page: its top-left in container px and
 * container px per Figma px, horizontally (sx) and vertically (sy). Window
 * centres follow both, so they land on the same parts of the flower; window
 * sizes and chips use sx alone, so they keep Figma's proportions.
 */
export type Artboard = { left: number; top: number; sx: number; sy: number };

/**
 * Figma Glass → library settings, matched by eye against the Figma screenshot.
 * There's no CSS stroke, so the glass defines its own edges: a light contour
 * (hairline), edge light (rim) and a glint on the lit edge (highlight), plus
 * enough dark tint that each pane reads as faintly lifted off the black page.
 */
export const GLASS = {
  tint: 0.3,
  tintTone: "dark" as const,
  material: {
    hairline: 1.4,
    hairWidth: 0.9,
    rim: 0.6,
    highlight: 0.7,
    dispersion: 4, // keep the orange/blue edge fringes visible
    lightAngle: -135, // light from the top-left (screen coordinates, y down)
  },
};

/**
 * Figma's frost is a blur radius in px; the library's is a ratio of the
 * window's short side. A straight conversion (22 / short side) came out
 * visibly sharper than Figma's soft blob, so it's scaled up by eye.
 */
export const FROST_MATCH = 2;

/**
 * Pulls every window toward the middle of the flower so they cover more of
 * it (Hannah's call; the Figma layout sits further out). Each window's centre
 * moves this share of the way in; sizes don't change. 0 = Figma positions.
 */
const PULL_IN = 0.15;
/** The middle of the flower in Figma px: centred between the petals, halfway from the stamen tips to the petals' lowest point. */
const FLOWER_CENTRE = {
  x: (FIGMA_PETALS.left + FIGMA_PETALS.right) / 2,
  y: (FIGMA_ANTHERS.y + FIGMA_PETALS.bottom) / 2,
};
const pulledCentre = (w: NavWindow) => {
  const x = w.x + w.w / 2;
  const y = w.y + w.h / 2;
  if (w.exact) return { x, y };
  return {
    x: x + (FLOWER_CENTRE.x - x) * PULL_IN + (w.nudge?.x ?? 0),
    y: y + (FLOWER_CENTRE.y - y) * PULL_IN + (w.nudge?.y ?? 0),
  };
};
const frostRatio = (w: NavWindow) =>
  Math.min(1, (FROST_MATCH * (w.frost ?? DEFAULT_FROST)) / Math.min(w.w, w.h));

const glassTargets = (windows: NavWindow[], elements: (HTMLElement | null)[]) =>
  windows.flatMap((w, i) => {
    const element = elements[i];
    return element && !w.hidden ? [{ element, frost: frostRatio(w), shape: "rect" as const, radius: 0 }] : [];
  });

const CHIP_CORNER: Record<LabelCorner, string> = {
  "top-left": "left-0 top-0",
  "top-right": "right-0 top-0",
  "bottom-left": "bottom-0 left-0",
  "bottom-right": "bottom-0 right-0",
};

/**
 * A window as it stands now: with its `active` changes while its own hover screen is showing, or
 * its `screens` changes for another screen.
 */
const current = (w: NavWindow, active: HoverOverlayId | null): NavWindow => {
  if (w.active && (w.activeOn ?? w.overlay) === active) return { ...w, ...w.active };
  const changes = active ? w.screens?.[active] : undefined;
  return changes ? { ...w, ...changes } : w;
};

/** Opens a pane's hover screen from a mouse entering the pane (its element). */
type EnterPane = (overlay: HoverOverlayId, pane: HTMLElement) => void;

/**
 * Hovering a pane opens its screen, which can move the panes: from the about screen (flower
 * dropped) back to the homepage layout, say. A cursor resting on FIG TREE would then find
 * PLAYGROUND slid under it and open that screen instead. So the pane the cursor came in on holds
 * on to the hover for as long as the cursor stays inside the box that pane had when it was
 * entered, whatever slides under it; once the cursor leaves that box, the pane it's over then
 * (if any) takes over, and holds on in the same way.
 */
function useHoverLatch(activate: (id: HoverOverlayId) => void): EnterPane {
  const latch = useRef<DOMRect | null>(null);
  const activateRef = useRef(activate);
  useEffect(() => {
    activateRef.current = activate;
  });

  const enter = useCallback<EnterPane>((overlay, pane) => {
    if (latch.current) return; // a pane slid under the cursor, which hasn't left the held one
    latch.current = pane.getBoundingClientRect();
    activateRef.current(overlay);
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = latch.current;
      if (!r || (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return;
      latch.current = null;
      const pane = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => el.closest<HTMLElement>("[data-overlay]"))
        .find(Boolean);
      const overlay = pane?.dataset.overlay as HoverOverlayId | undefined;
      if (pane && overlay) enter(overlay, pane);
    };
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, [enter]);

  return enter;
}

export default function GlassWindows({ artboard }: { artboard: Artboard }) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const windowRefs = useRef<(HTMLElement | null)[]>([]);
  const glassRef = useRef<LiquidGlass | null>(null);
  const { active, activate } = useHoverFigTree();
  const enterPane = useHoverLatch(activate);
  const windows = NAV_WINDOWS.map((w) => current(w, active));

  // Construct on the client after mount; destroy on unmount (safe under StrictMode's double mount).
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const glass = new LiquidGlass(board, { targets: glassTargets(NAV_WINDOWS, windowRefs.current), ...GLASS });
    glassRef.current = glass;
    return () => {
      glass.destroy();
      glassRef.current = null;
    };
  }, []);

  // A window's frost can change with the hover screen (FIG TREE's Frame 16 state), and the about
  // screen hides some windows, which then draw no glass.
  const frosts = windows.map((w) => (w.hidden ? "-" : frostRatio(w))).join();
  useEffect(() => {
    glassRef.current?.update({
      targets: glassTargets(NAV_WINDOWS.map((w) => current(w, active)), windowRefs.current),
    });
    // `frosts` stands in for the windows' current frost and visibility; `active` is what changes them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frosts]);

  const { width: FW, height: FH } = FIGMA_FRAME;

  return (
    <div
      ref={boardRef}
      // z-10: above the hover overlays' click-catchers (z-5), like the homepage's nav boxes.
      className="pointer-events-none absolute z-10"
      style={{
        left: artboard.left,
        top: artboard.top,
        width: FW * artboard.sx,
        height: FH * artboard.sy,
        // Figma px → page px, for the chips' type and padding.
        ["--s" as string]: artboard.sx,
      }}
    >
      {windows.map((w, i) => {
        const c = pulledCentre(w);
        const k = artboard.sx * (w.depth ?? 1); // size scale: Figma px → page px, times the window's depth
        const height = w.h * k;
        // A tilted window's box (and so its glass) shrinks to the tipped pane's height, bottom edge kept.
        const drawn = tiltedHeight(height, w.tilt);
        return (
          <GlassWindow
            key={w.node}
            window={w}
            fullHeight={height}
            enterPane={enterPane}
            style={{
              // Centre mapped with (sx, sy); size with sx and the window's depth, around that centre.
              left: c.x * artboard.sx - (w.w * k) / 2,
              top: c.y * artboard.sy - height / 2 + (height - drawn),
              width: w.w * k,
              height: drawn,
            }}
            elementRef={(el) => {
              windowRefs.current[i] = el;
            }}
          />
        );
      })}
    </div>
  );
}

/** How a window with an `active` state moves and resizes between its two looks. */
const STATE_EASE =
  "left 500ms cubic-bezier(0.65, 0, 0.35, 1), top 500ms cubic-bezier(0.65, 0, 0.35, 1), width 500ms cubic-bezier(0.65, 0, 0.35, 1), height 500ms cubic-bezier(0.65, 0, 0.35, 1), transform 900ms cubic-bezier(0.65, 0, 0.35, 1), background-color 300ms ease";
/** Each tilted window's own perspective, in page px. */
const TILT_PERSPECTIVE = 900;
const EASE_TILT = "transform 500ms cubic-bezier(0.65, 0, 0.35, 1), height 500ms cubic-bezier(0.65, 0, 0.35, 1)";

/** On-screen height of a pane `height` tall tipped back `tilt`° about its bottom edge, under TILT_PERSPECTIVE. */
const tiltedHeight = (height: number, tilt = 0) => {
  const a = (tilt * Math.PI) / 180;
  return (height * Math.cos(a) * TILT_PERSPECTIVE) / (TILT_PERSPECTIVE + height * Math.sin(a));
};

/**
 * A window's style with its easing between looks, if it has more than one; a hidden window keeps
 * its place but isn't drawn or hoverable.
 */
const eased = (w: NavWindow, style: CSSProperties): CSSProperties => ({
  ...style,
  transition: w.active || w.screens || w.description ? STATE_EASE : undefined,
  ...(w.hidden ? { visibility: "hidden", pointerEvents: "none" } : null),
});

// No stroke: Hannah asked for the Figma's 2px grey border to be dropped, so the glass edge stands alone.
const WINDOW = "glass-window absolute block rounded-none";
const FOCUS =
  "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white";

function GlassWindow({
  window: w,
  style,
  fullHeight,
  enterPane,
  elementRef,
}: {
  window: NavWindow;
  style: CSSProperties;
  /** The pane's own height, before `tilt` foreshortens its box (`style.height`). */
  fullHeight: number;
  enterPane: EnterPane;
  elementRef: (el: HTMLElement | null) => void;
}) {
  const { activate } = useHoverFigTree();
  const router = useRouter();

  // Decorative, but part of a labeled window: hovering it opens that window's screen, and a click
  // does what that window's click does. Still hidden from assistive tech and not focusable (the
  // labeled window is the one to tab to).
  const owner = w.partOf ? NAV_WINDOWS.find((o) => o.node === w.partOf) : undefined;
  if (!w.label && owner?.overlay) {
    const overlay = owner.overlay;
    return (
      <div
        ref={elementRef}
        data-node={w.node}
        data-overlay={overlay}
        aria-hidden
        className={`${WINDOW} pointer-events-auto cursor-pointer`}
        style={eased(w, style)}
        onMouseEnter={(e) => enterPane(overlay, e.currentTarget)}
        onClick={() => (owner.href ? router.push(owner.href) : activate(overlay))}
      />
    );
  }

  // Decorative: hidden from assistive tech, not focusable, and click-through so it never
  // blocks the labeled window it overlaps.
  if (!w.label)
    return (
      <div
        ref={elementRef}
        data-node={w.node}
        aria-hidden
        className={`${WINDOW} pointer-events-none`}
        style={eased(w, style)}
      />
    );

  const chip = w.description ? (
    <>
      {/* The pane is drawn at its depth's size but the text isn't, so keep the text inside the drawn pane. */}
      <Description
        text={w.description}
        at={w.descriptionAt ?? { x: 8, y: 8 }}
        width={Math.min(w.descriptionWidth ?? Infinity, w.w * (w.depth ?? 1) - 2 * (w.descriptionAt?.x ?? 8))}
      />
      <Chip label={w.label} corner={w.labelAt ?? "top-left"} dark />
    </>
  ) : (
    <Chip label={w.label} corner={w.labelAt ?? "top-left"} />
  );
  // The pane's face: Frame 16's light fill (over the frosted glass, whose canvas sits behind the
  // window's content), the chip and any description. It's the box's full height, standing on its
  // bottom edge, and tips back by `tilt` (the about screen), into the box's foreshortened height:
  // the glass, an upright rectangle over the box, then only shows a few px past its narrower top.
  // A `sway` window also turns about Y with the flower, inside the tilt: no transition there, as
  // the turn already follows the camera's easing frame by frame.
  const face = (
    <span
      className="pointer-events-none absolute inset-x-0 bottom-0 block"
      style={{
        height: fullHeight,
        transform: w.tilt ? `perspective(${TILT_PERSPECTIVE}px) rotateX(${w.tilt}deg)` : "none",
        transformOrigin: "50% 100%",
        transition: EASE_TILT,
      }}
    >
      <span
        className="absolute inset-0 block"
        style={{
          background: w.description ? "rgba(255, 255, 255, 0.7)" : "transparent",
          transform: w.sway ? `perspective(${TILT_PERSPECTIVE}px) rotateY(${FLOWER_LEAN})` : "none",
          transition: "background-color 300ms ease",
        }}
      >
        {chip}
      </span>
    </span>
  );
  // The glass is an upright rectangle over its target. For a swaying window the target is a box
  // inside it, narrowed to the turned pane's width (cos of the turn) about its middle, so the glass
  // follows the turn instead of showing past the pane's sides.
  const swayGlass = w.sway ? (
    <span
      ref={elementRef}
      aria-hidden
      className="glass-window pointer-events-none absolute inset-y-0 block"
      style={{ left: "50%", width: `calc(100% * cos(${FLOWER_LEAN}))`, transform: "translateX(-50%)" }}
    />
  ) : null;
  const ownRef = w.sway ? undefined : elementRef;
  // A window with an `active` state eases between its two looks.
  const paneStyle = eased(w, style);
  if (w.overlay) {
    const overlay = w.overlay;
    // Opens one of the full-screen hover screens: on hover like the old homepage markers, and on
    // focus so it works from the keyboard. A click opens the window's page if it has one (ABOUT →
    // /about, the same layout as a page), otherwise the screen, so it also works on touch.
    return (
      <button
        ref={ownRef}
        data-node={w.node}
        data-overlay={overlay}
        type="button"
        className={`${WINDOW} ${FOCUS} pointer-events-auto cursor-pointer bg-transparent p-0 text-left`}
        style={paneStyle}
        aria-label={`${w.label} — show ${w.label.toLowerCase()} screen`}
        onMouseEnter={(e) => enterPane(overlay, e.currentTarget)}
        onFocus={() => activate(overlay)}
        onClick={() => (w.href ? router.push(w.href) : activate(overlay))}
      >
        {swayGlass}
        {face}
      </button>
    );
  }
  return (
    <Link
      ref={ownRef}
      data-node={w.node}
      href={w.href ?? "/"}
      className={`${WINDOW} ${FOCUS} pointer-events-auto`}
      style={paneStyle}
    >
      {swayGlass}
      {face}
    </Link>
  );
}

/** Figma Frame 16's text: Geist Medium 14px, 1.1 line height, `at` from the top-left (Frame 16's is 8, 8), `width` wide. */
function Description({ text, at, width }: { text: string; at: { x: number; y: number }; width: number }) {
  return (
    <span
      className="absolute block whitespace-pre-line font-medium text-black"
      style={{
        left: `calc(${at.x}px * var(--s))`,
        top: `calc(${at.y}px * var(--s))`,
        width: `calc(${width}px * var(--s))`,
        fontFamily: 'var(--font-geist-sans), "Geist", sans-serif',
        fontSize: "calc(14px * var(--s))",
        lineHeight: 1.1,
      }}
    >
      {text}
    </span>
  );
}

/** `dark`: Frame 16's chip, white type on black (the Figma uses Favorit Mono Regular there). */
function Chip({ label, corner, dark = false }: { label: ReactNode; corner: LabelCorner; dark?: boolean }) {
  return (
    <span
      className={`absolute ${CHIP_CORNER[corner]} whitespace-nowrap text-center uppercase ${dark ? "bg-black text-white" : "bg-white text-[#6d6d6d]"}`}
      style={{
        // Figma: ABC Favorit Mono Medium 16px, tracking -0.64px, 4px side padding. Favorit is
        // only present locally (a trial font that can't be deployed — see globals.css), so
        // the live site falls back to IBM Plex Mono.
        fontFamily:
          '"ABC Favorit Mono", var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace',
        fontWeight: dark ? 400 : 500,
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
