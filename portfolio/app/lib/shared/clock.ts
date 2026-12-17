// The one clock the name and the flower panels read, so their time-based motion lines up
// (flower spec §2, §6): seconds since the page loaded, from performance.now().

export function sharedNow(): number {
  return performance.now() / 1000;
}
