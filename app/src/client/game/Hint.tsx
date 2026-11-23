/**
 * The hint card. Two steps, both the player's own choice:
 *   the hint     par, and a fold that cannot reach it. Nothing about where to cut.
 *   one cut      a single snip of a par solution, marked on the sheet. Once per sheet.
 * On a day's own sheet both show on the result, and a shown cut keeps it off the board.
 * On the starter and the extras nothing rides on it.
 */
import { useState } from 'react';
import { FOLD_NAME, plural } from '../../shared/days.ts';
import type { FoldId, HintReply, Puzzle } from '../../shared/types.ts';
import { Icon } from './parts.tsx';

type Props = {
  puzzle: Puzzle;
  hint: HintReply | null;
  busy: boolean;
  failed: boolean;
  /** The fold on the sheet right now, and whether it has been cut (for wording the reveal). */
  fold: FoldId | null;
  cut: boolean;
  onAsk: (want: 1 | 2) => void;
  onClose: () => void;
  /** The shown cut is on another fold and this sheet is cut: start over on that fold. Null when no sheet is left. */
  switchTo?: { label: string; go: () => void } | null;
};

type HelpProps = Props & {
  /** Hints are for a sheet still being cut; elsewhere the card only offers the rules. */
  canHint: boolean;
  onHowTo: () => void;
  /** Play the guided sheet, or go back from it: the label says which. */
  guided: { label: string; go: () => void } | null;
  /** Open on the hint rather than the menu (the stuck callout asks for that). */
  start?: 'menu' | 'hint';
};

/**
 * What the (i) button opens: how to play, the guided sheet, and the hint for this sheet.
 * A hint already taken opens straight to it.
 */
export function HelpCard(p: HelpProps) {
  const [view, setView] = useState<'menu' | 'hint'>((p.start === 'hint' || p.hint) && p.canHint ? 'hint' : 'menu');
  if (view === 'hint' && p.canHint) return <HintCard {...p} onBack={() => setView('menu')} />;
  return (
    <aside className="card hintcard" aria-label="Help">
      <button type="button" className="iconbtn hintcard__close" aria-label="Close" onClick={p.onClose}><Icon name="close" /></button>
      <h2 className="t-title">Need a hand?</h2>
      <button type="button" className="btn btn--block" onClick={p.onHowTo}><Icon name="next" /> How to play</button>
      {p.canHint && (
        <button type="button" className="btn btn--quiet btn--block" onClick={() => setView('hint')}>
          <Icon name="info" /> {p.hint ? 'Your hint for this sheet' : 'A hint for this sheet'}
        </button>
      )}
      {p.guided && <button type="button" className="btn btn--quiet btn--block" onClick={p.guided.go}>{p.guided.label}</button>}
    </aside>
  );
}

export function HintCard({ puzzle, hint, busy, failed, fold, cut, onAsk, onClose, onBack, switchTo }: Props & { onBack?: () => void }) {
  const counts = puzzle.kind === 'daily';
  return (
    <aside className="card hintcard" aria-label="Hint">
      {onBack && <button type="button" className="iconbtn hintcard__back" aria-label="Back" onClick={onBack}><Icon name="back" /></button>}
      <button type="button" className="iconbtn hintcard__close" aria-label="Close the hint" onClick={onClose}><Icon name="close" /></button>
      {!hint ? (
        <>
          <h2 className="t-title">Want a hint?</h2>
          <p className="t-body soft">It says how few snips it takes, not where to cut.{counts ? ' Your result will say you took one.' : ''}</p>
          <button type="button" className="btn btn--block" disabled={busy} onClick={() => onAsk(1)}>Show the hint</button>
        </>
      ) : (
        <>
          <h2 className="t-title">It can be done in {plural(hint.par, 'snip')}.</h2>
          <ul className="hintcard__lines t-body">
            {hint.badFold && <li>The {FOLD_NAME[hint.badFold]} fold can’t get there.</li>}
            {!puzzle.ghosts && <li>The pencil marks are back on the folded sheet.</li>}
            {hint.reveal && (
              <li>{fold === hint.reveal.fold
                ? 'One cut is marked on the sheet in brass.'
                : fold === null
                  ? `One cut is marked in brass. Pick the ${FOLD_NAME[hint.reveal.fold]} fold to see it.`
                  : `One cut is marked in brass, on the ${FOLD_NAME[hint.reveal.fold]} fold${!cut ? '. Change the fold to see it.' : switchTo ? '.' : ', but there’s no sheet left today to try it on.'}`}
              </li>
            )}
          </ul>
          {hint.reveal && fold !== null && fold !== hint.reveal.fold && cut && switchTo && (
            <button type="button" className="btn btn--block" disabled={busy} onClick={switchTo.go}><Icon name="fresh-sheet" /> {switchTo.label}</button>
          )}
          {!hint.reveal && (
            <>
              <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={() => onAsk(2)}>Show me one cut</button>
              <p className="t-small soft">Once only.{counts ? ' A shown cut keeps this sheet off the board.' : ''}</p>
            </>
          )}
        </>
      )}
      {failed && <p className="t-small soft">The hint didn’t arrive. Try again.</p>}
    </aside>
  );
}
