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
  active?: WindowChanges;
  /**
   * Changes while another hover screen is showing, keyed by that screen: the about screen's
   * overhead view moves every window (Figma 1194:2440).
   */
  screens?: Partial<Record<HoverOverlayId, WindowChanges>>;
  /** Where the description starts, in Figma px from the window's top-left. Default (8, 8). */
  descriptionAt?: { x: number; y: number };
  /** Placed exactly at x/y (no pull toward the flower, no nudge): for layouts taken straight from a Figma frame. */
  exact?: boolean;
  /** Not drawn (and no glass) while this state is up. */
  hidden?: boolean;
  /** Tipped back this many degrees (top away from the viewer), as on the about screen's overhead view. */
  tilt?: number;
  /** Turns about Y with the flower as the cursor sweeps it (FLOWER_LEAN), like the about screen's card. */
  sway?: boolean;
  /** Sits "between" the petals and the stem: the stamens and stem draw crisp on top of this window's glass, the petals stay behind it. */
  stemInFront?: boolean;
};

type WindowChanges = Partial<
  Pick<
    NavWindow,
    "x" | "y" | "w" | "h" | "label" | "labelAt" | "frost" | "description" | "descriptionWidth" | "descriptionAt" | "depth" | "exact" | "hidden" | "tilt" | "sway" | "nudge"
  >
>;

/**
 * How much lower than Figma the about screen's flower sits, in frame px, so the ABOUT pane's
 * description has room above the stamens. The windows around the flower drop with it; ABOUT and
 * the card above it stay put.
 */
const ABOUT_FLOWER_DROP = 85;
/**
 * The about screen's lean: the windows, and the card above them (HoverAboutCard), tip back this
 * many degrees, top away from the viewer, like the flower seen from up there.
 */
export const ABOUT_TILT_DEG = 10;
/**
 * The about screen's overhead view. ABOUT_POLAR is the camera's angle down from straight
 * overhead (the resting view's is ~53°); ABOUT_ANTHERS is where the stamen tips land in Figma
 * frame px, from the flower in Figma "--" (1194:2440), lower than in Mixed Media Letters, plus ABOUT_FLOWER_DROP.
 */
export const ABOUT_POLAR_DEG = 44;
export const ABOUT_ANTHERS = { x: 877, y: 616 + ABOUT_FLOWER_DROP };

/**
 * On the about screen every window but ABOUT keeps its usual place around the flower, moved with
 * it: by however far the stamen tips move (FIGMA_ANTHERS → ABOUT_ANTHERS), and tipped back like
 * the rest of that screen. A window's own about changes (ABOUT's, 866:6498's) stand instead.
 */
/** Labels that move to another corner on the about screen, by window: PLAYGROUND's and CONTACT's go to the top. */
const ABOUT_LABELS: Record<string, LabelCorner> = { "866:6484": "top-left", "866:6481": "top-right" };
const ABOUT_SHIFT = { x: ABOUT_ANTHERS.x - FIGMA_ANTHERS.x, y: ABOUT_ANTHERS.y - FIGMA_ANTHERS.y };
const withAboutView = (w: NavWindow): NavWindow =>
  w.screens?.about
    ? w
    : {
        ...w,
        screens: {
          ...w.screens,
          about: {
            nudge: { x: (w.nudge?.x ?? 0) + ABOUT_SHIFT.x, y: (w.nudge?.y ?? 0) + ABOUT_SHIFT.y },
            tilt: ABOUT_TILT_DEG,
            ...(ABOUT_LABELS[w.node] ? { labelAt: ABOUT_LABELS[w.node] } : null),
          },
        },
      };
const ABOUT_HIDDEN: WindowChanges = { hidden: true };

/** In Figma's layer order: the decorative windows sit on top of the labeled ones they overlap. */
/** Window sizes by depth (see NavWindow.depth). */
const NEAR = 1.2;
const MID = 0.9;
const FAR = 0.8;

