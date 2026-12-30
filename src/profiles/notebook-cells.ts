import { Cell, CodeCell, ICellModel } from '@jupyterlab/cells';
import { Notebook, NotebookActions, NotebookPanel } from '@jupyterlab/notebook';
import {
  LabIcon,
  checkIcon,
  editIcon,
  ellipsesIcon,
  runIcon,
  stopIcon
} from '@jupyterlab/ui-components';
import { CommandRegistry } from '@lumino/commands';
import { IMobileLayout } from '../tokens';
import { CellToolbarItems } from './notebook-toolbars';
import { CellRunner } from './notebook-runner';
import { notify } from '../core/notify';

/** Play-and-scroll icon for Autorun. */
export const autorunIcon = new LabIcon({
  name: 'jupyterlab-mobile:autorun',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g class="jp-icon3" fill="#616161"><path d="M8.5 3v9.5l7.5-4.75z"/><path d="M4.6 14.2 12 19.4l7.4-5.2-1.2-1.6L12 17l-6.2-4.4z"/></g></svg>'
});

export interface INotebookMobileOptions {
  commands: CommandRegistry;
  layout: IMobileLayout;
  runner: CellRunner;
  actions: CellToolbarItems;
  /** Open the cell menu (⋯) for the active cell. */
  openCellSheet: () => void;
  /** Called when Autorun is switched on or off for a notebook. */
  onAutorunChanged: () => void;
}

/**
 * Notebook-specific mobile behaviour:
 * - a row of actions on each cell (Run on every code cell; Edit/Done and ⋯
 *   on the active cell; buttons other extensions add);
 * - Autorun: code cells run in notebook order as they scroll into the
 *   upper part of the screen, paced so they can be followed.
 */
export class NotebookMobile {
  private _panel: NotebookPanel | null = null;
  private _heads = new WeakMap<Cell, HTMLElement>();
  private _autorun = new WeakSet<NotebookPanel>();
  /** Cell models executed since the kernel (re)started, per notebook. */
  private _executed = new WeakMap<NotebookPanel, WeakSet<ICellModel>>();
  private _watched = new WeakSet<NotebookPanel>();
  private _raf = 0;
  private _programmaticScroll = 0;

  constructor(private _opts: INotebookMobileOptions) {
    // Cells run any way count as executed, so Autorun won't repeat them.
    NotebookActions.executed.connect((_, args) => {
      const panel = this._panelOf(args.notebook);
      if (panel) {
        this._markExecuted(panel, args.cell);
      }
    });
    _opts.runner.ran.connect((_, { panel, cell }) => this._markExecuted(panel, cell));
    _opts.actions.changed.connect(() => this._refreshExtras());
    window.addEventListener('resize', () => this._refreshExtras());
  }

  get panel(): NotebookPanel | null {
    return this._panel;
  }

  isAutorun(panel: NotebookPanel | null = this._panel): boolean {
    return !!panel && this._autorun.has(panel);
  }

  /** Start managing a notebook (it became the current document). */
  attach(panel: NotebookPanel): void {
    if (this._panel === panel) {
      this._ensureHeads();
      return;
    }
    this.detach();
    this._panel = panel;
    panel.content.model?.cells.changed.connect(this._onCellsChanged, this);
    panel.content.modelChanged.connect(this._onCellsChanged, this);
    panel.content.activeCellChanged.connect(this._refreshExtras, this);
    panel.content.activeCellChanged.connect(this._placeMarkdownHead, this);
    panel.sessionContext.kernelChanged.connect(this._refreshExtras, this);
    const outer = panel.content.outerNode;
    outer.addEventListener('scroll', this._onScroll, { passive: true });
    outer.addEventListener('touchstart', this._onTouchStart, { passive: true });
    outer.addEventListener('touchmove', this._onTouchMove, { passive: true });
    outer.addEventListener('wheel', this._onWheel, { passive: true });
    this._lastTop = outer.scrollTop;
    if (!this._watched.has(panel)) {
      this._watched.add(panel);
      // A restarted kernel has run nothing: Autorun starts over.
      const reset = () => {
        this._executed.set(panel, new WeakSet());
        this._opts.runner.cancel(panel);
      };
      panel.sessionContext.statusChanged.connect((_, status) => {
        if (status === 'restarting' || status === 'autorestarting') {
          reset();
        }
      });
      panel.sessionContext.kernelChanged.connect(reset);
    }
    this._ensureHeads();
    this._scheduleCheck();
  }

