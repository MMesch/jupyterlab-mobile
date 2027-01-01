import { NotebookPanel } from "@jupyterlab/notebook";
import {
  addIcon,
  editIcon,
  codeIcon,
  copyIcon,
  cutIcon,
  deleteIcon,
  duplicateIcon,
  fastForwardIcon,
  markdownIcon,
  moveDownIcon,
  moveUpIcon,
  pasteIcon,
  redoIcon,
  refreshIcon,
  stopIcon,
  tocIcon,
  undoIcon,
} from "@jupyterlab/ui-components";
import { ISettingRegistry } from "@jupyterlab/settingregistry";
import { CommandRegistry } from "@lumino/commands";
import { Widget } from "@lumino/widgets";
import {
  IMobileAction,
  IMobileDestination,
  IMobileLayout,
  IMobileMenuSection,
  IMobileProfile,
} from "../tokens";
import { CodeCell } from "@jupyterlab/cells";
import { NotebookMobile, autorunIcon } from "./notebook-cells";
import { TapInspector } from "./notebook-inspect";
import { CellToolbarItems, notebookToolbarSection } from "./notebook-toolbars";
import { CellRunner } from "./notebook-runner";

/**
 * Notebooks on a phone: cell actions on the cells, Autorun, a notebook bar
 * (Run all, Restart & run, Autorun, Stop, Add cell), wrapped code, and the
 * notebook toolbar hidden in favour of all of the above.
 */
export class NotebookProfile implements IMobileProfile {
  readonly id = "notebook";
  readonly rank = 100;
  private _cells: NotebookMobile;
  readonly cellActions: CellToolbarItems;
  readonly runner: CellRunner;
  private _inspector: TapInspector;
  private _hiddenToolbars = new Set<NotebookPanel>();
  /** Notebooks whose editor config we changed, with the original config. */
  private _wrapped = new Map<NotebookPanel, any>();

