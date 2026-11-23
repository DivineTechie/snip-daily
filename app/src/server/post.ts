/**
 * Putting the day's post up, once. The guard is a Redis hash keyed by date:
 * whoever claims the date first posts; a second call (the hourly job, a moderator
 * tapping the menu, the install trigger) finds the claim and stops.
 * The reverse map lets an old post keep serving its own day's puzzle.
 */
import { context, reddit, redis } from '@devvit/web/server';
import { EPOCH, extraLevel, practiceOrder } from './schedule.ts';
import { dayOf } from './window.ts';
import { redisStore } from './redis-store.ts';
import { dayAndMonth, todayUTC, weekdayName } from '../shared/days.ts';
import { themeFor } from '../shared/themes.ts';
import { dayBefore, rotateDailyHighlight } from './highlight.ts';
import type { Highlights } from './highlight.ts';

const POSTS = 'daily:posts';        // hash: ISO date -> post id, or "pending" while it is being made
const POST_DATES = 'daily:dates';   // hash: post id -> ISO date

export type PostResult = { created: true; url: string } | { created: false };

export async function ensureDailyPost(now = new Date()): Promise<PostResult> {
  const date = todayUTC(now);
  const claimed = await redis.hSetNX(POSTS, date, 'pending');
  if (!claimed) {
    // Already up. If its highlight failed when it was posted, the hourly job tries again;
    // once it has gone up, a moderator's own change to the highlights is left alone.
    const id = await redis.hGet(POSTS, date);
    if (id && id !== 'pending' && (await redis.get(HIGHLIGHTED)) !== id) await highlightToday(id, date);
    return { created: false };
  }
  let postId: string;
  try {
    const { puzzle } = await dayOf(redisStore, date, now);
    const theme = themeFor(date);
    const title = puzzle.sundaySnip
      ? `Snip No. ${puzzle.no} · Sunday’s Snip by u/${puzzle.maker} · ${dayAndMonth(date)}`
      : `Snip No. ${puzzle.no} · ${theme ? theme.name : weekdayName(puzzle.weekday)} ${dayAndMonth(date)}`;
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title,
      entry: 'default',
      textFallback: { text: `${title}. Fold a sheet, snip it, unfold it: every lamp must shine through a hole and every pin must keep paper under it. Open this post in the Reddit app or on new Reddit to play.` },
    });
    await redis.hSet(POSTS, { [date]: post.id });
    await redis.hSet(POST_DATES, { [post.id]: date });
    postId = post.id;
  } catch (err) {
    await redis.hDel(POSTS, [date]);   // let the next call try again
    throw err;
  }
  await highlightToday(postId, date);   // the post is up; the highlight never undoes it
  return { created: true, url: `https://www.reddit.com/r/${context.subredditName}/comments/${postId.replace(/^t3_/, '')}` };
}

/** Puts the day's post in the community highlights in place of yesterday's. Never throws. */
async function highlightToday(postId: string, date: string): Promise<void> {
  try {
    const yesterday = await redis.hGet(POSTS, dayBefore(date));
    await rotateDailyHighlight(redditHighlights, postId, date, [yesterday && yesterday !== 'pending' ? yesterday : null]);
  } catch (err) {
    console.error('highlight failed', err);
  }
}

const HIGHLIGHTED = 'daily:highlighted';   // string: post id of the daily this app highlighted last

/** Community highlights on the real subreddit. Today's daily is an Event; the starter's Announcement is left alone. */
const redditHighlights: Highlights = {
  async highlight(id, until) {
    const post = await reddit.getPostById(id as `t3_${string}`);
    await post.highlight({ highlightLabelType: 'EVENT', highlightUntil: until });
  },
  async unhighlight(id) {
    const post = await reddit.getPostById(id as `t3_${string}`);
    await post.unhighlight();
  },
  last: async () => (await redis.get(HIGHLIGHTED)) ?? null,
  setLast: async (id) => { await redis.set(HIGHLIGHTED, id); },
};

/** The day a post was made for, or null for a post this app did not record. */
export async function dateOfPost(postId: string): Promise<string | null> {
  return (await redis.hGet(POST_DATES, postId)) ?? null;
}

// ── the pinned score comment ────────────────────────────────────────────────

const STICKY = 'post:sticky';   // hash: post id -> comment id of that post's pinned score comment

/**
 * The one pinned comment on a post that score comments reply under, made on first
 * need. Generic scores belong under a sticky, not at the top level (Devvit rules).
 * Keyed by post, so the starter post and a day's own post each keep their own.
 */
async function ensureSticky(postId: string, no: number): Promise<string> {
  const known = await redis.hGet(STICKY, postId);
  if (known && known !== 'pending') return known;
  const claimed = await redis.hSetNX(STICKY, postId, 'pending');
  if (!claimed) throw new Error('the pinned comment is being made; try again in a moment');
  try {
    const pinned = await reddit.submitComment({
      id: postId as `t3_${string}`,
      text: `Scores for No. ${no} go here. Finished today's sheet? Tap "Comment my score" on your result and it lands under this comment.`,
      runAs: 'APP',
    });
    await pinned.distinguish(true);
    await redis.hSet(STICKY, { [postId]: pinned.id });
    return pinned.id;
  } catch (err) {
    await redis.hDel(STICKY, [postId]);
    throw err;
  }
}

/**
 * Post a player's score line under the day's pinned comment, as the player.
 * Until an app is approved, Reddit posts "as user" comments from the app's own
 * account for everyone but the app's owner. When that happens the comment says
 * whose score it is, so nothing is left unattributed and nothing pretends.
 */
