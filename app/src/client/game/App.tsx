/**
 * The game. One paper stage stays on screen from the fold to the result;
 * the chrome around it follows the phase. It runs in two places from the same code:
 * full size (the expanded view) and, with `inline`, in the feed post, where it is
 * compact, takes taps only so the feed still scrolls, and never scrolls itself.
 * A fold whose marks would be too close to tap in the feed opens full size instead.
 *
 *   pick    choose a fold (not on fixed-fold days)
 *   cut     the folded wedge: tap two marks to snip
 *   check   unfolded: what is lit, what is holding
 *   locked  goals met, score stamped: done, flourish, or try a fresh sheet
 *   result  the one result card
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { audio, geo } from '../kit.ts';
import { Stage, markSpacing } from '../stage.ts';
import { askHint, fetchExtra, fetchFlake, fetchMore, fetchStarter, fetchToday } from '../lib/api.ts';
import { goTo, onReturnToFeed, openGame, sharedChallenge } from '../lib/platform.ts';
import type { Challenge } from '../lib/platform.ts';
import { clearProgress, loadProgress, saveProgress } from '../lib/progress.ts';
import {
  MAX_SHEETS, best, chooseFold, currentSheet, finish, flourishLeft, freshSheet, look, newGame, scoreOf, sheetsLeft, trySnip,
} from '../../shared/game.ts';
import type { Game } from '../../shared/game.ts';
import { FOLD_LAYERS, FOLD_NAME, FOLD_SPOKEN, plural, sheetName } from '../../shared/days.ts';
import type { DayStats, FoldId, HintReply, Level, Puzzle, ResultReply, TrapStats } from '../../shared/types.ts';
import { InlinePost } from './Inline.tsx';
import { HelpCard } from './Hint.tsx';
import { HowTo } from './HowTo.tsx';
import { Coach, coachSeen, markCoachSeen } from './Coach.tsx';
import { Garland } from './Garland.tsx';
import { Calendar } from './Calendar.tsx';
import { Flakes, TheWindow } from './Gallery.tsx';
import { themeById } from '../../shared/themes.ts';
import type { CoachKind } from './Coach.tsx';
import { Bar, FOLD_ICON, FlakeCanvas, Icon, Marks, STACK_ICON } from './parts.tsx';
import { Result } from './Result.tsx';
import { checkVerdict, lockedVerdict, refusalNote } from './words.ts';

export type Phase = 'loading' | 'pick' | 'cut' | 'check' | 'locked' | 'result';

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function phaseOf(game: Game): Phase {
  if (game.done) return 'result';
  const cur = currentSheet(game);
  if (!cur.fold) return 'pick';
  if (cur.apart) return 'check';
  if (cur.lockedAt !== null && cur.snips.length === cur.lockedAt) return 'locked';
  return 'cut';
}

/** Marks closer together than this, in pixels, are not cut in the feed: that fold opens full size. */
const FEED_MARK_GAP = 34;
/** How long a sheet can sit untouched before the stuck callout points at Help. */
const STUCK_MS = 40_000;

