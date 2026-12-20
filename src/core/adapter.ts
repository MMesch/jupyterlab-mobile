import { ILabShell } from '@jupyterlab/application';
import { IStateDB } from '@jupyterlab/statedb';
import { ISignal, Signal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';

/**
 * What the mobile core needs from a Jupyter frontend's shell. JupyterLab is
 * implemented below; a Notebook 7 (INotebookShell) adapter would implement
 * the same interface, and JupyterLite uses whichever shell it runs.
 */
export interface IShellAdapter {
  /** The current document changed. */
  readonly currentChanged: ISignal<IShellAdapter, void>;
  /** Focus moved to another widget (document or panel). */
  readonly activeChanged: ISignal<IShellAdapter, Widget | null>;
  /** Panels opened, closed or were added. */
  readonly layoutChanged: ISignal<IShellAdapter, void>;

  readonly currentWidget: Widget | null;
  mainWidgets(): Widget[];
  sideWidgets(): Widget[];
  isMainWidget(w: Widget | null): boolean;
  /** The side panel currently shown full-screen, if any. */
  openPanel(): Widget | null;
  showPanel(id: string): void;
  closePanels(): void;
  activate(id: string): void;

  /** Place the core's bars; they start hidden. */
  addHeader(w: Widget): void;
  addBottom(w: Widget): void;

  /** Switch the shell to its mobile arrangement (single document, no chrome). */
  enter(): Promise<void>;
  /** Undo enter(); also restores a desktop layout a phone left saved. */
  exit(): Promise<void>;
  /** Restore a desktop layout saved by an earlier mobile session, if any. */
  restoreSaved(): Promise<void>;
  /** Widgets the core itself added (excluded when hiding shell chrome). */
  setOwnWidgets(widgets: Widget[]): void;
}

/** Desktop layout saved in the workspace while the mobile layout is on. */
const STATE_KEY = 'jupyterlab-mobile:desktop-layout';

interface IDesktopLayout {
  mode: 'single-document' | 'multiple-document';
  top: boolean;
  leftBar: boolean;
  rightBar: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

export class LabShellAdapter implements IShellAdapter {
  private _currentChanged = new Signal<IShellAdapter, void>(this);
  private _activeChanged = new Signal<IShellAdapter, Widget | null>(this);
  private _layoutChanged = new Signal<IShellAdapter, void>(this);
  private _hidden: Widget[] = [];
  private _own: Widget[] = [];

  constructor(
    private _shell: ILabShell,
    private _state: IStateDB
  ) {
    _shell.currentChanged.connect(() => this._currentChanged.emit());
    _shell.activeChanged.connect((_, args) =>
      this._activeChanged.emit(args.newValue)
    );
    _shell.layoutModified.connect(() => this._layoutChanged.emit());
  }

  get currentChanged(): ISignal<IShellAdapter, void> {
    return this._currentChanged;
  }
  get activeChanged(): ISignal<IShellAdapter, Widget | null> {
    return this._activeChanged;
  }
  get layoutChanged(): ISignal<IShellAdapter, void> {
    return this._layoutChanged;
  }

  /**
   * The current document. Inside an iframe (an artifact frame, for example)
   * focus only arrives with the first tap, and until then JupyterLab has no
   * current widget; use the document that is on screen instead.
   */
  get currentWidget(): Widget | null {
    const current = this._shell.currentWidget;
    if (current) {
      return current;
    }
    const main = this.mainWidgets();
    return main.find(w => w.isVisible) ?? main[main.length - 1] ?? null;
  }

  mainWidgets(): Widget[] {
    return Array.from(this._shell.widgets('main'));
  }

  sideWidgets(): Widget[] {
    return [
      ...Array.from(this._shell.widgets('left')),
      ...Array.from(this._shell.widgets('right'))
    ];
  }

  isMainWidget(w: Widget | null): boolean {
    return !!w && this.mainWidgets().includes(w);
  }

  openPanel(): Widget | null {
    for (const side of ['left', 'right'] as const) {
      const collapsed =
        side === 'left' ? this._shell.leftCollapsed : this._shell.rightCollapsed;
      if (collapsed) {
        continue;
      }
      for (const w of this._shell.widgets(side)) {
        if (w.isVisible) {
          return w;
        }
      }
    }
    return null;
  }

  showPanel(id: string): void {
    this._shell.activateById(id);
  }

  closePanels(): void {
    if (!this._shell.leftCollapsed) {
      this._shell.collapseLeft();
    }
    if (!this._shell.rightCollapsed) {
      this._shell.collapseRight();
    }
  }

  activate(id: string): void {
    this._shell.activateById(id);
  }

  addHeader(w: Widget): void {
    w.hide();
    this._shell.add(w, 'header');
  }

  addBottom(w: Widget): void {
    w.hide();
    this._shell.add(w, 'bottom');
  }

  setOwnWidgets(widgets: Widget[]): void {
    this._own = widgets;
  }

  async enter(): Promise<void> {
    const shell = this._shell;
    // Remember the desktop layout in the workspace, unless a previous mobile
    // session already did (then the current layout *is* the mobile one).
    const saved = await this._state.fetch(STATE_KEY);
    if (!saved) {
      const layout: IDesktopLayout = {
        mode: shell.mode,
        top: shell.isTopInSimpleModeVisible(),
        leftBar: shell.isSideTabBarVisible('left'),
        rightBar: shell.isSideTabBarVisible('right'),
        leftCollapsed: shell.leftCollapsed,
        rightCollapsed: shell.rightCollapsed
      };
      await this._state.save(STATE_KEY, layout as any);
    }

    shell.mode = 'single-document';
    if (shell.isTopInSimpleModeVisible()) {
      shell.toggleTopInSimpleModeVisibility();
    }
    for (const side of ['left', 'right'] as const) {
      if (shell.isSideTabBarVisible(side)) {
        shell.toggleSideTabBarVisibility(side);
      }
    }
    shell.collapseLeft();
    shell.collapseRight();

    // Menu bar panel and status bar have no public toggle that would not be
    // persisted to user settings, so hide the widgets for this session only.
    this._hidden = [];
    for (const w of shell.widgets('menu')) {
      const panel = w.parent;
      if (panel && !panel.isHidden && !this._hidden.includes(panel)) {
        panel.hide();
        this._hidden.push(panel);
      }
    }
    for (const w of shell.widgets('bottom')) {
      if (!this._own.includes(w) && !w.isHidden) {
        w.hide();
        this._hidden.push(w);
      }
    }
  }

  async exit(): Promise<void> {
    for (const w of this._hidden) {
      w.show();
    }
    this._hidden = [];
    await this.restoreSaved();
  }

  async restoreSaved(): Promise<void> {
    const saved = (await this._state.fetch(STATE_KEY)) as
      | IDesktopLayout
      | undefined;
    if (!saved) {
      return;
    }
    const shell = this._shell;
    if (shell.mode === 'single-document') {
      if (shell.isTopInSimpleModeVisible() !== saved.top) {
        shell.toggleTopInSimpleModeVisibility();
      }
    }
    shell.mode = saved.mode;
    for (const side of ['left', 'right'] as const) {
      const want = side === 'left' ? saved.leftBar : saved.rightBar;
      if (shell.isSideTabBarVisible(side) !== want) {
        shell.toggleSideTabBarVisibility(side);
      }
    }
    if (!saved.leftCollapsed) {
      shell.expandLeft();
    }
    if (!saved.rightCollapsed) {
      shell.expandRight();
    }
    await this._state.remove(STATE_KEY);
  }
}
