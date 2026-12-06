"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useHoverFigTree } from "../spline/HoverFigTreeContext";
import type { Artboard } from "./GlassWindows";
import { CursorArrow, useTether, type Tether } from "./HoverCard";
import { ABOUT_TILT_DEG, FLOWER_LEAN } from "./navWindows";

// The ABOUT window's hover screen (also /about's resting screen): Figma "--" (1194:2440). The
// camera rises over the flower and it drops down the screen (FlowerThree), the windows take the
// frame's places (navWindows' `screens.about`), and this, "Group 81" (1249:9), fills the top: the
// intro card with photos and two videos around it, tied to the ABOUT pane by two lines. It tilts
// back with the camera and the windows (ABOUT_TILT_DEG), top away from the viewer, like the
// flower seen from up there. Coordinates are Figma px from the group's top-left (36, 65 in the frame).

/**
 * The "MORE ABOUT ME" cursor pill, styled as the work cards' "VIEW CASE STUDY" (HoverCard) in its
 * own color. It shows over the photos, the intro card and the ABOUT pane (all of which open
 * /about), never over the videos.
 */
const CURSOR_PLUM = "#5b2a4e";
const PLEX =
  'var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace';
const MORE = "[data-about-more], [data-overlay='about']";

/** The group's content: 1621 wide, down to the gallery photo's bottom (the empty 1246:8 below is dropped). */
const GROUP = { x: 36, y: 65, w: 1621, h: 550 };
/** Never wider than this share of the screen, nor closer than this to its top. */
const MAX_WIDTH = 0.98;
const MIN_TOP = 0.02;

const FAVORIT =
  '"ABC Favorit Mono", var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace';

const at = (
  left: number,
  top: number,
  width?: number,
  height?: number,
): CSSProperties => ({
  position: "absolute",
  left,
  top,
  width,
  height,
});

/** The intro card's frame (1194:2475): its bottom corners are tied to the ABOUT pane's top-left, as Figma's Lines 74 and 75 are. */
const CARD = { x: 503, y: 0, w: 673, h: 339 };
const TETHER: Tether = {
  node: "866:6488",
  to: "top-left",
  from: ["bottom-left", "bottom-right"],
  frame: CARD,
};

/** The ABOUT pane's top in the frame (Figma "Frame 7", 1194:2457), and the card's gap above it, in frame px. */
const ABOUT_PANE_TOP = 442;
const PANE_GAP = 38;

/**
 * The photos either side of the card, as two clusters: the left one's right edge (the chapel's) and
 * the right one's left edge (the notebook's) are where they meet the card.
 */
const LEFT_EDGE = 524;
const RIGHT_EDGE = 1176;
/** Between the clusters' outer edges, without them (the card, less the chapel's overlap). */
const CORE_W = RIGHT_EDGE - LEFT_EDGE;
const CLUSTERS_W = LEFT_EDGE + (GROUP.w - RIGHT_EDGE);
/**
 * On a short screen the card shrinks to clear the ABOUT pane, which would leave wide margins; the
 * side photos then grow (up to CLUSTER_MAX times) and spread out instead, so the whole spans about
 * TARGET_WIDTH of the screen, as Figma's 1621 of 1728 does.
 */
const TARGET_WIDTH = 0.92;
const CLUSTER_MAX = 1.4;

/** `k`: page px per Figma px. `c`: the side clusters' extra scale. `spread`: how far each moves out, in Figma px. */
type Placement = {
  k: number;
  left: number;
  top: number;
  c: number;
  spread: number;
};

/**
 * Laid out on the same frame-to-page mapping as the glass windows (`artboard`), so it sits where
 * the Figma frame has it relative to them, at the windows' horizontal scale; shrunk and centred
 * if that would run off the screen.
 */
