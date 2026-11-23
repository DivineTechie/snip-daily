import type { FoldId, SheetColour, Weekday } from './types.ts';

export const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** One sheet colour per weekday, in the order the design spec lists them. */
export const SHEET_OF_DAY: Record<Weekday, SheetColour> = {
  mon: 'oat', tue: 'marigold', wed: 'poppy', thu: 'sage', fri: 'sky', sat: 'blush', sun: 'lilac',
};

const LONG: Record<Weekday, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const weekdayName = (d: Weekday): string => LONG[d];
export const weekdayShort = (d: Weekday): string => LONG[d].slice(0, 3);

/** Weekday of an ISO date (UTC). */
export function weekdayOf(isoDate: string): Weekday {
  const day = new Date(isoDate + 'T00:00:00Z').getUTCDay();   // 0 = Sunday
  return WEEKDAYS[(day + 6) % 7]!;
}

/** "3 December" from 2026-12-03. */
export function dayAndMonth(isoDate: string): string {
  const d = new Date(isoDate + 'T00:00:00Z');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export const todayUTC = (now = new Date()): string => now.toISOString().slice(0, 10);

export const FOLD_NAME: Record<FoldId, string> = {
  half: 'Half', quarter: 'Quarter', eighth: 'Eighth', sixth: 'Sixth', twelfth: 'Twelfth',
};
export const FOLD_LAYERS: Record<FoldId, number> = { half: 2, quarter: 4, eighth: 8, sixth: 6, twelfth: 12 };
export const FOLD_SPOKEN: Record<FoldId, string> = {
  half: 'in half', quarter: 'in quarters', eighth: 'in eighths', sixth: 'in sixths', twelfth: 'in twelfths',
};

/** "No. 41" for a day's sheet, "Extra 3" or "Hard practice" for an extra one, "Starter" for the guided first sheet. */
export const sheetName = (p: { kind: 'daily' | 'extra' | 'starter' | 'flake'; no: number; level?: 'easy' | 'medium' | 'hard' }): string =>
  p.kind === 'extra'
    // the daily practice pool is numbered from 101: those go by their level, the first twelve by number
    ? (p.no > 100 ? `${p.level ? p.level[0]!.toUpperCase() + p.level.slice(1) : 'House'} practice` : `Extra ${p.no}`)
    : p.kind === 'starter' ? 'Starter' : p.kind === 'flake' ? 'A player’s flake' : `No. ${p.no}`;

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;
