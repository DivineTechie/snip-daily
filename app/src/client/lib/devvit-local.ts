/**
 * Stand-in for '@devvit/web/client' when the client is served by `npm run local`.
 * The feed post is splash.html and the full game is game.html; "expanding" is a page change.
 */
export type WebViewMode = 'inline' | 'expanded';

export function getWebViewMode(): WebViewMode {
  return location.pathname.endsWith('game.html') ? 'expanded' : 'inline';
}

export function requestExpandedMode(_event: MouseEvent, entry: string): void {
  location.href = (entry === 'game' ? 'game.html' : 'splash.html') + location.search;
}

export function exitExpandedMode(_event: MouseEvent): void {
  location.href = 'splash.html' + location.search;
}

export async function canRunAsUser(_event: Event): Promise<boolean> {
  return true;
}

/** The harness: ?share=<json> stands in for the data a shared link carries. */
export function getShareData(): string | undefined {
  return new URLSearchParams(location.search).get('share') ?? undefined;
}

/** The browser's share sheet where there is one, the clipboard where there is not. */
export async function showShareSheet(opts: { title?: string; text?: string; data?: string }): Promise<void> {
  console.log('[share]', opts.title, opts.data ?? '');
  const text = [opts.text, location.href].filter(Boolean).join('\n');
  if (navigator.share) { await navigator.share({ title: opts.title, text }); return; }
  await navigator.clipboard?.writeText(text);
}

export function navigateTo(url: string): void {
  console.log('[navigate]', url);
}
