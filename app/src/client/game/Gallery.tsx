/**
 * Today's flakes (assets/screens/_src/07-todays-flakes.html), and the Window (08-the-window.html).
 *
 * Today's flakes: every flake left today is an answer to today's sheet, so they stay folded
 * until you have cut it. After that each one is folded until you have tried it (its cuts are
 * the answer to its own puzzle), then it opens. Tap a folded one to try it. Real numbers only.
 *
 * The Window: one pane a day, the flake that stumped the most people; Sunday's Snip at the end
 * of each week. A day with no flake that qualified says so.
 */
import { useEffect, useState } from 'react';
import { fetchFlakes, fetchWindow, reportFlake } from '../lib/api.ts';
import { dayAndMonth, plural, weekdayName, weekdayOf, weekdayShort } from '../../shared/days.ts';
import type { GalleryFlake, GalleryReply, PaneArt, Puzzle, SheetColour, WindowReply } from '../../shared/types.ts';
import { FlakeCanvas, Icon } from './parts.tsx';

const pct = (tried: number, solved: number) => Math.round((100 * (tried - solved)) / Math.max(1, tried));
/** The least FlakeCanvas needs to draw a flake from its cuts. */
const sheetOf = (colour: SheetColour, f: { lamps?: Puzzle['lamps']; pins?: Puzzle['pins']; seed?: number }): Puzzle =>
  ({ colour, seed: f.seed ?? 7, lamps: f.lamps ?? [], pins: f.pins ?? [] }) as unknown as Puzzle;
const turn = (i: number) => ({ ['--turn' as string]: `${((i * 37) % 9) - 4}deg`, ['--tilt' as string]: `${((i * 53) % 5) - 2}deg` });

function Stats({ f }: { f: GalleryFlake }) {
  if (f.tried === 0) return <p className="spec__stats">nobody has tried it yet</p>;
  return <p className="spec__stats">stumped <b>{pct(f.tried, f.solved)}%</b> of <b>{f.tried}</b></p>;
}

export function Flakes({ onClose, onPlay, signedIn }: { onClose: () => void; onPlay: (id: string) => void; signedIn: boolean }) {
  const [data, setData] = useState<GalleryReply | null>(null);
  const [failed, setFailed] = useState(false);
  const [reported, setReported] = useState<string[]>([]);
  useEffect(() => { fetchFlakes().then(setData).catch(() => setFailed(true)); }, []);

  const tile = (f: GalleryFlake, i: number, size: number, label?: string) => {
    const open = !!f.snips;
    const playable = !!data?.open && !f.mine && !f.triedByMe;
    return (
      <>
        <button type="button" className="spec__flake" disabled={!playable} onClick={() => onPlay(f.id)}
          aria-label={open ? `u/${f.maker}'s flake` : playable ? `Try u/${f.maker}'s flake` : `u/${f.maker}'s flake, still folded`}>
          <FlakeCanvas puzzle={sheetOf(data!.colour, f)} fold={f.fold} snips={f.snips ?? []} folded={!open} size={size} padding={6} label="" />
        </button>
        <div className="spec__meta">
          {label && <p className="t-caps soft">{label}</p>}
          {f.mine ? <p className="tag tag--sheet spec__who">Yours</p> : <p className="tag tag--note spec__who">u/{f.maker}</p>}
          <Stats f={f} />
          {playable && <p className="spec__stats">tap to try it</p>}
        </div>
        {signedIn && !f.mine && (
          <button type="button" className="iconbtn spec__report" disabled={reported.includes(f.id)}
            onClick={() => { reportFlake(f.id).then(() => setReported((r) => [...r, f.id])).catch(() => {}); }}
            aria-label={reported.includes(f.id) ? 'Reported' : `Report u/${f.maker}'s flake`}><Icon name="report" /></button>
        )}
      </>
    );
  };

  const flakes = (data?.flakes ?? []).filter((f) => !reported.includes(f.id));
  const lead = flakes.find((f) => f.tried >= 3) ?? null;
  const rest = flakes.filter((f) => f !== lead);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Today's flakes">
      <main className="screen" data-sheet={data?.colour ?? 'oat'}>
        <header className="bar">
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Back"><Icon name="back" /></button>
          <div className="bar__side"><span className="tag tag--sheet">{data ? `No. ${data.no} · ${weekdayName(weekdayOf(data.date))}` : 'Today'}</span></div>
        </header>
        <section className="lede">
          <h1 className="t-display">Today’s flakes</h1>
          {failed && <p className="t-body soft">They didn’t arrive. Close this and try again.</p>}
          {data && (flakes.length === 0
            ? <p className="t-body soft">Nobody has left a flake yet today. Leave yours from your result, and it can be the first.</p>
            : data.open
              ? <p className="t-body soft">{plural(flakes.length, 'flake')} so far, every one cut from the same sheet. Each stays folded until you’ve tried it. Tap one to try it.</p>
              : <p className="t-body soft">{plural(flakes.length, 'flake')} so far. Each one gives today’s answer away.</p>)}
        </section>
        {data && !data.open && flakes.length > 0 && (
          <section className="card gate" style={{ display: 'block' }}>
            <h2 className="t-title">Still folded.</h2>
            <p className="t-body">These open once you’ve cut today’s sheet. It keeps your own answer yours.</p>
            <button type="button" className="btn" onClick={onClose}>Cut today’s</button>
          </section>
        )}
        {lead && (
          <div className="gal-lead spec" style={turn(0)}>
            {tile(lead, 0, 188, lead.solved < lead.tried ? 'Stumping the most' : 'Tried the most')}
          </div>
        )}
        {rest.length > 0 && <ul className="gal">{rest.map((f, i) => <li key={f.id} className="spec" style={turn(i + 1)}>{tile(f, i + 1, 148)}</li>)}</ul>}
      </main>
    </div>
  );
}

