import { Notification } from '@jupyterlab/apputils';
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

/** Play-and-scroll icon for Autorun. */
export const autorunIcon = new LabIcon({
  name: 'jupyterlab-mobile:autorun',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g class="jp-icon3" fill="#616161"><path d="M8.5 3v9.5l7.5-4.75z"/><path d="M4.6 14.2 12 19.4l7.4-5.2-1.2-1.6L12 17l-6.2-4.4z"/></g></svg>'
});

export interface INotebookMobileOptions {
  commands: CommandRegistry;
  /** Open the cell menu (⋯) for the active cell. */
  openCellSheet: () => void;
  /** Called when Autorun is switched on or off for a notebook. */
  onAutorunChanged: () => void;
}

/**
 * Notebook-specific mobile behaviour:
 * - a row of actions on each cell (Run on every code cell; Edit/Done and ⋯
 *   on the active cell), so running or editing never needs a trip to the
 *   bottom of the screen;
 * - Autorun: code cells run in notebook order as they scroll into the
 *   upper part of the screen; cells skipped by fast scrolling still run,
 *   in order; nothing re-runs on scrolling back; the first error stops it.
 */
export class NotebookMobile {
  private _panel: NotebookPanel | null = null;
  private _heads = new WeakMap<Cell, HTMLElement>();
  private _autorun = new WeakSet<NotebookPanel>();
  /** Cell models executed since the kernel (re)started, per notebook. */
  private _executed = new WeakMap<NotebookPanel, WeakSet<ICellModel>>();
  private _watched = new WeakSet<NotebookPanel>();
  private _queue: Promise<void> = Promise.resolve();
  private _queued = new Set<CodeCell>();
  private _generation = 0;
  private _raf = 0;

  constructor(private _opts: INotebookMobileOptions) {
    // Cells run any other way (Run, Run all, keyboard) count as executed,
    // so Autorun does not run them a second time.
    NotebookActions.executed.connect((_, args) => {
      const panel = this._panelOf(args.notebook);
      if (panel) {
        this._markExecuted(panel, args.cell);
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
    panel.content.outerNode.addEventListener('scroll', this._onScroll, {
      passive: true
    });
    if (!this._watched.has(panel)) {
      this._watched.add(panel);
      // A restarted kernel has run nothing: Autorun starts over.
      panel.sessionContext.statusChanged.connect((_, status) => {
        if (status === 'restarting' || status === 'autorestarting') {
          this._executed.set(panel, new WeakSet());
          this._cancelQueue();
        }
      });
      panel.sessionContext.kernelChanged.connect(() => {
        this._executed.set(panel, new WeakSet());
        this._cancelQueue();
      });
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
    panel.content.outerNode.removeEventListener('scroll', this._onScroll);
    this._panel = null;
  }

  /** Remove one notebook's cell action rows (mobile layout ended for it). */
  removeFor(panel: NotebookPanel): void {
    if (this._panel === panel) {
      this.detach();
    }
    this._autorun.delete(panel);
    this._cancelQueue();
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

  /** Remove every cell action row (leaving the mobile layout). */
  removeAll(): void {
    this.detach();
    this._cancelQueue();
    document.querySelectorAll('.jpm-cellhead').forEach(h => h.remove());
    document
      .querySelectorAll('.jpm-has-head')
      .forEach(c => c.classList.remove('jpm-has-head'));
    this._heads = new WeakMap();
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
      if (!this._heads.has(cell) || !cell.node.contains(this._heads.get(cell)!)) {
        this._heads.set(cell, this._createHead(cell));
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
    if (cell.model.executionState === 'running' || this._queued.has(cell)) {
      this._cancelQueue();
      void this._opts.commands.execute('notebook:interrupt-kernel');
      return;
    }
    if (this._activate(cell)) {
      const nb = this._panel!.content;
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
      Notification.info(
        'Autorun is on: code cells run in order as you scroll to them. It stops at the first error.',
        { autoClose: 5000 }
      );
      this._scheduleCheck();
    } else {
      this._autorun.delete(panel);
      this._cancelQueue();
    }
    this._opts.onAutorunChanged();
  }

  /** Stop: drop cells waiting for Autorun (the caller interrupts the kernel). */
  cancel(): void {
    this._cancelQueue();
  }

  /** Re-check after something other than scrolling (e.g. editing ended). */
  check(): void {
    this._scheduleCheck();
  }

  private _onScroll = (): void => this._scheduleCheck();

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
    if (document.body.classList.contains('jpm-mod-keyboard')) {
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
    for (let i = 0; i <= frontier; i++) {
      const cell = nb.widgets[i];
      if (
        cell instanceof CodeCell &&
        !done.has(cell.model) &&
        !this._queued.has(cell) &&
        cell.model.sharedModel.getSource().trim()
      ) {
        this._enqueue(panel, cell);
      }
    }
  }

  private _enqueue(panel: NotebookPanel, cell: CodeCell): void {
    const gen = this._generation;
    this._queued.add(cell);
    cell.setPrompt('*');
    this._queue = this._queue.then(async () => {
      if (gen !== this._generation || !this._autorun.has(panel)) {
        this._resetPrompt(cell);
        this._queued.delete(cell);
        return;
      }
      let reply;
      try {
        reply = await CodeCell.execute(cell, panel.sessionContext);
      } catch (e) {
        reply = { content: { status: 'error' } } as any;
      }
      this._queued.delete(cell);
      this._markExecuted(panel, cell);
      if (reply && reply.content && reply.content.status !== 'ok') {
        const count = cell.model.executionCount;
        this._autorun.delete(panel);
        this._cancelQueue();
        this._opts.onAutorunChanged();
        Notification.warning(
          `Autorun stopped: cell [${count ?? '?'}] raised an error.`,
          { autoClose: 6000 }
        );
      }
    });
  }

  private _cancelQueue(): void {
    this._generation++;
    for (const cell of this._queued) {
      this._resetPrompt(cell);
    }
    this._queued.clear();
  }

  private _resetPrompt(cell: CodeCell): void {
    if (cell.isDisposed || cell.model.executionState === 'running') {
      return;
    }
    const n = cell.model.executionCount;
    cell.setPrompt(n === null ? '' : String(n));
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
