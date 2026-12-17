// The 6-level tonal ladder from app/DOTS-FIX.md (L0 … L5), shared by the name's dots and the
// flower panels: PIXELS greys and DOTS radii both snap to it (flower spec §2).

export const LEVELS = 6;

/** Quantizes 0–1 to `levels` steps, returned as 0 … 1 (step / (levels − 1)). Mirrors `ladder()` in noiseGlsl.ts. */
export function ladder(v: number, levels = LEVELS): number {
  const c = Math.min(0.9999, Math.max(0, v));
  return Math.floor(c * levels) / (levels - 1);
}
