import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { devvit } from '@devvit/start/vite';

// The Reddit build. Client entry points come from devvit.json; the server is src/server/index.ts.
// The Devvit plugin is build-only: use `npm run local` for a browser dev server without Reddit.
export default defineConfig({
  plugins: [react(), devvit()],
});
