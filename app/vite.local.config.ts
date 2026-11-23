/**
 * `npm run local`: the same client in a plain browser, without Reddit.
 * - '@devvit/web/client' is swapped for a stand-in (the feed post and the game are two pages).
 * - /api/* is answered from the shared house puzzles, the way the Devvit server does.
 * Open http://127.0.0.1:5792/splash.html (feed post) or /game.html (full game).
 *   ?date=2026-11-19   play any day's puzzle      ?fresh   forget the game in progress
 *   ?starter   the starter post's sheet
 *   ?practice=5  a practice post's sheet (extra house sheet 5)
 *   ?as=mira   play as another made-up player   ?as=   play signed out   (records live in memory until the server restarts)
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

function localApi(): Plugin {
  return {
    name: 'snip-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        try {
          const { handleApi } = await server.ssrLoadModule(here('./src/server/core.ts'));
          const { localStore } = await server.ssrLoadModule(here('./src/server/local-store.ts'));
          const url = new URL(req.url, 'http://local');
          let body: unknown;
          if (req.method === 'POST') {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = undefined; }
          }
          // ?as=name plays as that made-up player; ?as= (empty) plays signed out
          const as = url.searchParams.get('as');
          const player = as === '' ? null : { id: `t2_local_${as ?? 'you'}`, name: as ?? 'you' };
          const out = await handleApi({ method: req.method ?? 'GET', path: url.pathname, params: url.searchParams, body, dev: true, store: localStore, player,
            todayUrl: url.searchParams.has('starter') || url.searchParams.has('practice') ? 'https://www.reddit.com/r/SnipDaily' : null,
            // no Reddit here: the comment is printed instead of posted
            actions: {
              postScore: async (a: { text: string; player: { name: string | null } }) => { console.log(`[score comment] ${a.player.name}: ${a.text}`); },
              subscribe: async () => { console.log('[subscribe]'); },
              setFlair: async (a: { text: string; player: { name: string | null } }) => { console.log(`[flair] ${a.player.name}: ${a.text}`); },
            },
          });
          res.statusCode = out.status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(out.body));
        } catch (err) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String(err) }));
        }
      });
    },
  };
}

export default defineConfig({
  root: here('./src/client'),
  plugins: [react(), localApi()],
  resolve: { alias: { '@devvit/web/client': here('./src/client/lib/devvit-local.ts') } },
  server: { host: '127.0.0.1', port: 5792, strictPort: true, fs: { allow: [here('..')] } },
});
