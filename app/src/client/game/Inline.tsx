/**
 * The game as it sits in the feed post (the "inline" view).
 *
 * Reddit gives the post a fixed box, 512px tall at most and 288 to 880px wide, and
 * the rules for it are strict: taps only, nothing that scrolls or traps a scroll,
 * sound only after a tap, a mute control. So this view never scrolls. Under 600px
 * the day's card shows until the first move and then steps aside so the paper has
 * the room; from 600px up the card keeps a column of its own.
 *
 * The state and every move come from App; this file is layout only.
 */
import { useCallback, useEffect, useState } from 'react';
import type React from 'react';
import wordmark from '../../../../assets/brand/wordmark.svg';
import { submitResult } from '../lib/api.ts';
import { MAX_SHEETS, best, currentSheet, flourishLeft, scoreOf, sheetsLeft, toRecord } from '../../shared/game.ts';
import type { Game, Look } from '../../shared/game.ts';
import { FOLD_LAYERS, FOLD_SPOKEN, dayAndMonth, plural, sheetName, weekdayName, weekdayShort } from '../../shared/days.ts';
import type { DayStats, FoldId, Help, HintReply, Puzzle, ResultReply } from '../../shared/types.ts';
import type { Phase } from './App.tsx';
import { FOLD_ICON, FlakeCanvas, HelpButton, Icon } from './parts.tsx';
import { Garland } from './Garland.tsx';
import { revealLine, themeById } from '../../shared/themes.ts';
import { checkVerdict, lockedVerdict, resultTitle } from './words.ts';

type Props = {
  postRef: React.RefObject<HTMLElement | null>;
  hostRef: React.RefObject<HTMLDivElement | null>;
  failed: boolean;
  puzzle: Puzzle | null;
  game: Game | null;
  phase: Phase;
  busy: boolean;
  note: string;
  /** Still showing the day's card, before the first move. */
  posed: boolean;
  /** The fold on the sheet can be cut here; otherwise it opens full size. */
  feedFold: boolean;
  wide: boolean;
  crowd: { day: DayStats; streak: number };
  known: ResultReply | null;
  hint: HintReply | null;
  hintOpen: boolean;
  hintBusy: boolean;
  hintFailed: boolean;
  muted: boolean;
  pulse: boolean;
  hintAt: number;
  nudge: boolean;
  /** This fold lands a lamp on a pin: what to say about it, or empty. */
  clashNote: string;
  /** Opened from a friend's link: their count for today's sheet. */
  challengeLine?: string;
  seen: Look | null;
  picking: boolean;
  help: Help;
  seenExtras: number[];
  /** One mark of a snip is down. */
  picked: boolean;
  /** A step back that costs nothing, when there is one. */
  backStep: { label: string; go: () => void } | null;
  /** Playing the guided sheet from this post: the way back to the post's own sheet. */
  home?: { label: string; go: () => void };
  /** The help card and How to play, made by the app; drawn over the post. */
  helpCard: React.ReactNode;
  howTo: React.ReactNode;
  /** On the guided sheet: a way out of the guide. */
  skip: { label: string; go: () => void } | null;
  /** The callout pointing at Help, and whether Help should ring. */
  coach: React.ReactNode;
  helpCall: boolean;
  /** The sheet has been cut and can be started over on a fresh one; armed means one more tap does it. */
  canRestart: boolean;
  armed: boolean;
  on: {
    letGo: () => void;
    restart: () => void;
    mute: () => void;
    expand: (e: React.MouseEvent) => void;
    openingSnip: () => void;
    unfold: () => void;
    keepCutting: () => void;
    freshSheet: () => void;
    pickFold: (fold: FoldId, e?: React.MouseEvent) => void;
    done: () => void;
    askHint: (want: 1 | 2) => void;
    toggleHint: () => void;
    closeHint: () => void;
  };
};

/** The day so far and the player's streak. Real counts only; nothing until someone has finished. */
function Crowd({ day, streak }: { day: DayStats; streak: number }) {
  return (
    <>
      {day.played >= 5 && <p className="post__stat"><span className="num">{Math.round((100 * day.atPar) / day.played)}%</span> <span className="post__stat-t">of {day.played} at par</span></p>}
      {day.played > 0 && day.played < 5 && <p className="post__stat"><span className="num">{day.played}</span> <span className="post__stat-t">finished</span></p>}
      {streak > 0 && <p className="post__you"><Icon name="streak" /><span><b className="num">{streak}</b> <span className="post__you-t">{streak === 1 ? 'day' : 'days'}</span></span></p>}
    </>
  );
}

