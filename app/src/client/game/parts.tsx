/** Small pieces shared by the game screens. Markup follows assets/screens/_src. */
import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import wordmarkOnBoard from '../../../../assets/brand/wordmark-on-board.svg';
import { iconSvg } from '../icons.ts';
import type { IconName } from '../icons.ts';
import { paper } from '../kit.ts';
import type { FoldId, Puzzle, Snip } from '../../shared/types.ts';
import { sheetName, weekdayName, weekdayShort } from '../../shared/days.ts';
import { themeById } from '../../shared/themes.ts';

export function Icon({ name, className }: { name: IconName; className?: string }) {
  // The icons are trusted files from assets/icons, inlined so they take currentColor.
  return <span className="ic" dangerouslySetInnerHTML={{ __html: iconSvg(name, className) }} />;
}

type BarProps = {
  puzzle: Puzzle; muted: boolean; onMute: () => void; side?: ReactNode;
  /** Shows the help button (how to play, and the hint) when given. */ onHint?: () => void; hintOn?: boolean;
  /** A step back that costs nothing, when there is one. */ onBack?: { label: string; go: () => void };
  /** A callout is pointing at Help: it rings. */ helpCall?: boolean;
  /** Opens the calendar of past and coming sheets. */ onCalendar?: () => void;
};

/**
 * The Help button: a paper tag the size of the sheet's own tag, in a 44px tap area.
 * The word drops on the narrowest screens; the callout and the bob are what catch the eye.
 */
export function HelpButton({ onClick, hintOn, call }: { onClick: () => void; hintOn?: boolean; call?: boolean }) {
  return (
    <button type="button" data-help className={`helpbtn ${call ? 'helpbtn--call' : ''} ${hintOn ? 'helpbtn--on' : ''}`} onClick={onClick}
      aria-label={hintOn ? 'Help: how to play, and your hint' : 'Help: how to play, and a hint'}>
      <span className="tag helpbtn__face"><Icon name="info" /><span className="helpbtn__t" aria-hidden="true">Help</span></span>
    </button>
  );
}

export function Bar({ puzzle, muted, onMute, side, onHint, hintOn, onBack, helpCall, onCalendar }: BarProps) {
  return (
    <header className="bar">
      <span className="bar__start">
        {onBack && <button type="button" className="iconbtn bar__back" onClick={onBack.go} aria-label={onBack.label} title={onBack.label}><Icon name="back" /></button>}
        <img className="bar__mark" src={wordmarkOnBoard} alt="SNIP" />
      </span>
      <div className="bar__side">
        {side ?? <span className="tag tag--sheet">{puzzle.kind === 'flake' ? <span className="tag__clip">cut by u/{puzzle.maker}</span> : <span className="tag__clip">{sheetName(puzzle)}<span className="bar__day"> · {puzzle.kind === 'extra' ? 'practice' : puzzle.kind === 'starter' ? 'guided' : puzzle.sundaySnip ? 'Sunday’s Snip' : themeById(puzzle.theme)?.name ?? <><span className="bar__long">{weekdayName(puzzle.weekday)}</span><span className="bar__short">{weekdayShort(puzzle.weekday)}</span></>}</span></span>}</span>}
        {onCalendar && <button type="button" className="iconbtn" onClick={onCalendar} aria-label="Calendar: past and coming sheets"><Icon name="calendar" /></button>}
        {onHint && <HelpButton onClick={onHint} hintOn={hintOn} call={helpCall} />}
        <button
          type="button" className="iconbtn" onClick={onMute} aria-pressed={!muted}
          aria-label={muted ? 'Sound is off. Turn it on' : 'Sound is on. Turn it off'}
        >
          <Icon name={muted ? 'sound-off' : 'sound-on'} />
        </button>
      </div>
    </header>
  );
}

type FlakeProps = {
  puzzle: Puzzle; fold: FoldId; snips: readonly Snip[];
  size: number; padding?: number; creases?: boolean; label: string;
  className?: string; style?: CSSProperties;
  /** Still folded: the wedge, uncut, so nothing of the cuts shows. */
  folded?: boolean;
};

/** A still flake from the paper renderer, on a transparent ground (it sits in a dark pane). */
export function FlakeCanvas({ puzzle, fold, snips, size, padding, creases = true, label, className, style, folded = false }: FlakeProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(snips);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    const scene = paper.renderFlake(g, {
      fold, snips: folded ? [] : snips, sheetColour: puzzle.colour, seed: puzzle.seed, lamps: puzzle.lamps, pins: puzzle.pins,
      state: folded ? 'folded' : 'unfolded', width: size, height: size, board: false, creases, padding: padding ?? Math.max(4, size * 0.05),
    });
    // a covered lamp is an ink ring (identity rule; same as build-art.mjs)
    const r = scene.view.scale * 0.062;
    const rings: paper.SceneNode[] = [];
    scene.evaluation?.lamps.forEach((l) => {
      if (!l.covered) return;
      const [x, y] = scene.view.toPx([l.x, l.y]);
      rings.push({ t: 'path', d: `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`, stroke: paper.TOKENS.ink, w: r * 0.42 });
    });
    paper.paintScene(g, rings);
  }, [puzzle, fold, key, size, padding, creases, folded]);
  return <canvas ref={ref} className={className} role="img" aria-label={label} style={{ width: size, height: size, ...style }} />;
}

/** Marks in a row: lit and dim lamps, or holding and dropped pins. Shape carries the state, not colour. */
export function Marks({ kind, on, total }: { kind: 'lamp' | 'pin'; on: number; total: number }) {
  const items = [];
  for (let i = 0; i < total; i++) {
    const good = i < on;
    const name: IconName = kind === 'lamp' ? (good ? 'lamp-lit' : 'lamp-dim') : (good ? 'pin-holding' : 'pin-dropped');
    const cls = kind === 'lamp' ? (good ? 'is-lit' : 'is-dim') : (good ? 'is-held' : 'is-dropped');
    items.push(<span key={i} className={cls}><Icon name={name} /></span>);
  }
  return <span className="readout__marks" aria-hidden="true">{items}</span>;
}

export function SnipMarks({ count, free = 0, label }: { count: number; free?: number; label: string }) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(<Icon key={i} name="snip-mark" />);
  for (let i = 0; i < free; i++) out.push(<Icon key={`f${i}`} name="snip-mark" className="is-free" />);
  return <span className="marks" role="img" aria-label={label}>{out}</span>;
}

export const FOLD_ICON: Record<FoldId, IconName> = {
  half: 'fold-half', quarter: 'fold-quarter', eighth: 'fold-eighth', sixth: 'fold-sixth', twelfth: 'fold-twelfth',
};
export const STACK_ICON: IconName[] = ['sheet-stack-3', 'sheet-stack-2', 'sheet-stack-1'];
