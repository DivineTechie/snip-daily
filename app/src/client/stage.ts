/**
 * The paper stage: one canvas driven by the motion module, a thin overlay for the
 * snip being placed, and a tap target on every lattice point.
 *
 * Nothing here draws paper. Paper, board, lamps, pins, scissors and offcuts all come
 * from assets/materials and assets/motion; the overlay only uses the renderer's own
 * lattice and preview marks.
 *
 * Used by the feed post (taps only, so the feed can still scroll) and by the full
 * game (touch: slide to adjust the second point, lift to cut).
 */
import { audio, createMotion, geo, paper } from './kit.ts';
import type { Motion, MotionScene } from './kit.ts';
import type { FoldId, Puzzle, Snip } from '../shared/types.ts';

export type StageView = 'sheet' | 'wedge' | 'flake';
export type StageInput = 'none' | 'taps' | 'touch';

export type StageOptions = {
  host: HTMLElement;
  puzzle: Puzzle;
  /** Called when the second point lands. Nothing is cut until the caller says so. */
  onSnip: (a: string, b: string) => void;
  /** Called when the first point is placed or lifted, for hints and sound. */
  onPoint?: (id: string | null) => void;
  /** Called when a tap lands on the sheet but not on a mark that is allowed right now. */
  onMiss?: () => void;
  maxDpr?: number;
};

type Tick = { id: string; kind: string; x: number; y: number; el: HTMLButtonElement };

const KIND_LABEL: Record<string, string> = {
  tip: 'the tip', fold: 'a folded edge', rim: 'the open edge', corner: 'a corner', interior: 'the middle',
};

/**
 * Was this click made from the keyboard (Enter or Space on a focused mark) rather than
 * by a finger or a mouse? Where the browser says what kind of pointer it was, an empty
 * answer means none; older browsers only give the click count, which is 0 for a key.
 */
function byKeyboard(e: MouseEvent): boolean {
  const kind = (e as PointerEvent).pointerType;
  return typeof kind === 'string' ? kind === '' : e.detail === 0;
}

/** In a portrait box the eighth wedge stands on its tip; elsewhere the renderer's own pose is used. */
function poseFor(fold: FoldId, width: number, height: number): number | undefined {
  return fold === 'eighth' && height >= width * 1.25 ? -Math.PI / 2 - Math.PI / 8 : undefined;
}

/**
 * How far apart, in pixels, the two closest marks of a fold would sit on a stage of
 * this size. The feed post uses it to decide whether a fold can be cut where it is
 * or needs the full-size view: marks closer than a fingertip are not fair.
 */
export function markSpacing(fold: FoldId, width: number, height: number): number {
  if (width < 40 || height < 40) return 0;
  const pts = paper.buildFlakeScene({ fold, state: 'folded', width, height, board: false, ghosts: false, rotation: poseFor(fold, width, height) }).lattice ?? [];
  let min = Infinity;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) min = Math.min(min, Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y));
  return Number.isFinite(min) ? min : 0;
}

export class Stage {
  readonly host: HTMLElement;
  readonly puzzle: Puzzle;
  motion!: Motion;
  view: StageView = 'sheet';
  width = 0;
  height = 0;

  private opts: StageOptions;
  private paperCanvas!: HTMLCanvasElement;
  private over!: HTMLCanvasElement;
  private tickLayer!: HTMLDivElement;
  private ticks: Tick[] = [];
  private foldView: paper.View | null = null;
  /** Pins whose paper is gone on this sheet: their marks on the wedge get a warning ring. */
  private flagged: [number, number][] = [];
  private fold: FoldId;
  private snips: Snip[] = [];
  private input: StageInput = 'none';
  private allowed: Set<string> | null = null;
  private pulse: string[] = [];
  private selected: string | null = null;
  private candidate: string | null = null;
  private pointerDown = false;
  private unbindAudio: (() => void) | null = null;
  private runId = 0;
  /** Ends the move in progress early: a rebuild calls it, so no caller is left waiting on an old timeline. */
  private endRun: (() => void) | null = null;
  /** The hint can put the pencil ghosts back on a day that hides them. */
  private ghostsOn = false;
  /** The view a running move will end on, so a rebuild mid-move lands there. */
  private goal: StageView | null = null;

  constructor(opts: StageOptions) {
    this.opts = opts;
    this.host = opts.host;
    this.puzzle = opts.puzzle;
    this.fold = opts.puzzle.fixedFold ?? (opts.puzzle.sheet === 'round' ? 'sixth' : 'half');
    this.host.classList.add('stage-host');
    this.build();
    this.host.addEventListener('pointerdown', this.onDown);
    this.host.addEventListener('pointermove', this.onMove);
    this.host.addEventListener('pointerup', this.onUp);
    this.host.addEventListener('pointercancel', this.onCancel);
    this.host.addEventListener('pointerleave', this.onLeave);
    this.host.addEventListener('click', this.onHostClick);
  }

