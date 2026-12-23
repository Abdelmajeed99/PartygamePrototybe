import type { GameAction } from './types';

/** Fisher-Yates shuffle. Returns a new array; never mutates the input. */
export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/** Deterministic seeded PRNG (mulberry32). Used by tests and by the server's rooms. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reads the server-supplied timestamp from an action payload. */
export function actionNow(action: GameAction, fallback = 0): number {
  const payload = action.payload as { now?: unknown } | undefined | null;
  const now = payload && typeof payload === 'object' ? payload.now : undefined;
  return typeof now === 'number' && Number.isFinite(now) ? now : fallback;
}

/** Normalizes free text for comparison (trim, collapse whitespace, lowercase). */
export function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}
