"use client";

import type { CSSProperties, ReactNode } from "react";
import { HoverCard, type Tether } from "./HoverCard";

// The FIG TREE window's hover screen: Figma "fig card 3" (node 1122:2506), the case-study card
// on the left while the flower slides right. HoverCard places it, animates it in and links it
// to /work/fig-tree; this is its face.

const OLIVE = "#3e3300";
const PLEX = 'var(--font-ibm-plex-mono), "IBM Plex Mono", ui-monospace, monospace';

/** Absolutely placed at Figma px inside the card. */
const at = (left: number, top: number, width?: number, height?: number): CSSProperties => ({
  position: "absolute",
  left,
  top,
  width,
  height,
});

/**
 * Lines from the card's right corners to the FIG TREE pane's bottom-left corner (the radio card's,
 * mirrored). The corners are the white frame's (1180:18492, 575×847 at 29, 0): the fig boxes stick
 * out past it, so the card's own box is bigger.
 */
const TETHER: Tether = {
  node: "866:6491",
  to: "bottom-left",
  from: ["top-right", "bottom-right"],
  frame: { x: 29, y: 0, w: 575, h: 847 },
};

export function HoverFigTreeCard() {
  return (
    // The card group (1180:18454) is 635×922 Figma px.
    <HoverCard overlay="fig-tree" href="/work/fig-tree" label="Fig Tree" side="left" size={{ w: 635, h: 922 }} tether={TETHER}>
      <CardFace />
    </HoverCard>
  );
}

const MASK = "url(/fig-tree-demos/card/branch-mask.svg)";

/** The card's contents, in Figma px from the group's top-left (1180:18490's children). */
function CardFace() {
  return (
    <div className="absolute inset-0 text-white" aria-hidden>
      {/* The cover: frame, video, fig icon, tagline box, title. */}
      <div className="border border-white" style={at(29, 0, 575, 847)} />
      <video
        src="/fig-tree-demos/Create-Figment.mp4"
        className="object-cover"
        style={at(34, 149, 565, 367)}
        autoPlay
        muted
        loop
        playsInline
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/fig-tree-demos/card/fig-cross-section.png" alt="" className="object-cover" style={at(44, 8, 113, 141)} />
      <div className="border border-white" style={at(29, 516, 573, 92)} />
      <p
        className="m-0 font-bold"
        style={{ ...at(52.09, 536, 346.628, 59.922), fontFamily: PLEX, fontSize: 20, lineHeight: "normal" }}
      >
        GROW EVERY BRANCH OF YOUR LIFE. LET YOUR IDEAS RIPEN.
      </p>
      <p
        className="m-0 whitespace-nowrap uppercase"
        style={{
          ...at(182, 46),
          fontFamily: "var(--font-redaction-50)",
          fontStyle: "italic",
          fontWeight: 400,
          fontSize: 69.545,
          lineHeight: "normal",
        }}
      >
        fig tree
      </p>

      {/* The branch photo, showing only through the mask's blocks under the cover. */}
      <div
        className="overflow-hidden"
        style={{
          ...at(-27.04, -76.9, 941.389, 1159.926),
          maskImage: MASK,
          WebkitMaskImage: MASK,
          maskPosition: "59.038px 684.902px",
          WebkitMaskPosition: "59.038px 684.902px",
          maskSize: "570px 234px",
          WebkitMaskSize: "570px 234px",
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/fig-tree-demos/card/branch.png"
          alt=""
          className="absolute left-0 max-w-none"
          style={{ top: "-6.63%", width: "100%", height: "112.42%" }}
        />
      </div>
      {(
        [
          [93.01, 684.55, 68.246, 59.781],
          [152, 644, 180, 56],
          [251, 760, 159.77, 49.73],
          [407, 714, 63.485, 49.73],
          [457, 754, 142, 50],
          [29, 629, 64.014, 72.478],
        ] as const
      ).map(([x, y, w, h]) => (
        <div key={`${x},${y}`} style={{ ...at(x, y, w, h), background: OLIVE }} />
      ))}

      <FigBox x={427.53} y={615} label="RIPE" labelW={62.156} icon={{ src: "/fig-tree-demos/icons/ripe-fig.png", x: 526.65, y: 620.88, w: 80.512, h: 114.408 }} />
      <FigBox x={256.18} y={777.11} label="RIPENING" labelW={108.353} icon={{ src: "/fig-tree-demos/icons/ripening-fig.png", x: 363.7, y: 785.51, w: 83.913, h: 108.458 }} />
      <FigBox x={0} y={666.24} label="UNRIPE" labelW={81.475} icon={{ src: "/fig-tree-demos/card/unripe.png", x: 97.43, y: 672.96, w: 100.967, h: 107.328 }} />
    </div>
  );
}

/** One of the frosted fig boxes along the bottom: a 207×145 pane, its fig, and an olive label in the corner. */
function FigBox({
  x,
  y,
  label,
  labelW,
  icon,
}: {
  x: number;
  y: number;
  label: ReactNode;
  labelW: number;
  icon: { src: string; x: number; y: number; w: number; h: number };
}) {
  const labelTop = y + 114.23;
  return (
    <>
      <div
        style={{
          ...at(x, y, 207.467, 145.311),
          border: "0.84px solid white",
          background: "rgba(0, 0, 0, 0.2)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
        }}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={icon.src}
        alt=""
        className="object-cover"
        style={at(icon.x, icon.y, icon.w, icon.h)}
      />
      <div style={{ ...at(x, labelTop, labelW, 31.078), background: OLIVE, border: "0.84px solid white" }} />
      <p
        className="m-0 whitespace-nowrap uppercase"
        style={{ ...at(x + 5.04, labelTop, undefined, 31.078), fontFamily: PLEX, fontSize: 18.647, lineHeight: "normal" }}
      >
        {label}
      </p>
    </>
  );
}
