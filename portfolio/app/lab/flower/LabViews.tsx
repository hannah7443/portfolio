"use client";

import { useState } from "react";

import FlowerThree from "../../components/lily/FlowerThree";
import BloomLab from "./BloomLab";

// Loaded client-only (see FlowerLabClient), so it can read the URL as it first renders.

type View = "bloom" | "home";

export default function LabViews() {
  // ?view=home opens on the homepage scene. Only one view is mounted at a time: both use the same
  // cached model.
  const [query] = useState(() => new URLSearchParams(window.location.search));
  const [view, setView] = useState<View>(query.get("view") === "home" ? "home" : "bloom");
  const ui = query.get("ui") !== "0";
  return (
    <div className="relative h-full w-full">
      {view === "bloom" ? <BloomLab /> : <FlowerThree />}
      {ui && (
        <div className="absolute top-4 left-4 z-50 flex gap-1 font-mono text-xs text-white">
          {(["bloom", "home"] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={`border border-white/40 px-2 py-1 ${view === v ? "bg-white text-black" : "bg-black/60"}`}
              onClick={() => setView(v)}
            >
              {v === "bloom" ? "bloom rig" : "homepage scene"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
