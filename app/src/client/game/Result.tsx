/**
 * The one result card (assets/screens/_src/06-result-card.html).
 *
 * The numbers on it come from the server: the client hands in the snips it made,
 * the server plays them again and answers with the score, par and a par solution.
 * Only real numbers appear. Crowd figures, streak and yesterday's line are added
 * when the server that counts them exists (milestone 3); until then they are
 * absent, not invented.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import type { JSX } from 'react';
import wordmark from '../../../../assets/brand/wordmark.svg';
import { audio, createMotion } from '../kit.ts';
import { postScoreComment, reportFlake, submitResult, subscribeToSubreddit, takeBackTrap } from '../lib/api.ts';
import { closeGame, goTo, mayActAsPlayer, sharePost } from '../lib/platform.ts';
import { MAX_SHEETS, best, toRecord } from '../../shared/game.ts';
import type { Game } from '../../shared/game.ts';
import { FOLD_NAME, dayAndMonth, plural, sheetName, weekdayShort } from '../../shared/days.ts';
import { scoreLine } from '../../shared/score-line.ts';
import type { Help, Level, Puzzle, ResultReply, TrapStats } from '../../shared/types.ts';
import { Board } from './Board.tsx';
import { Trap } from './Trap.tsx';
import { Postcard } from './Postcard.tsx';
import { BadgeRow } from './Badge.tsx';
import type { Challenge } from '../lib/platform.ts';
import { fetchCalendar } from '../lib/api.ts';
import { revealLine, themeById } from '../../shared/themes.ts';
import type { CalendarDay } from '../../shared/types.ts';
import { FOLD_ICON, FlakeCanvas, Icon, STACK_ICON, SnipMarks } from './parts.tsx';
import { resultTitle } from './words.ts';

/** How a flake a player left has done: "Your flake: 38 tried · 12 matched your 3 · 2 beat you". */
function trapLine(whose: string, t: TrapStats): string {
  if (t.tried === 0) return `${whose}: nobody has tried it yet.`;
  return `${whose}: ${t.tried} tried · ${t.matched} matched your ${t.makerSnips} · ${t.beat} beat you`;
}

/** After trying someone else's flake: how it has done, this try included. */
function flakeLine(r: ResultReply): string {
  const t = r.trap;
  if (!t) return 'A flake another player left as a puzzle.';
  const verdict = !r.solved ? 'It stumped you.' : (r.snips ?? 0) < t.makerSnips ? `You beat its maker’s ${t.makerSnips}.` : (r.snips ?? 0) === t.makerSnips ? `You matched its maker’s ${t.makerSnips}.` : `Its maker needed ${t.makerSnips}.`;
  return `${verdict} ${t.tried === 1 ? 'You are the first to try it.' : `${t.tried} have tried it, ${t.solved} solved it.`}`;
}

/** The day so far, in real numbers only. Counts come from results the server replayed. */
function crowdLine(r: ResultReply): JSX.Element | string {
  const { played, atPar } = r.day;
  const mine = r.me !== null && r.solved && (r.snips ?? Infinity) <= r.par;
  if (played === 0) return r.solved ? 'A new sheet arrives tomorrow.' : 'The lamps stayed covered this time. A new sheet arrives tomorrow.';
  if (played === 1 && r.me) return r.solved ? 'You are the first to finish today.' : 'You are the first to try today. A new sheet arrives tomorrow.';
  // a percentage of a handful is noise: under five finishers, plain counts
  if (played < 5) return <><span className="num">{played}</span> {played === 1 ? 'has' : 'have'} finished today, {atPar === 0 ? 'none' : atPar} at par.{mine ? ' You’re one of them.' : ''}</>;
  const pct = Math.round((100 * atPar) / played);
  return <><span className="num">{pct}%</span> of {played} reached par.{mine ? ' You’re one of them.' : ''}</>;
}

type Props = {
  puzzle: Puzzle; game: Game; known: ResultReply | null; muted: boolean; onMute: () => void;
  onOneMore: (level: Level | 'flake') => void;
  /** How the flake this player left today is doing, and the one from the day before. */
  trap: TrapStats | null;
  trapBefore: TrapStats | null;
  /** A flake was just reported or taken back: load everything again. */
  onChanged: () => void;
  /** Played from another post's How to play: the way back to that post's sheet. */
  back?: { label: string; go: () => void };
  /** Opens the calendar; the card shows tomorrow's sheet, still folded, as the way in. */
  onCalendar?: () => void;
  onFlakes?: () => void;
  onWindow?: () => void;
  myName?: string | null;
  /** Opened from a friend's link for this sheet: their count, and their flake if they left one. */
  challenge?: Challenge | null;
  onPlayFlake?: (id: string) => void;
  /** Help taken on this sheet as the client knows it; the server keeps its own count for a day's sheet. */
  help: Help;
  /** Extras already served this session, for players who are signed out. */
  seen: number[];
  /** On the starter: where today's own sheet is. */
  todayUrl: string | null;
  /** Called once the server confirms this sheet was solved. */
  onSolved: (p: Puzzle) => void;
};