  // ── set-up ────────────────────────────────────────────────────────────────

  /** (Re)create the canvases at the host's current size. Call again after a resize. */
  build(): void {
    const w = Math.round(this.host.clientWidth), h = Math.round(this.host.clientHeight);
    if (w < 40 || h < 40) return;
    if (this.motion && w === this.width && h === this.height) return;
    this.runId++;
    this.unbindAudio?.();
    // loading a still settles whatever the old timeline was playing, so nothing is left waiting on it
    if (this.motion) this.motion.still('unfolded');
    // and if it does not, the move ends here anyway: a resize mid-fold must never leave the game waiting
    this.endRun?.();
    this.endRun = null;
    this.host.classList.remove('is-moving');
    this.host.replaceChildren();
    this.width = w; this.height = h;

    this.paperCanvas = document.createElement('canvas');
    this.paperCanvas.className = 'stage__paper';
    this.paperCanvas.setAttribute('role', 'img');
    this.over = document.createElement('canvas');
    this.over.className = 'stage__over';
    this.over.setAttribute('aria-hidden', 'true');
    this.tickLayer = document.createElement('div');
    this.tickLayer.className = 'stage__ticks';
    this.host.append(this.paperCanvas, this.over, this.tickLayer);

    const small = Math.min(w, h) < 300;
    this.motion = createMotion(this.paperCanvas, {
      width: w, height: h, maxDpr: this.opts.maxDpr ?? 2, cacheSize: small ? 3 : 2,
      scene: this.spec(),
    });
    this.unbindAudio = this.motion.bindAudio(audio);
    const dpr = this.motion.dpr;
    this.over.width = Math.round(w * dpr); this.over.height = Math.round(h * dpr);
    this.layoutTicks();
    this.matchBoard();
    this.show(this.goal ?? this.view);
  }

  /**
   * The canvas paints the renderer's board; the page around it uses the same tile
   * (lib/board.ts). Give the page the canvas's tile size and origin so the two meet
   * without an edge.
   */
  private matchBoard(): void {
    const unit = Math.min(this.width, this.height) * 0.44;            // sheet units to px in the unfolded view
    const size = 256 * Math.min(1.5, Math.max(0.6, unit / 170));      // the scale boardNodes is given
    const box = this.host.getBoundingClientRect();
    const root = document.documentElement.style;
    root.setProperty('--mat-size', `${size}px`);
    root.setProperty('--mat-x', `${box.left + window.scrollX}px`);
    root.setProperty('--mat-y', `${box.top + window.scrollY}px`);
  }

  destroy(): void {
    this.runId++;
    this.unbindAudio?.();
    this.motion?.timeline.pause();
    this.host.removeEventListener('pointerdown', this.onDown);
    this.host.removeEventListener('pointermove', this.onMove);
    this.host.removeEventListener('pointerup', this.onUp);
    this.host.removeEventListener('pointercancel', this.onCancel);
    this.host.removeEventListener('pointerleave', this.onLeave);
    this.host.removeEventListener('click', this.onHostClick);
    this.host.replaceChildren();
  }

  private spec(): Partial<MotionScene> {
    const p = this.puzzle;
    return {
      fold: this.fold, snips: this.snips, sheet: p.colour, seed: p.seed, lamps: p.lamps, pins: p.pins,
      ghosts: p.ghosts || this.ghostsOn, creases: true, wedgeRotation: this.pose(),
    };
  }

  /**
   * In a portrait stage the eighth wedge stands on its tip, as the round folds already do,
   * so it fills the phone (the play mockup's pose). Elsewhere the renderer's own pose is used.
   */
  private pose(): number | undefined {
    return poseFor(this.fold, this.width, this.height);
  }

  /** Take the fold and snips from the game. Draws nothing. */
  sync(fold: FoldId | null, snips: readonly Snip[]): void {
    const next = fold ?? this.fold;
    const foldChanged = next !== this.fold;
    this.fold = next;
    this.snips = snips.map((s) => [s[0], s[1]]);
    this.motion?.setScene(this.spec());
    if (foldChanged) this.layoutTicks();
  }

  // ── still views ───────────────────────────────────────────────────────────

