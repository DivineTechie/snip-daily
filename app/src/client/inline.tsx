/** The post in the feed: the same game as the full-size view, in its compact, taps-only form. */
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './game/App.tsx';
import { layBoard } from './lib/board.ts';

layBoard();
createRoot(document.getElementById('root')!).render(<App inline />);
