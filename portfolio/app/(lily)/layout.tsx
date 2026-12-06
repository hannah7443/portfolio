import type { ReactNode } from "react";
import LilyHero from "../components/lily/LilyHero";

// / and /contact share one flower: kept in this layout, it stays mounted while moving between
// them, so clicking LET'S CONNECT keeps the screen up instead of reloading the flower and replaying
// the name intro. The pages render nothing; the path picks the resting screen. (/about is its own
// page now: the 3D clusters scene in app/about.)
export default function LilyLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <LilyHero />
      {children}
    </>
  );
}
