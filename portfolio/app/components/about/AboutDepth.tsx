"use client";

import { LiquidGlass } from "apple-liquid-glass-webgl";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  CARD_H,
  CARDS,
  CAROUSEL,
  CLUSTERS,
  HERO_BOX,
  IMG,
  PHOTO_ALIAS,
  VIDEOS,
  type CardId,
  type ClusterId,
  type ImageKey,
} from "./aboutDepthData";
import { createAboutScene, FH, FW, type AboutScene } from "./aboutDepthScene";
import { GLASS } from "../lily/GlassWindows";
import { SpeakerIcon } from "../lily/HoverAboutCard";

// The About page (/about): Figma "about-3d" (1197:483) as one 3D scene, after
// app/ABOUT_DEPTH_SPEC.md. Six clusters of photos sit at different depths around the center card;
// clicking a cluster (photo or label) swaps its card into the center. The photos, squares and grid
// room are WebGL (aboutDepthScene.ts); the labels and the card are this flat DOM overlay, which the
// scene projects onto itself every frame. Without WebGL it falls back to the flat Figma layout.

const EASE_CARD = "cubic-bezier(.3,0,.2,1)";
/** The glass windows' chip face (GlassWindows' Chip): Favorit Mono where it's installed, else IBM Plex Mono. */
const MONO =
  '"ABC Favorit Mono", var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace';
/** The glass windows' frost for their text state (the ABOUT pane's 45), as the library's ratio of the short side. */
const LABEL_FROST = 45;
const BODY = "var(--font-geist-sans), system-ui, sans-serif";

/** The photos in the scene that play a video, each with its own mute button. */
const SCENE_VIDEOS = CLUSTERS.flatMap((c) =>
  c.items.filter(([key]) => VIDEOS[key]).map(([key]) => key),
);

/** A label length in frame px, scaled to the screen by the label's --k (set by the scene each frame). */
const k = (px: number) => `calc(${px}px * var(--k, 1))`;

/** Which card is open, on which photo, and whether it's mid-swap. */
type CardState = { id: CardId; slide: number; out: boolean };

