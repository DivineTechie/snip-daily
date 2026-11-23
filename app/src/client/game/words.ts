/** Every sentence the game says, in one place. Plain words, no jargon, nothing a player has to be taught. */
import type { Evaluation } from '../../../../assets/materials/flake-geometry.js';
import { plural } from '../../shared/days.ts';
import type { Refusal } from '../../shared/game.ts';

const SMALL = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
export const word = (n: number): string => SMALL[n] ?? String(n);
export const ordinal = (n: number): string => ['first', 'second', 'third'][n] ?? `${n + 1}th`;

export type Verdict = { title: string; body: string };

export function checkVerdict(ev: Evaluation, snips: number, apart: boolean, sheetsLeft: number): Verdict {
  const lamps = ev.lamps.length, pins = ev.pins.length;
  const dropped = pins - ev.holdingCount;
  if (apart) {
    return {
      title: 'It fell to pieces.',
      body: sheetsLeft > 0 ? 'Confetti. It happens to everyone. Take a fresh sheet.' : 'Confetti. That was the last sheet for today.',
    };
  }
  if (snips === 0) return { title: 'Not a mark on it.', body: 'Fold it back up and make a snip.' };
  const through = ev.litCount === lamps ? 'Every lamp through.'
    : ev.litCount === 0 ? 'No lamps through yet.'
    : `${word(ev.litCount)} of ${word(lamps).toLowerCase()} ${lamps === 1 ? 'lamp' : 'lamps'} through.`;
  if (dropped > 0) {
    return {
      title: `${through} ${dropped === 1 ? 'One pin' : `${word(dropped)} pins`} let go.`,
      body: `Paper doesn’t grow back, so ${dropped === 1 ? 'that pin stays' : 'those pins stay'} dropped on this sheet.`,
    };
  }
  return { title: through, body: pins ? `${pins === 1 ? 'The pin is' : 'Every pin is'} still holding. Keep cutting.` : 'Keep cutting.' };
}

export function lockedVerdict(snips: number, flourishLeft: number): Verdict {
  return {
    title: 'Every lamp through. Every pin holding.',
    body: `That counts: ${plural(snips, 'snip')}.` + (flourishLeft > 0 ? ` ${word(flourishLeft)} free ${flourishLeft === 1 ? 'snip' : 'snips'} left to dress it up.` : ''),
  };
}

/** The line on the result card: "On par, second sheet." */
export function resultTitle(snips: number, par: number, sheet: number): string {
  const d = snips - par;
  const score = d === 0 ? 'On par' : d > 0 ? `${word(d)} over par` : `${word(-d)} under par`;
  return `${score}, ${ordinal(sheet)} sheet.`;
}

/** 62 -> "1:02", 3725 -> "1h 02m". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Why a snip was refused, as a pencil note. Empty when nothing needs saying. */
export function refusalNote(reason: Refusal): string {
  switch (reason) {
    case 'no-effect': return 'nothing to cut there';
    case 'breaks-goal': return 'that one would undo it';
    case 'flourish-used': return 'that was the last free snip';
    case 'sheet-over': return 'this sheet is done';
    default: return '';
  }
}
