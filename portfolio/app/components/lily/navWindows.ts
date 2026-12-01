import type { HoverOverlayId } from "../spline/HoverFigTreeContext";

// The glass nav windows that float over the flower — Figma "Mixed Media
// Letters" (file MAeeEAh3liNy9GGgvPD6eK, frame 866:6474, 1728×1117).
// Coordinates are Figma frame px; GlassWindows maps the whole frame onto the
// page so the Figma flower lines up with the rendered three.js one.

export const FIGMA_FRAME = { width: 1728, height: 1117 };

/**
 * Where the flower sits in the Figma screenshot (measured from its pixels):
 * the anchor between the design and the live three.js flower. The Figma
 * flower was captured from a slightly different camera angle, so it maps on
 * with separate horizontal and vertical scales: the petals' width sets the
 * horizontal one, the stamen tips down to the petals' lowest point the
 * vertical one, and the tips' centroid the position.
 */
export const FIGMA_PETALS = { left: 645, right: 1135, bottom: 743 };
export const FIGMA_ANTHERS = { x: 887.9, y: 327.2 };

export type LabelCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type NavWindow = {
  node: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Labeled windows are interactive; unlabeled ones are decorative. */
  label?: string;
  labelAt?: LabelCorner;
  /** A labeled window links to a page… */
  href?: string;
  /** …and/or opens one of the homepage's full-screen hover screens (on hover or focus; on click too, unless it has an href). */
  overlay?: HoverOverlayId;
  /** Figma Glass frost (blur radius, Figma px). Default 22. */
  frost?: number;
  /** Extra offset in Figma px, applied after the pull toward the flower (negative y = up). */
  nudge?: { x?: number; y?: number };
  /**
   * Size multiplier around the window's centre, so the windows read as sitting
   * at different depths around the flower: nearest (PLAYGROUND, CONTACT)
   * largest, ABOUT furthest and smallest. Decorative windows share the depth
   * of the labeled window they overlap. Default 1.
   */
  depth?: number;
  /** Body text inside the window (Figma Frame 16): a light frosted pane with a dark label chip. */
  description?: string;
  /** The description's width in Figma px (it starts 8px in from the top-left). */
  descriptionWidth?: number;
  /** What changes while this window's own hover screen (`overlay`, or `activeOn`) is showing. */
  /**
   * For a decorative window: the labeled window (by `node`) it belongs to. Hovering it opens that
   * window's hover screen, and clicking it does what clicking that window does.
   */
  partOf?: string;
  /** For a decorative window: whose hover screen applies its `active` changes. */
  activeOn?: HoverOverlayId;
  active?: Partial<Pick<NavWindow, "x" | "y" | "w" | "h" | "label" | "labelAt" | "frost" | "description" | "descriptionWidth">>;
  /** Sits "between" the petals and the stem: the stamens and stem draw crisp on top of this window's glass, the petals stay behind it. */
  stemInFront?: boolean;
};

/** In Figma's layer order: the decorative windows sit on top of the labeled ones they overlap. */
/** Window sizes by depth (see NavWindow.depth). */
const NEAR = 1.2;
const MID = 0.9;
const FAR = 0.8;

export const NAV_WINDOWS: NavWindow[] = [
  // ABOUT and the small window over it (866:6498) sit a little higher than the pull would put them.
  { node: "866:6488", x: 735, y: 147, w: 208, h: 105, label: "ABOUT", labelAt: "top-left", overlay: "about", href: "/about", nudge: { y: -40 }, depth: FAR },
  // While the fig tree screen is up, FIG TREE becomes Figma "Frame 16" (1180:18465, from "fig
  // card 3"): a lighter, frosted pane with its description and a dark chip (see `active`).
  {
    node: "866:6491",
    x: 485,
    y: 221,
    w: 208,
    h: 105,
    label: "FIG TREE",
    labelAt: "top-left",
    overlay: "fig-tree",
    href: "/work/fig-tree",
    depth: MID,
    // Figma places Frame 16 at (840, 263), 178×151, with the flower moved FIG_TREE_SHIFT right;
    // that's (473, 263) with the flower back home. Tuned by eye from there: a little bigger,
    // well above it, and a little less frosted.
    active: {
      x: 462,
      y: 175,
      w: 200,
      h: 170,
      label: "FIG TREE",
      labelAt: "bottom-left",
      frost: 45,
      descriptionWidth: 134,
      description:
        "Productivity platform to grow each branch of your life and let your ideas ripen. Inspired by Sylvia Plath\u2019s Fig Tree analogy.",
    },
  },
  // Figma's label reads "BUIDLING"; corrected here. While the radio screen is up it becomes Figma
  // 1180:18666 (from "Hover-Radio-Final"): 301×169 at (651, 232) with the flower moved
  // RADIO_SHIFT, so (1039, 232) with it back home; frosted like FIG TREE's. Enlarged around the
  // same centre (to 340×205) so the two-paragraph description fits, then nudged up and right.
  {
    node: "866:6494",
    x: 1047,
    y: 214,
    w: 304,
    h: 138,
    label: "BUILDING RADIO'S FUTURE",
    labelAt: "top-right",
    overlay: "radio",
    href: "/work/radio",
    depth: MID,
    active: {
      x: 1045,
      y: 190,
      w: 340,
      h: 205,
      label: "BUILDING RADIO\u2019S FUTURE",
      labelAt: "bottom-right",
      frost: 45,
      descriptionWidth: 320,
      description:
        "A 10-week Design Engineering internship @ Duke\u2019s Office of Information Technology & WXDU - Duke & Durham\u2019s radio station.\n\nDesigned and built widgets, a mobile app, a custom shader, and AI vision language model for WXDU.",
    },
  },
  { node: "866:6484", x: 544, y: 495, w: 124, h: 199, label: "PLAYGROUND", labelAt: "bottom-left", overlay: "playground", depth: NEAR },
  // Figma: frost 10, depth 90 (the library's depth/refraction is shared across one canvas, so only frost differs).
  { node: "866:6481", x: 1024, y: 523, w: 232, h: 143, label: "CONTACT", labelAt: "bottom-right", overlay: "contact", frost: 10, depth: NEAR },
  { node: "866:6497", x: 550, y: 302, w: 124, h: 99, depth: MID, partOf: "866:6491" }, // with FIGTREE
  { node: "866:6498", x: 754, y: 225, w: 85, h: 125, nudge: { y: -40 }, stemInFront: true, depth: FAR }, // with ABOUT
  // With BUILDING RADIO'S FUTURE; on the radio screen it moves in toward the flower's middle.
  { node: "866:6500", x: 1016, y: 289, w: 162, h: 125, depth: MID, partOf: "866:6494", activeOn: "radio", active: { x: 975, y: 315 } },
  { node: "866:6487", x: 606, y: 545, w: 124, h: 99, depth: NEAR }, // with PLAYGROUND (866:6484)
  { node: "866:6499", x: 981, y: 495, w: 85, h: 125, depth: NEAR }, // with CONTACT (866:6481)
];

/**
 * How far the flower and its windows slide right while the fig tree screen is up, in Figma px:
 * "fig card 3" (1122:2506) draws the flower this far right of where "Mixed Media Letters" has it.
 */
export const FIG_TREE_SHIFT = 367;
/** Likewise for the radio screen, to the left: "Hover-Radio-Final" (1180:18650) draws the flower this far left. */
export const RADIO_SHIFT = -388;

/** Figma's default frost for these windows. */
export const DEFAULT_FROST = 22;
