import type { HoverOverlayId } from "../../components/spline/HoverFigTreeContext";
import type { Artboard } from "../../components/lily/GlassWindows";
import { FIGMA_ANTHERS } from "../../components/lily/navWindows";
import type { Coverage } from "./capture";
import type { FlowerParams, PanelId, WindowId } from "./flowerConfig";

// Panel slots, click-to-front layouts, stepped transitions and connectors (flower spec §5).
//
// Source: Figma file Portfolio, page V3, frame `panel` (1298:21), 1280×832. Its flower is the
// "Mixed Media Letters" flower (the frame GlassWindows' Artboard maps onto the page) at the same
// scale, shifted: the three stamen tips sit at (619, 264), (622, 304), (686, 248) in `panel` and
// (861, 317), (864, 357), (928, 301) in Mixed Media, with identical pixel counts. So panel
// coordinates go frame → Mixed Media (+PANEL_TO_MM_OFFSET) → page, through the same mapping as
// the glass windows.

export type Rect = { x: number; y: number; w: number; h: number };

/** `panel` frame px + this = Mixed Media Letters px (measured from the stamen tips, see above). */
const PANEL_TO_MM_OFFSET = { x: 242, y: 53 };

/** The windows' rects in the `panel` frame. */
const FIGMA_RECTS: Record<WindowId, Rect> = {
  glass: { x: 368, y: 107, w: 315, h: 257 }, // GLASS 1310:548
  blobs: { x: 622, y: 108, w: 327, h: 256 }, // BLOBS 1310:549
  dots: { x: 310, y: 312, w: 307, h: 243 }, // DOTS 1310:547
  dither: { x: 640, y: 342, w: 342, h: 285 }, // DITHER 1310:546
  pixels: { x: 475, y: 424, w: 330, h: 257 }, // PIXELS 1310:545
  center: { x: 556, y: 204, w: 167, h: 221 }, // Center 1309:542
};

/** The Figma layer order, top first: slot 0 is the front slot. */
const FIGMA_STACK: PanelId[] = ["blobs", "pixels", "dots", "dither", "glass"];

export type LabelCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type PanelMeta = {
  label: string;
  /** The destination's name, for screen readers. */
  ariaLabel: string;
  href?: string;
  /** No page of its own: the second click opens this hover screen instead. */
  overlay?: HoverOverlayId;
  labelAt: LabelCorner;
};

/** Labels and destinations: the same as the glass windows (navWindows.ts). Corners from Figma. */
export const PANEL_META: Record<PanelId, PanelMeta> = {
  glass: { label: "FIG TREE", ariaLabel: "Fig Tree", href: "/work/fig-tree", labelAt: "top-left" },
  blobs: { label: "BUILDING RADIO\u2019S FUTURE", ariaLabel: "Building Radio\u2019s Future", href: "/work/radio", labelAt: "top-right" },
  dots: { label: "PLAYGROUND", ariaLabel: "Playground", overlay: "playground", labelAt: "top-left" },
  dither: { label: "ABOUT", ariaLabel: "About", href: "/about", labelAt: "bottom-right" },
  pixels: { label: "CONTACT", ariaLabel: "Contact", overlay: "contact", labelAt: "bottom-right" },
};

/** Before a visitor picks a panel, this one sits on top of the others (under the centre window). */
const DEFAULT_TOP: PanelId = "pixels";

/**
 * The slot hanging directly under the centre window (PIXELS' in Figma, where its top edge meets the
 * centre's bottom). It isn't spread: whichever panel is in it stays attached to the centre window.
 */
const ATTACHED_SLOT: PanelId = "pixels";

/** Narrow screens show these three (spec §7: CONTACT, ABOUT, PLAYGROUND). */
const NARROW_PANELS: PanelId[] = ["pixels", "dither", "dots"];
export const NARROW_BREAKPOINT = 640;

/** Which panels show, in Figma stacking order (top first). */
export function visiblePanels(params: FlowerParams, narrow: boolean): PanelId[] {
  const set = narrow ? NARROW_PANELS : FIGMA_STACK;
  return FIGMA_STACK.filter((id) => set.includes(id) && params.panels[id].enabled);
}

const snap = (v: number, g: number) => (g > 1 ? Math.round(v / g) * g : Math.round(v));
export const snapRect = (r: Rect, g: number): Rect => ({ x: snap(r.x, g), y: snap(r.y, g), w: Math.max(g, snap(r.w, g)), h: Math.max(g, snap(r.h, g)) });