function Pane({ art, colour, size }: { art: PaneArt | null; colour: SheetColour; size: number }) {
  return art ? <FlakeCanvas puzzle={sheetOf(colour, {})} fold={art.fold} snips={art.snips} size={size} padding={4} label={`u/${art.maker}'s flake`} /> : null;
}

export function TheWindow({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<WindowReply | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { fetchWindow().then(setData).catch(() => setFailed(true)); }, []);
  const shortDay = (date: string, w: Parameters<typeof weekdayShort>[0]) => `${weekdayShort(w)} ${Number(date.slice(8))}`;
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="The Window">
      <main className="screen" data-sheet="sage">
        <header className="bar">
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Back"><Icon name="back" /></button>
          <div className="bar__side"><span className="tag tag--board">Kept for good</span></div>
        </header>
        <section className="lede">
          <h1 className="t-display">The Window</h1>
          <p className="t-body soft">One pane a day, kept for good. It goes to the flake that stumped the most of us. Sunday’s Snip is picked from the week’s panes.</p>
          {failed && <p className="t-body soft">The Window didn’t load. Close this and try again.</p>}
        </section>
        {data?.weeks.map((w, wi) => (
          <section key={w.from} className="week">
            <header className="week__head"><h2 className="t-title">{dayAndMonth(w.from)} to {dayAndMonth(w.to)}</h2><p className="t-caps soft">{wi === 0 ? 'This week' : ''}</p></header>
            <ol className="sash frame">
              {w.sunday.state === 'snip' && w.sunday.art ? (
                <li className="crown">
                  <div className="pane"><span className="tag tag--brass">Sunday’s Snip</span><Pane art={w.sunday.art} colour={w.sunday.colour} size={130} /></div>
                  <div className="card crown__label">
                    <p className="t-caps">Sunday {Number(w.sunday.date.slice(8))}</p>
                    <p className="note">u/{w.sunday.art.maker}</p>
                    <p className="t-small">{weekdayName(weekdayOf(w.sunday.art.from))}’s flake. It stumped {pct(w.sunday.art.tried, w.sunday.art.solved)}% of the {w.sunday.art.tried} who tried.</p>
                  </div>
                </li>
              ) : (
                <li className="crown crown--pending"><p><Icon name="snip-mark" /> {w.sunday.state === 'house' ? 'No flake was tried enough this week, so Sunday was a house sheet.' : 'Sunday’s Snip is picked on Saturday, from these panes.'}</p></li>
              )}
              {w.days.map((d) => (
                <li key={d.date} className={`day ${d.state === 'today' ? 'day--today' : d.state === 'later' ? 'day--later' : ''}`}>
                  <div className={`pane ${d.state === 'today' ? 'pane--today' : ''}`} data-sheet={d.colour}>
                    <span className="day__date">{d.state === 'today' ? 'Today' : shortDay(d.date, d.weekday)}</span>
                    <Pane art={d.art} colour={d.colour} size={76} />
                  </div>
                  <span className="day__by">{d.art ? `u/${d.art.maker}${d.final ? '' : ' · so far'}` : d.state === 'today' ? 'could be yours' : d.state === 'past' ? 'no pane' : ' '}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </main>
    </div>
  );
}
