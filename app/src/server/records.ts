/**
 * What the server remembers: who finished which day and how, the day's totals,
 * the day's board, and each player's streak. All of it is derived from results
 * the server itself replayed; nothing here is a number a client sent.
 *
 * Keys (per subreddit, as Devvit's Redis is):
 *   day:<date>:results   hash   userId -> the stored result (JSON). First hand-in binds.
 *   day:<date>:starts    hash   userId -> ms when they first opened the day (server clock)
 *   day:<date>:stats     hash   played, solved, par
 *   day:<date>:board     zset   userId -> snips, then sheet, then seconds
 *   user:<id>            hash   streak, best, lastDay, forgivenWeek, played, solved, pars, subscribed, extras
 *   user:<id>:days       bits   one bit per day solved on the day (the streak's record)
 *   day:<date>:commented hash   userId -> 1 once their score comment is posted (one a day)
 *   day:<date>:help      hash   userId -> "1" (hint) or "2|fold|a|b" (hint and the one revealed cut)
 *   names                hash   userId -> username, for the board
 *
 * Day keys and user keys expire 30 days after their last write, as Reddit asks of
 * stored player data.
 */
import type { DayStats, FoldId, Help, MyStanding, ResultReply, Snip } from '../shared/types.ts';
import type { Store } from './store.ts';

const KEEP = 30 * 86_400;

export type Player = { id: string; name: string | null };

const dayKey = (date: string, part: string) => `day:${date}:${part}`;
const userKey = (id: string) => `user:${id}`;

/**
 * Snips first, then unhinted before hinted, then the sheet it was done on, then time.
 * Lower is better. The hint shares a digit with the sheet (hint * 3 + sheet), so scores
 * kept before hints existed still sort correctly.
 */
export function boardScore(snips: number, sheet: number, seconds: number, hinted = false): number {
  return snips * 1_000_000 + ((hinted ? 3 : 0) + Math.min(2, sheet)) * 100_000 + Math.min(99_999, Math.max(0, Math.round(seconds)));
}

// ── help taken: a hint, then at most one revealed cut ────────────────────────

export type HelpTaken = { level: Help; reveal: { fold: FoldId; snip: Snip } | null };

export async function helpTaken(store: Store, date: string, player: Player): Promise<HelpTaken> {
  const raw = await store.hGet(dayKey(date, 'help'), player.id);
  if (!raw) return { level: 0, reveal: null };
  const [level, fold, a, b] = raw.split('|');
  if (level === '2' && fold && a && b) return { level: 2, reveal: { fold: fold as FoldId, snip: [a, b] } };
  return { level: 1, reveal: null };
}

/** Record help before it is given, so it cannot be had for free by reloading. */
export async function noteHelp(store: Store, date: string, player: Player, help: HelpTaken): Promise<void> {
  const key = dayKey(date, 'help');
  const value = help.level === 2 && help.reveal ? `2|${help.reveal.fold}|${help.reveal.snip[0]}|${help.reveal.snip[1]}` : '1';
  await store.hSet(key, { [player.id]: value });
  await store.expire(key, KEEP);
}

/** Remember when a player first opened a day, on the server's clock. */
export async function noteStart(store: Store, date: string, player: Player, nowMs: number): Promise<void> {
  const key = dayKey(date, 'starts');
  if (await store.hSetNX(key, player.id, String(nowMs))) await store.expire(key, KEEP);
}

export async function storedResult(store: Store, date: string, player: Player): Promise<ResultReply | null> {
  const raw = await store.hGet(dayKey(date, 'results'), player.id);
  if (!raw) return null;
  try { return JSON.parse(raw) as ResultReply; } catch { return null; }
}

export async function dayStats(store: Store, date: string): Promise<DayStats> {
  const s = await store.hGetAll(dayKey(date, 'stats'));
  return { played: Number(s.played ?? 0), solved: Number(s.solved ?? 0), atPar: Number(s.par ?? 0) };
}

export type Streak = { streak: number; best: number; lastDay: number; forgivenWeek: number };

/**
 * A streak counts days solved on the day. One missed day a week is forgiven: it
 * does not add to the streak and does not break it.
 */
export function nextStreak(prev: Streak | null, day: number): Streak {
  if (!prev || prev.lastDay < 0) return { streak: 1, best: Math.max(1, prev?.best ?? 0), lastDay: day, forgivenWeek: prev?.forgivenWeek ?? -1 };
  if (day <= prev.lastDay) return prev;
  const missed = day - prev.lastDay - 1;
  let streak = 1, forgivenWeek = prev.forgivenWeek;
  if (missed === 0) streak = prev.streak + 1;
  else if (missed === 1) {
    const week = Math.floor((day - 1) / 7);          // the week the missed day fell in
    if (prev.forgivenWeek !== week) { streak = prev.streak + 1; forgivenWeek = week; }
  }
  return { streak, best: Math.max(prev.best, streak), lastDay: day, forgivenWeek };
}

/** The streak as it stands on `today`, before today is played: still alive, or lapsed to nothing. */
export function liveStreak(s: Streak | null, today: number): number {
  if (!s || s.lastDay < 0) return 0;
  const missed = today - s.lastDay - 1;
  if (missed <= 0) return s.streak;
  if (missed === 1 && s.forgivenWeek !== Math.floor((today - 1) / 7)) return s.streak;
  return 0;
}

async function readStreak(store: Store, player: Player): Promise<Streak | null> {
  const u = await store.hGetAll(userKey(player.id));
  if (u.lastDay === undefined) return null;
  return { streak: Number(u.streak ?? 0), best: Number(u.best ?? 0), lastDay: Number(u.lastDay), forgivenWeek: Number(u.forgivenWeek ?? -1) };
}