  /** Draw a resting view at once, with no motion. */
  show(view: StageView): void {
    this.view = view;
    if (!this.motion) return;
    if (view === 'sheet') {
      this.motion.setScene({ ...this.spec(), snips: [], creases: false });
      this.motion.still('unfolded');
    } else {
      this.motion.setScene(this.spec());
      if (view === 'wedge') this.motion.still('folded', { lattice: true });
      else this.motion.still('unfolded');
    }
    this.clearPick();
    this.refresh();
  }

  /** Put the pencil ghosts of lamps and pins on the wedge, whatever the day says. */
  showGhosts(): void {
    if (this.ghostsOn || this.puzzle.ghosts) return;
    this.ghostsOn = true;
    if (!this.host.classList.contains('is-moving')) this.show(this.view);
  }

  /** Warm the sprites for the next unfold while the player is thinking. */
  warm(): void {
    if (!this.motion) return;
    this.motion.setScene(this.spec());
    void this.motion.prepareIdle();
  }

  // ── motion ────────────────────────────────────────────────────────────────

  private async run(start: () => void): Promise<boolean> {
    const mine = ++this.runId;
    this.clearPick();
    this.host.classList.add('is-moving');
    this.paintOver();
    start();
    const superseded = new Promise<void>((r) => { this.endRun = r; });
    await Promise.race([this.motion.timeline.play(), superseded]);
    if (mine !== this.runId) return false;   // a newer move, or a rebuild, took over
    this.host.classList.remove('is-moving');
    return true;
  }

  /** A fresh, uncreased sheet slides onto the board. */
  async sheetIn(): Promise<void> {
    this.snips = [];
    this.view = 'sheet';
    this.goal = 'sheet';
    this.refresh();
    await this.run(() => { this.motion.setScene({ ...this.spec(), snips: [] }); this.motion.sheetIn({ autoplay: false }); });
    this.goal = null;
    this.refresh();
  }

  /** Flat sheet to folded wedge, fold by fold. */
  async foldUp(fold?: FoldId): Promise<void> {
    if (fold && fold !== this.fold) { this.fold = fold; this.layoutTicks(); }
    this.view = 'sheet';
    this.goal = 'wedge';
    this.refresh();
    const ok = await this.run(() => {
      this.motion.setScene(this.spec());
      this.motion.fold(null, { autoplay: false, lattice: true } as never);
    });
    this.goal = null;
    if (ok) this.show('wedge'); else this.view = 'wedge';
  }

  /**
   * Scissors run a to b. Resolves `through` when the blades are through (input can
   * come back) and `done` when the offcuts have landed.
   */
  cut(a: string, b: string): { through: Promise<void>; done: Promise<void> } {
    const before = this.snips;
    this.snips = [...before, [a, b]];
    let release!: () => void;
    const through = new Promise<void>((r) => { release = r; });
    // once the blades are through, the marks are live again while the scraps are still falling
    const off = this.motion.timeline.on('snip:through', () => {
      off();
      this.host.classList.remove('is-moving');
      this.refresh();
      release();
    });
    const done = this.run(() => {
      this.motion.setScene({ ...this.spec(), snips: before });
      this.motion.snipCut(a, b, undefined, { autoplay: false, lattice: true });
    }).then(() => { off(); release(); this.refresh(); });
    return { through, done };
  }

  /** The reveal. With `lock`, the score tag is stamped down after the lamps and pins. */
  async unfold(lock?: { text: string; note: string; underPar: boolean }): Promise<void> {
    this.goal = 'flake';
    await this.run(() => {
      this.motion.setScene(this.spec());
      this.motion.unfold(null, null, { autoplay: false, lattice: true, ...(lock ? { lock: true, ...lock } : {}) } as never);
    });
    this.goal = null;
    this.view = 'flake';   // the last frame stays as it is: it may carry the score tag
    this.refresh();
  }

  // ── lattice and overlay ───────────────────────────────────────────────────

  setInput(mode: StageInput, o: { allowed?: string[] | null; pulse?: string[] } = {}): void {
    this.input = mode;
    this.allowed = o.allowed ? new Set(o.allowed) : null;
    this.pulse = o.pulse ?? [];
    this.host.dataset.input = mode;
    this.clearPick();
    this.refresh();
  }

  /** Ring these pins' marks on the folded sheet: the cuts so far have taken the paper under them. */
  flagPins(points: readonly (readonly [number, number])[]): void {
    const key = JSON.stringify(points);
    if (key === JSON.stringify(this.flagged)) return;
    this.flagged = points.map((q) => [q[0], q[1]]);
    this.paintOver();
  }

  /** Lift a first mark that has been placed, so no snip is left half made. */
  letGo(): void {
    if (this.selected === null) return;
    this.clearPick();
    this.refresh();
  }