/**
 * A `panel`-frame rect on the page, in container px, mapped exactly like the glass windows: the
 * centre follows the flower (sx, sy), the size keeps Figma's proportions (sx). The lab's
 * layout `scale` spreads/shrinks the boxes around the stamen tips.
 */
function frameToPage(r: Rect, a: Artboard, L: FlowerParams["layout"]): Rect {
  const k = L.scale;
  const cx = FIGMA_ANTHERS.x + (r.x + r.w / 2 + PANEL_TO_MM_OFFSET.x - FIGMA_ANTHERS.x) * k;
  const cy = FIGMA_ANTHERS.y + (r.y + r.h / 2 + PANEL_TO_MM_OFFSET.y - FIGMA_ANTHERS.y) * k;
  const w = r.w * k * a.sx;
  const h = r.h * k * a.sx;
  return { x: a.left + cx * a.sx + L.offsetX - w / 2, y: a.top + cy * a.sy + L.offsetY - h / 2, w, h };
}

/**
 * Pushes an outer panel away from the centre window: its centre moves out along the line from the
 * centre window's centre by `spread` (1 = as in Figma), its size stays.
 */
function spreadFrom(center: Rect, r: Rect, spread: number): Rect {
  const ox = center.x + center.w / 2;
  const oy = center.y + center.h / 2;
  const cx = ox + (r.x + r.w / 2 - ox) * spread;
  const cy = oy + (r.y + r.h / 2 - oy) * spread;
  return { x: cx - r.w / 2, y: cy - r.h / 2, w: r.w, h: r.h };
}

/**
 * A panel at its depth: scaled about its centre (nearer = bigger), or about its top edge's middle
 * for the slot hanging from the centre window, so it stays attached.
 */
function atDepth(r: Rect, depth: number, keepTop: boolean): Rect {
  const k = Math.max(0.1, depth);
  const w = r.w * k;
  const h = r.h * k;
  return { x: r.x + (r.w - w) / 2, y: keepTop ? r.y : r.y + (r.h - h) / 2, w, h };
}

/** Snaps outward, so a rect never loses any of what it covers. */
function snapOut(r: Rect, g: number): Rect {
  const s = Math.max(1, g);
  const x = Math.floor(r.x / s) * s;
  const y = Math.floor(r.y / s) * s;
  return { x, y, w: Math.ceil((r.x + r.w) / s) * s - x, h: Math.ceil((r.y + r.h) / s) * s - y };
}

/**
 * The flower keeps its whole shape: every patch of the head that no window covers (after the
 * spread) is handed to the nearest outer panel, which grows just enough to take it in. Grown
 * panels slide under the centre window and their neighbours, so the spacing still reads.
 */
function coverFlower(cov: Coverage, center: Rect, rects: Rect[]) {
  if (!rects.length) return;
  const inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  const { cell, cols, rows, mask } = cov;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!mask[row * cols + col]) continue;
      const x0 = col * cell;
      const y0 = row * cell;
      const cx = x0 + cell / 2;
      const cy = y0 + cell / 2;
      if (inside(center, cx, cy) || rects.some((r) => inside(r, cx, cy))) continue;
      let best = 0;
      let bestD = Infinity;
      rects.forEach((r, i) => {
        const dx = Math.max(r.x - cx, 0, cx - (r.x + r.w));
        const dy = Math.max(r.y - cy, 0, cy - (r.y + r.h));
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      const r = rects[best];
      const nx = Math.min(r.x, x0);
      const ny = Math.min(r.y, y0);
      rects[best] = { x: nx, y: ny, w: Math.max(r.x + r.w, x0 + cell) - nx, h: Math.max(r.y + r.h, y0 + cell) - ny };
    }
  }
}

/** Rect and stacking rank (0 = front) for every visible window. */
/**
 * A card's turn in 3D (depth.png), as CSS draws it: `perspective(persp) rotateX(pitch)
 * rotateY(yaw)` about the origin (ox, oy), a share of the rect. Degrees and px.
 */
export type Tilt = { yaw: number; pitch: number; ox: number; oy: number; persp: number };
export type Layout = Map<WindowId, { rect: Rect; order: number; tilt?: Tilt }>;

