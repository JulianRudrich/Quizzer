/** mulberry32: tiny seeded PRNG. The state lives in the game state, so games replay exactly. */
export function nextRandom(holder: { rng: number }): number {
  holder.rng = (holder.rng + 0x6d2b79f5) >>> 0;
  let t = holder.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randomItem<T>(holder: { rng: number }, items: readonly T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(nextRandom(holder) * items.length)];
}

/** Fisher–Yates on a copy. */
export function shuffled<T>(holder: { rng: number }, items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(holder) * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}
