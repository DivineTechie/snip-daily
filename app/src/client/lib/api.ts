/** Calls to our own server. The web view can reach nothing else. */
import type { GameRecord } from '../../shared/game.ts';
import type { BoardReply, CalendarReply, CommentReply, GalleryReply, WindowReply, ExtraReply, FoldId, Help, HintReply, Level, MoreReply, Puzzle, ResultReply, Snip, TodayReply, TrapsReply } from '../../shared/types.ts';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Today's puzzle. The answer stays on the server. */
export function fetchToday(): Promise<TodayReply> {
  return call<TodayReply>('/api/today' + location.search);
}

/**
 * Hand in a finished sheet. The record holds the snips that were made, not a score:
 * the server plays them again and answers with what they are worth, and with par.
 * `help` and `seen` only matter for the starter and the extras, where nothing is kept.
 */
export function submitResult(puzzleId: string, record: GameRecord, o: { help?: Help; seen?: number[] } = {}): Promise<ResultReply> {
  const q = new URLSearchParams(location.search);
  if (o.seen?.length) q.set('seen', o.seen.join(','));
  return call<ResultReply>('/api/result?' + q.toString(), { method: 'POST', body: JSON.stringify({ puzzleId, record, help: o.help ?? 0 }) });
}

/** Ask for the hint (want 1) or, after it, the one revealed cut (want 2). */
export function askHint(puzzleId: string, want: 1 | 2, fold: FoldId | null, have: Snip[]): Promise<HintReply> {
  return call<HintReply>('/api/hint' + location.search, { method: 'POST', body: JSON.stringify({ puzzleId, want, fold, have }) });
}

/** The day's best ten. */
export function fetchBoard(): Promise<BoardReply> {
  return call<BoardReply>('/api/board' + location.search);
}

/** Ask the server to post this player's score comment. The server writes the text from the stored result. */
export function postScoreComment(puzzleId: string): Promise<CommentReply> {
  return call<CommentReply>('/api/comment' + location.search, { method: 'POST', body: JSON.stringify({ puzzleId }) });
}

/** Subscribe the player to the subreddit, after their own tap and Reddit's consent prompt. */
export function subscribeToSubreddit(): Promise<{ subscribed: boolean }> {
  return call<{ subscribed: boolean }>('/api/subscribe' + location.search, { method: 'POST', body: '{}' });
}

/** "One more": the next extra house sheet at a level. `seen` lists extras already played, for players who are signed out. */
export function fetchExtra(level: Level, seen: number[]): Promise<ExtraReply> {
  const q = new URLSearchParams(location.search);
  q.set('level', level);
  if (seen.length) q.set('seen', seen.join(','));
  return call<ExtraReply>('/api/extra?' + q.toString());
}

const post = <T,>(path: string, body: unknown) => call<T>(path + location.search, { method: 'POST', body: JSON.stringify(body) });

/** The three puzzle versions of this player's finished flake for a day. Can take a few seconds the first time. */
export const fetchTraps = (puzzleId: string) => post<TrapsReply>('/api/traps', { puzzleId });

/** Leave one version for everyone else, with the player's name on it. */
export const leaveTrap = (puzzleId: string, version: number) => post<{ id: string; already: boolean }>('/api/trap', { puzzleId, version });

/** Take the flake back: it is no longer served to anyone. */
export const takeBackTrap = (puzzleId: string) => post<{ removed: boolean }>('/api/trap/remove', { puzzleId });

/** "One more": another player's flake. `skip` lists flakes already tried this session, for players who are signed out. */
export function fetchMore(skip: string[]): Promise<MoreReply> {
  const q = new URLSearchParams(location.search);
  if (skip.length) q.set('skip', skip.join(','));
  return call<MoreReply>('/api/more?' + q.toString());
}

/** Report a player's flake. It is hidden at once and waits for a moderator. */
export const reportFlake = (id: string) => post<{ reported: boolean }>('/api/report', { id });

/** The guided sheet, No. 1 walked through, from any post. */
export const fetchStarter = () => call<{ puzzle: Puzzle }>('/api/starter' + location.search);

/** The week behind and the week ahead. Days to come carry no layout. */
export const fetchCalendar = () => call<CalendarReply>('/api/calendar' + location.search);

/** Today's flakes: open once the day is cut; each flake's cuts only once you have tried it. */
export const fetchFlakes = () => call<GalleryReply>('/api/flakes' + location.search);
/** One flake from the gallery, to play. */
export function fetchFlake(id: string): Promise<MoreReply> {
  const q = new URLSearchParams(location.search);
  q.set('id', id);
  return call<MoreReply>('/api/flake?' + q.toString());
}
/** The Window: a pane a day, Sunday's Snip at the end of each week. */
export const fetchWindow = () => call<WindowReply>('/api/window' + location.search);