  constructor(
    private _commands: CommandRegistry,
    private _layout: IMobileLayout,
    registry: ISettingRegistry | null = null,
  ) {
    this.runner = new CellRunner();
    this.cellActions = new CellToolbarItems(_commands, registry);
    this._inspector = new TapInspector(
      () => _layout.setting<boolean>("tapToInspect") !== false,
      () => _layout.setting<"auto" | "cell" | "name">("inspectCode") ?? "auto",
      _commands,
    );
    this._cells = new NotebookMobile({
      commands: _commands,
      layout: _layout,
      runner: this.runner,
      actions: this.cellActions,
      openCellSheet: () => this.openCellSheet(),
      onAutorunChanged: () => _layout.refresh(),
      onEditingChanged: () => _layout.refresh(),
      inspectAt: (cell, offset) => this._inspector.inspectAt(cell, offset),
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
    // Hide through Lumino (not CSS) so the panel gives the height back.
    this._hideToolbar(nb);
    // Some layouts keep the toolbar's 32px until something re-lays them out
    // (seen as the notebook jumping up on the first tap): fit again once
    // shown, and whenever something shows the toolbar again.
    const again = () => this._hideToolbar(nb);
    nb.revealed
      .then(() => {
        again();
        window.setTimeout(again, 400);
        window.setTimeout(again, 1500);
      })
      .catch(() => undefined);
    if (!this._toolbarObservers.has(nb)) {
      const mo = new MutationObserver(again);
      mo.observe(nb.toolbar.node, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
      this._toolbarObservers.set(nb, mo);
    }
    if (this._layout.setting<boolean>("wrapCode")) {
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

  /** Run every code cell, one at a time (see CellRunner). */
  runAll(nb: NotebookPanel): Promise<boolean> {
    const cells = nb.content.widgets.filter(
      (c): c is CodeCell => c instanceof CodeCell,
    );
    return this.runner.run(nb, cells, {});
  }

  actions(w: Widget): IMobileAction[] {
    const nb = w as NotebookPanel;
    return [
      {
        id: "run-all",
        label: "Run all",
        icon: fastForwardIcon,
        primary: true,
        execute: () => void this.runAll(nb),
      },
      {
        id: "restart-run-all",
        label: "Restart & run",
        caption: "Restart kernel and run all cells",
        icon: refreshIcon,
        execute: () =>
          void (async () => {
            const restarted = await this._commands.execute(
              "notebook:restart-kernel",
            );
            if (restarted === false) {
              return;
            }
            await nb.sessionContext.ready;
            await this.runAll(nb);
          })(),
      },
      ...(this._autorunOffered(nb)
        ? [
            {
              id: "autorun",
              label: "Autorun",
              caption: "Run cells in order as you scroll past them",
              icon: autorunIcon,
              isToggled: () => this._cells.isAutorun(nb),
              execute: () =>
                this._cells.setAutorun(!this._cells.isAutorun(nb), nb),
            },
          ]
        : []),
      {
        id: "stop",
        label: "Stop",
        caption: "Stop running cells (interrupt the kernel)",
        icon: stopIcon,
        execute: () => {
          this._cells.cancel(nb);
          void this._commands.execute("notebook:interrupt-kernel");
        },
      },
      {
        // One switch for the whole notebook: reading (a tap opens nothing)
        // or editing (a tap opens a cell for typing). No Edit on each cell.
        id: "edit",
        label: "Edit",
        caption: "Edit the notebook: tap a cell to type in it",
        icon: editIcon,
        isToggled: () => this._cells.isEditing(nb),
        execute: () => this._cells.setEditing(!this._cells.isEditing(nb), nb),
      },
    ];
  }

  menu(w: Widget): IMobileMenuSection[] {
    const nb = w as NotebookPanel;
    return [
      // Only what the notebook bar, the header's kernel pill and the cells
      // don't already offer (Run all, Restart & run, Stop, Autorun and
      // Change kernel are there).
      {
        title: "Notebook",
        items: [
          // Autorun is always reachable: here, unless the notebook bar has it
          // (the autorun setting, or while it's on).
          ...(this._autorunOffered(nb)
            ? []
            : [
                {
                  label: "Turn Autorun on",
                  detail: "Run cells in order as you scroll past them",
                  icon: autorunIcon,
                  action: () => this._cells.setAutorun(true, nb),
                },
              ]),
          {
            label: "Clear all outputs",
            command: "notebook:clear-all-cell-outputs",
          },
        ],
      },
      // Buttons other extensions put in the notebook's own toolbar.
      ...[notebookToolbarSection(nb)].filter(
        (x): x is IMobileMenuSection => !!x,
      ),
    ];
  }

  destinations(): IMobileDestination[] {
    return [{ id: "table-of-contents", label: "Outline", icon: tocIcon }];
  }

  keyboardRun(): () => void {
    return () =>
      void this._commands.execute("notebook:run-cell-and-select-next");
  }

  /** Autorun is in the notebook bar when the setting puts it there, or while
   * it's on (so it shows as on and can be turned off); otherwise in More. */
  private _autorunOffered(nb: NotebookPanel): boolean {
    return (
      !!this._layout.setting<boolean>("autorun") || this._cells.isAutorun(nb)
    );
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
    this._layout.openSheet("Cell", [
      {
        title: "Run",
        items: [
          { label: "Run all above", command: "notebook:run-all-above" },
          { label: "Run this and below", command: "notebook:run-all-below" },
        ],
      },
      ...extra,
      {
        title: "Edit",
        items: [
          {
            label: "Move up",
            icon: moveUpIcon,
            command: "notebook:move-cell-up",
          },
          {
            label: "Move down",
            icon: moveDownIcon,
            command: "notebook:move-cell-down",
          },
          {
            label: "Insert above",
            icon: addIcon,
            command: "notebook:insert-cell-above",
          },
          {
            label: "Insert below",
            icon: addIcon,
            command: "notebook:insert-cell-below",
          },
          {
            label: "Duplicate",
            icon: duplicateIcon,
            command: "notebook:duplicate-below",
          },
          { label: "Copy", icon: copyIcon, command: "notebook:copy-cell" },
          { label: "Cut", icon: cutIcon, command: "notebook:cut-cell" },
          {
            label: "Paste below",
            icon: pasteIcon,
            command: "notebook:paste-cell-below",
          },
          {
            label: "Split at cursor",
            command: "notebook:split-cell-at-cursor",
          },
          {
            label: "Merge with next cell",
            command: "notebook:merge-cell-below",
          },
          {
            label: "Undo cell action",
            icon: undoIcon,
            command: "notebook:undo-cell-action",
          },
          {
            label: "Redo cell action",
            icon: redoIcon,
            command: "notebook:redo-cell-action",
          },
        ],
      },
      {
        title: "Output",
        items: [
          { label: "Clear output", command: "notebook:clear-cell-output" },
          { label: "Collapse output", command: "notebook:hide-cell-outputs" },
          { label: "Expand output", command: "notebook:show-cell-outputs" },
        ],
      },
      {
        title: "Type",
        items: [
          {
            label: "Code",
            icon: codeIcon,
            command: "notebook:change-cell-to-code",
          },
          {
            label: "Markdown",
            icon: markdownIcon,
            command: "notebook:change-cell-to-markdown",
          },
          { label: "Raw", command: "notebook:change-cell-to-raw" },
        ],
      },
      {
        items: [
          {
            label: "Delete cell",
            icon: deleteIcon,
            command: "notebook:delete-cell",
            danger: true,
          },
        ],
      },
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
        raw: { ...original.raw, lineWrap: true },
      };
      nb.disposed.connect(() => this._wrapped.delete(nb));
    } else if (!on && this._wrapped.has(nb)) {
      content.editorConfig = this._wrapped.get(nb);
      this._wrapped.delete(nb);
    }
  }
}