function usePlacement(
  host: React.RefObject<HTMLDivElement | null>,
  artboard: Artboard,
) {
  const [place, setPlace] = useState<Placement | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width: W, height: H } = entry.contentRect;
      let k = artboard.sx;
      let left = artboard.left + GROUP.x * artboard.sx;
      if (GROUP.w * k > MAX_WIDTH * W || left < 0 || left + GROUP.w * k > W) {
        k = Math.min(k, (MAX_WIDTH * W) / GROUP.w);
        left = (W - GROUP.w * k) / 2;
      }
      // On a short screen the frame's top runs off the page: start just below the top instead,
      // and shrink until the card clears the ABOUT pane by the frame's gap (442 − 404).
      const top = Math.max(MIN_TOP * H, artboard.top + GROUP.y * artboard.sy);
      const paneTop = artboard.top + ABOUT_PANE_TOP * artboard.sy;
      const fit = (paneTop - PANE_GAP * artboard.sy - top) / (CARD.y + CARD.h);
      if (fit < k) {
        const centre = left + (GROUP.w * k) / 2;
        k = Math.max(0, fit);
        left = centre - (GROUP.w * k) / 2;
      }
      // Grow the side clusters, then spread them, until the whole is TARGET_WIDTH of the screen,
      // and centre it; a screen where the card already reaches that is left as it was.
      const want = (TARGET_WIDTH * W) / k;
      const c = Math.min(
        CLUSTER_MAX,
        Math.max(1, (want - CORE_W) / CLUSTERS_W),
      );
      const spread = Math.max(0, (want - CORE_W - CLUSTERS_W * c) / 2);
      if (c > 1 || spread > 0) {
        const from = LEFT_EDGE * (1 - c) - spread;
        const to = RIGHT_EDGE + (GROUP.w - RIGHT_EDGE) * c + spread;
        left = W / 2 - (k * (from + to)) / 2;
      }
      setPlace({ k, left, top, c, spread });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [host, artboard]);
  return place;
}

/**
 * Above the click-catchers (z-5) and links (z-6), below the glass windows (z-10), like the work
 * cards. Only the videos' sound buttons take clicks; the rest lets them through to the
 * click-catcher.
 */
export function HoverAboutCard({
  artboard,
  revealed,
}: {
  artboard: Artboard;
  revealed: boolean;
}) {
  const { active } = useHoverFigTree();
  const isActive = active === "about" && revealed;
  const box = useRef<HTMLDivElement | null>(null);
  const place = usePlacement(box, artboard);

  // Nothing (not even the videos) loads until the screen first opens; each opening replays the entrance.
  const [runs, setRuns] = useState(0);
  const [wasActive, setWasActive] = useState(false);
  if (isActive !== wasActive) {
    setWasActive(isActive);
    if (isActive) setRuns((n) => n + 1);
  }
  const { lines, corners } = useTether(TETHER, isActive, box, runs);
  const router = useRouter();
  const toAbout = () => router.push("/about");

  // The pill follows the cursor while the screen is up, shown over MORE but not over a video.
  const cursor = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState(false);
  const [wasOpen, setWasOpen] = useState(isActive);
  if (isActive !== wasOpen) {
    setWasOpen(isActive);
    if (!isActive) setMore(false);
  }
  useEffect(() => {
    if (!isActive) return;
    const move = (e: PointerEvent) => {
      const c = cursor.current;
      if (c)
        c.style.transform = `translate(${e.clientX + 16}px, ${e.clientY + 16}px)`;
      const t = e.target instanceof Element ? e.target : null;
      setMore(!!t?.closest(MORE) && !t.closest("[data-about-video]"));
    };
    const leave = () => setMore(false);
    window.addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [isActive]);
  // The pill stands in for the cursor, as over the work cards.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle("about-more-cursor", more);
    return () => html.classList.remove("about-more-cursor");
  }, [more]);

  return (
    <div
      ref={box}
      className="pointer-events-none absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none!"
      style={{ zIndex: 7, opacity: isActive ? 1 : 0 }}
      inert={!isActive}
      aria-hidden={!isActive}
      data-name="hover-about"
    >
      {runs > 0 && lines}
      {runs > 0 && place && (
        <div
          className="absolute"
          style={{
            left: place.left,
            top: place.top,
            width: GROUP.w,
            height: GROUP.h,
            transform: `scale(${place.k})`,
            transformOrigin: "0 0",
            perspective: 2400,
            perspectiveOrigin: "50% 100%",
          }}
        >
          <div
            key={runs}
            className="about-card-in absolute inset-0"
            style={{
              transformOrigin: "50% 100%",
              ["--about-tilt" as string]: `${ABOUT_TILT_DEG}deg`,
            }}
          >
            <Face
              playing={isActive}
              c={place.c}
              spread={place.spread}
              corners={corners}
              onOpen={toAbout}
            />
          </div>
        </div>
      )}
      {/* On the body, so it shows above the glass windows (z-10) too, over the ABOUT pane. */}
      {typeof document !== "undefined" &&
        createPortal(
          <div
            ref={cursor}
            aria-hidden
            className="pointer-events-none fixed left-0 top-0 z-50 flex items-center gap-2 whitespace-nowrap px-3 py-2 text-white"
            style={{
              background: CURSOR_PLUM,
              fontFamily: PLEX,
              fontSize: 14,
              fontWeight: 500,
              letterSpacing: "0.02em",
              opacity: more && isActive ? 1 : 0,
              transition: "opacity 150ms ease",
            }}
          >
            MORE ABOUT ME
            <CursorArrow />
          </div>,
          document.body,
        )}
    </div>
  );
}

