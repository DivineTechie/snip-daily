/**
 * A paper callout pointing at the Help button. Two of them, never both at once:
 *   new     once per device, on the first sheet a player opens: where help lives
 *   stuck   when nothing has happened on a sheet for a while, or the sheet keeps
 *           coming up short: a hint is one tap away
 * It closes with its ×, with its own button, or by itself the moment the player makes a move.
 * It never covers the Help button, and it sits on the side of it that has room.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './parts.tsx';

export type CoachKind = 'new' | 'stuck';

type Props = {
  kind: CoachKind;
  /** On a sheet still being cut a hint can be offered; elsewhere only the help menu. */
  canHint: boolean;
  onHowTo: () => void;
  onHint: () => void;
  onClose: () => void;
  /** In the feed post: a short bubble beside Help, so nothing on the sheet is covered. */
  side?: boolean;
};

const SEEN = 'snip:coach:new';

/** Has this device been shown where help lives? */
export function coachSeen(): boolean {
  try { return localStorage.getItem(SEEN) === '1'; } catch { return true; }
}
export function markCoachSeen(): void {
  try { localStorage.setItem(SEEN, '1'); } catch { /* private mode: it may show again, which is harmless */ }
}

export function Coach({ kind, canHint, onHowTo, onHint, onClose, side = false }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; width?: number; arrow: number; place: 'below' | 'above' | 'left'; string?: number } | null>(null);

  // Sit by the Help button that is on screen, on whichever side covers no other button:
  // below it, then above it, then (in the feed's short bubble) to its left.
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const button = [...document.querySelectorAll<HTMLElement>('[data-help]')].find((b) => b.offsetParent !== null);
      if (!el || !button) return;
      // point at the label the player sees, not the larger tap area around it
      const r = (button.querySelector<HTMLElement>('.helpbtn__face') ?? button).getBoundingClientRect();
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      // What the bubble must not cover: buttons, and the day's card (its number, date and one-line rule).
      // In the feed the marks on the paper are buttons too, and the post is too short to step over all of
      // them; there the bubble may lie on the paper's edge rather than climb onto the day's rule.
      const others = [...document.querySelectorAll<HTMLElement>('button, a, [role="button"], .post__no, .post__date, .post__desc')]
        .filter((b) => b.offsetParent !== null && b !== button && !button.contains(b) && !el.contains(b) && !(side && b.classList.contains('tick')))
        .map((b) => b.getBoundingClientRect());
      const covers = (x: number, y: number, w: number, h: number) => others.some((o) => !(o.right <= x || o.left >= x + w || o.bottom <= y || o.top >= y + h));
      const heightAt = (w: number) => { el.style.width = `${w}px`; return el.offsetHeight; };
      const cx = r.left + r.width / 2;
      type Spot = { left: number; top: number; width: number; arrow: number; place: 'below' | 'above' | 'left'; h: number };
      const spots: Spot[] = [];
      const w = Math.min(300, vw - 16);
      const h = heightAt(w);
      const left = Math.max(8, Math.min(vw - w - 8, cx - w + 34));
      const arrow = Math.max(18, Math.min(w - 18, cx - left));
      // next to Help first; if that covers a button, slide further away and hang from Help on a string
      for (let gap = 12; r.bottom + gap + h <= vh - 6; gap += 8) {
        if (!covers(left, r.bottom + gap, w, h) || gap === 12) spots.push({ left, top: r.bottom + gap, width: w, arrow, place: 'below', h });
        if (!covers(left, r.bottom + gap, w, h)) break;
      }
      for (let gap = 12; r.top - gap - h >= 6; gap += 8) {
        if (!covers(left, r.top - gap - h, w, h) || gap === 12) spots.push({ left, top: r.top - gap - h, width: w, arrow, place: 'above', h });
        if (!covers(left, r.top - gap - h, w, h)) break;
      }
      if (side && r.left >= 150) {
        const sw = Math.min(300, r.left - 20), sh = heightAt(sw);
        const top = Math.max(6, Math.min(vh - sh - 6, r.top + r.height / 2 - sh / 2));
        spots.push({ left: r.left - 12 - sw, top, width: sw, arrow: r.top + r.height / 2 - top, place: 'left', h: sh });
      }
      const best = spots.find((q) => !covers(q.left, q.top, q.width, q.h)) ?? spots[0] ?? null;
      el.style.width = '';
      if (best) {
        // how far the bubble hangs from Help: past the arrow's own reach, a string spans the gap
        const string = best.place === 'below' ? best.top - r.bottom - 10 : best.place === 'above' ? r.top - (best.top + best.h) - 10 : 0;
        setAt({ left: best.left, top: best.top, width: best.width, arrow: best.arrow, place: best.place, string: Math.max(0, string) });
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(document.documentElement);
    window.addEventListener('resize', place);
    return () => { ro.disconnect(); window.removeEventListener('resize', place); };
  }, [kind, side]);

  const hintFirst = kind === 'stuck' && canHint;
  const go = hintFirst ? onHint : onHowTo;
  const text = kind === 'new'
    ? { title: 'New to Snip?', body: 'Help is here any time: how to play, step by step, and a hint if you get stuck.', short: 'New here? Tap for how to play.' }
    : canHint
      ? { title: 'Stuck?', body: 'A hint says how few snips it takes. How to play walks through a whole sheet.', short: 'Stuck? Tap for a hint.' }
      : { title: 'Not there yet?', body: 'Keep cutting, or start over on a fresh sheet. Help has how to play, step by step.', short: 'Not there yet? Help is here.' };
  const style = at
    ? { left: at.left, top: at.top, ...(at.width ? { width: at.width } : {}), ['--arrow' as string]: `${at.arrow}px`, ['--string' as string]: `${at.string ?? 0}px` }
    : { visibility: 'hidden' as const };

  if (side) {
    return (
      <div ref={ref} className={`coach coach--side coach--${at?.place ?? 'left'}`} style={style}>
        <span className="coach__arrow" aria-hidden="true" /><span className="coach__string" aria-hidden="true" />
        <div className="card coach__card">
          <button type="button" className="coach__go" onClick={go}>{text.short}</button>
          <button type="button" className="iconbtn coach__close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
      </div>
    );
  }
  return (
    <div ref={ref} className={`coach coach--${at?.place ?? 'below'}`} role="dialog" aria-label={text.title} style={style}>
      <span className="coach__arrow" aria-hidden="true" /><span className="coach__string" aria-hidden="true" />
      <div className="card coach__card">
        <button type="button" className="iconbtn coach__close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        <p className="t-title coach__title">{text.title}</p>
        <p className="t-small coach__body">{text.body}</p>
        <div className="coach__acts">
          <button type="button" className="btn coach__btn" onClick={go}>
            <Icon name={hintFirst ? 'info' : 'next'} /> {hintFirst ? 'Get a hint' : 'How to play'}
          </button>
        </div>
      </div>
    </div>
  );
}
