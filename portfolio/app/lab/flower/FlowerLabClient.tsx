"use client";

import dynamic from "next/dynamic";

// WebGL can't run during SSR, so the three.js scenes load client-only (ssr: false has to live in a Client Component).
// The lab opens on the bloom rig; a switch at the top left brings up the homepage scene.
const LabViews = dynamic(() => import("./LabViews"), { ssr: false });

export default function FlowerLabClient() {
  return <LabViews />;
}