  /** Stop managing the current notebook (another document became current). */
  detach(): void {
    const panel = this._panel;
    if (!panel) {
      return;
    }
    panel.content.model?.cells.changed.disconnect(this._onCellsChanged, this);
    panel.content.modelChanged.disconnect(this._onCellsChanged, this);
    panel.content.activeCellChanged.disconnect(this._refreshExtras, this);
    panel.content.activeCellChanged.disconnect(this._placeMarkdownHead, this);
    this._restoreMarkdownHead();
    panel.sessionContext.kernelChanged.disconnect(this._refreshExtras, this);
    const outer = panel.content.outerNode;
    outer.removeEventListener('scroll', this._onScroll);
    outer.removeEventListener('touchstart', this._onTouchStart);
    outer.removeEventListener('touchmove', this._onTouchMove);
    outer.removeEventListener('wheel', this._onWheel);
    this._charge = 0;
    this._panel = null;
  }

  /** Remove one notebook's cell action rows (mobile layout ended for it). */
  removeFor(panel: NotebookPanel): void {
    if (this._panel === panel) {
      this.detach();
    }
    this._autorun.delete(panel);
    this._opts.runner.cancel(panel);
    if (panel.isDisposed) {
      return;
    }
    for (const cell of panel.content.widgets) {
      this._heads.get(cell)?.remove();
      this._heads.delete(cell);
      cell.node.classList.remove('jpm-has-head');
    }
    panel.node.querySelectorAll('.jpm-cellhead').forEach(h => h.remove());
  }

  // ------------------------------------------------------------ cell rows

  private _onCellsChanged(): void {
    // New cell widgets exist once the notebook has processed the change.
    requestAnimationFrame(() => {
      this._ensureHeads();
      this._scheduleCheck();
    });
  }

  private _ensureHeads(): void {
    const nb = this._panel?.content;
    if (!nb) {
      return;
    }
    for (const cell of nb.widgets) {
      const existing = this._heads.get(cell);
      if (existing && this._floating?.head === existing) {
        continue;
      }
      if (!existing || !cell.node.contains(existing)) {
        this._heads.set(cell, this._createHead(cell));
      }
    }
    this._refreshExtras();
  }

  /** markdownButtons: "bottom": the active markdown/raw cell's buttons
   * move to a holder at the bottom of the notebook, never over the text. */
  private _floating: { cell: Cell; head: HTMLElement } | null = null;

  private _placeMarkdownHead(): void {
    this._restoreMarkdownHead();
    const panel = this._panel;
    const cell = panel?.content.activeCell;
    if (
      !panel ||
      !cell ||
      cell instanceof CodeCell ||
      this._opts.layout.setting<string>('markdownButtons') !== 'bottom'
    ) {
      return;
    }
    const head = this._heads.get(cell);
    if (!head) {
      return;
    }
    let host = panel.node.querySelector<HTMLElement>(':scope > .jpm-mdhost');
    if (!host) {
      host = document.createElement('div');
      host.className = 'jpm-mdhost';
      panel.node.appendChild(host);
    }
    host.appendChild(head);
    this._floating = { cell, head };
  }

  private _restoreMarkdownHead(): void {
    const f = this._floating;
    this._floating = null;
    if (f && !f.cell.isDisposed) {
      f.cell.node.appendChild(f.head);
    } else {
      f?.head.remove();
    }
  }

  /** Buttons from JupyterLab's cell toolbar (other extensions' "Cell" items). */
  private _refreshExtras(): void {
    const panel = this._panel;
    if (!panel) {
      return;
    }
    const actions = this._opts.actions;
    const active = panel.content.activeCell;
    for (const cell of panel.content.widgets) {
      const slot = this._heads.get(cell)?.querySelector<HTMLElement>('.jpm-cellhead-extra');
      if (!slot) {
        continue;
      }
      const { shown } = actions.buttonsFor(cell === active);
      const states = shown.map(b => ({
        b,
        label: actions.label(b),
        on: actions.toggled(b),
        enabled: actions.enabled(b)
      }));
      const key = states
        .map(x => `${x.b.id}:${x.label}:${x.on ? 1 : 0}:${x.enabled ? 1 : 0}`)
        .join('|');
      if (slot.dataset.key === key) {
        continue;
      }
      slot.dataset.key = key;
      slot.textContent = '';
      for (const { b, label, on, enabled } of states) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `jpm-cellbtn jpm-cellbtn-x jpm-cellbtn-x-${b.id.replace(/[^\w-]/g, '-')}`;
        btn.setAttribute('aria-label', label);
        btn.title = label;
        btn.disabled = !enabled;
        if (actions.isToggleable(b)) {
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        const span = document.createElement('span');
        actions.icon(b).element({ container: span });
        btn.appendChild(span);
        btn.addEventListener('click', () => {
          this._activate(cell);
          actions.run(b);
          window.setTimeout(() => this._refreshExtras(), 0);
        });
        slot.appendChild(btn);
      }
    }
  }

