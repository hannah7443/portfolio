"use client";

import type { CSSProperties } from "react";
import ShaderCanvas from "../shaders/ShaderCanvas";
import { HoverCard, useCardScale, type Tether } from "./HoverCard";

// The BUILDING RADIO'S FUTURE window's hover screen: Figma "Hover-Radio-Final" (node 1180:18650),
// the WXDU case-study card on the right while the flower slides left. HoverCard places it,
// animates it in (the fig tree card's entrance, mirrored) and links it to /work/radio; this is
// its face. Coordinates are Figma px from the card frame's top-left (1038, 145).

/** The card frame (1180:21176). */
const CARD = { w: 620, h: 883 };

/** Figma's ABC Favorit Mono Trial; like the glass chips, IBM Plex Mono where it isn't installed. */
const FAVORIT = '"ABC Favorit Mono", var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace';

const at = (left: number, top: number, width?: number, height?: number): CSSProperties => ({
  position: "absolute",
  left,
  top,
  width,
  height,
});

const LABEL: CSSProperties = {
  margin: 0,
  fontFamily: FAVORIT,
  fontSize: 25.137,
  letterSpacing: -1.0055,
  lineHeight: "normal",
  textTransform: "uppercase",
  whiteSpace: "nowrap",
};

/**
 * Text on the card sits on a black backing over the shader, line by line (Hannah's call; the
 * Figma has none).
 */
const BACKED: CSSProperties = {
  background: "#000",
  padding: "0 4px",
  boxDecorationBreak: "clone",
  WebkitBoxDecorationBreak: "clone",
};

/** "soundwaves1" (1180:18710): each bar's left, top and height. Figma has two bars stacked at x 492; one is enough. */
const WAVE_BARS: [number, number, number][] = [
  [291, 249, 53.522],
  [305.99, 260, 26.761],
  [324.44, 224, 93.664],
  [342.88, 238, 66.903],
  [361.33, 247, 53.522],
  [379.78, 261.05, 26.761],
  [398.51, 247.67, 53.522],
  [417.24, 261.53, 26.761],
  [435.98, 247.67, 53.522],
  [454.71, 219, 108],
  [473.44, 240.98, 66.903],
  [492.18, 254.36, 48.743],
  [510.91, 246.72, 64.035],
  [529.65, 233.34, 93.664],
  [548.38, 251.97, 53.522],
  [567.11, 266.79, 30.584],
  [585.85, 254.36, 53.522],
  [604.58, 242.42, 79.327],
];
/** "soundwaves 2" and "soundwaves3" are the same bars, moved. */
const WAVES = [
  { dx: 0, dy: 0 },
  { dx: -283, dy: 270 },
  { dx: -2, dy: 503 },
];

/** Lines from the card's left corners to the BUILDING RADIO'S FUTURE pane's bottom-right corner. */
const TETHER: Tether = { node: "866:6494", to: "bottom-right", from: ["top-left", "bottom-left"] };

/** The "VIEW CASE STUDY" pill over this card: dark blue (the fig tree card's is olive). */
const CURSOR_BLUE = "#1b2a59";

export function HoverRadioCard() {
  return (
    <HoverCard overlay="radio" href="/work/radio" label="WXDU Radio" side="right" size={CARD} tether={TETHER} cursorColor={CURSOR_BLUE}>
      <CardFace />
    </HoverCard>
  );
}

function CardFace() {
  const scale = useCardScale();
  return (
    <div className="absolute inset-0 text-white" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/radio-demos/icons/cd-icon.png" alt="" className="object-cover" style={at(28, 13, 86, 85)} />

      {/* The live shader fills the card's background from the mobile app video's top edge down,
          in place of Figma's three masked "shader" layers (1180:18703–5), without their block
          pattern (Hannah's call). */}
      <ShaderCanvas size={14} scale={scale} style={at(0, 114, 620, 769)} />

      <p style={{ ...LABEL, ...at(8, 432) }}>
        <span style={BACKED}>CUSTOM SHADER</span>
      </p>
      {/* Figma starts this block with an empty line; dropped, and the block moved down a line instead. */}
      <p style={{ ...LABEL, ...at(368, 638, 240), textAlign: "right", whiteSpace: "normal" }}>
        <span style={BACKED}>
          VISION LANGUAGE
          <br />
          AI MODEL
        </span>
      </p>

      <Demo src="/radio-demos/WXDU-App-v2-Demo-hover.mp4" style={at(5, 114, 284, 306.886)} />
      <p style={{ ...LABEL, ...at(410, 132) }}>
        <span style={BACKED}>mobile app</span>
      </p>

      {WAVES.map(({ dx, dy }, w) =>
        WAVE_BARS.map(([x, y, h], i) => (
          <div
            key={`${w}-${i}`}
            className="radio-wave rounded-[4.54px] bg-[#f5f5f5]"
            style={{
              ...at(x + dx, y + dy, 10.469, h),
              transformOrigin: "50% 50%",
              // A wave running left to right along the bars, each bar's pace a little different,
              // and each of the three rows out of step with the others.
              ["--wave-delay" as string]: `${-((i / WAVE_BARS.length) * 1.2 + w * 0.37).toFixed(3)}s`,
              ["--wave-duration" as string]: `${(0.9 + ((i * 7) % 5) * 0.08).toFixed(2)}s`,
            }}
          />
        )),
      )}

      <Demo src="/radio-demos/Dynamic-Bg-Demo-hover.mp4" style={at(289, 419, 327, 210)} />
      {/* Figma crops its still from the left. */}
      <Demo src="/radio-demos/VLM-Demo-Square.mp4" style={{ ...at(1, 629, 305, 253), objectPosition: "left center" }} />

      <div className="border border-white" style={at(0, 0, 620, 883)} />
      <p
        className="m-0 uppercase"
        style={{
          ...at(123, 19.95, 472.185),
          fontFamily: "var(--font-redaction-50)",
          fontStyle: "italic",
          fontWeight: 400,
          fontSize: 69.545,
          lineHeight: "normal",
        }}
      >
        <span style={BACKED}>WXDU radio</span>
      </p>
    </div>
  );
}

function Demo({ src, style }: { src: string; style: CSSProperties }) {
  return <video src={src} className="object-cover" style={style} autoPlay muted loop playsInline />;
}