/** A point of a card (u, v across its rect, 0–1) where it lands on screen, container px. */
export function projectPoint(r: Rect, t: Tilt | undefined, u: number, v: number) {
  if (!t) return { x: r.x + u * r.w, y: r.y + v * r.h };
  const ox = r.x + t.ox * r.w;
  const oy = r.y + t.oy * r.h;
  const qx = (u - t.ox) * r.w;
  const qy = (v - t.oy) * r.h;
  const y = (t.yaw * Math.PI) / 180;
  const p = (t.pitch * Math.PI) / 180;
  // rotateY, then rotateX (CSS applies the list right to left), then the perspective divide.
  const x1 = qx * Math.cos(y);
  const z1 = -qx * Math.sin(y);
  const y2 = qy * Math.cos(p) - z1 * Math.sin(p);
  const z2 = qy * Math.sin(p) + z1 * Math.cos(p);
  const s = 1 / Math.max(0.05, 1 - z2 / t.persp);
  return { x: ox + x1 * s, y: oy + y2 * s };
}

/** The inverse: the card's local point (px from its top-left) under screen point (X, Y). */
export function unprojectPoint(r: Rect, t: Tilt, X: number, Y: number) {
  const y = (t.yaw * Math.PI) / 180;
  const p = (t.pitch * Math.PI) / 180;
  // Local (a, b, 0) → R·(a, b, 0) = a·c0 + b·c1, with R = rotateX · rotateY.
  const c0 = { x: Math.cos(y), y: Math.sin(p) * Math.sin(y), z: -Math.cos(p) * Math.sin(y) };
  const c1 = { x: 0, y: Math.cos(p), z: Math.sin(p) };
  const dx = X - (r.x + t.ox * r.w);
  const dy = Y - (r.y + t.oy * r.h);
  // d·(1 − z/P) = (x, y) → linear in (a, b).
  const a11 = c0.x + (dx * c0.z) / t.persp;
  const a12 = c1.x + (dx * c1.z) / t.persp;
  const a21 = c0.y + (dy * c0.z) / t.persp;
  const a22 = c1.y + (dy * c1.z) / t.persp;
  const det = a11 * a22 - a12 * a21 || 1e-6;
  const a = (dx * a22 - a12 * dy) / det;
  const b = (a11 * dy - a21 * dx) / det;
  return { x: a + t.ox * r.w, y: b + t.oy * r.h };
}

/** The card's CSS transform (after its translate), matching projectPoint. */
export const tiltCss = (t: Tilt | undefined) => (t ? `perspective(${t.persp}px) rotateX(${t.pitch}deg) rotateY(${t.yaw}deg)` : "");

/**
 * The layout with `front` in front. The slots are the visible panels' Figma rects, front slot
 * first; panels rotate through them in Figma order, so `front` lands in the front slot and the
 * rest keep their cyclic order (spec §5.1, until five layouts are designed in Figma). The plain
 * centre window keeps its place, ranked just under the front panel.
 *
 * `stack` (narrow screens, spec §7): one column down the flower, front panel on top.
 */
export function layoutFor(
  front: PanelId | null,
  ids: PanelId[],
  artboard: Artboard,
  params: FlowerParams,
  container: { width: number; height: number },
  stack: boolean,
  coverage: Coverage | null = null,
): Layout {
  const g = params.layout.layoutGrid;
  const out: Layout = new Map();
  const n = ids.length;
  if (!n) return out;
  // No panel picked yet: the Figma arrangement, with the centre window on top.
  const k = front ? Math.max(0, ids.indexOf(front)) : 0;
  const slotOf = (id: PanelId) => (ids.indexOf(id) - k + n) % n;
  // Picked: that panel on top, the centre window under it, the rest in Figma order.
  // Default: the centre window on top, then DEFAULT_TOP, then the rest in Figma order.
  const restOrder = [...ids.filter((id) => id === DEFAULT_TOP), ...ids.filter((id) => id !== DEFAULT_TOP)];
  const orderOf = (slot: number) => (front ? (slot === 0 ? 0 : slot + 1) : restOrder.indexOf(ids[(slot + k) % n]) + 1);
  const centerOrder = front ? 1 : 0;

  if (stack) {
    const w = Math.min(container.width - 32, 360);
    const h = Math.round(w * 0.6);
    const gap = 16;
    const top = Math.max(16, artboard.top + FIGMA_ANTHERS.y * artboard.sy - h);
    for (const id of ids) {
      const s = slotOf(id);
      out.set(id, { rect: snapRect({ x: (container.width - w) / 2, y: top + s * (h * 0.55 + gap), w, h }, g), order: orderOf(s) });
    }
    return out;
  }

  const center = snapRect(frameToPage(FIGMA_RECTS.center, artboard, params.layout), g);
  const rects = ids.map((id) => {
    const slotId = ids[slotOf(id)];
    const r = frameToPage(FIGMA_RECTS[slotId], artboard, params.layout);
    // The slot under the centre window stays attached to it: no spread, its top edge on the centre's bottom edge.
    const placed = slotId === ATTACHED_SLOT ? { ...r, y: center.y + center.h } : spreadFrom(center, r, params.layout.spread);
    return atDepth(placed, params.panels[id].depth * params.layout.panelSize, slotId === ATTACHED_SLOT);
  });
  if (coverage && params.layout.coverFlower) coverFlower(coverage, center, rects);
  ids.forEach((id, i) => {
    const pp = params.panels[id];
    // The attached slot turns about its top edge, so it stays hung from the centre window.
    const attached = ids[slotOf(id)] === ATTACHED_SLOT;
    const tilt: Tilt | undefined =
      pp.yaw || pp.pitch ? { yaw: pp.yaw, pitch: pp.pitch, ox: 0.5, oy: attached ? 0 : 0.5, persp: params.layout.perspective } : undefined;
    // Order 0 is on top: the picked panel, else the centre window; the rest follow in Figma order.
    out.set(id, { rect: snapOut(rects[i], g), order: orderOf(slotOf(id)), tilt });
  });
  out.set("center", { rect: center, order: centerOrder });
  return out;
}