  /** Pixel position of a sheet point in the unfolded view (for callouts). */
  sheetToPx(p: [number, number]): [number, number] {
    const v = paper.makeView({ width: this.width, height: this.height, points: [[-1, -1], [1, 1]], padding: Math.min(this.width, this.height) * 0.06 });
    return v.toPx(p);
  }

  private layoutTicks(): void {
    if (!this.tickLayer) return;
    const scene = paper.buildFlakeScene({ fold: this.fold, state: 'folded', width: this.width, height: this.height, board: false, ghosts: false, rotation: this.pose() });
    this.foldView = scene.view;
    this.tickLayer.replaceChildren();
    this.ticks = (scene.lattice ?? []).map((p, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'tick';
      el.style.left = `${(100 * p.x) / this.width}%`;
      el.style.top = `${(100 * p.y) / this.height}%`;
      el.dataset.id = p.id;
      el.setAttribute('aria-label', `Mark ${i + 1}, on ${KIND_LABEL[p.kind] ?? 'the sheet'}`);
      el.addEventListener('click', (e) => this.onTickClick(p.id, e));
      this.tickLayer.append(el);
      return { id: p.id, kind: p.kind, x: p.x, y: p.y, el };
    });
  }

  private usable(id: string): boolean {
    return !this.allowed || this.allowed.has(id);
  }

  /** Bring tick buttons and the overlay in line with the current state. */
  private refresh(): void {
    if (!this.tickLayer) return;
    const live = this.view === 'wedge' && this.input !== 'none' && !this.host.classList.contains('is-moving');
    this.tickLayer.hidden = !live;
    for (const t of this.ticks) {
      const on = live && this.usable(t.id);
      t.el.disabled = !on;
      t.el.classList.toggle('tick--pulse', on && this.pulse.includes(t.id) && this.selected !== t.id);
      t.el.classList.toggle('tick--under-finger', on && this.candidate === t.id && this.candidate !== this.selected);
      t.el.classList.toggle('tick--sel', on && this.selected === t.id);
      t.el.setAttribute('aria-pressed', String(this.selected === t.id));
    }
    this.paintOver();
  }

  private paintOver(): void {
    const g = this.over?.getContext('2d');
    if (!g || !this.motion) return;
    const dpr = this.motion.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.over.width, this.over.height);
    if (this.host.classList.contains('is-moving')) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (this.view === 'wedge' && this.foldView && this.pulse.length && !this.selected && this.input !== 'none') {
      // the suggested pair: the renderer's own highlight, so the two marks to tap are plain even between pulses
      const fold = geo.getFold(this.fold);
      const pts = this.pulse.map((id) => fold.latticeById.get(id)).filter((q) => q !== undefined);
      // the cut between them, drawn the way a snip being aimed is drawn, so it reads as a cut and not two dots
      const line = pts.length === 2 ? paper.previewNodes(this.foldView.toPx([pts[0]!.x, pts[0]!.y]), this.foldView.toPx([pts[1]!.x, pts[1]!.y])) : [];
      paper.paintScene(g, [...line, ...paper.latticeNodes({ wedge: fold.wedge, lattice: pts }, this.foldView, { selected: pts.map((q) => q.id) })]);
    }

    if (this.view === 'wedge' && this.foldView && this.flagged.length) {
      // a pin that has lost its paper: a broken warning ring round its mark, where the player is looking
      const v = this.foldView;
      const r = v.scale * 0.075;
      const rings: paper.SceneNode[] = [];
      for (const q of this.flagged) {
        const w = geo.mapToWedge(this.fold, q);
        const [x, y] = v.toPx([w.x, w.y]);
        rings.push({ t: 'path', d: `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`, stroke: paper.TOKENS.warn, w: Math.max(2, r * 0.22), dash: [r * 0.5, r * 0.32], cap: 'butt' } as paper.SceneNode);
      }
      paper.paintScene(g, rings);
    }

    if (this.view === 'wedge' && this.foldView && this.selected) {
      const fold = geo.getFold(this.fold);
      const a = fold.latticeById.get(this.selected);
      const b = this.candidate && this.candidate !== this.selected ? fold.latticeById.get(this.candidate) : undefined;
      if (a) {
        const nodes: paper.SceneNode[] = [];
        if (b) nodes.push(...paper.previewNodes(this.foldView.toPx([a.x, a.y]), this.foldView.toPx([b.x, b.y])));
        // the renderer's own highlight for a chosen point, drawn for just these points
        const pts = b ? [a, b] : [a];
        nodes.push(...paper.latticeNodes({ wedge: fold.wedge, lattice: pts }, this.foldView, { selected: [a.id], hover: b ? b.id : null }));
        paper.paintScene(g, nodes);
      }
    }

