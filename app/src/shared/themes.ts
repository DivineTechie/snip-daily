/**
 * Festive days: the year's US celebrations (days of remembrance such as Memorial Day and
 * Veterans Day are left plain on purpose), plus Winter Lights, 9 to 16 December.
 * A theme never changes the rules. It dresses the day (the paper's colour,
 * a cut-paper garland over the day's card and result, a name in the post's title) and,
 * from Winter Lights on, the sheet itself is built so its par answer unfolds into the
 * day's motif: a ring of lit windows, a star, a snowflake (solver/festive.mjs). The result
 * names what was cut. All of it is drawn in code (Garland.tsx).
 *
 * Dates are the UTC calendar days the game already uses for its dailies.
 */
import type { SheetColour } from './types.ts';

export type ThemeId =
  | 'valentines' | 'st-patricks' | 'easter' | 'mothers-day' | 'fathers-day' | 'independence-day' | 'halloween'
  | 'thanksgiving' | 'winter-lights' | 'christmas-eve' | 'christmas' | 'new-years-eve' | 'new-year';
export type Motif = 'leaf' | 'snowflake' | 'star' | 'lantern' | 'heart' | 'shamrock' | 'blossom' | 'pumpkin';

export type Theme = {
  id: ThemeId;
  /** "Thanksgiving": in the post title and on the card. */
  name: string;
  /** One line under the day's name on the feed card. */
  line: string;
  /** The day's paper. */
  colour: SheetColour;
  motif: Motif;
  /** The garland's paper, in order along the string. */
  garland: SheetColour[];
  /** What the par answer unfolds into, said on the result: "Par unfolds into …". Null where the sheet was not built around a motif. */
  reveal: string | null;
};

const THEMES: Record<ThemeId, Omit<Theme, 'id'>> = {
  valentines: {
    name: 'Valentine’s Day', line: 'Fold it once. Cut a heart.',
    colour: 'blush', motif: 'heart', garland: ['poppy', 'blush', 'oat', 'poppy'], reveal: 'a paper heart',
  },
  'st-patricks': {
    name: 'St. Patrick’s Day', line: 'Three leaves, folded six ways.',
    colour: 'sage', motif: 'shamrock', garland: ['sage', 'oat', 'sage', 'marigold'], reveal: 'a shamrock',
  },
  easter: {
    name: 'Easter', line: 'A spring sheet.',
    colour: 'lilac', motif: 'blossom', garland: ['blush', 'sky', 'marigold', 'lilac'], reveal: 'a spring blossom',
  },
  'mothers-day': {
    name: 'Mother’s Day', line: 'Cut her a flower.',
    colour: 'oat', motif: 'blossom', garland: ['blush', 'lilac', 'marigold', 'blush'], reveal: 'a paper flower',
  },
  'fathers-day': {
    name: 'Father’s Day', line: 'A star for him.',
    colour: 'sky', motif: 'star', garland: ['oat', 'marigold', 'sky', 'oat'], reveal: 'a paper star',
  },
  'independence-day': {
    name: 'Fourth of July', line: 'Fireworks, in paper.',
    colour: 'oat', motif: 'star', garland: ['poppy', 'oat', 'sky', 'oat'], reveal: 'a firework',
  },
  halloween: {
    name: 'Halloween', line: 'Carve it out of paper.',
    colour: 'marigold', motif: 'pumpkin', garland: ['marigold', 'poppy', 'marigold', 'oat'], reveal: 'a jack-o’-lantern face',
  },
  thanksgiving: {
    name: 'Thanksgiving', line: 'A sheet the colour of the season.',
    colour: 'marigold', motif: 'leaf', garland: ['poppy', 'marigold', 'oat', 'poppy', 'sage'], reveal: 'a leaf for the table',
  },
  'winter-lights': {
    name: 'Winter Lights', line: 'Eight days of lights. Cut a window for every one.',
    colour: 'sky', motif: 'lantern', garland: ['marigold', 'oat', 'marigold', 'lilac'], reveal: 'a ring of windows, a light in each',
  },
  'christmas-eve': {
    name: 'Christmas Eve', line: 'Paper stars, the night before.',
    colour: 'sage', motif: 'star', garland: ['oat', 'marigold', 'oat', 'poppy'], reveal: 'a paper star for the night before',
  },
  christmas: {
    name: 'Christmas', line: 'Fold it twelve ways. Cut a snowflake.',
    colour: 'oat', motif: 'snowflake', garland: ['oat', 'sky', 'oat', 'lilac'], reveal: 'a paper snowflake',
  },
  'new-years-eve': {
    name: 'New Year’s Eve', line: 'The last sheet of the year.',
    colour: 'lilac', motif: 'star', garland: ['marigold', 'oat', 'sky', 'blush'], reveal: 'a star to see the year out',
  },
  'new-year': {
    name: 'New Year', line: 'The first sheet of the year.',
    colour: 'sky', motif: 'star', garland: ['marigold', 'oat', 'blush', 'oat'], reveal: 'a star to start the year',
  },
};

const iso = (year: number, month: number, day: number): string => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The nth given weekday (0 = Sunday) of a month (1-12): Thanksgiving, Mother's Day, Father's Day. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return iso(year, month, 1 + ((weekday - first + 7) % 7) + 7 * (n - 1));
}

/** The fourth Thursday of November: US Thanksgiving. */
const thanksgiving = (year: number): string => nthWeekday(year, 11, 4, 4);

/** Western Easter Sunday (the anonymous Gregorian computus). */
export function easter(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

/** The festive theme of a day, or null on an ordinary day. */
export function themeFor(isoDate: string): Theme | null {
  const year = Number(isoDate.slice(0, 4));
  const md = isoDate.slice(5);
  const id: ThemeId | null =
    md === '02-14' ? 'valentines'
    : md === '03-17' ? 'st-patricks'
    : isoDate === easter(year) ? 'easter'
    : isoDate === nthWeekday(year, 5, 0, 2) ? 'mothers-day'
    : isoDate === nthWeekday(year, 6, 0, 3) ? 'fathers-day'
    : md === '07-04' ? 'independence-day'
    : md === '10-31' ? 'halloween'
    : isoDate === thanksgiving(year) ? 'thanksgiving'
    : md >= '12-09' && md <= '12-16' ? 'winter-lights'
    : md === '12-24' ? 'christmas-eve'
    : md === '12-25' ? 'christmas'
    : md === '12-31' ? 'new-years-eve'
    : md === '01-01' ? 'new-year'
    : null;
  return id ? { id, ...THEMES[id] } : null;
}

export const themeById = (id: ThemeId | null | undefined): Theme | null => (id && THEMES[id] ? { id, ...THEMES[id] } : null);

/** "Par unfolds into a paper snowflake." for a festive daily built around its motif, else null. */
export function revealLine(puzzle: { kind: string; theme?: ThemeId | null; motifSheet?: boolean }): string | null {
  const theme = puzzle.kind === 'daily' && puzzle.motifSheet ? themeById(puzzle.theme) : null;
  return theme?.reveal ? `Par unfolds into ${theme.reveal}.` : null;
}