  private _createHead(cell: Cell): HTMLElement {
    const head = document.createElement('div');
    head.className = 'jpm-cellhead';
    // Keep the notebook from starting a drag or a selection, and keep the
    // keyboard up if another cell is being edited.
    head.addEventListener('mousedown', e => {
      e.stopPropagation();
      e.preventDefault();
    });
    head.addEventListener('pointerdown', e => e.stopPropagation());

    const btn = (cls: string, label: string, icons: [LabIcon, string][]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `jpm-cellbtn ${cls}`;
      b.setAttribute('aria-label', label);
      b.title = label;
      for (const [icon, iconCls] of icons) {
        const span = document.createElement('span');
        span.className = iconCls;
        icon.element({ container: span });
        b.appendChild(span);
      }
      head.appendChild(b);
      return b;
    };

    if (cell instanceof CodeCell) {
      btn('jpm-cellbtn-run', 'Run this cell', [
        [runIcon, 'jpm-i-run'],
        [stopIcon, 'jpm-i-stop']
      ]).addEventListener('click', () => this._runCell(cell));
      cell.model.stateChanged.connect((_, args) => {
        if (args.name === 'executionState') {
          head.classList.toggle(
            'jpm-mod-running',
            (args.newValue as unknown) === 'running'
          );
        }
      });
      head.classList.toggle(
        'jpm-mod-running',
        cell.model.executionState === 'running'
      );
    }
    const extra = document.createElement('span');
    extra.className = 'jpm-cellhead-extra';
    head.appendChild(extra);
    btn('jpm-cellbtn-edit', 'Edit this cell', [
      [editIcon, 'jpm-i-edit'],
      [checkIcon, 'jpm-i-done']
    ]).addEventListener('click', () => this._editCell(cell));
    btn('jpm-cellbtn-more', 'Cell actions', [
      [ellipsesIcon, 'jpm-i-more']
    ]).addEventListener('click', () => {
      this._activate(cell);
      this._opts.openCellSheet();
    });

    cell.node.appendChild(head);
    cell.node.classList.add('jpm-has-head');
    return head;
  }

  /** Make a cell the active one without scrolling the notebook. */
  private _activate(cell: Cell): boolean {
    const nb = this._panel?.content;
    if (!nb) {
      return false;
    }
    const i = nb.widgets.indexOf(cell);
    if (i < 0) {
      return false;
    }
    const top = nb.outerNode.scrollTop;
    nb.activeCellIndex = i;
    nb.deselectAll();
    nb.outerNode.scrollTop = top;
    return true;
  }

  private _runCell(cell: CodeCell): void {
    const panel = this._panel;
    if (!panel) {
      return;
    }
    if (cell.model.executionState === 'running' || this._opts.runner.isQueued(cell)) {
      this.cancel(panel);
      void this._opts.commands.execute('notebook:interrupt-kernel');
      return;
    }
    if (this._activate(cell)) {
      const nb = panel.content;
      const top = nb.outerNode.scrollTop;
      void this._opts.commands.execute('notebook:run-cell').then(() => {
        // "Run" stays put: keep the cell where the user's thumb is.
        nb.outerNode.scrollTop = top;
      });
    }
  }

  private _editCell(cell: Cell): void {
    const nb = this._panel?.content;
    if (!nb) {
      return;
    }
    if (nb.mode === 'edit' && nb.activeCell === cell) {
      void this._opts.commands.execute('notebook:enter-command-mode');
      return;
    }
    this._activate(cell);
    void this._opts.commands.execute('notebook:enter-edit-mode');
    // Synchronous focus: iOS opens the keyboard only inside the tap handler.
    cell.editor?.focus();
  }

  // ------------------------------------------------------------ autorun

  setAutorun(on: boolean, panel: NotebookPanel | null = this._panel): void {
    if (!panel) {
      return;
    }
    if (on) {
      this._autorun.add(panel);
      this._runVisible = true;
      this._charge = 0;
      notify(
        this._resistance()
          ? 'Autorun on: scroll on past a cell to run it'
          : 'Autorun on: each cell runs once all of it is on screen',
        { duration: 2600 }
      );
      this._scheduleCheck();
    } else {
      this._autorun.delete(panel);
      this._opts.runner.cancel(panel);
      this._markNext(panel);
    }
    this._opts.onAutorunChanged();
  }