const WINDOWS: NavWindow[] = [
  // ABOUT and the small window over it (866:6498) sit a little higher than the pull would put them.
  {
    node: "866:6488",
    x: 735,
    y: 147,
    w: 208,
    h: 105,
    label: "ABOUT",
    labelAt: "top-left",
    overlay: "about",
    href: "/about",
    nudge: { y: -40 },
    depth: FAR,
    // On its own screen, Figma "Frame 7" (1194:2457): a light frosted pane with the intro under a
    // dark chip. Figma's text ends "an computation"; corrected here.
    screens: {
      about: {
        // Where Figma has it, under the card (it doesn't drop with the flower, see
        // ABOUT_FLOWER_DROP), at full size, and 19px taller than Figma's 153 so the last line of
        // the description isn't cut off.
        x: 731,
        y: 442,
        w: 259,
        h: 172,
        labelAt: "top-left",
        depth: 1,
        exact: true,
        tilt: ABOUT_TILT_DEG,
        sway: true,
        frost: 45,
        descriptionAt: { x: 10, y: 35 },
        descriptionWidth: 239,
        description:
          "I\u2019m a Duke student studying Computational Media, an interdepartmental major between CS and Visual Media. I approach design from an interdisciplinary lens, drawing inspiration from multimedia, sound, and computation.",
      },
    },
  },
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
  {
    node: "866:6484",
    x: 544,
    y: 495,
    w: 124,
    h: 199,
    label: "PLAYGROUND",
    labelAt: "bottom-left",
    overlay: "playground",
    depth: NEAR,
  },
  // Figma: frost 10, depth 90 (the library's depth/refraction is shared across one canvas, so only frost differs).
  {
    node: "866:6481",
    x: 1024,
    y: 523,
    w: 232,
    h: 143,
    label: "CONTACT",
    labelAt: "bottom-right",
    overlay: "contact",
    frost: 10,
    depth: NEAR,
  },
  { node: "866:6497", x: 550, y: 302, w: 124, h: 99, depth: MID, partOf: "866:6491" }, // with FIGTREE
  // With ABOUT; hidden on the about screen, where ABOUT itself moves up under the card.
  { node: "866:6498", x: 754, y: 225, w: 85, h: 125, nudge: { y: -40 }, stemInFront: true, depth: FAR, screens: { about: ABOUT_HIDDEN } },
  // With BUILDING RADIO'S FUTURE; on the radio screen it moves in toward the flower's middle.
  { node: "866:6500", x: 1016, y: 289, w: 162, h: 125, depth: MID, partOf: "866:6494", activeOn: "radio", active: { x: 975, y: 315 } },
  { node: "866:6487", x: 606, y: 545, w: 124, h: 99, depth: NEAR }, // with PLAYGROUND (866:6484)
  { node: "866:6499", x: 981, y: 495, w: 85, h: 125, depth: NEAR }, // with CONTACT (866:6481)
];

export const NAV_WINDOWS: NavWindow[] = WINDOWS.map(withAboutView);

/**
 * How far the flower and its windows slide right while the fig tree screen is up, in Figma px:
 * "fig card 3" (1122:2506) draws the flower this far right of where "Mixed Media Letters" has it.
 */
export const FIG_TREE_SHIFT = 367;
/** Likewise for the radio screen, to the left: "Hover-Radio-Final" (1180:18650) draws the flower this far left. */
export const RADIO_SHIFT = -388;

/** Figma's default frost for these windows. */
export const DEFAULT_FROST = 22;


/**
 * The camera's cursor sweep, −1 … 1, which FlowerThree sets on the flower's container every frame
 * as this CSS variable: positive when the cursor is right of centre.
 */
export const FLOWER_SWEEP_VAR = "--flower-sweep";

/**
 * How far the about screen's card, its photos and the ABOUT pane turn about Y with the flower at
 * the ends of the cursor's sweep: positively as it tips the flower left, negatively as it tips it right.
 */
export const FLOWER_LEAN_DEG = 28;
/** That turn now, as a CSS angle (it follows the camera's eased sweep, so it changes every frame). */
export const FLOWER_LEAN = `calc(var(${FLOWER_SWEEP_VAR}, 0) * ${-FLOWER_LEAN_DEG}deg)`;
