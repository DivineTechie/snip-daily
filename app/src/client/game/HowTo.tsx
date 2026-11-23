/**
 * How to play: No. 1 solved in front of the player, one step at a time, on the real paper.
 *
 *   0 the sheet       lamps want holes, pins want paper
 *   1 fold            the sheet folds into eighths
 *   2 first snip      the two marks glow; tap them, or the arrow does it
 *   3 second snip     the piece between the cuts falls away
 *   4 unfold          every lamp through a hole, every pin on paper
 *   5 solved          the score tag; fewest snips wins
 *
 * Forward plays the move. Back goes straight to the earlier step's picture, no motion.
 * The sample is the guided sheet, whose answer is shown to everyone anyway.
 */
import { useEffect, useRef, useState } from 'react';
import { fetchStarter } from '../lib/api.ts';
import { Stage } from '../stage.ts';
import type { FoldId, Puzzle, Snip } from '../../shared/types.ts';
import { Icon } from './parts.tsx';

type Step = { title: string; body: string };

const STEPS: Step[] = [
  { title: 'Light the lamps. Keep the pins.', body: 'Each lamp needs a hole cut over it. Each pin needs paper left under it.' },
  { title: 'Fold the sheet.', body: 'One snip now cuts all eight layers. On the folded sheet, a grey dot marks each pin: keep paper there.' },
  { title: 'Tap two marks to snip.', body: 'A straight cut runs between them. Tap the two glowing marks.' },
  { title: 'Snip again.', body: 'When two cuts meet, the piece between them falls away.' },
  { title: 'Unfold to check.', body: 'Unfolding is free, any time. Every lamp now shines through a hole, and every pin has paper.' },
  { title: 'Solved in 2 snips.', body: 'Fewest snips wins, and the flake must stay in one piece. Cut wrong? Start over: you get three sheets a day.' },
];
const LAST = STEPS.length - 1;

type Props = {
  /** Close it: the sheet underneath is exactly as it was left. */
  onClose: () => void;
  /** What closing it takes the player back to, for the last step's button ("Back to No. 2"). */
  backLabel: string;
  /** Play the guided sheet for real. Absent where that would make no sense. */
  onTry?: () => void;
};

export function HowTo({ onClose, onTry, backLabel }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const stepRef = useRef(0);
  const movingRef = useRef(false);
  const goRef = useRef<(to: number) => void>(() => {});
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState(0);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let live = true;
    fetchStarter().then((r) => { if (live) setPuzzle(r.puzzle); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const fold: FoldId = puzzle?.fixedFold ?? 'eighth';
  const snips: Snip[] = puzzle?.hints ?? [];

  /** The picture of a step, drawn at once. */
  const still = (stage: Stage, k: number) => {
    stage.sync(fold, k >= 4 ? snips : k === 3 ? snips.slice(0, 1) : []);
    if (k >= 4) {
      stage.show('flake');
    } else stage.show(k === 0 ? 'sheet' : 'wedge');
  };
  /** On the two snip steps the glowing marks take a tap; nothing else does. */
  const arm = (stage: Stage, k: number) => {
    const s = k === 2 || k === 3 ? snips[k - 2] : undefined;
    stage.setInput(s ? 'taps' : 'none', s ? { allowed: [...s], pulse: [...s] } : {});
  };

  goRef.current = async (to: number) => {
    const stage = stageRef.current;
    if (!stage || movingRef.current || to < 0 || to > LAST) return;
    const from = stepRef.current;
    stepRef.current = to;
    setStep(to);
    if (to !== from + 1) { still(stage, to); arm(stage, to); return; }
    movingRef.current = true; setMoving(true);
    stage.setInput('none');
    if (to === 1) { still(stage, 0); await stage.foldUp(fold); }
    if (to === 3) await stage.cut(...(snips[0] as [string, string])).done;
    if (to === 4) {
      await stage.cut(...(snips[1] as [string, string])).done;
      await stage.unfold({ text: '2 snips', note: 'PAR', underPar: false });
    }
    movingRef.current = false; setMoving(false);
    if (stepRef.current === to) arm(stage, to);
  };

  // the stage, once the sample has arrived
  useEffect(() => {
    const host = hostRef.current;
    if (!puzzle || !host) return;
    const stage = new Stage({
      host, puzzle,
      onSnip: () => { const k = stepRef.current; if (k === 2 || k === 3) goRef.current(k + 1); },
    });
    stageRef.current = stage;
    still(stage, 0);
    arm(stage, 0);
    const ro = new ResizeObserver(() => stage.build());
    ro.observe(host);
    return () => { ro.disconnect(); stage.destroy(); stageRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzle]);

  // arrows and Escape from the keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') goRef.current(stepRef.current + 1);
      else if (e.key === 'ArrowLeft') goRef.current(stepRef.current - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const s = STEPS[step]!;
  return (
    <div className="howto" role="dialog" aria-modal="true" aria-label="How to play" data-step={step}>
      <header className="howto__head">
        <p className="t-caps">How to play <span className="soft">· {step + 1} of {STEPS.length}</span></p>
        <button type="button" className="btn btn--quiet howto__skip" onClick={onClose} aria-label={step < LAST ? 'Skip how to play' : 'Close how to play'}>
          {step < LAST ? 'Skip' : 'Close'} <Icon name="close" />
        </button>
      </header>
      <div className="howto__stage">
        <div className="stage__host" ref={hostRef} />
        {failed && <p className="t-body soft howto__fail">The sample sheet didn’t arrive. Close this and try again.</p>}
      </div>
      <div className="howto__words" aria-live="polite">
        <h2 className="t-title">{s.title}</h2>
        <p className="t-body soft">{s.body}</p>
        {step === LAST && onTry && (
          <button type="button" className="howto__try" onClick={onTry}>Or play the guided sheet yourself</button>
        )}
        {step === 0 && (
          <ul className="howto__legend">
            <li><Icon name="lamp-lit" /> lamp: cut a hole</li>
            <li><Icon name="pin-holding" /> pin: keep paper</li>
          </ul>
        )}
      </div>
      <nav className="howto__nav" aria-label="Steps">
        <button type="button" className="btn btn--quiet howto__arrow" disabled={step === 0 || moving} onClick={() => goRef.current(step - 1)} aria-label="Back a step">
          <Icon name="back" />
        </button>
        <span className="howto__dots" aria-hidden="true">
          {STEPS.map((_, i) => <span key={i} className={i === step ? 'is-on' : i < step ? 'is-done' : ''} />)}
        </span>
        {step < LAST ? (
          <button type="button" className="btn howto__next" disabled={moving || !puzzle} onClick={() => goRef.current(step + 1)}>
            {step === 2 || step === 3 ? 'Snip it' : 'Next'} <Icon name="next" />
          </button>
        ) : (
          <button type="button" className="btn howto__next" onClick={onClose}>{backLabel}</button>
        )}
      </nav>
    </div>
  );
}
