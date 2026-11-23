/**
 * The only file that talks to Reddit's web view API. In the local harness
 * (`npm run local`) the import is aliased to lib/devvit-local.ts, so the same
 * client runs in a plain browser.
 */
import { canRunAsUser, exitExpandedMode, getShareData, getWebViewMode, navigateTo, requestExpandedMode, showShareSheet } from '@devvit/web/client';

export type ViewMode = 'inline' | 'expanded';

export function viewMode(): ViewMode {
  try { return getWebViewMode(); } catch { return 'expanded'; }
}

/** Open the full game. Must be called synchronously inside a real click handler. */
export function openGame(event: MouseEvent, title?: string): void {
  requestExpandedMode(event, 'game', title ? { title } : undefined);
}

/** Back to the post in the feed. Must be called inside a real click handler. */
export function closeGame(event: MouseEvent): void {
  try { exitExpandedMode(event); } catch { /* already inline */ }
}

/** Runs `fn` each time the feed post gets focus back, i.e. when the full game closes. */
export function onReturnToFeed(fn: () => void): () => void {
  const handler = () => { if (viewMode() === 'inline') fn(); };
  window.addEventListener('focus', handler);
  return () => window.removeEventListener('focus', handler);
}

/**
 * Ask the player whether the app may act as them (comment a score, subscribe). Reddit shows its own consent
 * prompt the first time. Must be called inside a real click handler. False means no.
 */
export async function mayActAsPlayer(event: Event): Promise<boolean> {
  try { return await canRunAsUser(event); } catch { return false; }
}

/** Reddit's own share sheet, for a link to this post. Nothing leaves Reddit without the player choosing where. */
export async function sharePost(title: string, text: string): Promise<boolean> {
  try { await showShareSheet({ title, text }); return true; } catch { return false; }
}

/**
 * A challenge rides along with a shared link (Reddit passes up to 1024 characters of data to
 * whoever opens it): who sent it, the day, their snips, and their flake if they left one.
 */
export type Challenge = { by: string | null; d: string; s: number | null; f: string | null };

export async function shareChallenge(title: string, text: string, c: Challenge): Promise<boolean> {
  try { await showShareSheet({ title, text, data: JSON.stringify(c) }); return true; } catch { return false; }
}

/** The challenge this post was opened with, if it was opened from a shared link. */
export function sharedChallenge(): Challenge | null {
  try {
    const raw = getShareData();
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<Challenge>;
    if (typeof c.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.d)) return null;
    const by = typeof c.by === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(c.by) ? c.by : null;
    return { by, d: c.d, s: typeof c.s === 'number' && c.s > 0 && c.s < 50 ? c.s : null, f: typeof c.f === 'string' && /^f\d{1,5}-\d{1,5}$/.test(c.f) ? c.f : null };
  } catch { return null; }
}

/** Go to another Reddit page (today's post, from the starter). */
export function goTo(url: string): void {
  try { navigateTo(url); } catch { /* stay where we are */ }
}
