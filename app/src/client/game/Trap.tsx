/**
 * Leave your trap (assets/screens/_src/05-leave-your-trap.html).
 * The finished flake as up to three puzzles: the same cuts, lamps and pins placed three
 * ways. One tap chooses; there is no confirm step. What goes out is the player's cuts
 * and the server's lamps and pins, with the player's name on it. Nothing is typed.
 */
import { useEffect, useState } from 'react';
import wordmarkOnBoard from '../../../../assets/brand/wordmark-on-board.svg';
import { fetchTraps, leaveTrap } from '../lib/api.ts';
import { plural, sheetName, weekdayName } from '../../shared/days.ts';
import type { Puzzle, TrapsReply } from '../../shared/types.ts';
import { FlakeCanvas, Icon } from './parts.tsx';

type Props = { puzzle: Puzzle; onLeft: () => void; onBack: () => void };

const WHY: Record<string, string> = {
  'no-holes': 'This flake has no hole a lamp could shine through, so there is nothing to hide in it. Cut a hole tomorrow and it can go out.',
  'no-room': 'The holes in this flake are too small for a lamp, so it can’t be made into a puzzle.',
  'fell-apart': 'This flake fell apart, so it can’t be made into a puzzle.',
  'not-solved': 'Only a finished flake can go out as a puzzle.',
};

export function Trap({ puzzle, onLeft, onBack }: Props) {
  const [traps, setTraps] = useState<TrapsReply | null>(null);
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    fetchTraps(puzzle.id).then((t) => { if (live) setTraps(t); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [puzzle.id]);

  const choose = async (version: number) => {
    if (leaving !== null) return;
    setLeaving(version);
    try { await leaveTrap(puzzle.id, version); onLeft(); } catch { setLeaving(null); setFailed(true); }
  };

  return (
    <main className="screen" data-sheet={puzzle.colour} data-phase="trap">
      <header className="bar">
        <img className="bar__mark" src={wordmarkOnBoard} alt="SNIP" />
        <div className="bar__side"><span className="tag tag--sheet">{sheetName(puzzle)} · {weekdayName(puzzle.weekday)}</span></div>
      </header>

      <section className="lede">
        <h1 className="t-display">Leave your trap.</h1>
        <p className="t-body soft">Your flake goes out as a puzzle with your name on it. Same cuts, {traps && traps.versions.length === 1 ? 'one way' : 'three ways'} to hide them. Tap the one you’d hate to be handed.</p>
      </section>

      {!traps && !failed && <p className="note trap__wait" aria-live="polite">working out the puzzles in your flake…</p>}
      {failed && <p className="t-body soft trap__wait">That didn’t go through. Go back and try again.</p>}
      {traps && traps.versions.length === 0 && <p className="t-body soft trap__wait">{WHY[traps.reason ?? 'no-holes']}</p>}

      {traps && traps.fold && traps.versions.length > 0 && (
        <div className="traps">
          {traps.versions.map((v, i) => (
            <button key={v.version} type="button" className="card trap" disabled={leaving !== null} onClick={() => choose(v.version)}
              aria-label={`Version ${i + 1}: ${plural(v.lamps.length, 'lamp')}, ${plural(v.pins.length, 'pin')}, par ${v.par}${v.proven ? ', proven' : ' or fewer'}`}>
              <span className="pane">
                <FlakeCanvas puzzle={{ ...puzzle, lamps: v.lamps, pins: v.pins }} fold={traps.fold!} snips={traps.snips} size={128} padding={6} label="" />
              </span>
              <span>
                <span className="trap__par"><span className="num">Par {v.par}</span></span>
                <span className="trap__goals"><span><Icon name="lamp-lit" /> {plural(v.lamps.length, 'lamp')}</span><span><Icon name="pin-holding" /> {plural(v.pins.length, 'pin')}</span></span>
                {v.proven
                  ? <span className="tag tag--board"><Icon name="check" className="icon-16" /> Proven</span>
                  : <span className="tag tag--board">Your count, or fewer</span>}
              </span>
            </button>
          ))}
        </div>
      )}

      <p className="t-small soft foot">Par is the fewest snips that solve it, checked by trying every one. Your result will show how many it stumps. You can take it back at any time.</p>
      <div className="actions">
        <button type="button" className="btn btn--quiet btn--block" disabled={leaving !== null} onClick={onBack}>Not today</button>
      </div>
    </main>
  );
}
