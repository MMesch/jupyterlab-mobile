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
import { CellActions } from './notebook-actions';
import { CellMarks } from './notebook-marks';
import { CellRunner } from './notebook-runner';
import { IRunPlan, RunPlanClient } from './run-plan';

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
  marks: CellMarks;
  planner: RunPlanClient;
  actions: CellActions;
  /** Open the cell menu (⋯) for the active cell. */
  openCellSheet: () => void;
  /** Called when Autorun is switched on or off for a notebook. */
  onAutorunChanged: () => void;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Notebook-specific mobile behaviour:
 * - a row of actions on each cell (Run on every code cell, with a "+N"
 *   badge when the kernel says running it also runs other cells; Edit/Done
 *   and ⋯ on the active cell);
 * - Autorun: code cells run in notebook order as they scroll into the
 *   upper part of the screen, paced so they can be followed;
 * - run plans from the kernel: cells a cell needs run first, dependents
 *   re-run (with a flash) or marked out of date.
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
    _opts.planner.plan.connect((_, { panel, plan }) => void this._onPlan(panel, plan));
    _opts.actions.changed.connect(() => this._refreshExtras());
    window.addEventListener('resize', () => this._refreshExtras());
    _opts.planner.previewChanged.connect((_, panel) => {
      if (panel === this._panel) {
        this._refreshBadges();
      }
    });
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
    panel.content.outerNode.addEventListener('scroll', this._onScroll, {
      passive: true
    });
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
    this._opts.planner.watch(panel);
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
    panel.content.outerNode.removeEventListener('scroll', this._onScroll);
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
    this._opts.marks.clear(panel);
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
    this._refreshBadges();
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

  /** Extra buttons from other extensions (IMobileCellActions). */
  private _refreshExtras(): void {
    const panel = this._panel;
    if (!panel) {
      return;
    }
    const active = panel.content.activeCell;
    for (const cell of panel.content.widgets) {
      const slot = this._heads.get(cell)?.querySelector<HTMLElement>('.jpm-cellhead-extra');
      if (!slot) {
        continue;
      }
      const { shown } = this._opts.actions.buttonsFor(cell, panel, cell === active);
      const states = shown.map(b => ({
        b,
        on: this._opts.actions.toggled(b, cell, panel),
        enabled: this._opts.actions.enabled(b, cell, panel)
      }));
      const key = states.map(x => `${x.b.id}:${x.on ? 1 : 0}:${x.enabled ? 1 : 0}`).join('|');
      if (slot.dataset.key === key) {
        continue;
      }
      slot.dataset.key = key;
      slot.textContent = '';
      for (const { b, on, enabled } of states) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `jpm-cellbtn jpm-cellbtn-x jpm-cellbtn-x-${b.id.replace(/[^\w-]/g, '-')}`;
        btn.classList.toggle('jpm-mod-always', b.show === 'always');
        btn.setAttribute('aria-label', b.label);
        btn.title = b.label;
        btn.disabled = !enabled;
        if (b.isToggled || b.command) {
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        const span = document.createElement('span');
        b.icon.element({ container: span });
        btn.appendChild(span);
        btn.addEventListener('click', () => {
          this._activate(cell);
          this._opts.actions.run(b, cell, panel);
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

  /** "+N" on a Run button when running it also runs N other cells. */
  private _refreshBadges(): void {
    const panel = this._panel;
    if (!panel) {
      return;
    }
    for (const cell of panel.content.widgets) {
      const run = this._heads.get(cell)?.querySelector<HTMLElement>('.jpm-cellbtn-run');
      if (!run) {
        continue;
      }
      const p = this._opts.planner.preview(panel, cell.model.sharedModel.getId());
      const up = p?.before.length ?? 0;
      const down = p?.after.length ?? 0;
      run.dataset.extra = [up ? `↑${up}` : '', down ? `↓${down}` : ''].join('');
      const parts = [
        up ? `${plural(up, 'cell', 'cells')} above first` : '',
        down ? `${plural(down, 'cell', 'cells')} below after` : ''
      ].filter(Boolean);
      const label = parts.length ? `Run this cell, with ${parts.join(' and ')}` : 'Run this cell';
      run.setAttribute('aria-label', label);
      run.title = label;
    }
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

  private _cells(panel: NotebookPanel, ids: string[]): CodeCell[] {
    const out: CodeCell[] = [];
    for (const id of ids) {
      const cell = this._opts.marks.cellById(panel, id);
      if (cell instanceof CodeCell) {
        out.push(cell);
      }
    }
    return out;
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
    // The kernel told us what this cell needs: run that first.
    const preview = this._opts.planner.preview(panel, cell.model.sharedModel.getId());
    const before = preview ? this._cells(panel, preview.before) : [];
    if (before.length) {
      void this._opts.runner.run(panel, [...before, cell], {
        follow: 'always',
        startToast: `Running ${plural(before.length, 'cell', 'cells')} above first…`,
        failToast: () => 'A cell above failed.'
      });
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

  // ------------------------------------------------------------ run plans

  private async _onPlan(panel: NotebookPanel, plan: IRunPlan): Promise<void> {
    const runner = this._opts.runner;
    const from = this._opts.marks.cellById(panel, plan.from);
    if (plan.stale.length) {
      this._opts.marks.stale(panel, plan.stale);
    }
    // Cells already waiting to run (e.g. the user's own Run) aren't queued twice.
    const cells = this._cells(panel, plan.run).filter(
      c => c === from || !runner.isQueued(c)
    );
    if (!cells.length) {
      return;
    }
    // Act once the cell that produced the plan has finished.
    if (from instanceof CodeCell) {
      await finished(from);
    }
    if (plan.kind === 'prerequisites') {
      const above = cells.filter(c => c !== from).length;
      await runner.run(panel, cells, {
        follow: 'always',
        startToast: above ? `Running ${plural(above, 'cell', 'cells')} above first…` : undefined,
        failToast: () => 'A cell above failed.'
      });
    } else {
      await runner.run(panel, cells, {
        follow: 'gentle',
        flash: true,
        doneToast: `Updated ${plural(cells.length, 'cell', 'cells')}`
      });
    }
  }

  // ------------------------------------------------------------ autorun

  setAutorun(on: boolean, panel: NotebookPanel | null = this._panel): void {
    if (!panel) {
      return;
    }
    if (on) {
      this._autorun.add(panel);
      this._opts.layout.toast('Autorun on: cells run as you scroll to them', {
        duration: 2600
      });
      this._scheduleCheck();
    } else {
      this._autorun.delete(panel);
      this._opts.runner.cancel(panel);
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
    if (wasOn) {
      this._opts.onAutorunChanged();
    }
  }

  /** Re-check after something other than scrolling (e.g. editing ended). */
  check(): void {
    this._scheduleCheck();
  }

  private _onScroll = (): void => {
    if (Date.now() - this._programmaticScroll > 300) {
      this._opts.runner.noteUserScroll();
    }
    if (!this._panel || !this._autorun.has(this._panel)) {
      return;
    }
    // Start cells when scrolling pauses, not the moment they cross the line.
    window.clearTimeout(this._scrollTimer);
    this._scrollTimer = window.setTimeout(
      () => this._scheduleCheck(),
      Math.min(this._opts.layout.setting<number>('autorunPace') ?? 350, 350)
    );
  };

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

  /** Queue every not-yet-run code cell above the reading line, in order. */
  private _check(): void {
    const panel = this._panel;
    if (!panel || !this._autorun.has(panel)) {
      return;
    }
    // Typing: don't run cells while the user is editing.
    if (this._opts.layout.isEditing) {
      return;
    }
    const nb = panel.content;
    const outer = nb.outerNode.getBoundingClientRect();
    const line = outer.top + nb.outerNode.clientHeight * 0.6;
    // Cells windowed out of the DOM above the first rendered one have
    // already been scrolled past.
    const first = nb.widgets.findIndex(c => c.node.isConnected);
    let frontier = first > 0 ? first - 1 : -1;
    nb.widgets.forEach((cell, i) => {
      if (cell.node.isConnected) {
        const r = cell.node.getBoundingClientRect();
        if (r.height && r.top < line) {
          frontier = Math.max(frontier, i);
        }
      }
    });
    const done = this._executedSet(panel);
    const todo: CodeCell[] = [];
    for (let i = 0; i <= frontier; i++) {
      const cell = nb.widgets[i];
      if (
        cell instanceof CodeCell &&
        !done.has(cell.model) &&
        !this._opts.runner.isQueued(cell)
      ) {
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
          this._opts.onAutorunChanged();
        }
      });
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

/** Resolves when the cell is not running (now or once it finishes). */
function finished(cell: CodeCell): Promise<void> {
  if (cell.model.executionState !== 'running') {
    // It may not have started yet: give the kernel a moment.
    return new Promise(resolve =>
      window.setTimeout(() => {
        if (cell.model.executionState !== 'running') {
          resolve();
        } else {
          void finished(cell).then(resolve);
        }
      }, 50)
    );
  }
  return new Promise(resolve => {
    const on = (_: unknown, args: { name: string; newValue: unknown }) => {
      if (args.name === 'executionState' && args.newValue !== 'running') {
        cell.model.stateChanged.disconnect(on);
        resolve();
      }
    };
    cell.model.stateChanged.connect(on);
  });
}
