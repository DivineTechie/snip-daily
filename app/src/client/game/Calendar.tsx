/**
 * The calendar: the week behind and the week ahead.
 *   past    played or not; its own post to play it (counts for that day, not a streak)
 *   today   the sheet you came from
 *   soon    a sheet still folded: its paper, shape, level and any festive day, and when it opens.
 *           Never its lamps or pins, so nobody can work out tomorrow's sheet today.
 */
import { useEffect, useState } from 'react';
import { fetchCalendar } from '../lib/api.ts';
import { goTo } from '../lib/platform.ts';
import { dayAndMonth, plural, weekdayName, weekdayShort } from '../../shared/days.ts';
import { themeById } from '../../shared/themes.ts';
import type { CalendarDay, CalendarReply } from '../../shared/types.ts';
import { SHAPES } from './Garland.tsx';
import { Icon } from './parts.tsx';

const LEVEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' } as const;

/** "in 13 h 20 m", "in 2 days" */
function until(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m >= 48 * 60) return `in ${Math.floor(m / 1440)} days`;
  if (m >= 60) return `in ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`;
  return `in ${m} min`;
}

function Tile({ d, on, onPick }: { d: CalendarDay; on: boolean; onPick: () => void }) {
  const theme = themeById(d.theme);
  const status = d.state === 'soon' ? `opens ${weekdayShort(d.weekday)}`
    : d.state === 'today' ? 'today'
    : d.mine ? (d.mine.solved ? plural(d.mine.snips ?? 0, 'snip') : 'unsolved') : 'not played';
  return (
    <button type="button" className={`caltile caltile--${d.state} ${on ? 'is-on' : ''}`} onClick={onPick} data-sheet={d.colour}
      aria-pressed={on} aria-label={`No. ${d.no}, ${weekdayName(d.weekday)} ${dayAndMonth(d.date)}${theme ? `, ${theme.name}` : ''}: ${status}`}>
      <span className="caltile__day"><span className="t-caps">{weekdayShort(d.weekday)}</span> {Number(d.date.slice(8))}</span>
      {/* a day to come is a sheet still folded in half; an opened one lies flat */}
      <span className={`caltile__sheet caltile__sheet--${d.sheet}`} />
      {theme && (
        <svg className="caltile__motif" viewBox="-12 -12 24 24" aria-hidden="true"><path d={SHAPES[theme.motif]} style={{ fill: `var(--sheet-${theme.garland[0]})` }} /></svg>
      )}
      <span className="caltile__status">{status}</span>
    </button>
  );
}

export function Calendar({ onClose, hereDate }: { onClose: () => void; /** The day of the sheet open now, if it is a day's own sheet. */ hereDate: string | null }) {
  const [data, setData] = useState<CalendarReply | null>(null);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let live = true;
    fetchCalendar().then((r) => { if (live) { setData(r); setPick(r.today); } }).catch(() => { if (live) setFailed(true); });
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { live = false; window.clearInterval(t); window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const day = data?.days.find((d) => d.date === pick) ?? null;
  const theme = day ? themeById(day.theme) : null;
  return (
    <div className="howto calendar" role="dialog" aria-modal="true" aria-label="Snip calendar">
      <header className="howto__head">
        <p className="t-caps">The week behind and ahead</p>
        <button type="button" className="btn btn--quiet howto__skip" onClick={onClose} aria-label="Close the calendar">Close <Icon name="close" /></button>
      </header>
      {failed && <p className="t-body soft">The calendar didn’t arrive. Close this and try again.</p>}
      {data && (
        <div className="caltiles">
          {data.days.map((d) => <Tile key={d.date} d={d} on={d.date === pick} onPick={() => setPick(d.date)} />)}
        </div>
      )}
      {day && (
        <section className="card caldetail" data-sheet={day.colour} aria-live="polite">
          <h2 className="t-title">No. {day.no} · {theme ? `${theme.name} ·` : weekdayName(day.weekday)} {dayAndMonth(day.date)}</h2>
          <p className="t-small soft">{LEVEL[day.level]} · a {day.sheet} sheet{theme ? ` · ${theme.line}` : ''}</p>
          {day.state === 'soon' && day.opensAt !== null && (
            <p className="t-body">Still folded. It opens {until(day.opensAt - now)}, at {new Date(day.opensAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} your time{new Date(day.opensAt).toDateString() !== new Date(now).toDateString() ? ` on ${new Date(day.opensAt).toLocaleDateString([], { weekday: 'long' })}` : ''}. Nobody can see where its lamps and pins are until then.</p>
          )}
          {day.state === 'today' && (
            data?.today === hereDate
              ? <button type="button" className="btn btn--block" onClick={onClose}>Back to today’s sheet</button>
              : day.url ? <button type="button" className="btn btn--block" onClick={() => goTo(day.url!)}>Go to today’s sheet</button> : null
          )}
          {day.state === 'past' && (
            <>
              <p className="t-body">{day.mine ? (day.mine.solved ? `You solved it in ${plural(day.mine.snips ?? 0, 'snip')}. Par was ${day.mine.par}.` : 'You played it but didn’t finish a flake.') : 'You haven’t played this one. It still counts for its day, though not for a streak.'}</p>
              {day.url
                ? <button type="button" className={`btn btn--block ${day.mine ? 'btn--quiet' : ''}`} onClick={() => goTo(day.url!)}>{day.mine ? `See No. ${day.no}` : `Play No. ${day.no}`}</button>
                : <p className="t-small soft">Its post is in the subreddit’s feed.</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}
