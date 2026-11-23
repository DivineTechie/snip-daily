/**
 * Today's game in progress, kept in the web view's own storage so a snip made in
 * the feed is on the sheet when the full game opens. Reddit clears this storage
 * with every app version; the server copy (milestone 3) is the durable one.
 */
import type { Game } from '../../shared/game.ts';

const key = (puzzleId: string) => `snip:game:${puzzleId}`;

export type Saved = { game: Game; startedAt: number; updatedAt: number };

export function loadProgress(puzzleId: string): Saved | null {
  try {
    const raw = localStorage.getItem(key(puzzleId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Saved;
    if (!v || !v.game || !Array.isArray(v.game.sheets) || v.game.sheets.length === 0) return null;
    return v;
  } catch { return null; }
}

export function saveProgress(puzzleId: string, game: Game, startedAt?: number): Saved {
  const prev = loadProgress(puzzleId);
  const now = Date.now();
  const saved: Saved = { game, startedAt: startedAt ?? prev?.startedAt ?? now, updatedAt: now };
  try { localStorage.setItem(key(puzzleId), JSON.stringify(saved)); } catch { /* storage full or blocked: play on without it */ }
  return saved;
}

export function clearProgress(puzzleId: string): void {
  try { localStorage.removeItem(key(puzzleId)); } catch { /* nothing to clear */ }
}