  /** Stop: drop queued cells and turn Autorun off (caller interrupts). */
  cancel(panel: NotebookPanel | null = this._panel): void {
    if (!panel) {
      return;
    }
    const wasOn = this._autorun.delete(panel);
    this._opts.runner.cancel(panel);
    this._markNext(panel);
    if (wasOn) {
      this._opts.onAutorunChanged();
    }
  }

  /** Re-check after something other than scrolling (e.g. editing ended). */
  check(): void {
    this._scheduleCheck();
  }

  // Autorun with resistance: once the next cell is on screen in full, it
  // runs after you keep scrolling down a little further (setting
  // autorunResistance, in px). The ring around its Run button fills as you
  // do, and empties again if you stop or scroll back. With no resistance,
  // cells run when scrolling pauses, as soon as they're on screen.

  /** Downward scrolling (px) counted towards the next cell. */
  private _charge = 0;
  private _lastTop = -1;
  private _decayTimer = 0;
  private _touchY: number | null = null;
  /** Run what's on screen at the next check (Autorun just turned on). */
  private _runVisible = false;

  private _resistance(): number {
    return Math.max(0, this._opts.layout.setting<number>('autorunResistance') ?? 96);
  }

  private _onScroll = (): void => {
    const user = Date.now() - this._programmaticScroll > 300;
    if (user) {
      this._opts.runner.noteUserScroll();
    }
    const panel = this._panel;
    if (!panel) {
      return;
    }
    const top = panel.content.outerNode.scrollTop;
    const delta = this._lastTop < 0 ? 0 : top - this._lastTop;
    this._lastTop = top;
    if (!this._autorun.has(panel)) {
      return;
    }
    if (this._resistance() > 0) {
      if (user) {
        this._feed(delta);
      }
      return;
    }
    // Start cells when scrolling pauses, not the moment they're on screen.
    window.clearTimeout(this._scrollTimer);
    this._scrollTimer = window.setTimeout(
      () => this._scheduleCheck(),
      Math.min(this._opts.layout.setting<number>('autorunPace') ?? 350, 350)
    );
  };

  /** At the end of the notebook there is no more to scroll: a finger (or
   * wheel) still pushing up counts, at half rate. */
  private _onTouchStart = (e: TouchEvent): void => {
    this._touchY = e.touches.length === 1 ? e.touches[0].clientY : null;
  };

  private _onTouchMove = (e: TouchEvent): void => {
    if (this._touchY === null || e.touches.length !== 1) {
      return;
    }
    const y = e.touches[0].clientY;
    const push = this._touchY - y;
    this._touchY = y;
    if (push > 0 && this._atEnd()) {
      this._feed(push / 2);
    }
  };

  private _onWheel = (e: WheelEvent): void => {
    if (e.deltaY > 0 && this._atEnd()) {
      this._feed(e.deltaY / 2);
    }
  };

  private _atEnd(): boolean {
    const o = this._panel?.content.outerNode;
    return !!o && o.scrollTop + o.clientHeight >= o.scrollHeight - 2;
  }

  /** Count scrolling towards the next cell; run it once it's enough. */
  private _feed(delta: number): void {
    const panel = this._panel;
    const limit = this._resistance();
    if (!panel || !this._autorun.has(panel) || !limit || this._opts.layout.isEditing) {
      return;
    }
    const frontier = this._frontier(panel);
    let next = this._nextIndex(panel);
    if (next < 0) {
      return;
    }
    if (delta < 0 || next > frontier) {
      // Scrolling back, or the next cell isn't on screen in full yet.
      this._charge = delta < 0 ? Math.max(0, this._charge + 2 * delta) : 0;
    } else {
      this._charge += delta;
      while (next >= 0 && next <= frontier && this._charge >= limit) {
        this._charge -= limit;
        this._queue(panel, next);
        next = this._nextIndex(panel);
      }
      if (next < 0 || next > frontier) {
        this._charge = 0;
      }
    }
    this._markNext(panel);
    // Let go, and the ring empties again.
    window.clearTimeout(this._decayTimer);
    if (this._charge > 0) {
      this._decayTimer = window.setTimeout(() => {
        this._charge = 0;
        if (this._panel) {
          this._markNext(this._panel);
        }
      }, 700);
    }
  }

  private _scrollTimer = 0;

