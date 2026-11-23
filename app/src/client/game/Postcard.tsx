/**
 * A postcard of your flake: the unfolded flake on the board, the day, your snips against par,
 * drawn in code on a canvas in the game's own type. Saved as a picture, or sent as a challenge:
 * whoever opens the link is told your count, and handed your flake if you left one.
 */
import { useEffect, useState } from 'react';
import wordmarkOnBoard from '../../../../assets/brand/wordmark-on-board.svg';
import { paper } from '../kit.ts';
import { shareChallenge } from '../lib/platform.ts';
import { dayAndMonth, plural, sheetName, weekdayName } from '../../shared/days.ts';
import { themeById } from '../../shared/themes.ts';
import type { Puzzle, ResultReply } from '../../shared/types.ts';
import { Icon } from './parts.tsx';

const W = 1080, H = 1350;
const BOARD = '#1B2330', LABEL = '#F6F1E7', SOFT = '#ACABA9';
const ORD = ['first', 'second', 'third'];

async function draw(puzzle: Puzzle, r: ResultReply): Promise<string> {
  await Promise.all(['600 120px Fraunces', '600 64px Fraunces', '700 34px "Atkinson Hyperlegible"', '400 34px "Atkinson Hyperlegible"', '400 44px Caveat']
    .map((f) => document.fonts.load(f).catch(() => null)));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = BOARD; g.fillRect(0, 0, W, H);
  // the wordmark, top left, and the day, top right
  const mark = new Image(); mark.src = wordmarkOnBoard;
  await mark.decode().catch(() => null);
  if (mark.naturalWidth) g.drawImage(mark, 80, 76, 230, 230 * (mark.naturalHeight / mark.naturalWidth));
  const theme = themeById(puzzle.theme);
  g.fillStyle = LABEL; g.textAlign = 'right'; g.font = '700 34px "Atkinson Hyperlegible"';
  g.fillText(`${sheetName(puzzle).toUpperCase()} · ${(theme?.name ?? weekdayName(puzzle.weekday)).toUpperCase()}`, W - 80, 112);
  g.fillStyle = SOFT; g.font = '400 34px "Atkinson Hyperlegible"';
  g.fillText(dayAndMonth(puzzle.date), W - 80, 160);
  // the flake, large, as it unfolded
  if (r.fold) {
    // on a canvas of its own (the renderer clears what it draws on), then laid onto the board
    const f = document.createElement('canvas');
    f.width = 860; f.height = 860;
    paper.renderFlake(f.getContext('2d')!, { fold: r.fold, snips: r.flake, sheetColour: puzzle.colour, seed: puzzle.seed, lamps: puzzle.lamps, pins: puzzle.pins, state: 'unfolded', width: 860, height: 860, board: false, creases: true, padding: 40 });
    g.drawImage(f, 110, 230);
  }
  // the count, against par
  g.textAlign = 'left'; g.fillStyle = LABEL; g.font = '600 120px Fraunces';
  const big = r.solved ? String(r.snips) : '–';
  g.fillText(big, 80, 1210);
  const bw = g.measureText(big).width;
  g.font = '600 64px Fraunces';
  g.fillText(r.solved ? (r.snips === 1 ? 'snip' : 'snips') : 'no flake', 100 + bw, 1170);
  g.fillStyle = SOFT; g.font = '400 34px "Atkinson Hyperlegible"';
  g.fillText(r.solved ? `par ${r.par} · ${ORD[(r.sheet ?? 0)] ?? ''} sheet` : `par ${r.par}`, 100 + bw, 1216);
  g.textAlign = 'right'; g.fillStyle = LABEL; g.font = '400 44px Caveat';
  g.fillText('a daily paper puzzle on Reddit', W - 80, 1260);
  return c.toDataURL('image/png');
}

export function Postcard({ puzzle, reply, flakeId, onClose, by }: { puzzle: Puzzle; reply: ResultReply; flakeId: string | null; onClose: () => void; by: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  const [sent, setSent] = useState<'idle' | 'sent' | 'failed'>('idle');
  useEffect(() => { draw(puzzle, reply).then(setSrc).catch(() => setSrc(null)); }, [puzzle, reply]);
  const challenge = async () => {
    const text = reply.solved
      ? `I cut Snip ${sheetName(puzzle)} in ${plural(reply.snips ?? 0, 'snip')}${reply.snips === reply.par ? ', on par' : ''}. Can you do it in fewer?`
      : `Snip ${sheetName(puzzle)} beat me today. Can you cut it?`;
    const ok = await shareChallenge(`Snip ${sheetName(puzzle)}`, text, { by, d: puzzle.date, s: reply.solved ? reply.snips : null, f: flakeId });
    setSent(ok ? 'sent' : 'failed');
  };
  return (
    <div className="howto postcard" role="dialog" aria-modal="true" aria-label="Your postcard">
      <header className="howto__head">
        <p className="t-caps">Your flake</p>
        <button type="button" className="btn btn--quiet howto__skip" onClick={onClose}>Close <Icon name="close" /></button>
      </header>
      <div className="postcard__pic">
        {src ? <img src={src} alt={`Your flake for ${sheetName(puzzle)}: ${reply.solved ? plural(reply.snips ?? 0, 'snip') : 'unsolved'}, par ${reply.par}`} /> : <p className="note">cutting your postcard…</p>}
      </div>
      <div className="postcard__acts">
        <button type="button" className="btn btn--block" onClick={challenge}><Icon name="one-more" /> {sent === 'sent' ? 'Sent. Send another' : 'Send it as a challenge'}</button>
        {src && <a className="btn btn--quiet btn--block" href={src} download={`snip-${puzzle.date}.png`}>Save the picture</a>}
        <p className="t-small soft">Whoever opens your link is told your count{flakeId ? ' and handed your flake to try' : ''}. On a phone you can also press and hold the picture to save it.</p>
        {sent === 'failed' && <p className="t-small soft">The share sheet didn’t open. Try again.</p>}
      </div>
    </div>
  );
}