/**
 * Moves windows between layouts in discrete, grid-snapped steps (spec §5.2): no easing, like the
 * name's outline gallop. Times are performance.now() ms.
 */
export class SteppedLayout {
  current: Layout = new Map();
  private from: Layout = new Map();
  private to: Layout = new Map();
  private startAt = 0;
  private steps = 1;
  private duration = 0;
  private step = 0;
  private grid = 1;

  /** Jumps straight to `to` (first layout, resize). */
  set(to: Layout) {
    this.to = to;
    this.current = to;
    this.from = to;
    this.step = this.steps = 1;
  }

  goTo(to: Layout, steps: number, duration: number, grid: number, now: number) {
    if (steps <= 1 || duration <= 0) return this.set(to);
    this.from = this.current;
    this.to = to;
    this.steps = Math.round(steps);
    this.duration = duration;
    this.grid = grid;
    this.startAt = now;
    this.step = 0;
    // Stacking changes at once, with the first step.
    this.update(now + duration / this.steps);
  }

  get moving() {
    return this.step < this.steps;
  }

  /** Advances to the step due at `now`; true if anything moved. */
  update(now: number): boolean {
    if (!this.moving) return false;
    const due = Math.min(this.steps, Math.floor(((now - this.startAt) / this.duration) * this.steps));
    if (due <= this.step) return false;
    this.step = due;
    const t = due / this.steps;
    const next: Layout = new Map();
    for (const [id, end] of this.to) {
      const start = this.from.get(id)?.rect ?? end.rect;
      const lerp = (a: number, b: number) => a + (b - a) * t;
      const rect = due === this.steps ? end.rect : snapRect({ x: lerp(start.x, end.rect.x), y: lerp(start.y, end.rect.y), w: lerp(start.w, end.rect.w), h: lerp(start.h, end.rect.h) }, this.grid);
      next.set(id, { rect, order: end.order, tilt: end.tilt });
    }
    this.current = next;
    return true;
  }

  /** When the next step is due, or null when still. */
  nextStepAt(): number | null {
    return this.moving ? this.startAt + ((this.step + 1) / this.steps) * this.duration : null;
  }
}

type Corner = "tl" | "tr" | "bl" | "br";

/** Corner pairs joined by thin lines: Figma `Vector 1–5` (1310:550–556). */
export const CONNECTORS: [WindowId, Corner, WindowId, Corner][] = [
  ["dots", "bl", "pixels", "bl"], // Vector 1
  ["pixels", "tl", "center", "tl"], // Vector 2
  ["dither", "br", "pixels", "br"], // Vector 3
  ["dots", "tl", "center", "tl"], // Vector 4
  ["center", "bl", "pixels", "br"], // Vector 5
];

export function cornerOf(r: Rect, c: Corner) {
  return { x: c[1] === "l" ? r.x : r.x + r.w, y: c[0] === "t" ? r.y : r.y + r.h };
}
