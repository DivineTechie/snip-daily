/**
 * Keeping today's sheet in the community highlights, so nobody has to swap it by hand.
 * One daily is highlighted at a time: the old one comes down before the new one goes up,
 * because a subreddit holds six highlights and a seventh pushes out the last one, which
 * could be the starter. The highlight also expires on its own, so a missed day never
 * leaves an old sheet up for good. A failure here never stops the day's post.
 */

/** What the rotation needs from Reddit and Redis. post.ts gives it the real ones; tests give it fakes. */
export type Highlights = {
  highlight(postId: string, until: Date): Promise<void>;
  unhighlight(postId: string): Promise<void>;
  /** The daily this app highlighted last, if any. */
  last(): Promise<string | null>;
  setLast(postId: string): Promise<void>;
};

/** A daily stays highlighted for at most this many days from its own midnight (UTC). */
export const HIGHLIGHT_DAYS = 2;

export const highlightUntil = (date: string): Date =>
  new Date(Date.parse(`${date}T00:00:00Z`) + HIGHLIGHT_DAYS * 86_400_000);

/** The ISO date the day before this one. */
export const dayBefore = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Highlights `postId`, the daily for `date`, after taking down the dailies it replaces:
 * the one this app highlighted last, and `older` (yesterday's post, which a moderator may
 * have highlighted by hand). Returns whether the new highlight went up.
 */
export async function rotateDailyHighlight(h: Highlights, postId: string, date: string, older: (string | null)[] = []): Promise<boolean> {
  let last: string | null = null;
  try { last = await h.last(); } catch (err) { console.error('highlight: reading the last one failed', err); }
  const down = [...new Set([last, ...older])].filter((id): id is string => !!id && id !== postId);
  for (const id of down) {
    try { await h.unhighlight(id); } catch (err) { console.error(`highlight: taking down ${id} failed`, err); }
  }
  try {
    await h.highlight(postId, highlightUntil(date));
  } catch (err) {
    console.error(`highlight: putting up ${postId} failed`, err);
    return false;
  }
  try { await h.setLast(postId); } catch (err) { console.error('highlight: recording it failed', err); }
  return true;
}
