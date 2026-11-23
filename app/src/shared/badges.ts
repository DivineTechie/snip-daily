/**
 * Badges: cut-paper rosettes for things a player has actually done. Nothing is given for
 * showing up, and nothing that cannot happen (a daily's par is proven, so "under par" is not one).
 */
import type { SheetColour } from './types.ts';

export type BadgeId =
  | 'first-flake' | 'on-par' | 'par-10' | 'streak-3' | 'streak-7' | 'streak-30'
  | 'trapsetter' | 'stumped-10' | 'window' | 'sunday';

export type Badge = {
  id: BadgeId; name: string; line: string; colour: SheetColour;
  /** What sits in the middle: a kit icon, or a few characters. */
  mark: { icon: 'snip-mark' | 'par-mark' | 'scissors' | 'window' | 'streak' } | { text: string };
  /** Points on the rosette: the rarer, the more. */
  points: number;
  /** For flair: the highest one shows. */
  rank: number;
};

const B = (id: BadgeId, name: string, line: string, colour: SheetColour, mark: Badge['mark'], points: number, rank: number): Badge => ({ id, name, line, colour, mark, points, rank });

export const BADGES: Record<BadgeId, Badge> = {
  'first-flake': B('first-flake', 'First flake', 'Solved a day’s sheet.', 'sage', { icon: 'snip-mark' }, 8, 1),
  'on-par': B('on-par', 'On par', 'Matched the fewest snips there are.', 'marigold', { icon: 'par-mark' }, 10, 2),
  'streak-3': B('streak-3', 'Three days', 'Solved three days running.', 'sage', { text: '3' }, 10, 3),
  'trapsetter': B('trapsetter', 'Trapsetter', 'A flake you left stumped someone.', 'poppy', { icon: 'scissors' }, 12, 4),
  'streak-7': B('streak-7', 'A week', 'Solved seven days running.', 'sky', { text: '7' }, 12, 5),
  'par-10': B('par-10', 'Par ×10', 'Ten days at par.', 'marigold', { text: '10' }, 14, 6),
  'stumped-10': B('stumped-10', 'Stumped ten', 'Your flakes have stumped ten people.', 'poppy', { text: '10' }, 14, 7),
  'window': B('window', 'In the Window', 'Your flake won a day’s pane.', 'lilac', { icon: 'window' }, 16, 8),
  'streak-30': B('streak-30', 'A month', 'Solved thirty days running.', 'sky', { text: '30' }, 18, 9),
  'sunday': B('sunday', 'Sunday’s Snip', 'Your flake was picked for a Sunday.', 'blush', { icon: 'streak' }, 20, 10),
};

export const isBadge = (x: string): x is BadgeId => x in BADGES;
/** The best of a set, for flair. */
export const topBadge = (ids: readonly BadgeId[]): Badge | null =>
  ids.map((i) => BADGES[i]).sort((a, b) => b.rank - a.rank)[0] ?? null;