export function InlinePost(p: Props) {
  const { puzzle, game, phase, busy, on } = p;

  if (p.failed) {
    return (
      <article className="post" ref={p.postRef}>
        <div className="post__in"><header className="card post__head"><h1 className="post__title num"><span className="post__no">Snip</span></h1><p className="post__desc">Today’s sheet didn’t arrive. Try again in a moment.</p></header></div>
      </article>
    );
  }
  if (!puzzle || !game || phase === 'loading') return <article className="post" ref={p.postRef} aria-busy="true" />;

  const cur = currentSheet(game);
  const left = sheetsLeft(game);
  const flourishing = cur.lockedAt !== null;
  const free = flourishLeft(cur);
  const ev = p.seen?.evaluation ?? null;
  const fixed = puzzle.fixedFold !== null;
  const starter = puzzle.kind === 'starter';
  const practice = puzzle.kind === 'extra';
  const theme = themeById(puzzle.theme);
  const level = puzzle.level ? puzzle.level[0]!.toUpperCase() + puzzle.level.slice(1) : '';
  const by = starter ? 'the guided sheet' : practice ? 'a practice sheet' : puzzle.maker === 'house' ? 'today’s puzzle' : `by u/${puzzle.maker}`;
  const posed = p.posed && (phase === 'pick' || phase === 'cut');

  // Hint, sound and full size. Never over the paper: a button there could swallow a tap meant for a mark.
  const tools = (
    <div className="post__tools">
      {p.backStep && (
        <button type="button" className="iconbtn" onClick={p.backStep.go} aria-label={p.backStep.label} title={p.backStep.label}><Icon name="back" /></button>
      )}
      <button type="button" className="iconbtn" onClick={on.mute} aria-pressed={!p.muted} aria-label={p.muted ? 'Sound is off. Turn it on' : 'Sound is on. Turn it off'}>
        <Icon name={p.muted ? 'sound-off' : 'sound-on'} />
      </button>
      <button type="button" className="iconbtn" onClick={on.expand} aria-label="Open full size"><Icon name="expand" /></button>
      {phase !== 'result' && <HelpButton onClick={on.toggleHint} hintOn={!!p.hint} call={p.helpCall} />}
    </div>
  );

  let ctl: React.ReactNode = null;
  let over: React.ReactNode = null;

  if (phase === 'pick') {
    ctl = (
      <>
        <div className="post__folds" role="group" aria-label="Pick a fold" style={{ ['--tiles' as string]: puzzle.folds.length }}>
          <p className="post__ask" aria-hidden="true">pick a<br />fold</p>
          {puzzle.folds.map((f) => (
            <button key={f} type="button" className="btn fold-tile" disabled={busy} onClick={(e) => on.pickFold(f, e)}
              aria-label={`Fold ${FOLD_SPOKEN[f]}. Each snip cuts ${FOLD_LAYERS[f]} layers.`}>
              <Icon name={FOLD_ICON[f]} /><span className="num">×{FOLD_LAYERS[f]}</span>
            </button>
          ))}
        </div>
        {posed && <div className="post__crowd-row"><Crowd {...p.crowd} /><span className="post__ctl-tools">{tools}</span></div>}
      </>
    );
  } else if (phase === 'cut' && posed) {
    // a fixed-fold day before the first move: the sheet arrives folded, two marks pulse, the button makes that snip.
    // With no walked-through cut there is nothing for that button to make: it opens the sheet instead, where the
    // lamps and pins are, since a folded sheet without ghost markers shows neither.
    const walked = puzzle.hints.length > 0;
    over = <p className="post__hint">{p.note || <>tap two marks.<br />that’s a snip.</>}</p>;
    ctl = (
      <div className="post__act">
        {walked
          ? <button type="button" className="btn post__fold" disabled={busy} onClick={on.openingSnip}>Snip</button>
          : <button type="button" className="btn post__fold" disabled={busy} onClick={on.unfold} aria-label="Unfold the sheet to see the lamps and pins"><Icon name="unfold" /> Unfold</button>}
        {p.skip ? <button type="button" className="btn btn--quiet post__skip" disabled={busy} onClick={p.skip.go} aria-label={p.skip.label}>Skip</button> : <Crowd {...p.crowd} />}
        <span className="post__ctl-tools">{tools}</span>
      </div>
    );
  } else if (phase === 'cut' && !p.feedFold) {
    // this fold's marks sit too close to tap here: the rest of the cutting is full size
    ctl = (
      <div className="post__act">
        <button type="button" className="btn post__fold" onClick={on.expand}>Keep cutting</button>
        <p className="post__said">{plural(cur.snips.length, 'snip')} so far</p>
      </div>
    );
  } else if (phase === 'cut') {
    over = <p className={`note hintline hintline--over ${p.clashNote && !p.note ? 'hintline--warn' : ''}`} aria-live="polite">{p.note || (busy ? '' : p.clashNote || (p.pulse && p.hintAt === 0 ? 'tap two marks. that’s a snip.' : p.nudge ? 'now a cut that meets it.' : ''))}</p>;
    ctl = (
      <div className="ctl-row">
        <p className="tally tally--sm" aria-label={flourishing ? `${plural(free, 'free snip')} left` : `${plural(cur.snips.length, 'snip')} so far`}>
          <Icon name="scissors" /><span className="num tally__n">{flourishing ? free : cur.snips.length}</span>
          <span className="t-caps tally__label">{flourishing ? 'free' : cur.snips.length === 1 ? 'snip' : 'snips'}</span>
        </p>
        {cur.fold && (
          <button type="button" className="mini" disabled={busy} onClick={on.unfold} aria-label="The sheet so far, unfolded. Tap to unfold">
            <span className="frame"><span className="pane">
              <FlakeCanvas puzzle={puzzle} fold={cur.fold} snips={p.picking ? [] : cur.snips} size={40} padding={2} label="" />
            </span></span>
          </button>
        )}
        {flourishing
          ? <button type="button" className="btn ctl-main" disabled={busy} onClick={on.done}><Icon name="check" /> Done</button>
          : <button type="button" className="btn ctl-main" disabled={busy} onClick={on.unfold}><Icon name="unfold" /> Unfold</button>}
        {p.picked
          ? <button type="button" className="btn btn--quiet" onClick={on.letGo} aria-label="Let go of that mark">Let go</button>
          : p.skip && cur.lockedAt === null && cur.snips.length === 0
            ? <button type="button" className="btn btn--quiet" disabled={busy} onClick={p.skip.go} aria-label={p.skip.label}>Skip</button>
          : !flourishing && !fixed && cur.snips.length === 0
            ? <button type="button" className="btn btn--quiet" disabled={busy} onClick={on.freshSheet}>Refold</button>
          : !flourishing && (
            // always in sight while cutting; it works once there is a cut and a sheet to start on
            <button type="button" className={`btn btn--quiet ctl-restart ${p.armed ? 'btn--armed' : ''}`} disabled={busy || !p.canRestart} onClick={on.restart}
              aria-label={left <= 0 ? 'Start over: no sheets left today' : cur.snips.length === 0 ? 'Start over: nothing cut yet' : p.armed ? 'Tap again to start over on a fresh sheet' : `Start over on a fresh sheet. ${plural(left, 'sheet')} left`}>
              <Icon name="fresh-sheet" /><span className="ctl-restart__t">{left <= 0 ? 'None left' : p.armed ? 'Sure?' : 'Restart'}</span>
            </button>
          )}
      </div>
    );
  } else if (phase === 'check' && ev) {
    const v = checkVerdict(ev, cur.snips.length, cur.apart, left);
    const lost = cur.apart || ev.pins.length - ev.holdingCount > 0;
    const fresh = <button type="button" className={`btn ${lost && left > 0 ? '' : 'btn--quiet'}`} disabled={busy || left <= 0} onClick={on.freshSheet}
      aria-label={left > 0 ? `Start over on a fresh sheet. ${plural(left, 'sheet')} left` : 'Start over: no sheets left today'}>
      <Icon name="fresh-sheet" /> {left > 0 ? <>Restart <span className="btn__sub">· {left}</span></> : 'None left'}</button>;
    const keep = <button type="button" className={`btn ${lost ? 'btn--quiet' : ''}`} disabled={busy} onClick={on.keepCutting}
      aria-label={lost ? 'Keep cutting. A dropped pin stays dropped, so this sheet can’t score now.' : undefined}><Icon name="scissors" /> Keep cutting</button>;
    // on a sheet that can't be solved any more and no sheet to start again on, the result is the way on
    const end = <button type="button" className={`btn ${lost ? '' : 'btn--quiet'}`} disabled={busy} onClick={on.done}>See how today went</button>;
    ctl = (
      <>
        <h2 className="ctl-title">{v.title}</h2>
        <div className="ctl-row ctl-row--even">
          {cur.apart ? (left > 0 ? fresh : <>{end}{fresh}</>) : lost ? (left > 0 ? <>{fresh}{keep}</> : <>{end}{fresh}</>) : <>{keep}{left > 0 ? cur.snips.length > 0 && fresh : end}</>}
        </div>
      </>
    );
  } else if (phase === 'locked') {
    const v = lockedVerdict(scoreOf(cur) ?? 0, free);
    ctl = (
      <>
        <h2 className="ctl-title">{v.title}</h2>
        <div className="ctl-row ctl-row--even">
          <button type="button" className="btn" disabled={busy} onClick={on.done}><Icon name="check" /> Done</button>
          <button type="button" className="btn btn--quiet" disabled={busy || free <= 0 || !p.feedFold} onClick={on.keepCutting}>Flourish</button>
          <button type="button" className="btn btn--quiet" disabled={busy || left <= 0} onClick={on.freshSheet}>{left > 0 ? `Restart · ${left}` : 'None left'}</button>
        </div>
      </>
    );
  } else if (phase === 'result') {
    ctl = <InlineResult puzzle={puzzle} game={game} known={p.known} help={p.help} seen={p.seenExtras} onOpen={on.expand} back={p.home} />;
  }

  return (
    <article className={`post ${posed ? 'post--posed' : 'post--play'} ${fixed ? 'post--wedge' : 'post--sheet'}`} ref={p.postRef}
      data-sheet={puzzle.colour} data-phase={phase} aria-label={`SNIP ${sheetName(puzzle)}`}>
      <div className="post__in">
        {theme && posed && <Garland theme={theme} className="garland--card" />}
        <header className={`card post__head ${theme && posed ? 'post__head--festive' : ''}`}>
          <h1 className="post__title num">
            <span className="post__no">{sheetName(puzzle)}</span><span className="vh"> · </span>
            <span className="post__date">{starter ? 'New here? Start with this one.' : practice ? `${level} practice` : puzzle.sundaySnip ? `Sunday’s Snip · ${dayAndMonth(puzzle.date)}` : theme ? `${theme.name} · ${dayAndMonth(puzzle.date)}` : <><span className="post__long">{weekdayName(puzzle.weekday)}</span><span className="post__short" aria-hidden="true">{weekdayShort(puzzle.weekday)}</span> {dayAndMonth(puzzle.date)}</>}</span>
          </h1>
          <img className="post__mark" src={wordmark} alt="SNIP" />
          {!starter && <p className="post__credit">{by}</p>}
          <p className="post__desc">{p.challengeLine || 'Light the lamps. Keep the pins.'}</p>
        </header>

        <div className={`post__bar ${p.backStep ? 'post__bar--crowded' : ''}`}>
          <span className="tag tag--sheet post__tag"><span className="post__tag-name">{sheetName(puzzle)}{starter ? '' : <span className="post__long"> · {practice ? level : weekdayShort(puzzle.weekday)}</span>}{phase !== 'pick' && !posed ? ' · ' : ''}</span>{phase !== 'pick' && !posed ? `sheet ${game.sheets.length} of ${MAX_SHEETS}` : ''}</span>
          {tools}
        </div>

        <div className="post__stage">
          <div className="stage__host" ref={p.hostRef} />
          {over}
        </div>

        <div className="post__ctl">{ctl}</div>
      </div>
      {p.helpCard}
      {p.howTo}
      {p.coach}
    </article>
  );
}