export async function postScore(a: { date: string; no: number; text: string; player: { id: string; name: string | null } }): Promise<void> {
  // under the post the player is looking at; failing that, the day's own post
  const postId = context.postId ?? (await redis.hGet(POSTS, a.date));
  if (!postId || postId === 'pending') throw new Error(`no post to comment on for ${a.date}`);
  const sticky = await ensureSticky(postId, a.no);
  const made = await reddit.submitComment({ id: sticky as `t1_${string}`, text: a.text, runAs: 'USER' });
  if (a.player.name && made.authorName !== a.player.name) {
    await made.edit({ text: `${a.text} · played by ${a.player.name}` });
  }
}

/** Subscribe the asking player to this subreddit (as them; needs their consent and their own tap). */
export async function subscribe(): Promise<void> {
  await reddit.subscribeToCurrentSubreddit();
}

/** Solver flair on label paper. It replaces whatever flair the player had in this subreddit. */
export async function setFlair(a: { player: { name: string | null }; text: string }): Promise<void> {
  if (!a.player.name) return;
  await reddit.setUserFlair({ subredditName: context.subredditName, username: a.player.name, text: a.text, backgroundColor: '#F6F1E7', textColor: 'dark' });
}

// ── the starter post ────────────────────────────────────────────────────────

const STARTER = 'starter:post';   // hash: "id" -> post id of this subreddit's starter post

/**
 * A standing post that always serves No. 1, the guided two-snip sheet, so someone
 * who arrives on a harder day has somewhere to learn what a snip does. One per
 * subreddit. Results on it count for No. 1's totals; streaks only move on a day's own post.
 */
export async function ensureStarterPost(): Promise<PostResult> {
  const claimed = await redis.hSetNX(STARTER, 'id', 'pending');
  if (!claimed) return { created: false };
  try {
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title: 'New to Snip? Start here: No. 1',
      entry: 'default',
      textFallback: { text: 'Snip No. 1, the starter sheet. Fold a sheet, snip it, unfold it: every lamp must shine through a hole and every pin must keep paper under it. Open this post in the Reddit app or on new Reddit to play.' },
    });
    await redis.hSet(STARTER, { id: post.id });
    await redis.hSet(POST_DATES, { [post.id]: EPOCH });
    return { created: true, url: `https://www.reddit.com/r/${context.subredditName}/comments/${post.id.replace(/^t3_/, '')}` };
  } catch (err) {
    await redis.hDel(STARTER, ['id']);
    throw err;
  }
}

/** Is this the subreddit's standing starter post? */
export async function isStarterPost(postId: string): Promise<boolean> {
  return (await redis.hGet(STARTER, 'id')) === postId;
}

/** Where today's own post is, if it is up. Shown on the starter so a newcomer can go on to the real sheet. */
export async function todayPostUrl(now = new Date()): Promise<string | null> {
  const id = await redis.hGet(POSTS, todayUTC(now));
  return id && id !== 'pending' ? `https://www.reddit.com/r/${context.subredditName}/comments/${id.replace(/^t3_/, '')}` : null;
}

// ── practice posts ──────────────────────────────────────────────────────────

const PRACTICE = 'practice:posts';   // hash: extra number -> post id, or "pending" while it is being made
const PRACTICE_OF = 'practice:of';   // hash: post id -> extra number
const LEVEL_WORD = { easy: 'Easy', medium: 'Medium', hard: 'Hard' } as const;
/** How many practice posts a subreddit gets without anyone asking: one of each level. */
const STANDING_PRACTICE = 3;

/** A standing post for extra sheet n, made once per subreddit. House sheets, and the title says so. */
async function ensurePracticePost(n: number): Promise<PostResult> {
  const claimed = await redis.hSetNX(PRACTICE, String(n), 'pending');
  if (!claimed) return { created: false };
  try {
    const title = `Snip practice · ${LEVEL_WORD[extraLevel(n)]} · Extra ${n} (house sheet)`;
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title,
      entry: 'default',
      textFallback: { text: `${title}. A practice sheet from the house, with a proven par. It does not count for the day's board or a streak. Open this post in the Reddit app or on new Reddit to play.` },
    });
    await redis.hSet(PRACTICE, { [String(n)]: post.id });
    await redis.hSet(PRACTICE_OF, { [post.id]: String(n) });
    return { created: true, url: `https://www.reddit.com/r/${context.subredditName}/comments/${post.id.replace(/^t3_/, '')}` };
  } catch (err) {
    await redis.hDel(PRACTICE, [String(n)]);
    throw err;
  }
}

/**
 * The practice posts every subreddit has: one Easy, one Medium, one Hard. Posted hardest
 * first, so the easy one is the newest and sits on top. Each is made once.
 */
export async function ensurePracticePosts(): Promise<string[]> {
  const made: string[] = [];
  for (const n of practiceOrder().slice(0, STANDING_PRACTICE).reverse()) {
    const r = await ensurePracticePost(n);
    if (r.created) made.push(r.url);
  }
  return made;
}

/** One more practice post, when a moderator asks: the next extra sheet that is not up yet. */
export async function nextPracticePost(): Promise<PostResult | { created: false; none: true }> {
  const up = await redis.hGetAll(PRACTICE);
  const n = practiceOrder().find((x) => up[String(x)] === undefined);
  if (n === undefined) return { created: false, none: true };
  return ensurePracticePost(n);
}

/** The extra sheet a practice post serves, or null for any other post. */
export async function practiceOfPost(postId: string): Promise<number | null> {
  const n = Number(await redis.hGet(PRACTICE_OF, postId));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** The post made for a day, for the calendar. */
export async function postUrlFor(date: string): Promise<string | null> {
  const id = await redis.hGet(POSTS, date);
  return id && id !== 'pending' ? `https://www.reddit.com/r/${context.subredditName}/comments/${id.replace(/^t3_/, '')}` : null;
}