const LEVEL_NAME: Record<Level, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

export function Result({ puzzle, game, known, muted, onMute, onOneMore, help, seen, todayUrl, onSolved, trap, trapBefore, onChanged, back, onCalendar, onFlakes, onWindow, myName, challenge, onPlayFlake }: Props) {
  const [card, setCard] = useState(false);
  const tomorrow = useTomorrow(puzzle.kind === 'daily' ? puzzle.date : null);
  const isFlake = puzzle.kind === 'flake';
  const starter = puzzle.kind === 'starter';
  /** The starter and the extras: checked, but kept and counted nowhere. */
  const extra = puzzle.kind !== 'daily';
  const mine = best(game);
  const paneRef = useRef<HTMLElement>(null);
  const replayRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0);
  const [reply, setReply] = useState<ResultReply | null>(known);
  const [failed, setFailed] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const [view, setView] = useState<'card' | 'board' | 'trap'>('card');
  /** The flake left today: its stats once left, or just the fact, straight after choosing. */
  const [left, setLeft] = useState<TrapStats | 'just' | null>(trap);
  const [reported, setReported] = useState(false);

  const onTakeBack = async () => { try { await takeBackTrap(puzzle.id); setLeft(null); onChanged(); } catch { /* still there; the button stays */ } };
  const onReport = async () => { try { await reportFlake(puzzle.id); setReported(true); } catch { /* not reported; the button stays */ } };
  /** The score comment: not asked, being posted, posted, or it did not go through. */
  const [comment, setComment] = useState<'idle' | 'posting' | 'posted' | 'failed'>(known?.me?.commented ? 'posted' : 'idle');

  // The player's own tap, on its own button, and Reddit's consent prompt before anything is posted.
  const onComment = async (e: React.MouseEvent) => {
    if (comment === 'posting' || comment === 'posted') return;
    setComment('posting');
    if (!(await mayActAsPlayer(e.nativeEvent))) { setComment('idle'); return; }
    try { await postScoreComment(puzzle.id); setComment('posted'); } catch { setComment('failed'); }
  };

  /** Subscribing: a separate, plain choice in the top bar. Nothing in the game waits on it. */
  const [sub, setSub] = useState<'idle' | 'busy' | 'done'>(known?.me?.subscribed ? 'done' : 'idle');
  const onSubscribe = async (e: React.MouseEvent) => {
    if (sub !== 'idle') return;
    setSub('busy');
    if (!(await mayActAsPlayer(e.nativeEvent))) { setSub('idle'); return; }
    try { await subscribeToSubreddit(); setSub('done'); } catch { setSub('idle'); }
  };

  // Share opens the postcard: a picture to keep, and a link that carries a challenge
  const onShare = () => { if (reply) setCard(true); };

  const handIn = useCallback(() => {
    if (known) return;
    setFailed(false);
    submitResult(puzzle.id, toRecord(game), { help, seen }).then((r) => { setReply(r); if (r.solved) onSolved(puzzle); if (r.me?.commented) setComment('posted'); if (r.me?.subscribed) setSub('done'); }).catch(() => setFailed(true));
  // handed in once per sheet: help, seen and the callback are read as they are at that moment
  }, [puzzle.id, game, known]);
  useEffect(handIn, [handIn]);

  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () => setSize(Math.max(120, Math.round(Math.min(el.clientWidth, el.clientHeight)) - 8));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => () => stopRef.current?.(), []);

  /** Play a par solution in the pane: the snips, then the unfold. About three seconds. */
  const playPar = async () => {
    const canvas = replayRef.current;
    if (!canvas || !reply || replaying || size < 40) return;
    const par = reply.parSolution;
    setReplaying(true);
    let live = true;
    const motion = createMotion(canvas, {
      width: size, height: size, cacheSize: par.snips.length + 2,
      scene: { fold: par.fold, snips: [], sheet: puzzle.colour, seed: puzzle.seed, lamps: puzzle.lamps, pins: puzzle.pins, ghosts: true },
    });
    const unbind = motion.bindAudio(audio);
    stopRef.current = () => { live = false; unbind(); motion.timeline.pause(); };
    motion.timeline.speed = 1.5;
    motion.still('folded', { lattice: false });
    await new Promise((r) => setTimeout(r, 350));
    for (const [a, b] of par.snips) {
      if (!live) return;
      motion.snipCut(a, b, undefined, { autoplay: false, lattice: false });
      await motion.timeline.play();
    }
    if (!live) return;
    motion.unfold(null, null, { autoplay: false });
    await motion.timeline.play();
    await new Promise((r) => setTimeout(r, 1400));
    if (!live) return;
    unbind();
    stopRef.current = null;
    setReplaying(false);
  };

  // Until the server has answered, the pane shows the flake as the player left it; the score waits.
  const flakeFold = reply?.fold ?? mine?.fold ?? puzzle.fixedFold ?? puzzle.folds[0]!;
  const flakeSnips = reply ? reply.flake : mine?.allSnips ?? [];
  const solved = reply?.solved ?? false;

  if (view === 'board') return <Board puzzle={puzzle} onBack={() => setView('card')} onFlakes={onFlakes} onWindow={onWindow} />;
  if (card && reply) return <Postcard puzzle={puzzle} reply={reply} flakeId={left && left !== 'just' ? left.id : null} onClose={() => setCard(false)} by={myName ?? null} />;
  if (view === 'trap') return <Trap puzzle={puzzle} onBack={() => setView('card')} onLeft={() => { setLeft('just'); setView('card'); }} />;

  return (
    <main className="screen" data-sheet={puzzle.colour} data-phase="result">
      <header className="bar">
        <button type="button" className="iconbtn" aria-label="Back to the post" onClick={(e) => closeGame(e.nativeEvent)}><Icon name="close" /></button>
        <div className="bar__side">
          {reply?.me && (
            <button type="button" className="btn btn--quiet" onClick={onSubscribe} disabled={sub !== 'idle'}>
              {sub === 'done' ? <><Icon name="check" /> Subscribed</> : 'Subscribe'}
            </button>
          )}
        <button type="button" className="iconbtn" onClick={onMute} aria-pressed={!muted}
          aria-label={muted ? 'Sound is off. Turn it on' : 'Sound is on. Turn it off'}>
          <Icon name={muted ? 'sound-off' : 'sound-on'} />
        </button>
        </div>
      </header>

      <article className="card result" aria-label={`Your result for ${sheetName(puzzle)}`} aria-busy={!reply && !failed}>
        <header className="result__head">
          <img src={wordmark} alt="SNIP" />
          <p className="t-caps">{starter ? 'Starter · the guided sheet' : isFlake ? `cut by u/${puzzle.maker}` : extra ? `${sheetName(puzzle)} · house sheet` : (themeById(puzzle.theme) ? `${sheetName(puzzle)} · ${themeById(puzzle.theme)!.name}` : `${sheetName(puzzle)} · ${weekdayShort(puzzle.weekday)} ${dayAndMonth(puzzle.date)}`)}</p>
        </header>

        <figure className="pane result__pane" ref={paneRef}>
          {size > 0 && (
            <FlakeCanvas
              puzzle={puzzle} fold={flakeFold} snips={flakeSnips} size={size} padding={10}
              label={flakeSnips.length ? 'Your finished flake.' : 'Today’s sheet, uncut.'}
              style={{ visibility: replaying ? 'hidden' : 'visible' }}
            />
          )}
          <canvas ref={replayRef} className="result__replay" aria-hidden="true" style={{ width: size, height: size, visibility: replaying ? 'visible' : 'hidden' }} />
        </figure>

        {reply ? (
          <>
            <button type="button" className="replay" onClick={playPar} disabled={replaying}>
              <Icon name="replay" /> Par replay <span className="replay__track" /><span className="replay__time">0:03</span>
            </button>

            <div className="score">
              <p className="num score__n" aria-label={solved ? plural(reply.snips ?? 0, 'snip') : 'Not solved'}>{solved ? reply.snips : '–'}</p>
              <div>
                <h1 className="t-title">{solved ? resultTitle(reply.snips ?? 0, reply.par, reply.sheet ?? 0) : 'No flake today.'}</h1>
                {revealLine(puzzle) && <p className="result__reveal">{revealLine(puzzle)}</p>}
                <div className="score__rows">
                  {solved && (
                    <p className="score__row"><span className="t-caps">You</span>
                      <SnipMarks count={reply.snips ?? 0} free={reply.flourish}
                        label={plural(reply.snips ?? 0, 'snip') + (reply.flourish ? `, plus ${reply.flourish} free` : '')} />
                      {reply.flourish > 0 && <span className="soft">+{reply.flourish} for show</span>}
                    </p>
                  )}
                  <p className="score__row"><span className="t-caps">Par</span>
                    <SnipMarks count={reply.par} label={reply.parProven ? `Par is ${plural(reply.par, 'snip')}` : `Par is ${reply.par} or fewer, the maker's own count`} />
                    {!reply.parProven && <span className="soft">or fewer</span>}
                  </p>
                </div>
              </div>
            </div>

            <ul className="facts">
              {solved && reply.fold && <li><Icon name={FOLD_ICON[reply.fold]} /> {FOLD_NAME[reply.fold]} fold</li>}
              <li><Icon name={STACK_ICON[Math.max(0, (solved ? (reply.sheet ?? 0) + 1 : reply.sheetsUsed) - 1)] ?? 'sheet-stack-1'} />
                {solved ? ` Sheet ${(reply.sheet ?? 0) + 1} of ${MAX_SHEETS}` : ` ${plural(reply.sheetsUsed, 'sheet')} used`}</li>
              {!extra && reply.me && reply.me.streak > 0 && <li><Icon name="streak" /> {plural(reply.me.streak, 'day')}</li>}
              {reply.help === 1 && <li>With a hint</li>}
              {reply.help === 2 && <li>One cut shown</li>}
              {puzzle.maker === 'house' && !starter && <li>{extra ? 'Practice sheet' : 'Today’s puzzle'}</li>}
            </ul>

            <p className="t-body crowd">{starter ? 'That was the starter, cut with a guiding hand. The real sheets are yours to work out.'
              : isFlake ? flakeLine(reply)
              : extra ? 'An extra sheet. It doesn’t count for today’s board or your streak.'
              : reply.help === 2 ? <>{crowdLine(reply)} A shown cut keeps this sheet off the board.</> : crowdLine(reply)}</p>
            {!extra && !reply.me && <p className="t-small soft result__note">Played signed out, so this one isn’t on the board.</p>}
            {!extra && left && <p className="t-body result__trap">{left === 'just' ? 'Your flake is out there as a puzzle, with your name on it.' : trapLine('Your flake', left)}</p>}
            {!extra && trapBefore && <p className="t-body result__trap">{trapLine('Yesterday’s flake', trapBefore)}</p>}
            {reply?.badges && <BadgeRow have={reply.badges} fresh={reply.badgesNew ?? []} />}
          </>
        ) : failed ? (
          <div className="result__wait">
            <h1 className="t-title">The count didn’t come back.</h1>
            <p className="t-body soft">Your snips are saved on this device. Try again when the connection is steady.</p>
            <button type="button" className="btn btn--block" onClick={handIn}>Try again</button>
          </div>
        ) : (
          <div className="result__wait" aria-live="polite">
            <p className="note">counting your snips…</p>
          </div>
        )}
      </article>

      <div className="actions">
        {back && <button type="button" className="btn btn--lg btn--block" onClick={back.go}><Icon name="back" /> {back.label}</button>}
        {!back && (starter || puzzle.kind === 'extra') && todayUrl && (
          <button type="button" className="btn btn--lg btn--block" onClick={() => goTo(todayUrl)}>{starter ? 'Now today’s sheet' : 'Today’s sheet'}</button>
        )}
        {reply?.more && (
          <button type="button" className="btn btn--lg btn--block" onClick={() => onOneMore('flake')}>
            <Icon name="one-more" /> <span className="nowrap">One more</span> <span className="note">cut by u/{reply.more.by}</span>
          </button>
        )}
        {reply && (reply.extras.easy + reply.extras.medium + reply.extras.hard > 0) && (
          <div className="more" role="group" aria-label="One more: a practice sheet">
            <p className="more__ask" aria-hidden="true">one<br />more</p>
            {(['easy', 'medium', 'hard'] as Level[]).map((level) => (
              <button key={level} type="button" className={((starter || puzzle.kind === 'extra') && todayUrl) || reply.more ? 'btn btn--paper' : 'btn'} disabled={reply.extras[level] === 0} onClick={() => onOneMore(level)}
                aria-label={`One more, ${LEVEL_NAME[level].toLowerCase()}: ${reply.extrasNew?.[level] ? 'a new sheet today, ' : ''}${reply.extrasTotal[level] - reply.extras[level]} of ${reply.extrasTotal[level]} solved`}>
                <span className="more__name">{LEVEL_NAME[level]}</span>
                {reply.extrasNew?.[level]
                  ? <span className="more__count more__new">new today</span>
                  : <span className="more__count">{reply.extrasTotal[level] - reply.extras[level]} of {reply.extrasTotal[level]}</span>}
              </button>
            ))}
          </div>
        )}
        {reply && !extra && reply.me && reply.solved && (
          left
            ? <button type="button" className="btn btn--quiet btn--block" onClick={onTakeBack}>Take my flake back</button>
            : <button type="button" className="btn btn--paper btn--block" onClick={() => setView('trap')}>Leave it as a puzzle for others</button>
        )}
        {reply && isFlake && reply.me && (
          <button type="button" className="btn btn--quiet btn--block" disabled={reported} onClick={onReport}>
            <Icon name="report" /> {reported ? 'Reported. It is hidden until a moderator looks.' : 'Report this flake'}
          </button>
        )}
        {reply && !extra && (
          <div className="pair">
            {/* its own button, its own tap: commenting never rides along with anything else */}
            {reply.me && (
              <button type="button" className="btn btn--paper" onClick={onComment} disabled={comment === 'posting' || comment === 'posted'}>
                <Icon name={comment === 'posted' ? 'check' : 'comment'} />
                {comment === 'posted' ? 'Score posted' : comment === 'posting' ? 'Posting…' : comment === 'failed' ? 'Try the comment again' : 'Comment my score'}
              </button>
            )}
            <button type="button" className="btn btn--paper" onClick={onShare}>Share</button>
          </div>
        )}
        {/* the community, one door: the board, and from there today's flakes and the Window */}
        {reply && (puzzle.kind === 'daily' || isFlake) && (
          <button type="button" className="btn btn--quiet btn--block" onClick={() => setView('board')}>
            <Icon name="gallery" /> Board, flakes and the Window
          </button>
        )}
        {challenge && reply && (
          <div className="card challenge-card">
            <p className="t-body">{challengeVerdict(challenge, reply)}</p>
            {challenge.f && onPlayFlake && <button type="button" className="btn btn--block" onClick={() => onPlayFlake(challenge.f!)}>Try {challenge.by ? `u/${challenge.by}’s` : 'their'} flake</button>}
          </div>
        )}
        {onCalendar && tomorrow && (
          <button type="button" className="btn btn--quiet btn--block result__soon" onClick={onCalendar}>
            <span className="result__soon-sheet" data-sheet={tomorrow.colour} data-shape={tomorrow.sheet} aria-hidden="true" />
            <span>Tomorrow: No. {tomorrow.no}{tomorrow.theme ? ` · ${themeById(tomorrow.theme)?.name}` : ''} · {LEVEL_NAME[tomorrow.level]} <span className="btn__sub">· opens {tomorrow.opensAt ? `at ${new Date(tomorrow.opensAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'tomorrow'}</span></span>
            <Icon name="calendar" />
          </button>
        )}
        {/* the post is the ✕ in the bar; on a practice sheet, with nothing else below, it is said here too */}
        {(!reply || (extra && !isFlake)) && <button type="button" className="btn btn--quiet btn--block" onClick={(e) => closeGame(e.nativeEvent)}>Back to the post</button>}
      </div>
    </main>
  );
}

/** Tomorrow's day on the calendar (still folded: its paper, shape and level only), for the result card. */
function useTomorrow(date: string | null): CalendarDay | null {
  const [day, setDay] = useState<CalendarDay | null>(null);
  useEffect(() => {
    if (!date) return;
    let live = true;
    fetchCalendar().then((c) => { if (live) setDay(c.days.find((d) => d.state === 'soon') ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [date]);
  return day;
}

/** How a player's result stands against the friend who sent the link. */
function challengeVerdict(c: Challenge, r: ResultReply): string {
  const who = c.by ? `u/${c.by}` : 'Your friend';
  if (!c.s) return r.solved ? `${who} couldn’t cut this one. You did, in ${r.snips}.` : `It beat ${who} too.`;
  if (!r.solved) return `${who} cut it in ${c.s}. This one got away from you.`;
  const mine = r.snips ?? 0;
  return mine < c.s ? `You beat ${who}: ${mine} to their ${c.s}.` : mine === c.s ? `You matched ${who}: ${mine} each.` : `${who} wins this one: ${c.s} to your ${mine}.`;
}
