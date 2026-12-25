import { NotebookPanel } from '@jupyterlab/notebook';
import {
  addIcon,
  codeIcon,
  copyIcon,
  cutIcon,
  deleteIcon,
  duplicateIcon,
  fastForwardIcon,
  kernelIcon,
  markdownIcon,
  moveDownIcon,
  moveUpIcon,
  pasteIcon,
  redoIcon,
  refreshIcon,
  runIcon,
  stopIcon,
  tocIcon,
  undoIcon
} from '@jupyterlab/ui-components';
import { CommandRegistry } from '@lumino/commands';
import { Widget } from '@lumino/widgets';
import {
  IMobileAction,
  IMobileBadge,
  IMobileDestination,
  IMobileLayout,
  IMobileMenuSection,
  IMobileProfile
} from '../tokens';
import { CodeCell } from '@jupyterlab/cells';
import { NotebookMobile, autorunIcon } from './notebook-cells';
import { TapInspector } from './notebook-inspect';
import { CellActions, iconFrom, whenFrom } from './notebook-actions';
import { CellMarks } from './notebook-marks';
import { CellRunner } from './notebook-runner';
import { RunPlanClient } from './run-plan';

export const MARK_COMMAND = 'mobile-notebook:mark-cells';

/**
 * Notebooks on a phone: cell actions on the cells, Autorun, a notebook bar
 * (Run all, Restart & run, Autorun, Stop, Add cell), wrapped code, and the
 * notebook toolbar hidden in favour of all of the above.
 */
export class NotebookProfile implements IMobileProfile {
  readonly id = 'notebook';
  readonly rank = 100;
  private _cells: NotebookMobile;
  readonly marks = new CellMarks();
  readonly cellActions: CellActions;
  readonly runner: CellRunner;
  readonly planner: RunPlanClient;
  private _inspector: TapInspector;
  private _hiddenToolbars = new Set<NotebookPanel>();
  /** Notebooks whose editor config we changed, with the original config. */
  private _wrapped = new Map<NotebookPanel, any>();