  private _scheduleCheck(): void {
    if (this._raf) {
      return;
    }
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this._check();
    });
  }

  /**
   * The last cell that has been on screen in full: its bottom edge is
   * visible above the bars (a cell taller than the screen counts once its
   * top reaches the upper quarter). Cells above it count as seen too.
   */
  private _frontier(panel: NotebookPanel): number {
    const nb = panel.content;
    const outer = nb.outerNode.getBoundingClientRect();
    const bars = this._opts.layout.barsTop;
    const bottom = bars > outer.top ? Math.min(outer.bottom, bars) : outer.bottom;
    const visible = bottom - outer.top;
    // Cells windowed out of the DOM above the first rendered one have
    // already been scrolled past.
    const first = nb.widgets.findIndex(c => c.node.isConnected);
    let frontier = first > 0 ? first - 1 : -1;
    nb.widgets.forEach((cell, i) => {
      if (cell.node.isConnected) {
        const r = cell.node.getBoundingClientRect();
        const whole = r.bottom <= bottom + 1;
        const tall = r.height > visible * 0.9 && r.top <= outer.top + visible * 0.25;
        if (r.height && (whole || tall)) {
          frontier = Math.max(frontier, i);
        }
      }
    });
    return frontier;
  }

  /** The first code cell Autorun hasn't run or queued yet (-1: none). */
  private _nextIndex(panel: NotebookPanel): number {
    const done = this._executedSet(panel);
    return panel.content.widgets.findIndex(
      c => c instanceof CodeCell && !done.has(c.model) && !this._opts.runner.isQueued(c)
    );
  }

  /** Run, in order, every code cell up to `upto` not run or queued yet. */
  private _queue(panel: NotebookPanel, upto: number): void {
    const done = this._executedSet(panel);
    const todo: CodeCell[] = [];
    for (let i = 0; i <= upto; i++) {
      const cell = panel.content.widgets[i];
      if (cell instanceof CodeCell && !done.has(cell.model) && !this._opts.runner.isQueued(cell)) {
        todo.push(cell);
      }
    }
    if (!todo.length) {
      return;
    }
    void this._opts.runner
      .run(panel, todo, {
        follow: 'gentle',
        pace: this._opts.layout.setting<number>('autorunPace') ?? 350,
        failToast: c => `Autorun stopped: cell [${c.model.executionCount ?? '?'}] failed.`
      })
      .then(ok => {
        if (!ok && this._autorun.has(panel)) {
          this._autorun.delete(panel);
          this._opts.runner.cancel(panel);
          this._charge = 0;
          this._markNext(panel);
          this._opts.onAutorunChanged();
        } else {
          this._markNext(panel);
        }
      });
  }

  /**
   * Run what's due and mark the next cell. Without resistance, every cell
   * on screen in full is due; with it, only right after Autorun turns on.
   */
  private _check(): void {
    const panel = this._panel;
    if (!panel || !this._autorun.has(panel)) {
      return;
    }
    // Typing: don't run cells while the user is editing.
    if (this._opts.layout.isEditing) {
      return;
    }
    if (this._runVisible || !this._resistance()) {
      this._runVisible = false;
      this._queue(panel, this._frontier(panel));
    }
    this._markNext(panel);
  }

  /**
   * Mark the code cell Autorun runs next: a faint ring around its Run
   * button, which fills as you scroll on (`--jpm-charge`, 0 to 1).
   */
  private _markNext(panel: NotebookPanel): void {
    const on = this._autorun.has(panel);
    const i = on ? this._nextIndex(panel) : -1;
    const next = i >= 0 ? panel.content.widgets[i] : null;
    const limit = this._resistance();
    for (const c of panel.content.widgets) {
      const is = c === next;
      if (c.hasClass('jpm-mod-autorun-next') !== is) {
        c.toggleClass('jpm-mod-autorun-next', is);
        const run = this._heads.get(c)?.querySelector<HTMLElement>('.jpm-cellbtn-run');
        if (run) {
          run.title = is
            ? limit
              ? 'Autorun runs this cell when you scroll on once all of it is on screen'
              : 'Autorun runs this cell once all of it is on screen'
            : 'Run this cell';
        }
      }
      if (!is) {
        c.node.style.removeProperty('--jpm-charge');
      }
    }
    if (next) {
      next.node.style.setProperty(
        '--jpm-charge',
        limit ? String(Math.min(1, this._charge / limit)) : '0'
      );
    }
  }

  private _executedSet(panel: NotebookPanel): WeakSet<ICellModel> {
    let s = this._executed.get(panel);
    if (!s) {
      s = new WeakSet();
      this._executed.set(panel, s);
    }
    return s;
  }

  private _markExecuted(panel: NotebookPanel, cell: Cell): void {
    this._executedSet(panel).add(cell.model);
  }

  private _panelOf(nb: Notebook): NotebookPanel | null {
    let p = nb.parent;
    while (p && !(p instanceof NotebookPanel)) {
      p = p.parent;
    }
    return p as NotebookPanel | null;
  }
}
