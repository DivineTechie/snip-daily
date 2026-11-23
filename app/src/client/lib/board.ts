/**
 * The board under everything. The motion canvas paints the renderer's board
 * (flat colour, fine grain, dust); the page around it uses the same tile, so the
 * canvas has no visible edge. Replaces the mockups' ruled mat, which the canvas
 * does not draw.
 */
import { paper } from '../kit.ts';

export function layBoard(): void {
  try {
    const tile = paper.makeTile('board', 3, 1);
    document.documentElement.style.setProperty('--mat', `url(${tile.toDataURL('image/png')})`);
  } catch { /* a flat board is fine */ }
}