/**
 * The day's end in the feed: the score the server found, in one line, and a way to the
 * full result (board, score comment, One more). The record is handed in from here, so
 * a player who never opens the full view is still counted.
 */
function InlineResult({ puzzle, game, known, help, seen, onOpen, back }: {
  puzzle: Puzzle; game: Game; known: ResultReply | null; help: Help; seen: number[]; onOpen: (e: React.MouseEvent) => void;
  back?: { label: string; go: () => void };
}) {
  const [reply, setReply] = useState<ResultReply | null>(known);
  const [failed, setFailed] = useState(false);
  const handIn = useCallback(() => {
    if (known) return;
    setFailed(false);
    submitResult(puzzle.id, toRecord(game), { help, seen }).then(setReply).catch(() => setFailed(true));
  }, [puzzle.id, game, known, help, seen]);
  useEffect(handIn, [handIn]);

  const mine = best(game);
  const line = reply
    ? reply.solved ? resultTitle(reply.snips ?? 0, reply.par, reply.sheet ?? 0) : 'No flake today.'
    : failed ? 'The count didn’t come back.' : 'counting your snips…';
  return (
    <div className="ctl-result">
      <p className="num ctl-result__n" aria-hidden="true">{reply ? (reply.solved ? reply.snips : '–') : mine ? mine.snips : '–'}</p>
      <div className="ctl-result__text">
        <h2 className="ctl-title">{line}</h2>
        {reply && reply.help > 0 && <p className="t-small soft">{reply.help === 2 ? 'One cut shown.' : 'With a hint.'}</p>}
        {reply && !reply.help && revealLine(puzzle) && <p className="t-small soft">{revealLine(puzzle)}</p>}
      </div>
      {failed
        ? <button type="button" className="btn" onClick={handIn}>Try again</button>
        : back ? <button type="button" className="btn" onClick={back.go}>{back.label}</button>
        : <button type="button" className="btn" onClick={onOpen}>{puzzle.kind === 'daily' ? 'See your result' : 'See more'}</button>}
    </div>
  );
}