    if (this.view === 'flake' || this.view === 'sheet') {
      // Identity rule: a covered lamp is an ink ring. The renderer paints the warm bloom
      // through the paper; the ring goes on top so the state is a shape (as in build-art.mjs).
      const snips = this.view === 'sheet' ? [] : this.snips;
      const flake = geo.unfold(this.fold, geo.applySnips(this.fold, snips));
      const ev = geo.evaluate(flake, this.puzzle.lamps, this.puzzle.pins);
      const v = paper.makeView({ width: this.width, height: this.height, points: [[-1, -1], [1, 1]], padding: Math.min(this.width, this.height) * 0.06 });
      const r = v.scale * 0.062;
      const nodes: paper.SceneNode[] = [];
      ev.lamps.forEach((l) => {
        if (!l.covered) return;   // an uncovered lamp is drawn by the renderer: lit in a hole, dim in the open
        const [x, y] = v.toPx([l.x, l.y]);
        nodes.push({ t: 'path', d: `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`, stroke: paper.TOKENS.ink, w: r * 0.42 });
      });
      paper.paintScene(g, nodes);
    }
  }

  // ── picking two points ────────────────────────────────────────────────────

  private clearPick(): void {
    if (this.selected !== null) this.opts.onPoint?.(null);
    this.selected = null;
    this.candidate = null;
    this.pointerDown = false;
  }

  private choose(id: string): void {
    if (!this.usable(id)) return;
    if (this.selected === null) {
      this.selected = id;
      this.candidate = null;
      audio.tap(false);
      this.opts.onPoint?.(id);
      this.refresh();
      return;
    }
    if (this.selected === id) {
      this.selected = null;
      this.candidate = null;
      this.opts.onPoint?.(null);
      this.refresh();
      return;
    }
    const a = this.selected;
    this.selected = null;
    this.candidate = null;
    audio.tap(true);
    this.refresh();
    this.opts.onPoint?.(null);   // the first mark is spent, not waiting any more
    this.opts.onSnip(a, id);
  }

  private nearest(e: { clientX: number; clientY: number }): string | null {
    const box = this.host.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let best: Tick | null = null, bd = Infinity;
    for (const t of this.ticks) {
      if (!this.usable(t.id)) continue;
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < bd) { bd = d; best = t; }
    }
    // generous: a finger covers the mark it is aiming at
    return best && bd <= 34 ? best.id : null;
  }

  private get touchLive(): boolean {
    return this.input === 'touch' && this.view === 'wedge' && !this.host.classList.contains('is-moving');
  }

  private onDown = (e: PointerEvent): void => {
    if (!this.touchLive || !e.isPrimary) return;
    this.pointerDown = true;
    this.candidate = this.nearest(e);
    this.refresh();
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.touchLive || !e.isPrimary) return;
    if (!this.pointerDown && e.pointerType !== 'mouse') return;
    const id = this.nearest(e);
    if (id !== this.candidate) { this.candidate = id; this.refresh(); }
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.touchLive || !e.isPrimary || !this.pointerDown) return;
    this.pointerDown = false;
    const id = this.nearest(e);
    this.candidate = e.pointerType === 'mouse' ? id : null;
    if (id) this.choose(id);
    else { if (this.allowed) this.opts.onMiss?.(); this.refresh(); }
  };

  /**
   * Feed post (taps only, so the feed can still scroll): a tap goes to the mark nearest
   * to where it landed. Marks can sit closer together than a fingertip there, and the
   * nearest one is a fairer answer than whichever button happened to be on top.
   */
  private onHostClick = (e: MouseEvent): void => {
    if (this.input !== 'taps' || byKeyboard(e) || this.view !== 'wedge' || this.host.classList.contains('is-moving')) return;
    const id = this.nearest(e);
    if (id) this.choose(id);
    else if (this.allowed) this.opts.onMiss?.();
  };

  private onCancel = (): void => {
    this.pointerDown = false;
    this.candidate = null;
    this.refresh();
  };

  private onLeave = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && this.candidate) { this.candidate = null; this.refresh(); }
  };

  /** Only keyboard activation comes through the mark buttons themselves; taps and touches are resolved by position. */
  private onTickClick(id: string, e: MouseEvent): void {
    if (this.view !== 'wedge' || this.input === 'none' || this.host.classList.contains('is-moving')) return;
    if (byKeyboard(e)) this.choose(id);
  }
}