/** The perspective the side photos turn in with the flower (FLOWER_LEAN), in Figma px; the card's is wider, as it is. */
const LEAN_PERSPECTIVE = 1400;
const CARD_PERSPECTIVE = 2400;

/**
 * A side cluster, grown by `c` about its top inner corner (`edge`) and moved `dx` Figma px out.
 * Both clusters turn with the flower (FLOWER_LEAN), each about its inner edge.
 */
function Cluster({
  edge,
  c,
  dx,
  children,
}: {
  edge: number;
  c: number;
  dx: number;
  children: React.ReactNode;
}) {
  return (
    <div
      className="absolute inset-0"
      style={{
        transform: `translateX(${dx}px) scale(${c}) perspective(${LEAN_PERSPECTIVE}px) rotateY(${FLOWER_LEAN})`,
        transformOrigin: `${edge}px 50%`,
      }}
    >
      {children}
    </div>
  );
}

/**
 * `corners`: the tether's markers, which ride the card's turn so the lines stay on its corners.
 */
function Face({
  playing,
  c,
  spread,
  corners,
  onOpen,
}: {
  playing: boolean;
  c: number;
  spread: number;
  corners: React.ReactNode;
  /** A click on a photo or the card opens /about. */
  onOpen: () => void;
}) {
  return (
    // A click on a photo or the card (data-about-more) opens /about; the videos keep theirs.
    <div
      className="absolute inset-0 text-white"
      onClick={(e) => {
        if ((e.target as Element).closest("[data-about-more]")) onOpen();
      }}
    >
      {/* Figma's layer order, less the gallery photo, which overlaps nothing but the chapel. */}
      <Cluster edge={RIGHT_EDGE} c={c} dx={spread}>
        <Photo src="/about-hover/notebook.jpg" style={at(1176, 13, 187, 249)} />
        <Video
          src="/about-hover/Chopin-B.mp4"
          poster="/about-belt/5-pianist-hands.jpg"
          label="Chopin performance"
          playing={playing}
          style={at(1206, 246, 337, 226)}
        />
        <Photo src="/about-belt/figma1.png" style={at(1363, 50, 258, 240)} />
      </Cluster>
      <Cluster edge={LEFT_EDGE} c={c} dx={-spread}>
        <Photo
          src="/about-hover/duke-chapel.jpg"
          style={at(206, 34, 318, 238)}
        />
        <Video
          src="/about-hover/Radio-DJ-Video.mp4"
          poster="/about-hover/radio-dj-poster.jpg"
          label="Radio DJ set"
          playing={playing}
          style={at(0, 13, 192, 340)}
        />
        <Photo src="/about-hover/gallery.jpg" style={at(190, 225, 244, 325)} />
      </Cluster>

      {/* The card turns with the flower too (FLOWER_LEAN), about its own middle. */}
      <div
        className="absolute inset-0"
        style={{
          transform: `perspective(${CARD_PERSPECTIVE}px) rotateY(${FLOWER_LEAN})`,
          transformOrigin: `${CARD.x + CARD.w / 2}px ${CARD.y + CARD.h / 2}px`,
        }}
      >
        {/* The card's frame takes the hover and the click for the whole card (its contents let them through). */}
        <div
          data-about-more
          className="pointer-events-auto border border-solid border-white"
          style={at(CARD.x, CARD.y, CARD.w, CARD.h)}
        />
        <Photo
          src="/about-hover/garden-portrait.jpg"
          style={at(505, 1, 449, 337)}
        />
        <p
          className="m-0"
          style={{
            ...at(968, 16, 208),
            fontFamily: "var(--font-redaction-50)",
            fontStyle: "italic",
            fontWeight: 400,
            fontSize: 34.071,
            lineHeight: "normal",
          }}
        >
          Hi,
          <br />
          I&rsquo;m Hannah!
        </p>
        <ul
          className="m-0 list-none p-0"
          style={{
            ...at(968, 233, 126),
            fontFamily: FAVORIT,
            fontWeight: 500,
            fontSize: 16,
            letterSpacing: -0.64,
            lineHeight: "normal",
          }}
        >
          {["DESIGNER", "ARTIST", "MUSICIAN", "EXPERIMENTER"].map(
            (role, i, all) => (
              <li
                key={role}
                style={{ marginBottom: i < all.length - 1 ? -2 : 0 }}
              >
                {role}
              </li>
            ),
          )}
        </ul>
        {corners}
      </div>
    </div>
  );
}

