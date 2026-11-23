/**
 * The day's board: the best ten, fewest snips first, then the earlier sheet, then
 * time on the server's clock. Reached from the result card only, so it never shows
 * anything to a player who has not finished. Names are the players' own Reddit names.
 * It is also the way on to today's flakes and the Window: the result card has one door.
 */
import { useEffect, useState } from 'react';
import { fetchBoard } from '../lib/api.ts';
import { plural, sheetName, weekdayName } from '../../shared/days.ts';
import type { BoardReply, Puzzle } from '../../shared/types.ts';
import { Icon, SnipMarks } from './parts.tsx';
import { clock, ordinal } from './words.ts';

type Props = { puzzle: Puzzle; onBack: () => void; onFlakes?: () => void; onWindow?: () => void };

export function Board({ puzzle, onBack, onFlakes, onWindow }: Props) {
  const [board, setBoard] = useState<BoardReply | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetchBoard().then((b) => { if (live) setBoard(b); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const rows = board?.rows ?? [];
  const mineShown = board?.you ? rows.some((r) => r.name === board.you!.name) : true;

  return (
    <main className="screen" data-sheet={puzzle.colour} data-phase="board">
      <header className="bar">
        <button type="button" className="iconbtn" aria-label="Back to your result" onClick={onBack}><Icon name="close" /></button>
        <span className="tag tag--sheet">{sheetName(puzzle)} · {weekdayName(puzzle.weekday)}</span>
      </header>

      <section className="lede">
        <h1 className="t-display">Today’s board.</h1>
        <p className="t-body soft">Fewest snips, then the earlier sheet, then time.</p>
        {(onFlakes || onWindow) && (
          <div className="pair board__more">
            {onFlakes && <button type="button" className="btn btn--paper" onClick={onFlakes}><Icon name="gallery" /> Today’s flakes</button>}
            {onWindow && <button type="button" className="btn btn--paper" onClick={onWindow}><Icon name="window" /> The Window</button>}
          </div>
        )}
      </section>

      {failed && <p className="t-body soft board__empty">The board didn’t load. Go back and try again.</p>}
      {board && rows.length === 0 && <p className="t-body soft board__empty">Nobody has finished with a flake yet.</p>}

      {rows.length > 0 && (
        <ol className="board" aria-label="Today's best">
          {rows.map((r, i) => {
            const me = board?.you?.name === r.name;
            return (
              <li key={r.name + i} className={`card board__row ${me ? 'board__row--me' : 'card--board'}`} aria-current={me ? 'true' : undefined}>
                <span className="num board__rank">{i + 1}</span>
                <span className="board__who">
                  <span className="note board__name">{r.name}{me ? ' (you)' : ''}</span>
                  <span className="board__meta">{ordinal(r.sheet)} sheet · {clock(r.seconds)}{r.hinted ? ' · with a hint' : ''}</span>
                </span>
                <span className="board__score">
                  <SnipMarks count={r.snips} label={plural(r.snips, 'snip')} />
                  <span className="num board__n" aria-hidden="true">{r.snips}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {board?.you && !mineShown && (
        <p className="t-body soft board__you">You are {board.you.rank}{suffix(board.you.rank)} of {board.day.solved} today.</p>
      )}
      {board && board.day.played > 0 && (
        <p className="t-small soft board__foot">{plural(board.day.played, 'player')} finished today, {board.day.solved} with a flake.</p>
      )}

      <div className="actions">
        <button type="button" className="btn btn--paper btn--block" onClick={onBack}>Back to your result</button>
      </div>
    </main>
  );
}

function suffix(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
}