export async function standing(store: Store, date: string, player: Player, today: number): Promise<MyStanding> {
  const [s, rank, of, commented, subscribed] = await Promise.all([
    readStreak(store, player),
    store.zRank(dayKey(date, 'board'), player.id),
    store.zCard(dayKey(date, 'board')),
    store.hGet(dayKey(date, 'commented'), player.id),
    store.hGet(userKey(player.id), 'subscribed'),
  ]);
  return {
    streak: liveStreak(s, today), best: s?.best ?? 0, rank: rank === undefined ? null : rank + 1, of,
    commented: commented !== undefined, subscribed: subscribed !== undefined,
  };
}

export type Verdict = Omit<ResultReply, 'day' | 'me' | 'again' | 'extras' | 'extrasTotal' | 'extrasNew' | 'more' | 'trap' | 'badges' | 'badgesNew'>;

/**
 * Keep a verified result. The first hand-in for a player and day is the one that
 * stands; a later one changes nothing and gets the stored result back.
 *   onTheDay: the puzzle's own day, by the server's clock. Only then does a streak move.
 */
export async function keepResult(
  store: Store, date: string, day: number, player: Player, verdict: Verdict, nowMs: number, onTheDay: boolean,
  /** Sunday's Snip played by its own maker: counted, but kept off the board and the par count. */ offBoard = false,
): Promise<{ stored: Verdict; again: boolean; /** The player's count of days at par, when this result added to it. */ pars: number | null }> {
  const results = dayKey(date, 'results');
  const first = await store.hSetNX(results, player.id, JSON.stringify(verdict));
  if (!first) {
    const kept = await storedResult(store, date, player);
    return { stored: (kept as Verdict | null) ?? verdict, again: true, pars: null };
  }
  const stats = dayKey(date, 'stats');
  await store.hIncrBy(stats, 'played', 1);
  // A cut that was shown is not the player's own find: the sheet still counts as solved,
  // but not as reaching par, and it stays off the board.
  const own = verdict.help < 2 && !offBoard;
  if (verdict.solved && verdict.snips !== null) {
    await store.hIncrBy(stats, 'solved', 1);
    if (own && verdict.snips <= verdict.par) await store.hIncrBy(stats, 'par', 1);
    if (own) {
      const started = Number((await store.hGet(dayKey(date, 'starts'), player.id)) ?? nowMs);
      await store.zAdd(dayKey(date, 'board'), player.id, boardScore(verdict.snips, verdict.sheet ?? 0, (nowMs - started) / 1000, verdict.help === 1));
    }
  }
  const user = userKey(player.id);
  let pars: number | null = null;
  await store.hIncrBy(user, 'played', 1);
  if (verdict.solved) {
    await store.hIncrBy(user, 'solved', 1);
    if (own && (verdict.snips ?? Infinity) <= verdict.par) pars = await store.hIncrBy(user, 'pars', 1);
    if (onTheDay) {
      const s = nextStreak(await readStreak(store, player), day);
      await store.hSet(user, { streak: String(s.streak), best: String(s.best), lastDay: String(s.lastDay), forgivenWeek: String(s.forgivenWeek) });
      await store.setBit(`${user}:days`, Math.max(0, day));
      await store.expire(`${user}:days`, KEEP);
    }
  }
  if (player.name) await store.hSet('names', { [player.id]: player.name });
  await Promise.all([store.expire(results, KEEP), store.expire(stats, KEEP), store.expire(dayKey(date, 'board'), KEEP), store.expire(user, KEEP)]);
  return { stored: verdict, again: false, pars };
}

/** The extra sheets a player has solved, by number. An unsolved one stays open and is served again. */
export async function extrasPlayed(store: Store, player: Player): Promise<number[]> {
  const raw = (await store.hGet(userKey(player.id), 'extras')) ?? '';
  return raw.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

export async function noteExtra(store: Store, player: Player, n: number): Promise<number[]> {
  const played = await extrasPlayed(store, player);
  if (!played.includes(n)) {
    played.push(n);
    await store.hSet(userKey(player.id), { extras: played.join(',') });
    await store.expire(userKey(player.id), KEEP);
  }
  return played;
}

/** Remember that a player subscribed through the game's button, so it is not offered again. */
export async function noteSubscribed(store: Store, player: Player): Promise<void> {
  await store.hSet(userKey(player.id), { subscribed: '1' });
  await store.expire(userKey(player.id), KEEP);
}

/** Claim the day's one score comment for a player. False if they have already posted. */
export async function claimComment(store: Store, date: string, player: Player): Promise<boolean> {
  const key = dayKey(date, 'commented');
  const first = await store.hSetNX(key, player.id, '1');
  if (first) await store.expire(key, KEEP);
  return first;
}

export async function releaseComment(store: Store, date: string, player: Player): Promise<void> {
  await store.hDel(dayKey(date, 'commented'), [player.id]);
}

/** The day's best, for the board: fewest snips, then sheet, then time. */
export async function board(store: Store, date: string, count = 10): Promise<{ name: string; snips: number; sheet: number; seconds: number; hinted: boolean }[]> {
  const top = await store.zLowest(dayKey(date, 'board'), count);
  const out = [];
  for (const { member, score } of top) {
    const name = (await store.hGet('names', member)) ?? 'someone';
    const slot = Math.floor((score % 1_000_000) / 100_000);
    out.push({ name, snips: Math.floor(score / 1_000_000), sheet: slot % 3, seconds: score % 100_000, hinted: slot >= 3 });
  }
  return out;
}