export default function AboutDepth() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const glassRef = useRef<HTMLDivElement | null>(null);
  const cardElRef = useRef<HTMLDivElement | null>(null);
  const cardGlassRef = useRef<HTMLDivElement | null>(null);
  const muteRefs = useRef<Partial<Record<ImageKey, HTMLDivElement | null>>>({});
  /**
   * The one video with its sound on ("scene:piano", "card:card_dj", …), or none. Unmuting one
   * mutes the rest, so two never play over each other (the piano photo and card share Chopin).
   */
  const [audible, setAudible] = useState<string | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const cardPosRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Partial<Record<ClusterId, HTMLDivElement | null>>>(
    {},
  );
  const sceneRef = useRef<AboutScene | null>(null);
  const videoTime = useCallback(
    (src: string) => sceneRef.current?.videoTime(src) ?? null,
    [],
  );
  const [flat, setFlat] = useState(false);
  /** The 3D card waits closed for the page's opening (see onSettled). */
  const [opening, setOpening] = useState(true);
  const [card, setCard] = useState<CardState>({
    id: "intro",
    slide: 0,
    out: false,
  });
  const cardRef = useRef(card);
  useEffect(() => {
    cardRef.current = card;
  });
  const swapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  /**
   * Opens a cluster's card (spec §7): on `photo` if one was clicked, else its first slide. Opening
   * the open card again goes back to intro; another photo of the open card jumps the carousel.
   */
  const select = useCallback((target: CardId, photo?: ImageKey) => {
    const now = cardRef.current;
    let id = target;
    if (id === now.id && !photo) id = "intro";
    const keys = CAROUSEL[id].map((p) => p[0]);
    const want = photo ? (PHOTO_ALIAS[photo] ?? photo) : undefined;
    const start = Math.max(0, want ? keys.indexOf(want) : 0);
    if (id === now.id) {
      setCard({ ...now, slide: start });
      return;
    }
    if (id !== "intro") sceneRef.current?.pulse(id);
    sceneRef.current?.setFocus(id === "intro" ? null : id);
    // Out (opacity 0, scale .97) over 160ms, swap the content, then back in.
    setCard({ ...now, out: true });
    clearTimeout(swapTimer.current);
    swapTimer.current = setTimeout(() => {
      setCard({ id, slide: start, out: true });
      requestAnimationFrame(() => setCard({ id, slide: start, out: false }));
    }, 170);
  }, []);

  const go = useCallback((delta: number) => {
    const now = cardRef.current;
    const n = CAROUSEL[now.id].length;
    if (n < 2) return;
    setCard({ ...now, slide: (now.slide + delta + n) % n });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
      if (e.key === "Escape" && cardRef.current.id !== "intro") select("intro");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, select]);

  // The WebGL scene: built once on mount, disposed on unmount.
  useEffect(() => {
    const stage = stageRef.current;
    const board = glassRef.current;
    const overlay = overlayRef.current;
    const cardPos = cardPosRef.current;
    const labels = labelRefs.current as Record<ClusterId, HTMLDivElement>;
    const cardGlass = cardGlassRef.current;
    if (!stage || !board || !overlay || !cardPos || !cardGlass) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cardReveal: Animation | undefined;
    // The card stays closed (see `opening`) until the scene has settled, then opens.
    let cardClosed = !still;
    const scene = createAboutScene({
      stage,
      overlay,
      labels,
      cardPos,
      videoButtons: muteRefs.current,
      onSelect: (id, photo) => select(id, photo),
      reducedMotion: still,
      onSettled: () => {
        if (still) return;
        // The opening: the card opens out from a line down its middle, like the photos around it.
        cardReveal = cardElRef.current?.animate(
          [
            { clipPath: "inset(-2px calc(50% - 1px))" },
            { clipPath: "inset(-2px 0px)" },
          ],
          {
            duration: 850,
            delay: 60,
            easing: "cubic-bezier(0.33, 1, 0.68, 1)",
            fill: "backwards",
          },
        );
        cardClosed = false;
        setOpening(false);
      },
      afterRender: () => {
        // The card's glass follows the card through a plain box over it: the card itself is
        // scaled with the overlay, and the glass sizes itself from a target's layout box.
        const card = cardElRef.current;
        if (card) {
          const r = card.getBoundingClientRect();
          const b = board.getBoundingClientRect();
          // While the card opens, its glass opens with it.
          const t = cardReveal?.effect?.getComputedTiming();
          const p = cardClosed ? 0 : t && t.progress != null ? t.progress : 1;
          Object.assign(cardGlass.style, {
            left: `${r.left - b.left + (r.width * (1 - p)) / 2}px`,
            top: `${r.top - b.top}px`,
            width: `${r.width * p}px`,
            height: `${r.height}px`,
          });
        }
        // The glass reads the canvas, which is only valid right after a frame renders.
        LiquidGlass.refreshAll();
      },
    });
    if (!scene) {
      // No WebGL: the flat layout instead (set from this one-off check, not on every render).
      setFlat(true);
      return;
    }
    sceneRef.current = scene;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-off check, as setFlat
    if (still) setOpening(false);
    // The labels are glass panes like the homepage's windows in their text state: one
    // LiquidGlass on the board draws all six on a shared canvas behind them.
    // The center card is glass too.
    const glass = new LiquidGlass(board, {
      targets: [
        ...CLUSTERS.map((c) => ({
          element: labels[c.id],
          frost: Math.min(1, (2 * LABEL_FROST) / Math.min(c.lab.w, c.lab.h)),
          shape: "rect" as const,
          radius: 0,
        })),
        {
          element: cardGlass,
          frost: (2 * LABEL_FROST) / CARD_H,
          shape: "rect" as const,
          radius: 0,
        },
      ],
      ...GLASS,
    });
    return () => {
      glass.destroy();
      scene.dispose();
      sceneRef.current = null;
      clearTimeout(swapTimer.current);
    };
  }, [select]);

  // The scene's videos follow the one audible video.
  useEffect(() => {
    sceneRef.current?.setAudible(
      audible?.startsWith("scene:") ? (audible.slice(6) as ImageKey) : null,
    );
  }, [audible]);

  return (
    <div
      data-page="about"
      className="fixed inset-0 overflow-hidden bg-black text-[#f2f2f2]"
    >
      {/* Back to the homepage, as on the project pages; above the scene and its glass. */}
      <Link
        href="/"
        className="font-ibm-plex-mono fixed left-8 top-8 z-30 flex items-center gap-2 text-sm text-white/85 [text-shadow:0_0_8px_rgba(0,0,0,0.8)] hover:text-white hover:underline"
      >
        <span aria-hidden="true">&larr;</span>
        back
      </Link>
      {flat ? (
        <FlatLayout
          card={card}
          select={select}
          go={go}
          labelRefs={labelRefs}
          audible={audible}
          setAudible={setAudible}
        />
      ) : (
        <>
          <div ref={stageRef} className="absolute inset-0" />
          {/* The glass board: above the canvas, its own stacking context so the glass sits behind the labels. */}
          <div
            ref={glassRef}
            className="pointer-events-none absolute inset-0 isolate z-10"
          >
            <div ref={cardGlassRef} className="absolute" aria-hidden />
            {/* Not scaled with the overlay: the glass sizes itself from a target's layout box, so
                the scene sets each label's on-screen size (--k) and position directly. */}
            {CLUSTERS.map((c) => (
              <Label
                key={c.id}
                id={c.id}
                active={card.id === c.id}
                elementRef={(el) => {
                  labelRefs.current[c.id] = el;
                }}
                onHover={(on) =>
                  sceneRef.current?.setLabelHover(on ? c.id : null)
                }
                onSelect={() => select(c.id)}
                style={{ position: "absolute", left: 0, top: 0 }}
              />
            ))}
            {/* The scene videos' mute buttons, at each video's top-right corner (clear of its
                label and the photos stacked on it); on the board, so nothing in the scene covers them. */}
            {SCENE_VIDEOS.map((key) => (
              <div
                key={key}
                ref={(el) => {
                  muteRefs.current[key] = el;
                }}
                className="absolute left-0 top-0 z-20"
              >
                <MuteButton
                  muted={audible !== `scene:${key}`}
                  onToggle={(muted) =>
                    setAudible(muted ? null : `scene:${key}`)
                  }
                  label={key === "piano" ? "piano video" : "radio video"}
                  style={{ transform: "translate(calc(-100% - 6px), 6px)" }}
                />
              </div>
            ))}
            <div
              ref={overlayRef}
              className="pointer-events-none absolute left-0 top-0"
              style={{ width: FW, height: FH, transformOrigin: "0 0" }}
            >
              <div
                ref={cardPosRef}
                className="absolute left-0 top-0"
                style={{ transformOrigin: "0 0" }}
              >
                <Card
                  card={card}
                  select={select}
                  go={go}
                  centered
                  elementRef={cardElRef}
                  audible={audible}
                  setAudible={setAudible}
                  videoTime={videoTime}
                  opening={opening}
                />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * A cluster's label, styled as the homepage's glass windows in their text state (FIG TREE's
 * Frame 16, the ABOUT pane): frosted glass under a 70% white fill, a black chip flush in the
 * top-left corner, black Geist Medium text. The chip inverts while the cluster's card is open.
 */
function Label({
  id,
  active,
  elementRef,
  onHover,
  onSelect,
  style,
}: {
  id: ClusterId;
  active: boolean;
  elementRef: (el: HTMLDivElement | null) => void;
  onHover: (on: boolean) => void;
  onSelect: () => void;
  style: CSSProperties;
}) {
  const lab = CLUSTERS.find((c) => c.id === id)!.lab;
  return (
    <div
      ref={elementRef}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      aria-label={`${lab.tag}: open card`}
      className="glass-window pointer-events-auto cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-white"
      style={{
        ...style,
        width: k(lab.w),
        minHeight: k(lab.h),
        background: "rgba(255, 255, 255, 0.7)",
        color: "#000",
        padding: `${k(28)} ${k(7)} ${k(7)}`,
        fontFamily: BODY,
        fontWeight: 500,
        fontSize: k(11.5),
        lineHeight: 1.1,
      }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <span
        className="absolute left-0 top-0 whitespace-nowrap uppercase"
        style={{
          background: active ? "#fff" : "#000",
          color: active ? "#000" : "#fff",
          fontFamily: MONO,
          fontWeight: 400,
          fontSize: k(13),
          letterSpacing: "-0.04em",
          lineHeight: "normal",
          padding: `0 ${k(4)}`,
          transition: "background .3s, color .3s",
        }}
      >
        {lab.tag}
      </span>
      {lab.body.map((t, i) => (
        <p key={i} style={{ marginTop: i ? k(7) : 0 }}>
          <RichText text={t} />
        </p>
      ))}
    </div>
  );
}

/**
 * The center card (spec §7): photo pane on the left, text pane on the right. It's always CARD_H
 * tall; the photo pane is CARD_H × the photo's aspect wide and the text pane keeps its card's
 * width, so the card resizes per photo while the text never reflows.
 */
function Card({
  card,
  select,
  go,
  centered,
  elementRef,
  audible,
  setAudible,
  videoTime,
  opening,
}: {
  card: CardState;
  select: (id: CardId, photo?: ImageKey) => void;
  go: (delta: number) => void;
  /** Centered on its (projected) anchor, as in the 3D scene. */
  centered?: boolean;
  elementRef?: React.Ref<HTMLDivElement>;
  audible: string | null;
  setAudible: (id: string | null) => void;
  /** The scene's playhead for a video file, so the card's copy plays in step with its cluster's. */
  videoTime?: (src: string) => number | null;
  /** Held closed (a line down its middle) until the page's opening starts. */
  opening?: boolean;
}) {
  const slides = CAROUSEL[card.id];
  const many = slides.length > 1;
  const [key, aspect] = slides[card.slide];
  const pw = Math.round(CARD_H * aspect);
  const { title, tw, body } = CARDS[card.id];
  const base = centered ? "translate(-50%,-50%)" : "";

  // Crossfade on a slide change: out over 140ms, swap the image, back in.
  const [shown, setShown] = useState({ id: card.id, key });
  const fading = shown.key !== key || shown.id !== card.id;
  useEffect(() => {
    if (!fading) return;
    // A card swap already hides the whole card, so its image swaps at once.
    const t = setTimeout(
      () => setShown({ id: card.id, key }),
      shown.id !== card.id ? 0 : 140,
    );
    return () => clearTimeout(t);
  }, [fading, card.id, key, shown.id]);

  // The slide's own sound switch: leaving the slide (or the card) mutes it.
  const soundId = `card:${card.id}:${shown.key}`;

  return (
    <div
      ref={elementRef}
      className="pointer-events-auto absolute left-0 top-0 flex"
      style={{
        height: CARD_H,
        width: pw + tw,
        border: "1px solid rgba(255,255,255,.75)",
        // Glass shows through the text pane (drawn behind the card, see AboutDepth); a light
        // dark wash keeps the white text legible over it.
        background: "rgba(0, 0, 0, 0.12)",
        opacity: card.out ? 0 : 1,
        transform: `${base} ${card.out ? "scale(.97)" : ""}`,
        clipPath: opening ? "inset(-2px calc(50% - 1px))" : undefined,
        // Out over 160ms, back in over 200ms.
        transition: `opacity ${card.out ? ".16s" : ".2s"} ease, transform ${card.out ? ".16s" : ".2s"} ease, width .3s ${EASE_CARD}`,
      }}
    >
      <div
        className="relative h-full flex-none overflow-hidden"
        style={{ width: pw, transition: `width .3s ${EASE_CARD}` }}
      >
        {VIDEOS[shown.key] ? (
          // A video slide (the dj card's radio video, the piano card's Chopin): muted, looped
          // while it's the current slide.
          <video
            key={shown.key}
            src={VIDEOS[shown.key]}
            poster={IMG[shown.key]}
            autoPlay
            muted={audible !== soundId}
            loop
            playsInline
            aria-hidden
            ref={(v) => {
              if (!v || !videoTime) return;
              // In step with the same video in the cluster. A small drift is eased out by playing a
              // touch faster or slower (a seek stutters, and lands late, as seeking takes a moment);
              // only a big one (opening, a stall, the loop wrapping) jumps, a little ahead.
              const align = () => {
                if (v.seeking) return;
                const t = videoTime(v.getAttribute("src") ?? "");
                if (t == null) return;
                const d = t - v.currentTime;
                if (Math.abs(d) > SYNC_JUMP) {
                  v.currentTime = Math.min(t + SYNC_LEAD, v.duration || t);
                  v.playbackRate = 1;
                } else {
                  v.playbackRate =
                    Math.abs(d) < 0.04
                      ? 1
                      : 1 + Math.max(-0.1, Math.min(0.1, d * 0.5));
                }
              };
              if (v.readyState > 0) align();
              v.addEventListener("loadedmetadata", align);
              const id = setInterval(align, 400);
              return () => {
                clearInterval(id);
                v.removeEventListener("loadedmetadata", align);
              };
            }}
            className="block h-full w-full object-cover"
            style={{ opacity: fading ? 0 : 1, transition: "opacity .14s ease" }}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={IMG[shown.key]}
            alt=""
            className="block h-full w-full object-cover"
            style={{ opacity: fading ? 0 : 1, transition: "opacity .14s ease" }}
          />
        )}
        {VIDEOS[shown.key] && (
          <MuteButton
            muted={audible !== soundId}
            onToggle={(muted) => setAudible(muted ? null : soundId)}
            label="video"
            // Top-right: the bottom corners hold the carousel arrows.
            style={{ position: "absolute", right: 8, top: 8, zIndex: 1 }}
          />
        )}
        {many && (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => go(-1)}
              className="about-nav left-[2px]"
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => go(1)}
              className="about-nav right-[2px]"
            >
              <Chevron dir="right" />
            </button>
            <div className="absolute inset-x-0 bottom-[10px] flex justify-center gap-[7px]">
              {slides.map((s, i) => (
                <button
                  key={s[0]}
                  type="button"
                  aria-label={`Photo ${i + 1}`}
                  aria-current={i === card.slide}
                  onClick={() => go(i - card.slide)}
                  className="h-[6px] w-[6px] cursor-pointer rounded-full p-0"
                  style={{
                    background:
                      i === card.slide ? "#fff" : "rgba(255,255,255,.45)",
                    boxShadow: "0 0 4px rgba(0,0,0,.6)",
                  }}
                />
              ))}
            </div>
          </>
        )}
      </div>
      <div
        className="flex flex-none flex-col justify-between"
        style={{ width: tw, padding: "14px 12px 12px", fontFamily: BODY }}
      >
        {/* Figma: Redaction 50 Italic, 34px. */}
        <h1
          style={{
            fontFamily: "var(--font-redaction-50)",
            fontStyle: "italic",
            fontWeight: 400,
            fontSize: 34,
            lineHeight: 1.08,
          }}
        >
          {title}
        </h1>
        <div>
          {/* Figma: Geist Medium 14px / 110%; the long piano copy steps down to 13px to fit its pane. */}
          <div
            style={{
              fontWeight: 500,
              fontSize: card.id === "piano" ? 13 : 14,
              lineHeight: 1.1,
            }}
          >
            {body.map((p, i) => (
              <p key={i} style={{ marginTop: i ? 11 : 0 }}>
                <RichText text={p} />
              </p>
            ))}
          </div>
          {card.id !== "intro" && (
            <button
              type="button"
              onClick={() => select("intro")}
              className="mt-2 block cursor-pointer opacity-55 hover:opacity-100 focus-visible:opacity-100"
              style={{ fontFamily: MONO, fontSize: 10.5, marginLeft: "auto" }}
            >
              ← back
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** No WebGL: the flat Figma layout as plain DOM images (depth 0, no motion, no pops). */
function FlatLayout({
  card,
  select,
  go,
  labelRefs,
  audible,
  setAudible,
}: {
  audible: string | null;
  setAudible: (id: string | null) => void;
  card: CardState;
  select: (id: CardId, photo?: ImageKey) => void;
  go: (delta: number) => void;
  labelRefs: React.RefObject<Partial<Record<ClusterId, HTMLDivElement | null>>>;
}) {
  const [f, setF] = useState(1);
  useEffect(() => {
    const fit = () =>
      setF(Math.min(window.innerWidth / FW, window.innerHeight / FH));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <div
      className="absolute left-1/2 top-1/2"
      style={{
        width: FW,
        height: FH,
        transform: `translate(-50%,-50%) scale(${f})`,
      }}
    >
      {CLUSTERS.map((c) =>
        c.items.map(([key, x, y, w, h]) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={key}
            src={IMG[key]}
            alt=""
            onClick={() => select(c.id, key)}
            className="absolute cursor-pointer object-cover"
            style={{
              left: x,
              top: y,
              width: w,
              height: h,
              outline: "1px solid rgba(255,255,255,.55)",
            }}
          />
        )),
      )}
      {CLUSTERS.map((c) => (
        <Label
          key={c.id}
          id={c.id}
          active={card.id === c.id}
          elementRef={(el) => {
            labelRefs.current[c.id] = el;
          }}
          onHover={() => {}}
          onSelect={() => select(c.id)}
          style={{ position: "absolute", left: c.lab.x, top: c.lab.y }}
        />
      ))}
      <div
        className="absolute"
        style={{
          left: (HERO_BOX[0] + HERO_BOX[2]) / 2,
          top: (HERO_BOX[1] + HERO_BOX[3]) / 2,
        }}
      >
        <Card
          card={card}
          select={select}
          go={go}
          centered
          audible={audible}
          setAudible={setAudible}
        />
      </div>
    </div>
  );
}

/** A video's sound switch, as on the homepage's About hover screen: 32px, black at 70%, a speaker icon. */
function MuteButton({
  muted,
  onToggle,
  label,
  style,
}: {
  muted: boolean;
  /** Called with the new muted state. */
  onToggle: (muted: boolean) => void;
  label: string;
  style?: CSSProperties;
}) {
  return (
    <button
      type="button"
      className="pointer-events-auto flex cursor-pointer items-center justify-center bg-black/70 text-white outline-none hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      style={{ width: 32, height: 32, ...style }}
      aria-label={`${muted ? "Unmute" : "Mute"} ${label}`}
      aria-pressed={!muted}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!muted);
      }}
    >
      <SpeakerIcon muted={muted} />
    </button>
  );
}

/** The card's video re-syncs to its cluster's by a jump only past this drift (s), landing this far ahead. */
const SYNC_JUMP = 1;
const SYNC_LEAD = 0.15;

/** Card and label copy with its [text](url) links, opening in a new tab. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\))/);
  return parts.map((part, i) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    return link ? (
      <a
        key={i}
        href={link[2]}
        target="_blank"
        rel="noopener noreferrer"
        // Inside a label, a link opens its page, not the label's card.
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className="pointer-events-auto underline underline-offset-2 hover:opacity-70"
      >
        {link[1]}
      </a>
    ) : (
      part
    );
  });
}

/** The card's carousel arrow: a chevron with rounded ends and corner. */
function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="16" height="28" viewBox="0 0 16 28" fill="none" aria-hidden>
      <path
        d={dir === "left" ? "M13 3 L3 14 L13 25" : "M3 3 L13 14 L3 25"}
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
