// A tiny store the "hannah shin" name writes and the flower panels read (flower spec §2, §6):
// the name's current phase, its unified style, its letter cell size, and a counter that bumps on
// every hard cut, so the flower can calm its DOTS panel while the name is all dots and,
// optionally, step its tick on the name's cuts.

export type NameState = {
  /** The timeline phase: "rest" | "still" | "individual" | "unified". */
  phase: string;
  /** The style every letter shares this loop's unified phase (or a forced style), else null. */
  unifiedStyle: string | null;
  /** The name's base letter cell in CSS px, once it has laid out. */
  cellCss: number | null;
  /** Bumps on every phase change (each is a hard cut). */
  cuts: number;
};

let state: NameState = { phase: "rest", unifiedStyle: null, cellCss: null, cuts: 0 };
const listeners = new Set<() => void>();

export function getNameState(): NameState {
  return state;
}

/** Merges `next` in; a phase change counts as a cut. Listeners only hear about real changes. */
export function publishNameState(next: Partial<Omit<NameState, "cuts">>) {
  const phaseChanged = next.phase !== undefined && next.phase !== state.phase;
  const merged = { ...state, ...next, cuts: state.cuts + (phaseChanged ? 1 : 0) };
  if (
    merged.phase === state.phase &&
    merged.unifiedStyle === state.unifiedStyle &&
    merged.cellCss === state.cellCss &&
    merged.cuts === state.cuts
  )
    return;
  state = merged;
  for (const fn of listeners) fn();
}

export function subscribeNameState(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** True while the name shows dots everywhere, so the DOTS panel should hold back (spec §2). */
export function nameIsAllDots(s: NameState = state): boolean {
  return s.phase === "unified" && s.unifiedStyle === "dots";
}
