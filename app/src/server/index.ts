/**
 * The Devvit server. Hono app with two faces:
 *   /api/*       called by our own web view
 *   /internal/*  called by Reddit: menu items, triggers, scheduled jobs
 */
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { context, createServer, getServerPort } from '@devvit/web/server';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { handleApi } from './core.ts';
import { dateOfPost, ensureDailyPost, ensurePracticePosts, ensureStarterPost, isStarterPost, nextPracticePost, postScore, postUrlFor, practiceOfPost, setFlair, subscribe, todayPostUrl } from './post.ts';
import { redisStore } from './redis-store.ts';
import { comingSunday, pickSunday, pickTime, vetoSunday } from './window.ts';
import { todayUTC, weekdayOf } from '../shared/days.ts';

const app = new Hono();

app.all('/api/*', async (c) => {
  const url = new URL(c.req.url);
  let body: unknown;
  if (c.req.method === 'POST') { try { body = await c.req.json(); } catch { body = undefined; } }
  try {
    const starter = context.postId ? await isStarterPost(context.postId) : false;
    const practice = context.postId && !starter ? await practiceOfPost(context.postId) : null;
    const out = await handleApi({
      method: c.req.method, path: url.pathname, params: url.searchParams, body,
      store: redisStore,
      player: context.userId ? { id: context.userId, name: context.username ?? null } : null,
      postDate: context.postId && !starter && practice === null ? await dateOfPost(context.postId) : null,
      starter,
      practice,
      todayUrl: starter || practice !== null ? await todayPostUrl() : null,
      postUrl: postUrlFor,
      actions: { postScore, subscribe, setFlair },
    });
    return c.json(out.body as object, out.status as 200);
  } catch (err) {
    console.error(`${c.req.method} ${url.pathname} failed`, err);
    return c.json({ error: 'server' }, 500);
  }
});

app.post('/internal/menu/post-daily', async (c) => {
  try {
    const r = await ensureDailyPost();
    return c.json<UiResponse>(r.created
      ? { navigateTo: r.url }
      : { showToast: 'Today’s sheet is already up.' });
  } catch (err) {
    console.error('post-daily failed', err);
    return c.json<UiResponse>({ showToast: 'Could not post today’s sheet. Try again in a minute.' });
  }
});

app.post('/internal/menu/post-starter', async (c) => {
  try {
    const r = await ensureStarterPost();
    return c.json<UiResponse>(r.created ? { navigateTo: r.url } : { showToast: 'The starter post is already up in this community.' });
  } catch (err) {
    console.error('post-starter failed', err);
    return c.json<UiResponse>({ showToast: 'Could not post the starter sheet. Try again in a minute.' });
  }
});

app.post('/internal/menu/post-practice', async (c) => {
  try {
    const r = await nextPracticePost();
    return c.json<UiResponse>(r.created ? { navigateTo: r.url } : { showToast: 'none' in r ? 'Every practice sheet is already up.' : 'That practice sheet is being posted. Try again in a moment.' });
  } catch (err) {
    console.error('post-practice failed', err);
    return c.json<UiResponse>({ showToast: 'Could not post a practice sheet. Try again in a minute.' });
  }
});

app.post('/internal/menu/veto-sunday', async (c) => {
  try {
    const today = todayUTC(new Date());
    const sunday = comingSunday(today);
    const r = await vetoSunday(redisStore, sunday, today);
    return c.json<UiResponse>({ showToast: r === 'vetoed' ? 'Vetoed. This Sunday will be a house sheet.' : r === 'started' ? 'Sunday has begun: its sheet can no longer change.' : 'Nothing to veto: this Sunday is a house sheet.' });
  } catch (err) {
    console.error('veto-sunday failed', err);
    return c.json<UiResponse>({ showToast: 'Could not veto. Try again in a minute.' });
  }
});

/** What a subreddit should always have: today's sheet, the starter post, and one practice sheet of each level. Each is made once. */
async function ensurePosts(why: string): Promise<void> {
  try { const r = await ensureDailyPost(); if (r.created) console.log(`${why}: daily post created`, r.url); } catch (err) { console.error(`${why}: daily post failed`, err); }
  try { const r = await ensureStarterPost(); if (r.created) console.log(`${why}: starter post created`, r.url); } catch (err) { console.error(`${why}: starter post failed`, err); }
  try { for (const url of await ensurePracticePosts()) console.log(`${why}: practice post created`, url); } catch (err) { console.error(`${why}: practice posts failed`, err); }
  // Saturday afternoon: this week's Sunday's Snip is picked from the week's panes (once)
  try {
    const now = new Date(), today = todayUTC(now), sunday = comingSunday(today);
    if (weekdayOf(today) === 'sat' && pickTime(sunday, now)) {
      const pick = await pickSunday(redisStore, sunday, today);
      console.log(`${why}: Sunday's Snip for ${sunday}:`, pick === 'house' ? 'house sheet' : `u/${pick.flake.maker.name}`);
    }
  } catch (err) { console.error(`${why}: Sunday's Snip failed`, err); }
}

app.post('/internal/triggers/on-app-install', async (c) => {
  await ensurePosts('install');
  return c.json<TriggerResponse>({});
});

app.post('/internal/triggers/on-app-upgrade', async (c) => {
  await ensurePosts('upgrade');
  return c.json<TriggerResponse>({});
});

// Runs every hour. The cron's timezone is not documented, so the job does not rely on
// it: whenever it fires, it posts the current UTC day's sheet if that is not up yet.
app.post('/internal/cron/daily-post', async (c) => {
  await ensurePosts('hourly job');
  return c.json({ status: 'ok' });
});

serve({ fetch: app.fetch, createServer, port: getServerPort() });
