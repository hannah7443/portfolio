"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { FlowerPanelsEngine } from "../engine";
import FlowerLabPanel from "./FlowerLabPanel";

// WebGL can't run during SSR, so the three.js scene loads client-only (ssr: false has to live in a Client Component).
const FlowerThree = dynamic(() => import("../../components/lily/FlowerThree"), { ssr: false });

export default function FlowerLabClient() {
  const [engine, setEngine] = useState<FlowerPanelsEngine | null>(null);
  return (
    <div className="relative h-full w-full">
      <FlowerThree panels onPanelsEngine={setEngine} />
      {engine && <FlowerLabPanel engine={engine} />}
    </div>
  );
}
