import { Cell, CodeCell } from '@jupyterlab/cells';
import { NotebookPanel } from '@jupyterlab/notebook';
import { ISignal, Signal } from '@lumino/signaling';
import { IMobileLayout } from '../tokens';
import { CellMarks } from './notebook-marks';

export interface IRunOptions {
  /**
   * Move the selection (and the scroll position, when the cell is off
   * screen) to the running cell. 'gentle' only scrolls when the user has
   * not scrolled in the last second (Autorun: don't fight their thumb).
   */
  follow?: 'always' | 'gentle' | false;
  /** Pause before each cell (ms), so a run can be followed. */
  pace?: number;
  /** Flash each cell's output when it finishes (re-runs for the user). */
  flash?: boolean;
  /** Toast shown when the run starts. */
  startToast?: string;
  /** Toast shown when it ends without error. */
  doneToast?: string;
  /** Toast shown when a cell fails ("Cell [5] failed"). */
  failToast?: (cell: CodeCell) => string;
}

export interface IRanArgs {
  panel: NotebookPanel;
  cell: CodeCell;
  ok: boolean;
}

/**
 * Runs code cells one at a time, in the order given.
 *
 * One at a time matters: JupyterLite's kernel client cancels every queued
 * cell after any error, whatever stop_on_error says. Here each cell is sent
 * only when the previous one has finished, so:
 * - the first error stops the run, except in cells tagged
 *   `raises-exception`, which are expected to fail and are run past;
 * - a cell queued twice (by Autorun and a run plan, say) runs once.
 */
export class CellRunner {
  private _queues = new WeakMap<NotebookPanel, Promise<unknown>>();
  private _generation = new WeakMap<NotebookPanel, number>();
  private _queued = new Set<CodeCell>();
  private _userScrollAt = 0;
  private _ran = new Signal<CellRunner, IRanArgs>(this);

  constructor(
    private _layout: IMobileLayout,
    private _marks: CellMarks
  ) {}

  /** A cell finished (ok: no error, or an expected one). */
  get ran(): ISignal<CellRunner, IRanArgs> {
    return this._ran;
  }

  isQueued(cell: Cell): boolean {
    return this._queued.has(cell as CodeCell);
  }

  /** The user scrolled the notebook (for 'gentle' following). */
  noteUserScroll(): void {
    this._userScrollAt = Date.now();
  }

  /**
   * Queue cells after whatever this notebook is already running.
   * Resolves to false if the run stopped at an (unexpected) error or was
   * cancelled.
   */
  run(panel: NotebookPanel, cells: CodeCell[], opts: IRunOptions = {}): Promise<boolean> {
    const todo = cells.filter(
      c => !this._queued.has(c) && c.model.sharedModel.getSource().trim()
    );
    if (!todo.length) {
      return Promise.resolve(true);
    }
    const gen = this._generation.get(panel) ?? 0;
    for (const c of todo) {
      this._queued.add(c);
      c.setPrompt('*');
    }
    if (opts.startToast) {
      this._layout.toast(opts.startToast);
    }
    const previous = this._queues.get(panel) ?? Promise.resolve();
    const job = previous.then(async () => {
      for (let i = 0; i < todo.length; i++) {
        const cell = todo[i];
        if ((this._generation.get(panel) ?? 0) !== gen || cell.isDisposed) {
          this._drop(todo.slice(i));
          return false;
        }
        if (opts.pace) {
          await new Promise(r => window.setTimeout(r, opts.pace));
          if ((this._generation.get(panel) ?? 0) !== gen) {
            this._drop(todo.slice(i));
            return false;
          }
        }
        if (opts.follow) {
          await this._follow(panel, cell, opts.follow);
        }
        let ok = true;
        try {
          const reply = await CodeCell.execute(cell, panel.sessionContext);
          ok = !reply || reply.content.status === 'ok';
        } catch {
          ok = false;
        }
        this._queued.delete(cell);
        const expected = tags(cell).includes('raises-exception');
        this._ran.emit({ panel, cell, ok: ok || expected });
        if (ok && opts.flash) {
          this._marks.flash(cell);
        }
        if (!ok && !expected) {
          this._drop(todo.slice(i + 1));
          this._layout.toast(
            opts.failToast
              ? opts.failToast(cell)
              : `Cell [${cell.model.executionCount ?? '?'}] failed. Stopped there.`,
            { duration: 2600 }
          );
          return false;
        }
      }
      if (opts.doneToast) {
        this._layout.toast(opts.doneToast);
      }
      return true;
    });
    this._queues.set(panel, job.catch(() => false));
    return job;
  }

  /** Drop everything queued for this notebook (Stop, restart). */
  cancel(panel: NotebookPanel): void {
    this._generation.set(panel, (this._generation.get(panel) ?? 0) + 1);
    this._drop(
      [...this._queued].filter(c => panel.content.widgets.includes(c))
    );
  }

  private _drop(cells: CodeCell[]): void {
    for (const c of cells) {
      if (!this._queued.delete(c) || c.isDisposed) {
        continue;
      }
      if (c.model.executionState !== 'running') {
        const n = c.model.executionCount;
        c.setPrompt(n === null ? '' : String(n));
      }
    }
  }

  private async _follow(
    panel: NotebookPanel,
    cell: CodeCell,
    mode: 'always' | 'gentle'
  ): Promise<void> {
    const nb = panel.content;
    const i = nb.widgets.indexOf(cell);
    if (i < 0) {
      return;
    }
    // Typing elsewhere in the notebook: don't move the selection away.
    if (nb.mode === 'edit' && this._layout.isEditing) {
      return;
    }
    const top = nb.outerNode.scrollTop;
    nb.activeCellIndex = i;
    nb.deselectAll();
    nb.outerNode.scrollTop = top;
    if (mode === 'gentle' && Date.now() - this._userScrollAt < 1000) {
      return;
    }
    const r = cell.node.getBoundingClientRect();
    const view = nb.outerNode.getBoundingClientRect();
    if (!cell.node.isConnected || r.top < view.top || r.top > view.bottom - 80) {
      try {
        await nb.scrollToItem(i, 'smart');
      } catch {
        /* windowing hiccup: selection moved, scroll didn't */
      }
    }
  }
}

export function tags(cell: Cell): string[] {
  const t = cell.model.getMetadata('tags');
  return Array.isArray(t) ? (t as string[]) : [];
}