export function App({ inline = false }: { inline?: boolean }) {
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  /** The result the server already holds for this player and day, if they have handed in before. */
  const [known, setKnown] = useState<ResultReply | null>(null);
  const [failed, setFailed] = useState(false);
  const [game, setGame] = useState<Game | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [busy, setBusy] = useState(true);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  /** Help on the sheet in play: nothing yet, the hint, or the hint and one shown cut. */
  const [hint, setHint] = useState<HintReply | null>(null);
  const [hintOpen, setHintOpen] = useState(false);
  const [hintBusy, setHintBusy] = useState(false);
  const [hintFailed, setHintFailed] = useState(false);
  /** How to play, step by step, over everything. */
  const [howTo, setHowTo] = useState(false);
  /** The calendar of past and coming sheets, over everything. */
  const [calOpen, setCalOpen] = useState(false);
  /** Today's flakes, or the Window, over everything. */
  const [shelf, setShelf] = useState<'flakes' | 'window' | null>(null);
  /** The server knows who is playing (a signed-in Reddit account). */
  const [signedIn, setSignedIn] = useState(false);
  const [myName, setMyName] = useState<string | null>(null);
  /** Opened from someone's shared link: their count (and flake) for a day. */
  const challenge = useMemo<Challenge | null>(() => sharedChallenge(), []);
  /** One mark of a snip is down, waiting for the second. */
  const [picked, setPicked] = useState(false);
  /** Playing the guided sheet from another post: the name of the sheet to go back to. */
  const [home, setHome] = useState<string | null>(null);
  /** The name of this post's own sheet, from the last load. */
  const homeName = useRef('');
  /** A callout at the Help button: where help lives (once per device), or a nudge when stuck. */
  const [coach, setCoach] = useState<CoachKind | null>(null);
  /** Which part of the help card opens first. */
  const [helpStart, setHelpStart] = useState<'menu' | 'hint'>('menu');
  /** When the player last did anything on the sheet, and a count that moves with every move. */
  const lastMove = useRef(Date.now());
  const [moveTick, setMoveTick] = useState(0);
  /** Unfolds this session that came up short, and the sheet the stuck callout last showed on. */
  const shortfalls = useRef(0);
  const stuckOn = useRef('');
  /** The guide was skipped on this sheet: any mark takes a tap. */
  const [unguided, setUnguided] = useState(false);
  /** On the starter: where today's own sheet is. */
  const [todayUrl, setTodayUrl] = useState<string | null>(null);
  /** Extras served this session, so a signed-out player is not handed the same one twice. */
  const seenExtras = useRef<number[]>([]);
  /** Other players' flakes tried this session, for the same reason. */
  const triedFlakes = useRef<string[]>([]);
  /** How the flakes this player left today and yesterday are doing. */
  const [traps, setTraps] = useState<{ trap: TrapStats | null; before: TrapStats | null }>({ trap: null, before: null });
  /** Too little board above and below the unfolded sheet to write on: words go under the stage instead. */
  const [tight, setTight] = useState(false);
  const [muted, setMuted] = useState(() => audio.getState().muted);
  /** Feed post: still showing the day's card, before the first move. After it, the paper takes the room. */
  const [posed, setPosed] = useState(true);
  /** Feed post: the size of the post, to work out which folds can be cut in it. */
  const [post, setPost] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  /** Feed post: the day so far and the player's streak, for the day's card. */
  const [crowd, setCrowd] = useState<{ day: DayStats; streak: number }>({ day: { played: 0, solved: 0, atPar: 0 }, streak: 0 });
  /** Bumped to load everything again (the feed post does this when the full-size view closes). */
  const [round, setRound] = useState(0);
  const postRef = useRef<HTMLElement>(null);
  /** Feed post: the full-size view was opened from here, so the next focus means it has closed. */
  const wentFull = useRef(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const gameRef = useRef<Game | null>(null);
  const busyRef = useRef(true);
  const noteTimer = useRef(0);
  const snipRef = useRef<(a: string, b: string) => void>(() => {});

  const commit = useCallback((next: Game) => {
    gameRef.current = next;
    setGame(next);
    if (puzzle) saveProgress(puzzle.id, next);
  }, [puzzle]);

  const hold = useCallback((on: boolean) => { busyRef.current = on; setBusy(on); }, []);

  const noteMove = useCallback(() => {
    lastMove.current = Date.now();
    setMoveTick((t) => t + 1);
    setCoach((c) => { if (c === 'new') markCoachSeen(); return null; });
  }, []);

  const say = useCallback((text: string, ms = 2200) => {
    window.clearTimeout(noteTimer.current);
    setNote(text);
    if (text) noteTimer.current = window.setTimeout(() => setNote(''), ms);
  }, []);

  // ── load today's puzzle and any game in progress ──
  useEffect(() => {
    let live = true;
    fetchToday().then((d) => {
      if (!live) return;
      // the harness's ?fresh starts the page's first load clean, not every reload after it
      if (round === 0 && new URLSearchParams(location.search).has('fresh')) clearProgress(d.puzzle.id);
      const saved = loadProgress(d.puzzle.id);
      const g = saved?.game ?? newGame(d.puzzle);
      gameRef.current = g;
      setPuzzle(d.puzzle);
      setGame(g);
      homeName.current = sheetName(d.puzzle);
      setUnguided(false);
      // already handed in (perhaps on another device): the day is over, show the result that stands
      const stands = d.me?.result ?? null;
      setKnown(stands);
      setTodayUrl(d.todayUrl);
      setSignedIn(!!d.me);
      setMyName(d.me?.name ?? null);
      setCrowd({ day: d.day, streak: d.me?.streak ?? 0 });
      setTraps({ trap: d.me?.trap ?? null, before: d.me?.trapBefore ?? null });
      setHint(null); setHintOpen(false);
      setPosed(!stands && !g.done && g.sheets.length === 1 && currentSheet(g).snips.length === 0);
      setPhase(stands ? 'result' : phaseOf(g));
      // help already taken on this sheet comes back with it (the same hint, the same one cut)
      const taken = d.me?.help ?? 0;
      if (!stands && taken > 0) askHint(d.puzzle.id, taken === 2 ? 2 : 1, null, []).then((h) => { if (live) setHint(h); }).catch(() => {});
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [round]);

  // ── the feed post: its size, and a fresh look whenever the full-size view closes ──
  useEffect(() => {
    if (!inline) return;
    // The post gets focus on any tap inside it, not only when the full-size view closes,
    // so it only starts over if it was the one that opened that view.
    const off = onReturnToFeed(() => {
      if (!wentFull.current) return;
      wentFull.current = false;
      setPhase('loading');
      setRound((r) => r + 1);
    });
    const el = postRef.current ?? document.documentElement;
    const measure = () => setPost({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const stopSound = audio.observeVisibility(document.documentElement);
    return () => { off(); ro.disconnect(); stopSound(); };
  }, [inline]);

  /** The stage the feed post has once play begins (the day's card steps aside under 600px). */
  const feedStage = post.w >= 600 ? { w: post.w - 32 - 268 - 20, h: post.h - 32 } : { w: post.w - 24, h: post.h - 24 - 40 - 8 - 92 - 8 };
  const fitsFeed = useCallback((fold: FoldId | null) => !!fold && markSpacing(fold, feedStage.w, feedStage.h) >= FEED_MARK_GAP, [feedStage.w, feedStage.h]);

  // ── Escape lets go of a mark that is down ──
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !howTo) stageRef.current?.letGo(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, howTo]);

  // ── the Help callouts ──
  const guidedNow = !!puzzle?.guided && !unguided;
  const sheetKey = puzzle && game ? `${puzzle.id}:${game.sheets.length}` : '';
  const showStuck = () => {
    if (!sheetKey || stuckOn.current === sheetKey || guidedNow) return;
    stuckOn.current = sheetKey;
    setCoach('stuck');
  };
  // where help lives: once per device, a moment after the first sheet is up
  useEffect(() => {
    if ((phase !== 'pick' && phase !== 'cut') || busy || howTo || hintOpen || guidedNow || coach || coachSeen()) return;
    const t = window.setTimeout(() => setCoach((c) => c ?? 'new'), 1500);
    return () => window.clearTimeout(t);
  }, [phase, busy, howTo, hintOpen, guidedNow, coach]);
  // nothing done on a sheet for 40 seconds: a nudge towards a hint, once per sheet
  useEffect(() => {
    if (!sheetKey || coach || howTo || hintOpen || busy || guidedNow || stuckOn.current === sheetKey) return;
    if (phase !== 'pick' && phase !== 'cut' && phase !== 'check') return;
    const t = window.setTimeout(showStuck, Math.max(0, STUCK_MS - (Date.now() - lastMove.current)));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetKey, phase, coach, howTo, hintOpen, busy, guidedNow, moveTick]);
  const openHelp = (start: 'menu' | 'hint') => {
    setCoach((c) => { if (c === 'new') markCoachSeen(); return null; });
    setHelpStart(start);
    setHintOpen(true);
  };
  const toggleHelp = () => {
    if (hintOpen) { setHintOpen(false); return; }
    openHelp('menu');
  };

  // ── sound: silent until the first tap, muted when the page is hidden ──
  useEffect(() => {
    const off = audio.unlockOn(document);
    const stop = audio.onChange(() => setMuted(audio.getState().muted));
    return () => { off(); stop(); };
  }, []);

  // ── the stage ──
  // full size, the result card replaces the stage; in the feed the finished flake stays on it
  const playing = phase !== 'loading' && (inline || phase !== 'result');
  useEffect(() => {
    const host = hostRef.current;
    if (!playing || !puzzle || !host || stageRef.current) return;
    const g = gameRef.current!;
    const cur = currentSheet(g);
    const stage = new Stage({
      host, puzzle,
      onSnip: (a, b) => snipRef.current(a, b),
      onPoint: (id) => { setPicked(!!id); say(id ? 'now a second mark' : ''); },
      onMiss: () => say('try the two brass marks.'),
    });
    stageRef.current = stage;
    stage.sync(cur.fold, cur.snips);
    const first: Phase = known ? 'result' : phaseOf(g);
    let live = true;
    (async () => {
      if (first === 'result') {
        const top = known ? (known.fold ? { fold: known.fold, allSnips: known.flake } : null) : best(g);
        if (top) { stage.sync(top.fold, top.allSnips); stage.show('flake'); } else stage.show('sheet');
      } else if ((!inline || (!puzzle.ghosts && !puzzle.hints.length)) && first === 'cut' && cur.snips.length === 0) {
        // a new sheet: let it arrive and fold, so the fold is seen before it is used. In the feed only
        // when the folded sheet carries no ghost markers: then the open sheet is the one look at the goals.
        await stage.sheetIn();
        if (!live) return;
        await stage.foldUp();
      } else {
        stage.show(first === 'pick' ? 'sheet' : first === 'cut' ? 'wedge' : 'flake');
      }
      if (live) hold(false);
    })();
    const ro = new ResizeObserver(() => { stage.build(); setTight(host.clientHeight - host.clientWidth < 124); });
    ro.observe(host);
    return () => { live = false; ro.disconnect(); stage.destroy(); stageRef.current = null; };
  }, [playing, puzzle, hold, say, inline, known]);

  // ── who may tap ──
  const cur = game ? currentSheet(game) : null;
  // Fixed-fold days teach by showing: the marks of the next hinted snip pulse until the first piece is free.
  const same = (a: readonly string[], b: readonly string[]) => (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
  const hintAt = puzzle && cur && cur.lockedAt === null && !cur.apart
    ? puzzle.hints.findIndex((h) => !cur.snips.some((s) => same(s, h)))
    : -1;
  // a cut the player asked to be shown comes first: it pulses until it is made, on the fold it belongs to
  const shown = hint?.reveal && cur && cur.fold === hint.reveal.fold && cur.lockedAt === null && !cur.apart
    && !cur.snips.some((s) => same(s, hint.reveal!.snip)) ? hint.reveal.snip : null;
  const pulse = shown ?? (hintAt >= 0 ? puzzle!.hints[hintAt]! : null);
  const pulseKey = pulse ? pulse.join() : '';
  /** Feed post: can the fold on the sheet be cut right here? */
  const feedFold = inline && fitsFeed(cur?.fold ?? null);
  const guided = !!puzzle?.guided && !unguided;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const marks = pulseKey ? pulseKey.split(',') : [];
    const live = phase === 'cut' && !busy;
    if (!inline) {
      // the starter sheet is walked through: only the pulsing marks take a tap
      stage.setInput(live ? 'touch' : 'none', { pulse: marks, allowed: guided && marks.length ? marks : null });
      return;
    }
    // In the feed: taps only. Before the first move just the suggested pair; after it, every mark,
    // but only on a fold whose marks are far enough apart to tap here.
    const opening = posed && marks.length > 0;
    const open = live && (opening || feedFold);
    stage.setInput(open ? 'taps' : 'none', { pulse: marks, allowed: (guided || opening) && marks.length ? marks : null });
  }, [phase, busy, pulseKey, guided, inline, posed, feedFold]);

  // ── moves ──
  snipRef.current = async (a, b) => {
    const stage = stageRef.current, g = gameRef.current;
    if (!stage || !g || !puzzle || busyRef.current) return;
    const holdingBefore = look(puzzle, currentSheet(g))?.evaluation.holdingCount ?? 0;
    const r = trySnip(puzzle, g, [a, b]);
    if (!r.ok) { say(refusalNote(r.reason)); return; }
    // say so the moment a cut takes the paper under a pin, not at the unfold
    const lostPins = holdingBefore - r.look.evaluation.holdingCount;
    if (r.outcome === 'cut' && lostPins > 0) say(`that cut took the paper under ${lostPins === 1 ? 'a pin' : `${lostPins} pins`}. ringed in red.`, 6000);
    else say('');
    commit(r.game);
    noteMove();
    hold(true);
    const { through, done } = stage.cut(a, b);
    if (r.outcome === 'cut' || r.outcome === 'flourish') {
      await through;
      if (inline && posed) {
        // the first move in the feed: let the scraps land, then the day's card steps aside for the paper
        await done;
        setPosed(false);
        hold(false);
        return;
      }
      hold(false);
      await done;
      stage.warm();
      return;
    }
    setPosed(false);
    // the sheet is finished one way or the other: let the scraps fall, then open it without being asked
    await through;
    await wait(700);
    if (r.outcome === 'locked') {
      const n = scoreOf(currentSheet(r.game)) ?? 0;
      await stage.unfold({ text: plural(n, 'snip'), note: 'LOCKED', underPar: false });
      setPhase('locked');
    } else {
      await stage.unfold();
      setPhase('check');
    }
    hold(false);
  };

  const onUnfold = async () => {
    const stage = stageRef.current;
    if (!stage || busyRef.current) return;
    hold(true);
    say('');
    noteMove();
    await stage.unfold();
    const locked = !!gameRef.current && currentSheet(gameRef.current).lockedAt !== null;
    setPhase(locked ? 'locked' : 'check');
    hold(false);
    // coming up short twice: say where the help is, once per sheet
    if (!locked && ++shortfalls.current >= 2) showStuck();
  };

  /**
   * Start over: the same puzzle on a fresh, uncut sheet. It spends one of the day's three
   * sheets (the best sheet still counts), so it asks for a second tap within three seconds.
   */
  const [armed, setArmed] = useState(false);
  const armTimer = useRef(0);
  const onStartOver = () => {
    const g = gameRef.current;
    if (!g || busyRef.current) return;
    if (!armed) {
      setArmed(true);
      say(`tap again for a fresh sheet. ${plural(sheetsLeft(g), 'sheet')} left.`);
      window.clearTimeout(armTimer.current);
      armTimer.current = window.setTimeout(() => setArmed(false), 3000);
      return;
    }
    window.clearTimeout(armTimer.current);
    setArmed(false);
    void onFreshSheet();
  };

  const onKeepCutting = async () => {
    const stage = stageRef.current;
    if (!stage || busyRef.current) return;
    noteMove();
    hold(true);
    setPhase('cut');
    await stage.foldUp();
    hold(false);
  };

  const onFreshSheet = async () => {
    const stage = stageRef.current, g = gameRef.current;
    if (!stage || !g || !puzzle || busyRef.current) return;
    const r = freshSheet(puzzle, g);
    if (!r.ok) return;
    hold(true);
    say('');
    commit(r.game);
    noteMove();
    const next = currentSheet(r.game);
    stage.sync(next.fold, []);
    if (!r.cost) {
      // an uncut sheet only lets go of its fold: straight back to the picker, nothing spent
      stage.show('sheet');
      setPhase('pick');
      hold(false);
      return;
    }
    setPosed(false);
    await stage.sheetIn();
    if (!next.fold) {
      setPhase('pick');
    } else {
      setPhase('cut');
      await stage.foldUp();
    }
    hold(false);
  };

  const onPickFold = async (fold: FoldId, e?: React.MouseEvent) => {
    const stage = stageRef.current, g = gameRef.current;
    if (!stage || !g || !puzzle || busyRef.current) return;
    const r = chooseFold(puzzle, g, fold);
    if (!r.ok) return;
    noteMove();
    if (inline && !fitsFeed(fold) && e) {
      // marks too close to tap in the feed: the same tap picks the fold and opens it full size
      commit(r.game);
      wentFull.current = true;
      openGame(e.nativeEvent, `Snip ${sheetName(puzzle)}`);
      return;
    }
    setPosed(false);
    hold(true);
    setPicking(true);
    commit(r.game);
    setPhase('cut');
    await frame(); await frame();   // the stage takes its play size before the sheet folds
    stage.build();
    stage.sync(fold, []);
    stage.show('sheet');
    await stage.foldUp(fold);
    setPicking(false);
    hold(false);
  };

  const onDone = () => {
    const g = gameRef.current;
    if (!g || busyRef.current) return;
    const r = finish(g);
    if (!r.ok) return;
    commit(r.game);
    setPhase('result');
  };

  // feed post: when the day is done the finished flake stays on the stage
  useEffect(() => {
    const stage = stageRef.current, g = gameRef.current;
    if (!inline || phase !== 'result' || !stage || !g) return;
    const top = known?.fold ? { fold: known.fold, allSnips: known.flake } : best(g);
    if (top) { stage.sync(top.fold, top.allSnips); stage.show('flake'); }
  }, [inline, phase, known]);

  // the hint puts the pencil marks back on a day that hides them
  useEffect(() => { if (hint) stageRef.current?.showGhosts(); }, [hint, phase]);

  const onAskHint = async (want: 1 | 2) => {
    const g = gameRef.current;
    if (!puzzle || !g || hintBusy) return;
    const sheet = currentSheet(g);
    setHintBusy(true); setHintFailed(false);
    try {
      const h = await askHint(puzzle.id, want, sheet.fold, sheet.snips);
      setHint(h);
      setHintBusy(false);
      if (!h.reveal) return;
      if (sheet.fold === h.reveal.fold) { setHintOpen(false); return; }   // marked on the sheet: the card steps aside
      if (sheet.snips.length === 0 && !puzzle.fixedFold) {
        // an uncut sheet changes fold for free: go to the fold the cut is on, where it glows
        setHintOpen(false);
        await onPickFold(h.reveal.fold);
        say(`one cut glows in brass, on the ${FOLD_NAME[h.reveal.fold].toLowerCase()} fold.`);
        return;
      }
      setHintOpen(true);   // a cut sheet: the card says where the cut is and offers a fresh sheet on that fold
    } catch { setHintFailed(true); setHintBusy(false); }
  };

  /** From the hint card: a fresh sheet folded the way the shown cut needs. */
  const onSwitchToReveal = async () => {
    const fold = hint?.reveal?.fold;
    if (!fold) return;
    setHintOpen(false);
    await onFreshSheet();
    await onPickFold(fold);
  };

  /** From today's flakes: play that one. */
  const onPlayFlake = async (id: string) => {
    const r = await fetchFlake(id).catch(() => null);
    if (!r?.puzzle) return;
    triedFlakes.current = [...triedFlakes.current, r.puzzle.id];
    setHint(null); setHintOpen(false);
    const g = newGame(r.puzzle);
    hold(true);
    gameRef.current = g;
    setKnown(null);
    setPuzzle(r.puzzle);
    setGame(g);
    setPhase(phaseOf(g));
  };

  /** "One more": swap in the next extra house sheet at a level and start it fresh. */
  const onOneMore = async (level: Level | 'flake') => {
    const r = level === 'flake' ? await fetchMore(triedFlakes.current).catch(() => null) : await fetchExtra(level, seenExtras.current).catch(() => null);
    if (!r?.puzzle) return;
    if (r.puzzle.kind === 'flake') triedFlakes.current = [...triedFlakes.current, r.puzzle.id];
    setHint(null); setHintOpen(false);
    const saved = loadProgress(r.puzzle.id);
    if (saved?.game.done) clearProgress(r.puzzle.id);
    const g = saved && !saved.game.done ? saved.game : newGame(r.puzzle);
    hold(true);
    gameRef.current = g;
    setKnown(null);
    setPuzzle(r.puzzle);
    setGame(g);
    setPhase(phaseOf(g));
  };

  const onMute = () => { audio.init(); audio.toggleMuted(); };

  /** Lift a first mark, so no snip is left half made. */
  const onLetGo = () => { stageRef.current?.letGo(); };

  /** Play the guided sheet here and now, from any post; from the starter itself, start it over. */
  const onTutorial = async () => {
    const r = await fetchStarter().catch(() => null);
    if (!r) return;
    setHowTo(false); setHintOpen(false); setHint(null);
    if (puzzle && puzzle.kind !== 'starter' && homeName.current && homeName.current !== 'Starter') setHome(homeName.current);
    clearProgress(r.puzzle.id);
    const g = newGame(r.puzzle);
    hold(true);
    gameRef.current = g;
    setKnown(null); setPosed(false); setPicked(false); setUnguided(false);
    setPuzzle(r.puzzle);
    setGame(g);
    setPhase(phaseOf(g));
  };
  /** Back from the guided sheet to this post's own sheet, as it was left. */
  const onHome = () => {
    setHome(null); setHint(null); setHintOpen(false); setHowTo(false); setKnown(null); setPicked(false);
    setPhase('loading');
    setRound((r) => r + 1);
  };
  const guidedAction = home
    ? { label: `Back to ${home}`, go: onHome }
    : { label: puzzle?.kind === 'starter' ? 'Start the guided sheet over' : 'Play the guided sheet', go: onTutorial };
  const homeAction = home ? { label: `Back to ${home}`, go: onHome } : undefined;
  /**
   * Skipping the guide: from another post's How to play, straight back to that post's sheet;
   * on the starter post, on to today's sheet; failing that, the guide lets go and any mark takes a tap.
   */
  const skipGuide = puzzle?.guided && !unguided && phase !== 'result'
    ? { label: home ? `Skip: back to ${home}` : todayUrl ? 'Skip: today’s sheet' : 'Skip the guide', go: home ? onHome : todayUrl ? () => goTo(todayUrl) : () => setUnguided(true) }
    : null;
  const onExpand = (e: React.MouseEvent) => { if (!puzzle) return; wentFull.current = true; openGame(e.nativeEvent, `Snip ${sheetName(puzzle)}`); };
  /** Feed post, before the first move on a fixed-fold day: the button makes the suggested snip. */
  const onOpeningSnip = () => { const h = puzzle?.hints[0]; if (h) snipRef.current(h[0], h[1]); };

  // ── what the sheet looks like right now ──
  const seen = useMemo(() => (puzzle && cur ? look(puzzle, cur) : null), [puzzle, cur]);
  // on a fixed-fold day, while there are only slits and nothing has fallen yet, one line says what a second cut is for
  const nudge = !!puzzle?.fixedFold && !!cur && cur.lockedAt === null && cur.snips.length > 0 && (seen?.wedge.offcuts.length ?? 0) === 0;
  // A fold that puts a lamp on a pin can never work: a hole for the one is a hole under the other. Said at once,
  // while changing the fold is still free, instead of being found out a sheet later.
  const clash = useMemo(() => {
    if (!puzzle || !cur?.fold || puzzle.fixedFold) return [] as number[];
    const c = geo.foldConflicts(cur.fold, puzzle.lamps, puzzle.pins);
    return c.legal ? [] : [...new Set(c.conflicts.map((x) => x.pin))];
  }, [puzzle, cur?.fold]);
  const clashNote = clash.length && cur?.fold && cur.lockedAt === null
    ? `this fold puts a lamp on a pin. ${cur.snips.length === 0 ? 'change the fold.' : 'start over on another fold.'}`
    : '';
  // pins whose paper is gone on this sheet, and pins a lamp lands on: ringed on the folded sheet, seen while cutting
  const droppedKey = JSON.stringify([
    ...(seen?.evaluation.pins.filter((q) => !q.holding).map((q) => [q.x, q.y]) ?? []),
    ...(puzzle ? clash.map((i) => puzzle.pins[i]!) : []),
  ]);
  useEffect(() => { stageRef.current?.flagPins(JSON.parse(droppedKey)); }, [droppedKey, phase]);

  // a step back that costs nothing: from a folded, uncut sheet to the folds; from the check to the folded sheet
  const backStep = !cur || !puzzle || busy ? null
    : phase === 'cut' && cur.snips.length === 0 && !puzzle.fixedFold && cur.lockedAt === null ? { label: 'Back to the folds', go: onFreshSheet }
    : phase === 'check' && !cur.apart && cur.lockedAt === null ? { label: 'Back to the folded sheet', go: onKeepCutting }
    : homeAction && phase !== 'result' ? homeAction
    : null;
  const helpCanHint = (phase === 'pick' || phase === 'cut') && !!cur && cur.lockedAt === null;
  // opened from a friend's link: their count for this very sheet, said once on the way in
  const challengeLine = challenge && puzzle && challenge.d === puzzle.date && puzzle.kind === 'daily' && challenge.by !== myName
    ? `${challenge.by ? `u/${challenge.by}` : 'Whoever sent you this'} ${challenge.s ? `cut it in ${plural(challenge.s, 'snip')}. Can you do it in fewer?` : 'couldn’t cut it. Can you?'}`
    : '';
  /** Start over: this sheet has been cut, the goals aren't met yet, and there is a sheet left to start on. */
  // Start over is always on screen while a sheet is being cut; it works once there is a cut to undo and a sheet to start on
  const canRestart = !!cur && !!game && !game.done && cur.snips.length > 0 && cur.lockedAt === null && sheetsLeft(game) > 0;
  const coachCard = coach && !howTo && !hintOpen && phase !== 'result' && phase !== 'loading' ? (
    <Coach kind={coach} canHint={helpCanHint} side={inline}
      onHowTo={() => { markCoachSeen(); setCoach(null); setHowTo(true); }}
      onHint={() => openHelp('hint')}
      onClose={() => { if (coach === 'new') markCoachSeen(); setCoach(null); }} />
  ) : null;
  const helpCard = hintOpen && phase !== 'result' && phase !== 'loading' && puzzle && cur ? (
    <HelpCard puzzle={puzzle} hint={hint} busy={hintBusy} failed={hintFailed} fold={cur.fold} cut={cur.snips.length > 0} start={helpStart}
      canHint={helpCanHint}
      switchTo={game && sheetsLeft(game) > 0 && hint?.reveal ? { label: `Start over on the ${FOLD_NAME[hint.reveal.fold]} fold`, go: onSwitchToReveal } : null}
      onAsk={onAskHint} onClose={() => setHintOpen(false)} onHowTo={() => { setHintOpen(false); setHowTo(true); }} guided={guidedAction} />
  ) : null;
  const calendarCard = calOpen && puzzle ? <Calendar onClose={() => setCalOpen(false)} hereDate={puzzle.kind === 'daily' ? puzzle.date : null} />
    : shelf === 'flakes' ? <Flakes onClose={() => setShelf(null)} onPlay={(id) => { setShelf(null); void onPlayFlake(id); }} signedIn={signedIn} />
    : shelf === 'window' ? <TheWindow onClose={() => setShelf(null)} />
    : null;
  const howToCard = howTo && puzzle ? (
    <HowTo onClose={() => setHowTo(false)} onTry={onTutorial}
      backLabel={puzzle.kind === 'daily' || puzzle.kind === 'extra' ? `Back to ${sheetName(puzzle)}` : 'Back to the sheet'} />
  ) : null;

  if (inline) {
    return (
      <InlinePost
        postRef={postRef} hostRef={hostRef} failed={failed} puzzle={puzzle} game={game} phase={phase} busy={busy} note={note}
        posed={posed} feedFold={feedFold} wide={post.w >= 600} crowd={crowd} known={known} hint={hint} hintOpen={hintOpen} hintBusy={hintBusy}
        hintFailed={hintFailed} muted={muted} pulse={pulse !== null} hintAt={hintAt} nudge={nudge} seen={seen} picking={picking} clashNote={clashNote}
        help={hint ? hint.level : 0} seenExtras={seenExtras.current} picked={picked} backStep={backStep} home={homeAction}
        helpCard={helpCard} howTo={<>{howToCard}{calendarCard}</>} challengeLine={challengeLine} skip={skipGuide} coach={coachCard} helpCall={coach !== null} canRestart={canRestart} armed={armed}
        on={{
          letGo: onLetGo, restart: onStartOver,
          mute: onMute, expand: onExpand, openingSnip: onOpeningSnip, unfold: onUnfold, keepCutting: onKeepCutting, freshSheet: onFreshSheet,
          pickFold: onPickFold, done: onDone, askHint: onAskHint, toggleHint: toggleHelp, closeHint: () => setHintOpen(false),
        }}
      />
    );
  }

  if (failed) {
    return (
      <main className="screen">
        <section className="lede">
          <h1 className="t-display">The sheet didn’t arrive.</h1>
          <p className="t-body soft">Today’s puzzle could not be loaded. Close this and open the post again.</p>
        </section>
      </main>
    );
  }
  if (!game || !puzzle || !cur) return <main className="screen" aria-busy="true" />;

  if (phase === 'result' && calOpen && calendarCard) return calendarCard;
  // today's flakes and the Window open over the result (from its board), so closing them lands back where they were opened
  if (phase === 'result') return (<>
    <Result key={puzzle.id} puzzle={puzzle} game={game} known={known} muted={muted} onMute={onMute} onOneMore={onOneMore}
      help={hint ? hint.level : 0} seen={seenExtras.current} todayUrl={todayUrl} trap={traps.trap} trapBefore={traps.before}
      onChanged={() => { /* the next load will show it; nothing to redraw here */ }} back={homeAction}
      myName={myName} challenge={challenge && challenge.d === puzzle.date && challenge.by !== myName ? challenge : null} onPlayFlake={(id) => void onPlayFlake(id)} onCalendar={() => setCalOpen(true)} onFlakes={() => setShelf('flakes')} onWindow={() => setShelf('window')}
      onSolved={(p) => { if (p.kind === 'extra' && !seenExtras.current.includes(p.no)) seenExtras.current = [...seenExtras.current, p.no]; }} />
    {shelf && calendarCard}
  </>);

  const left = sheetsLeft(game);
  const sheetNo = game.sheets.length;
  const flourishing = cur.lockedAt !== null;
  const free = flourishLeft(cur);
  const ev = seen?.evaluation ?? null;
  const dropped = ev ? ev.pins.length - ev.holdingCount : 0;
  const sheetMeta = (
    <p className="meta sheets"><Icon name={STACK_ICON[sheetNo - 1] ?? 'sheet-stack-1'} /> Sheet {sheetNo} of {MAX_SHEETS}</p>
  );
  const freshLabel = left > 0 ? <>Start over <span className="btn__sub">· {left} left</span></> : <>No sheets left today</>;

  let below = null;
  let overTop = null;
  let overBottom = null;
  const callouts = [];

  if (phase === 'pick') {
    below = (
      <>
        <ul className="legend">
          <li><Icon name="lamp-dim" /> {plural(puzzle.lamps.length, 'lamp')} want holes</li>
          <li><Icon name="pin-holding" /> {plural(puzzle.pins.length, 'pin')} want paper</li>
        </ul>
        <div className="folds">
          {puzzle.folds.map((f) => (
            <button key={f} type="button" className="card fold" disabled={busy} onClick={() => onPickFold(f)}
              aria-label={`Fold ${FOLD_SPOKEN[f]}, ${FOLD_LAYERS[f]} layers`}>
              <Icon name={FOLD_ICON[f]} />
              <span className="fold__count"><span className="num">{FOLD_LAYERS[f]}</span> layers</span>
              <span className="t-caps fold__name">{FOLD_NAME[f]}</span>
            </button>
          ))}
        </div>
      </>
    );
  } else if (phase === 'cut') {
    const count = flourishing ? free : cur.snips.length;
    below = (
      <>
        <p className={`note hintline ${clashNote && !note ? 'hintline--warn' : ''}`} aria-live="polite">{note || (busy ? '' : clashNote || (pulse && hintAt === 0 ? 'tap two marks. that’s a snip.' : nudge ? 'now a cut that meets it.' : ''))}</p>
        {challengeLine && <p className="challenge t-small">{challengeLine}</p>}
        {/* what the marks on the folded sheet are: the pins are what a careless cut loses */}
        <ul className="legend legend--wedge" aria-label="Marks on the folded sheet">
          <li><Icon name="lamp-ghost" /> lamp: cut a hole here</li>
          <li><span className="pin-dot" aria-hidden="true" /> pin: keep paper here</li>
        </ul>
        <div className="playbar">
          <p className="tally" aria-label={flourishing ? `${plural(free, 'free snip')} left` : `${plural(cur.snips.length, 'snip')} so far`}>
            <Icon name="scissors" /><span className="num tally__n">{count}</span>
            <span className="t-caps tally__label">{flourishing ? 'free' : cur.snips.length === 1 ? 'snip' : 'snips'}</span>
          </p>
          <div className="playbar__side">
            {sheetMeta}
            {cur.fold && (
              <button type="button" className="mini" disabled={busy} onClick={onUnfold} aria-label="The sheet so far, unfolded. Tap to unfold">
                <span className="frame"><span className="pane">
                  <FlakeCanvas puzzle={puzzle} fold={cur.fold} snips={picking ? [] : cur.snips} size={56} padding={3} label="" />
                </span></span>
              </button>
            )}
          </div>
        </div>
        <div className="actions">
          {flourishing
            ? <button type="button" className="btn btn--lg btn--block" disabled={busy} onClick={onDone}><Icon name="check" /> Done</button>
            : <button type="button" className="btn btn--lg btn--block" disabled={busy} onClick={onUnfold}><Icon name="unfold" /> Unfold</button>}
          {picked
            ? <button type="button" className="btn btn--quiet btn--block" onClick={onLetGo}><Icon name="close" /> Let go of that mark</button>
            : (() => {
              const extra = [
                !flourishing && (
                  <button key="restart" type="button" className={`btn btn--quiet ${armed ? 'btn--armed' : ''}`} disabled={busy || !canRestart} onClick={onStartOver}
                    aria-label={left <= 0 ? 'Start over: no sheets left today' : cur.snips.length === 0 ? 'Start over: nothing cut yet' : armed ? 'Tap again to start over on a fresh sheet' : `Start over on a fresh sheet. ${plural(left, 'sheet')} left`}>
                    <Icon name="fresh-sheet" /> {armed ? 'Tap again to start over' : freshLabel}
                  </button>
                ),
                skipGuide && cur.lockedAt === null && <button key="skip" type="button" className="btn btn--quiet" disabled={busy} onClick={skipGuide.go}>{skipGuide.label}</button>,
                !flourishing && !puzzle.fixedFold && cur.snips.length === 0 && <button key="fold" type="button" className="btn btn--quiet" disabled={busy} onClick={onFreshSheet}>Change the fold</button>,
              ].filter(Boolean);
              return extra.length > 1 ? <div className="pair">{extra}</div> : extra.length ? <div className="pair pair--one">{extra}</div> : null;
            })()}
        </div>
      </>
    );
  } else if (phase === 'check' && ev) {
    const v = checkVerdict(ev, cur.snips.length, cur.apart, left);
    const lost = cur.apart || dropped > 0;
    const stage = stageRef.current;
    if (!cur.apart && stage && !busy) {
      const covered = ev.lamps.find((l) => !l.lit);
      const fallen = ev.pins.find((p) => !p.holding);
      // a tag hangs from its mark, towards the middle of the sheet so it never leaves the stage
      const hang = (x: number, y: number) => (x > stage.width / 2 ? { right: stage.width - x - 14, top: y } : { left: x - 14, top: y });
      if (covered) {
        // three ways a lamp is not through yet, each said plainly
        const why = covered.covered ? 'Still covered' : covered.through === 'open' ? 'Open to the edge: needs a hole' : 'Hole too tight';
        const [x, y] = stage.sheetToPx([covered.x, covered.y]);
        callouts.push(<span key="lamp" className="tag callout" style={hang(x, y + 18)}><Icon name="lamp-dim" className="icon-16" /> {why}</span>);
      }
      if (fallen) {
        const [x, y] = stage.sheetToPx([fallen.x, fallen.y]);
        callouts.push(<span key="pin" className="tag tag--warn callout" style={hang(x, y - 44)}><Icon name="pin-dropped" className="icon-16" /> Pin dropped</span>);
      }
    }
    if (!cur.apart) {
      overTop = (
        <ul className="readout" aria-label="Where this sheet stands">
          <li><Marks kind="lamp" on={ev.litCount} total={ev.lamps.length} />{ev.litCount} of {plural(ev.lamps.length, 'lamp')} through</li>
          {ev.pins.length > 0 && <li><Marks kind="pin" on={ev.holdingCount} total={ev.pins.length} />{ev.holdingCount} of {plural(ev.pins.length, 'pin')} holding</li>}
        </ul>
      );
    }
    if (tight) overTop = null;
    else overBottom = <h1 className="t-title">{v.title}</h1>;
    // one main move, and the quiet ones under it, so the verdict keeps its room
    const btn = (key: string, lg: boolean, onClick: () => void, body: React.ReactNode, off = false) => (
      <button key={key} type="button" className={`btn ${lg ? 'btn--lg btn--block' : 'btn--quiet'}`} disabled={busy || off} onClick={onClick}>{body}</button>
    );
    // Start over: one tap here, on a screen that is already a pause; greyed and saying so when the sheets are spent
    const freshB = (lg: boolean) => btn('fresh', lg, onFreshSheet, <><Icon name="fresh-sheet" /> {freshLabel}</>, left <= 0);
    // after a dropped pin the sheet can't be finished (paper doesn't grow back): the button says so, so it's never a surprise
    const keepB = (lg: boolean) => btn('keep', lg, onKeepCutting, <><Icon name="scissors" /> Keep cutting{lost && !cur.apart ? <span className="btn__sub"> · this sheet can’t score now</span> : null}</>);
    const endB = (lg: boolean) => btn('end', lg, onDone, <>See how today went</>);
    let main: React.ReactNode;
    let more: React.ReactNode[] = [];
    if (cur.apart) {
      main = left > 0 ? freshB(true) : endB(true);
      if (left <= 0) more = [freshB(false)];
    } else if (lost) {
      // a dropped pin stays dropped: on the last sheet, the way on is the result, not more cutting
      main = left > 0 ? freshB(true) : endB(true);
      more = left > 0 ? [keepB(false)] : [freshB(false), keepB(false)];
    } else {
      main = keepB(true);
      // the last sheet can always be called a day: no screen without a way to the result
      more = [left > 0 && cur.snips.length > 0 && freshB(false), left <= 0 && endB(false)].filter(Boolean) as React.ReactNode[];
    }
    below = (
      <>
        {tight ? <h1 className="t-title verdict__title">{v.title}</h1> : <p className="t-body soft verdict__body">{v.body}</p>}
        <div className="actions">
          {main}
          {more.length > 0 && <div className={`pair ${more.length === 1 ? 'pair--one' : ''}`}>{more}</div>}
        </div>
      </>
    );
  } else if (phase === 'locked') {
    const v = lockedVerdict(scoreOf(cur) ?? 0, free);
    if (!tight) overTop = <h1 className="t-title">{v.title}</h1>;
    below = (
      <>
        {tight ? <h1 className="t-title verdict__title">{v.title}</h1> : <p className="t-body soft verdict__body">{v.body}</p>}
        <div className="actions">
          <button type="button" className="btn btn--lg btn--block" disabled={busy} onClick={onDone}><Icon name="check" /> Done</button>
          <div className="pair">
            <button type="button" className="btn btn--quiet" disabled={busy || free <= 0} onClick={onKeepCutting}><Icon name="scissors" /> Flourish</button>
            <button type="button" className="btn btn--quiet" disabled={busy || left <= 0} onClick={onFreshSheet}>{freshLabel}</button>
          </div>
        </div>
      </>
    );
  }

  return (
    <main className="screen" data-sheet={puzzle.colour} data-phase={phase}>
      <Bar puzzle={puzzle} muted={muted} onMute={onMute} side={phase === 'check' || phase === 'locked' ? sheetMeta : undefined}
        onHint={toggleHelp} hintOn={hint !== null} helpCall={coach !== null} onBack={backStep ?? undefined} onCalendar={() => setCalOpen(true)} />
      {themeById(puzzle.theme) && <Garland theme={themeById(puzzle.theme)!} className="garland--bar" />}
      {helpCard}
      {howToCard}
      {calendarCard}
      {coachCard}
      {phase === 'pick' && (
        <section className="lede">
          <h1 className="t-display">Pick a fold.</h1>
          <p className="t-body soft">One snip goes through every layer. You get three sheets. The fold is yours to change until the first snip.</p>
        </section>
      )}
      <div className={`stage stage--${phase}`}>
        <div className="stage__host" ref={hostRef}
          aria-label={phase === 'cut' ? `The sheet folded ${FOLD_SPOKEN[cur.fold ?? 'half']}. Tap two marks to make a snip.` : undefined} />
        {overTop && !busy && <div className="stage__top">{overTop}</div>}
        {overBottom && !busy && <div className="stage__bottom">{overBottom}</div>}
        {callouts}
      </div>
      <div className={`below below--${phase}`}>{below}</div>
    </main>
  );
}