function Photo({ src, style }: { src: string; style: CSSProperties }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      data-about-more
      className="pointer-events-auto max-w-none object-cover"
      style={style}
    />
  );
}

/**
 * Plays muted on a loop while the screen is up (paused, and muted again, once it closes), with a
 * sound toggle in its bottom-right corner.
 */
function Video({
  src,
  poster,
  label,
  playing,
  style,
}: {
  src: string;
  poster: string;
  label: string;
  playing: boolean;
  style: CSSProperties;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(true);
  const [wasPlaying, setWasPlaying] = useState(playing);
  if (playing !== wasPlaying) {
    setWasPlaying(playing);
    if (!playing) setMuted(true);
  }

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing]);

  return (
    // Takes the pointer, so no "MORE ABOUT ME" over it (nor over a photo it covers).
    <div data-about-video className="pointer-events-auto" style={style}>
      <video
        ref={ref}
        src={src}
        poster={poster}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        muted={muted}
        loop
        playsInline
        preload="metadata"
        aria-label={label}
      />
      <button
        type="button"
        className="pointer-events-auto absolute flex cursor-pointer items-center justify-center bg-black/70 text-white outline-none hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        style={{ right: 8, bottom: 8, width: 32, height: 32 }}
        aria-label={`${muted ? "Unmute" : "Mute"} ${label}`}
        aria-pressed={!muted}
        onClick={() => {
          const v = ref.current;
          setMuted(!muted);
          // Unmuting is a user gesture, so it may also start a video the browser held back.
          if (v && muted) v.play().catch(() => {});
        }}
      >
        <SpeakerIcon muted={muted} />
      </button>
    </div>
  );
}

export function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
    >
      <path
        d="M4 9h4l5-4v14l-5-4H4z"
        fill="currentColor"
        strokeLinejoin="round"
      />
      {muted ? (
        <path d="M16 9l6 6M22 9l-6 6" strokeLinecap="round" />
      ) : (
        <path
          d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