  constructor(
    private _commands: CommandRegistry,
    private _layout: IMobileLayout
  ) {
    this.runner = new CellRunner(_layout, this.marks);
    this.cellActions = new CellActions(_commands);
    // JSON version of IMobileCellActions, for code that can't import tokens.
    const actionDisposables = new Map<string, { dispose(): void }>();
    _commands.addCommand('mobile-notebook:add-cell-action', {
      label: 'Add a cell action (mobile)',
      describedBy: {
        args: {
          type: 'object',
          required: ['id', 'label'],
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            icon: { type: 'string', description: 'LabIcon name or SVG markup' },
            command: { type: 'string' },
            args: { type: 'object' },
            placement: { type: 'string', enum: ['row', 'menu'] },
            show: { type: 'string', enum: ['active', 'always'] },
            section: { type: 'string' },
            rank: { type: 'number' },
            when: {
              type: 'object',
              properties: {
                cellType: { type: 'array', items: { type: 'string' } },
                kernel: { type: 'array', items: { type: 'string' } },
                language: { type: 'array', items: { type: 'string' } },
                tags: { type: 'array', items: { type: 'string' } }
              }
            }
          }
        }
      },
      execute: a => {
        const id = String(a.id ?? '');
        if (!id || !a.label) {
          return false;
        }
        actionDisposables.get(id)?.dispose();
        const common = {
          id,
          label: String(a.label),
          icon: iconFrom(id, a.icon),
          command: a.command ? String(a.command) : undefined,
          args: a.args ? () => a.args : undefined,
          when: whenFrom(a.when),
          rank: typeof a.rank === 'number' ? a.rank : undefined
        };
        actionDisposables.set(
          id,
          a.placement === 'menu'
            ? this.cellActions.addMenuItem({ ...common, section: a.section ? String(a.section) : undefined })
            : this.cellActions.addButton({ ...common, show: a.show === 'always' ? 'always' : 'active' })
        );
        return true;
      }
    });
    _commands.addCommand('mobile-notebook:remove-cell-action', {
      label: 'Remove a cell action (mobile)',
      describedBy: { args: { type: 'object', properties: { id: { type: 'string' } } } },
      execute: a => {
        const id = String(a.id ?? '');
        actionDisposables.get(id)?.dispose();
        actionDisposables.delete(id);
        this.cellActions.remove(id);
        return true;
      }
    });
    this.planner = new RunPlanClient(() => _layout.setting<boolean>('runPlans') !== false);
    this._inspector = new TapInspector(
      () => _layout.setting<boolean>('tapToInspect') !== false,
      () => _layout.setting<'auto' | 'cell' | 'name'>('inspectCode') ?? 'auto',
      _commands
    );
    this._cells = new NotebookMobile({
      commands: _commands,
      layout: _layout,
      runner: this.runner,
      marks: this.marks,
      planner: this.planner,
      actions: this.cellActions,
      openCellSheet: () => this.openCellSheet(),
      onAutorunChanged: () => _layout.refresh()
    });
    // For kernels and other extensions: mark cells by id.
    _commands.addCommand(MARK_COMMAND, {
      label: 'Mark cells out of date or updated',
      describedBy: {
        args: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Notebook path (default: current)' },
            stale: { type: 'array', items: { type: 'string' } },
            updated: { type: 'array', items: { type: 'string' } },
            clear: { type: 'array', items: { type: 'string' } }
          }
        }
      },
      execute: args => {
        const panel = this._panelFor(args.path as string | undefined);
        if (!panel) {
          return false;
        }
        if (Array.isArray(args.clear)) {
          this.marks.clear(panel, args.clear as string[]);
        }
        if (Array.isArray(args.stale)) {
          this.marks.stale(panel, args.stale as string[]);
        }
        if (Array.isArray(args.updated)) {
          this.marks.updated(panel, args.updated as string[]);
        }
        return true;
      }
    });
    // Autorun waits while the user types; look again once they stop.
    _layout.editingChanged.connect((_, editing) => {
      if (!editing) {
        this._cells.check();
      }
    });
  }

  matches(w: Widget): boolean {
    return w instanceof NotebookPanel;
  }

  setup(w: Widget): void {
    const nb = w as NotebookPanel;
    this._known.add(nb);
    nb.disposed.connect(() => this._known.delete(nb));
    // Hide through Lumino (not CSS) so the panel gives the height back.
    this._hideToolbar(nb);
    // Some layouts keep the toolbar's 32px until something re-lays them out
    // (seen as the notebook jumping up on the first tap): fit again once
    // shown, and whenever something shows the toolbar again.
    const again = () => this._hideToolbar(nb);
    nb.revealed.then(() => {
      again();
      window.setTimeout(again, 400);
      window.setTimeout(again, 1500);
    }).catch(() => undefined);
    if (!this._toolbarObservers.has(nb)) {
      const mo = new MutationObserver(again);
      mo.observe(nb.toolbar.node, { attributes: true, attributeFilter: ['class', 'style'] });
      this._toolbarObservers.set(nb, mo);
    }
    if (this._layout.setting<boolean>('wrapCode')) {
      this._setWrap(nb, true);
    }
  }

  teardown(w: Widget): void {
    const nb = w as NotebookPanel;
    this._toolbarObservers.get(nb)?.disconnect();
    this._toolbarObservers.delete(nb);
    if (this._hiddenToolbars.delete(nb) && !nb.isDisposed) {
      nb.toolbar.show();
      nb.fit();
    }
    this._setWrap(nb, false);
    this._cells.removeFor(nb);
  }

  activate(w: Widget): void {
    this._current = w as NotebookPanel;
    this._cells.attach(w as NotebookPanel);
    this._inspector.attach(w as NotebookPanel);
  }

  deactivate(): void {
    this._cells.detach();
    this._inspector.detach();
  }

  private _current: NotebookPanel | null = null;
  private _toolbarObservers = new Map<NotebookPanel, MutationObserver>();

  private _hideToolbar(nb: NotebookPanel): void {
    if (nb.isDisposed || !this._layout.isActive) {
      return;
    }
    if (!nb.toolbar.isHidden) {
      nb.toolbar.hide();
      this._hiddenToolbars.add(nb);
    }
    nb.fit();
  }

  private _panelFor(path?: string): NotebookPanel | null {
    if (!path) {
      return this._current;
    }
    for (const nb of this._known) {
      if (!nb.isDisposed && nb.context.path === path) {
        return nb;
      }
    }
    return null;
  }

  private _known = new Set<NotebookPanel>();

  /** Run every code cell, one at a time (see CellRunner). */
  runAll(nb: NotebookPanel): Promise<boolean> {
    const cells = nb.content.widgets.filter((c): c is CodeCell => c instanceof CodeCell);
    return this.runner.run(nb, cells, { follow: 'always' });
  }

  actions(w: Widget): IMobileAction[] {
    const nb = w as NotebookPanel;
    return [
      {
        id: 'run-all',
        label: 'Run all',
        icon: fastForwardIcon,
        primary: true,
        execute: () => void this.runAll(nb)
      },
      {
        id: 'restart-run-all',
        label: 'Restart & run',
        caption: 'Restart kernel and run all cells',
        icon: refreshIcon,
        execute: () =>
          void (async () => {
            const restarted = await this._commands.execute('notebook:restart-kernel');
            if (restarted === false) {
              return;
            }
            await nb.sessionContext.ready;
            await this.runAll(nb);
          })()
      },
      {
        id: 'autorun',
        label: 'Autorun',
        caption: 'Run cells in order as you scroll to them',
        icon: autorunIcon,
        isToggled: () => this._cells.isAutorun(nb),
        execute: () => this._cells.setAutorun(!this._cells.isAutorun(nb), nb)
      },
      {
        id: 'stop',
        label: 'Stop',
        caption: 'Stop running cells (interrupt the kernel)',
        icon: stopIcon,
        execute: () => {
          this._cells.cancel(nb);
          void this._commands.execute('notebook:interrupt-kernel');
        }
      },
      {
        id: 'add-cell',
        label: 'Add cell',
        icon: addIcon,
        execute: () => {
          // Synchronous: iOS opens the keyboard only for a focus() made
          // inside the tap handler itself.
          void this._commands.execute('notebook:insert-cell-below');
          void this._commands.execute('notebook:enter-edit-mode');
          nb.content.activeCell?.editor?.focus();
        }
      }
    ];
  }

  menu(w: Widget): IMobileMenuSection[] {
    const nb = w as NotebookPanel;
    const on = this._cells.isAutorun(nb);
    return [
      {
        title: 'Notebook',
        items: [
          { label: 'Run all cells', icon: fastForwardIcon, action: () => void this.runAll(nb) },
          {
            label: on ? 'Turn Autorun off' : 'Turn Autorun on',
            detail: 'Run cells in order as you scroll to them',
            icon: autorunIcon,
            action: () => this._cells.setAutorun(!on, nb)
          },
          { label: 'Restart kernel and run all', icon: refreshIcon, command: 'notebook:restart-run-all' },
          { label: 'Interrupt kernel', icon: stopIcon, command: 'notebook:interrupt-kernel' },
          { label: 'Clear all outputs', command: 'notebook:clear-all-cell-outputs' },
          { label: 'Change kernel', icon: kernelIcon, command: 'notebook:change-kernel' }
        ]
      }
    ];
  }

  destinations(): IMobileDestination[] {
    return [{ id: 'table-of-contents', label: 'Outline', icon: tocIcon }];
  }

  keyboardRun(): () => void {
    return () => void this._commands.execute('notebook:run-cell-and-select-next');
  }

  badge(w: Widget): IMobileBadge | null {
    const nb = w as NotebookPanel;
    if (!this._cells.isAutorun(nb)) {
      return null;
    }
    return {
      label: 'Autorun',
      caption: 'Autorun is on. Tap to turn it off.',
      onClick: () => this._cells.setAutorun(false, nb)
    };
  }

  openCellSheet(): void {
    const panel = this._current;
    const cell = panel?.content.activeCell;
    const extra =
      panel && cell
        ? this.cellActions.menuFor(cell, panel, () => {
            const i = panel.content.widgets.indexOf(cell);
            if (i >= 0) {
              panel.content.activeCellIndex = i;
            }
          })
        : [];
    this._layout.openSheet('Cell', [
      {
        title: 'Run',
        items: [
          { label: 'Run and go to next cell', icon: runIcon, command: 'notebook:run-cell-and-select-next' },
          { label: 'Run all above', command: 'notebook:run-all-above' },
          { label: 'Run this and below', command: 'notebook:run-all-below' }
        ]
      },
      ...extra,
      {
        title: 'Edit',
        items: [
          { label: 'Move up', icon: moveUpIcon, command: 'notebook:move-cell-up' },
          { label: 'Move down', icon: moveDownIcon, command: 'notebook:move-cell-down' },
          { label: 'Insert above', icon: addIcon, command: 'notebook:insert-cell-above' },
          { label: 'Insert below', icon: addIcon, command: 'notebook:insert-cell-below' },
          { label: 'Duplicate', icon: duplicateIcon, command: 'notebook:duplicate-below' },
          { label: 'Copy', icon: copyIcon, command: 'notebook:copy-cell' },
          { label: 'Cut', icon: cutIcon, command: 'notebook:cut-cell' },
          { label: 'Paste below', icon: pasteIcon, command: 'notebook:paste-cell-below' },
          { label: 'Split at cursor', command: 'notebook:split-cell-at-cursor' },
          { label: 'Merge with next cell', command: 'notebook:merge-cell-below' },
          { label: 'Undo cell action', icon: undoIcon, command: 'notebook:undo-cell-action' },
          { label: 'Redo cell action', icon: redoIcon, command: 'notebook:redo-cell-action' }
        ]
      },
      {
        title: 'Output',
        items: [
          { label: 'Clear output', command: 'notebook:clear-cell-output' },
          { label: 'Collapse output', command: 'notebook:hide-cell-outputs' },
          { label: 'Expand output', command: 'notebook:show-cell-outputs' }
        ]
      },
      {
        title: 'Type',
        items: [
          { label: 'Code', icon: codeIcon, command: 'notebook:change-cell-to-code' },
          { label: 'Markdown', icon: markdownIcon, command: 'notebook:change-cell-to-markdown' },
          { label: 'Raw', command: 'notebook:change-cell-to-raw' }
        ]
      },
      {
        items: [
          { label: 'Delete cell', icon: deleteIcon, command: 'notebook:delete-cell', danger: true }
        ]
      }
    ]);
  }

  /**
   * Soft-wrap code cells. Only ~40 monospace characters fit across a phone,
   * so long lines would otherwise need sideways scrolling inside each cell.
   */
  private _setWrap(nb: NotebookPanel, on: boolean): void {
    if (nb.isDisposed) {
      this._wrapped.delete(nb);
      return;
    }
    const content = nb.content;
    if (on && !this._wrapped.has(nb)) {
      const original = content.editorConfig;
      this._wrapped.set(nb, original);
      content.editorConfig = {
        ...original,
        code: { ...original.code, lineWrap: true },
        raw: { ...original.raw, lineWrap: true }
      };
      nb.disposed.connect(() => this._wrapped.delete(nb));
    } else if (!on && this._wrapped.has(nb)) {
      content.editorConfig = this._wrapped.get(nb);
      this._wrapped.delete(nb);
    }
  }
}
