import {
  ILabShell,
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { ICommandPalette, ISessionContext } from '@jupyterlab/apputils';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { IStateDB } from '@jupyterlab/statedb';
import {
  LabIcon,
  addIcon,
  bugIcon,
  closeIcon,
  codeIcon,
  copyIcon,
  cutIcon,
  deleteIcon,
  downloadIcon,
  duplicateIcon,
  editIcon,
  ellipsesIcon,
  extensionIcon,
  fastForwardIcon,
  fileIcon,
  folderIcon,
  inspectorIcon,
  kernelIcon,
  launcherIcon,
  listIcon,
  markdownIcon,
  moveDownIcon,
  moveUpIcon,
  notebookIcon,
  paletteIcon,
  pasteIcon,
  redoIcon,
  refreshIcon,
  runIcon,
  runningIcon,
  saveIcon,
  searchIcon,
  settingsIcon,
  stopIcon,
  tabIcon,
  terminalIcon,
  tocIcon,
  undoIcon
} from '@jupyterlab/ui-components';
import { MessageLoop } from '@lumino/messaging';
import { Widget } from '@lumino/widgets';
import { BottomSheet, ISheetItem, ISheetSection } from './sheet';
import { NotebookMobile, autorunIcon } from './notebook';
import { ImageViewer, imageForTap } from './viewer';
import { ButtonBar, KEYBAR_KEYS, MobileHeader, makeButton } from './widgets';

const PLUGIN_ID = 'jupyterlab-mobile:plugin';
/** Desktop layout saved in the workspace while the mobile layout is on. */
const STATE_KEY = 'jupyterlab-mobile:desktop-layout';
/** Per-device override kept in localStorage: 'mobile' | 'desktop'. */
const OVERRIDE_KEY = 'jupyterlab-mobile:override';
const BODY_CLASS = 'jp-mod-mobile';

const CommandIDs = {
  toggle: 'mobile-layout:toggle',
  useMobile: 'mobile-layout:use-mobile',
  useDesktop: 'mobile-layout:use-desktop',
  useAuto: 'mobile-layout:use-auto'
};

interface ISettings {
  mode: 'auto' | 'always' | 'never';
  breakpoint: number;
  touchBreakpoint: number;
  keyboardBar: boolean;
  codeFontSize: number;
  compactPrompts: boolean;
  singleTapOpen: boolean;
  wrapCode: boolean;
}

const DEFAULTS: ISettings = {
  mode: 'auto',
  breakpoint: 768,
  touchBreakpoint: 900,
  keyboardBar: true,
  codeFontSize: 14,
  compactPrompts: true,
  singleTapOpen: true,
  wrapCode: true
};

/** Per-device text scale kept in localStorage (the user's A-/A+ choice). */
const SCALE_KEY = 'jupyterlab-mobile:text-scale';
const SCALES = [0.85, 1, 1.15, 1.3, 1.5];

function readScale(): number {
  try {
    const v = parseFloat(window.localStorage.getItem(SCALE_KEY) ?? '1');
    return SCALES.includes(v) ? v : 1;
  } catch {
    return 1;
  }
}

interface IDesktopLayout {
  mode: 'single-document' | 'multiple-document';
  top: boolean;
  leftBar: boolean;
  rightBar: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function sessionOf(w: Widget | null): ISessionContext | null {
  const sc = w && (w as any).sessionContext;
  return sc && typeof sc.kernelDisplayName === 'string' ? sc : null;
}

function readOverride(): 'mobile' | 'desktop' | null {
  try {
    const v = window.localStorage.getItem(OVERRIDE_KEY);
    return v === 'mobile' || v === 'desktop' ? v : null;
  } catch {
    return null;
  }
}

function writeOverride(v: 'mobile' | 'desktop' | null): void {
  try {
    if (v) {
      window.localStorage.setItem(OVERRIDE_KEY, v);
    } else {
      window.localStorage.removeItem(OVERRIDE_KEY);
    }
  } catch {
    /* storage unavailable (private mode): override lasts for this page only */
  }
}

/**
 * Owns the mobile layout: decides when it applies, rearranges the shell
 * through its public API, and restores the desktop layout afterwards.
 */
class MobileLayout {
  private _settings: ISettings = { ...DEFAULTS };
  private _mql: MediaQueryList | null = null;
  private _active = false;
  private _queue: Promise<void> = Promise.resolve();
  private _hidden: Widget[] = [];
  private _hiddenToolbars = new Set<Widget>();
  /** Notebooks whose editor config we changed, with the original config. */
  private _wrapped = new Map<NotebookPanel, any>();
  private _scale = readScale();
  private _bound: Widget | null = null;
  private _boundNotebook: NotebookPanel | null = null;
  private _originalViewport: string | null = null;
  private _pill: HTMLButtonElement | null = null;
  private _coarse = window.matchMedia('(pointer: coarse)');
  private _blurTimer = 0;
  private _sessionOverride: 'mobile' | 'desktop' | null = readOverride();

  readonly header = new MobileHeader();
  readonly nav = new ButtonBar('jpm-nav', 'jpm-nav', 'navigation');
  readonly cellbar = new ButtonBar('jpm-cellbar', 'jpm-cellbar');
  readonly keybar = document.createElement('div');
  readonly viewer = new ImageViewer();
  readonly nbm: NotebookMobile;
  private _autorunBtn!: HTMLButtonElement;
  private _tabsBadge = document.createElement('span');
  private _chatId: string | null = null;

  constructor(
    private _app: JupyterFrontEnd,
    private _shell: ILabShell,
    private _state: IStateDB,
    private _tracker: INotebookTracker | null
  ) {
    this.nbm = new NotebookMobile({
      commands: _app.commands,
      openCellSheet: () => this.openCellSheet(),
      onAutorunChanged: () => {
        this._refreshCellbar();
        this._refreshHeader();
      }
    });
    this._buildHeader();
    this._buildCellbar();
    this._buildKeybar();

    // Our bars live in the shell's own header/bottom areas so Lumino sizes
    // the document around them; they stay hidden on desktop.
    for (const [w, area] of [
      [this.header, 'header'],
      [this.nav, 'bottom'],
      [this.cellbar, 'bottom']
    ] as const) {
      w.hide();
      this._shell.add(w, area);
    }

    this._shell.currentChanged.connect(() => this._bindCurrent(), this);
    this._shell.activeChanged.connect(this._onActiveChanged, this);
    this._shell.layoutModified.connect(() => this._refreshNav(), this);
    this._tracker?.activeCellChanged.connect(() => this._refreshCellbar(), this);
  }

  get active(): boolean {
    return this._active;
  }

  get commands() {
    return this._app.commands;
  }

  /** Whether the screen alone (ignoring overrides) calls for mobile. */
  get screenIsSmall(): boolean {
    return !!this._mql?.matches;
  }

  get wantsMobile(): boolean {
    if (this._sessionOverride) {
      return this._sessionOverride === 'mobile';
    }
    if (this._settings.mode === 'always') {
      return true;
    }
    if (this._settings.mode === 'never') {
      return false;
    }
    return this.screenIsSmall;
  }

  setOverride(v: 'mobile' | 'desktop' | null): void {
    this._sessionOverride = v;
    writeOverride(v);
    this.update();
  }

  applySettings(s: Partial<ISettings>): void {
    this._settings = { ...DEFAULTS, ...s };
    const { breakpoint, touchBreakpoint } = this._settings;
    // Narrow windows of any kind, touch devices up to small-tablet portrait
    // width, and phones held in landscape (short + touch).
    const query = [
      `(max-width: ${breakpoint - 0.02}px)`,
      `(pointer: coarse) and (max-width: ${touchBreakpoint - 0.02}px)`,
      '(pointer: coarse) and (max-height: 500px)'
    ].join(', ');
    this._mql?.removeEventListener('change', this._onMedia);
    this._mql = window.matchMedia(query);
    this._mql.addEventListener('change', this._onMedia);

    document.body.style.setProperty(
      '--jpm-code-font-size',
      `${this._settings.codeFontSize}px`
    );
    this._applyScale();
    document.body.classList.toggle(
      'jpm-mod-compact-prompts',
      this._settings.compactPrompts
    );
    this.update();
  }

  /** Enter or leave the mobile layout to match the current conditions. */
  update(): void {
    this._queue = this._queue
      .then(async () => {
        const want = this.wantsMobile;
        if (want && !this._active) {
          await this._enter();
        } else if (!want && this._active) {
          await this._exit();
        } else if (!want && !this._active) {
          await this._restoreDesktop();
        }
        this._refreshPill();
      })
      .catch(err => console.error('jupyterlab-mobile:', err));
  }

  // ---------------------------------------------------------------- enter/exit

  private async _enter(): Promise<void> {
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

    this._active = true;
    document.body.classList.add(BODY_CLASS);
    document.body.dataset.jpmPlatform = isIOS ? 'ios' : 'other';
    this._setViewport(true);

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
      if (w !== this.nav && w !== this.cellbar && !w.isHidden) {
        w.hide();
        this._hidden.push(w);
      }
    }

    this._buildNav();
    this.header.show();
    this.nav.show();
    this._installListeners();
    this._bindCurrent();

    if (shell.isEmpty('main') && this.commands.hasCommand('launcher:create')) {
      void this.commands.execute('launcher:create');
    }
  }

  private async _exit(): Promise<void> {
    BottomSheet.closeAll();
    this.viewer.close();
    this.nbm.removeAll();
    this._removeListeners();
    this._setKeybar(false);
    this.header.hide();
    this.nav.hide();
    this.cellbar.hide();
    for (const w of this._hidden) {
      w.show();
    }
    this._hidden = [];
    for (const t of this._hiddenToolbars) {
      if (!t.isDisposed) {
        t.show();
      }
    }
    this._hiddenToolbars.clear();
    for (const nb of [...this._wrapped.keys()]) {
      this._setWrap(nb, false);
    }
    document.body.classList.remove(BODY_CLASS);
    this._setViewport(false);
    this._active = false;
    await this._restoreDesktop();
  }

  /** Put back the layout saved when the mobile layout was entered. */
  private async _restoreDesktop(): Promise<void> {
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

  private _onMedia = (): void => this.update();

  /** Bar heights change with orientation (CSS); ask Lumino to re-measure. */
  private _onResize = (): void => {
    for (const w of [this.header, this.nav, this.cellbar]) {
      if (w.parent) {
        MessageLoop.postMessage(w.parent, Widget.Msg.FitRequest);
      }
    }
  };

  // ------------------------------------------------------------- listeners

  private _installListeners(): void {
    window.addEventListener('resize', this._onResize);
    document.addEventListener('focusin', this._onFocusIn);
    document.addEventListener('focusout', this._onFocusOut);
    document.addEventListener('click', this._onClickCapture, true);
    document.addEventListener('dblclick', this._onDblClickCapture, true);
    window.visualViewport?.addEventListener('resize', this._onViewport);
    window.visualViewport?.addEventListener('scroll', this._onViewport);
  }

  private _removeListeners(): void {
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('focusin', this._onFocusIn);
    document.removeEventListener('focusout', this._onFocusOut);
    document.removeEventListener('click', this._onClickCapture, true);
    document.removeEventListener('dblclick', this._onDblClickCapture, true);
    window.visualViewport?.removeEventListener('resize', this._onViewport);
    window.visualViewport?.removeEventListener('scroll', this._onViewport);
  }

  private _isMainWidget(w: Widget | null): boolean {
    if (!w) {
      return false;
    }
    for (const m of this._shell.widgets('main')) {
      if (m === w) {
        return true;
      }
    }
    return false;
  }

  /** Opening or focusing a document closes the full-screen side panels. */
  private _onActiveChanged(_: ILabShell, args: ILabShell.IChangedArgs): void {
    if (!this._active) {
      return;
    }
    if (this._isMainWidget(args.newValue)) {
      this._closeSidePanels();
    }
    this._refreshNav();
  }

  private _closeSidePanels(): void {
    if (!this._shell.leftCollapsed) {
      this._shell.collapseLeft();
    }
    if (!this._shell.rightCollapsed) {
      this._shell.collapseRight();
    }
  }

  /** Single tap opens files and folders (desktop needs a double click). */
  private _onClickCapture = (e: MouseEvent): void => {
    const img = imageForTap(e.target);
    if (img) {
      this.viewer.open(img);
      return;
    }
    if (!this._settings.singleTapOpen || e.shiftKey || e.metaKey || e.ctrlKey) {
      return;
    }
    const t = e.target as HTMLElement;
    const item = t.closest?.('.jp-DirListing-item');
    if (!item || t.closest('input, .jp-DirListing-checkboxWrapper')) {
      return;
    }
    const { clientX, clientY } = e;
    const isDir = item.getAttribute('data-isdir') === 'true';
    window.setTimeout(() => {
      item.dispatchEvent(
        new MouseEvent('dblclick', {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
          button: 0
        })
      );
      if (!isDir) {
        // Covers re-opening the document that is already current, where
        // the shell's active widget does not change.
        this._closeSidePanels();
        this._refreshNav();
      }
    }, 0);
  };

  /** Swallow real double taps on file rows so they don't open twice. */
  private _onDblClickCapture = (e: MouseEvent): void => {
    if (
      this._settings.singleTapOpen &&
      e.isTrusted &&
      (e.target as HTMLElement).closest?.('.jp-DirListing-item')
    ) {
      e.stopPropagation();
      e.preventDefault();
    }
  };

  private _onViewport = (): void => {
    const vv = window.visualViewport;
    if (!vv) {
      return;
    }
    const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty(
      '--jpm-kb-offset',
      `${Math.round(offset)}px`
    );
  };

  private _onFocusIn = (e: FocusEvent): void => {
    window.clearTimeout(this._blurTimer);
    const t = e.target as HTMLElement;
    const inEditor = !!t.closest?.('#main .cm-editor');
    this._setKeybar(inEditor);
    this._refreshCellbar();
  };

  private _onFocusOut = (): void => {
    window.clearTimeout(this._blurTimer);
    this._blurTimer = window.setTimeout(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a?.closest?.('#main .cm-editor') && !a?.closest?.('.jpm-keybar')) {
        this._setKeybar(false);
        this._refreshCellbar();
        this.nbm.check();
      }
    }, 120);
  };

  private _setViewport(mobile: boolean): void {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      document.head.appendChild(meta);
    }
    if (mobile) {
      if (this._originalViewport === null) {
        this._originalViewport = meta.content;
      }
      // viewport-fit: draw under the notch and use safe-area insets.
      // interactive-widget: Android shrinks the layout when the keyboard opens.
      // maximum-scale on iOS only: stops the zoom-on-focus jump while iOS
      // still allows pinch zoom (Android would block pinch, so not there).
      meta.content =
        'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content' +
        (isIOS ? ', maximum-scale=1' : '');
    } else if (this._originalViewport !== null) {
      meta.content = this._originalViewport;
      this._originalViewport = null;
    }
  }

  // ------------------------------------------------------------- header

  private _buildHeader(): void {
    this.header.titleButton.addEventListener('click', () => this.openTabs());
    this.header.autorunPill.addEventListener('click', () =>
      this.nbm.setAutorun(false)
    );
    this.header.kernelButton.addEventListener('click', () =>
      this.openKernelSheet()
    );
    this.header.saveButton.addEventListener('click', () => {
      void this.commands.execute('docmanager:save');
    });
  }

  private _bindCurrent(): void {
    const w = this._shell.currentWidget;
    if (this._bound !== w) {
      if (this._bound) {
        this._bound.title.changed.disconnect(this._refreshHeader, this);
        const sc = sessionOf(this._bound);
        sc?.statusChanged.disconnect(this._refreshHeader, this);
        sc?.kernelChanged.disconnect(this._refreshHeader, this);
      }
      this._bound = w;
      if (w) {
        w.title.changed.connect(this._refreshHeader, this);
        const sc = sessionOf(w);
        sc?.statusChanged.connect(this._refreshHeader, this);
        sc?.kernelChanged.connect(this._refreshHeader, this);
      }
    }
    const nb = w instanceof NotebookPanel ? w : null;
    // The notebook toolbar is replaced by the header and cell bar. Hide it
    // through Lumino (not CSS) so the panel gives its height back.
    if (this._active && nb && !nb.toolbar.isHidden) {
      nb.toolbar.hide();
      this._hiddenToolbars.add(nb.toolbar);
    }
    if (this._active && nb) {
      this._setWrap(nb, this._settings.wrapCode);
    }
    if (this._active && nb) {
      this.nbm.attach(nb);
    } else {
      this.nbm.detach();
    }
    if (this._boundNotebook !== nb) {
      this._boundNotebook?.content.stateChanged.disconnect(
        this._refreshCellbar,
        this
      );
      this._boundNotebook = nb;
      nb?.content.stateChanged.connect(this._refreshCellbar, this);
    }
    this._refreshHeader();
    this._refreshCellbar();
    this._refreshNav();
  }

  private _refreshHeader(): void {
    const w = this._shell.currentWidget;
    const dirty = !!w && /\bjp-mod-dirty\b/.test(w.title.className);
    this.header.setTitle(w?.title.label ?? '', dirty);
    const sc = sessionOf(w);
    if (sc) {
      this.header.setKernel(
        sc.kernelDisplayName || 'No kernel',
        sc.kernelDisplayStatus
      );
    } else {
      this.header.setKernel(null, '');
    }
    this.header.setSaveVisible(
      !!w && this.commands.isEnabled('docmanager:save')
    );
    this.header.setAutorun(
      w instanceof NotebookPanel && this.nbm.isAutorun(w)
    );
  }

  // ------------------------------------------------------------- nav

  /**
   * The side panel of a chat extension, if one is installed: Jupyter AI 3 /
   * jupyterlab-chat ("JupyterlabChat:sidepanel") or Jupyter AI 2
   * ("jupyter-ai::chat").
   */
  private _chatPanel(): Widget | null {
    for (const side of ['left', 'right'] as const) {
      for (const w of this._shell.widgets(side)) {
        if (/chat/i.test(w.id)) {
          return w;
        }
      }
    }
    return null;
  }

  private _buildNav(): void {
    const n = this.nav;
    n.node.textContent = '';
    n.add(
      makeButton(notebookIcon, 'Document', { showLabel: true, target: 'doc' })
    ).addEventListener('click', () => {
      BottomSheet.closeAll();
      this._closeSidePanels();
      this._shell.currentWidget?.activate();
      this._refreshNav();
    });
    n.add(
      makeButton(folderIcon, 'Files', { showLabel: true, target: 'files' })
    ).addEventListener('click', () => this._toggleSide('filebrowser'));
    // A chat (Jupyter AI) is worth a slot of its own; Outline then moves
    // into the More sheet so the bar keeps five items.
    const chat = this._chatPanel();
    this._chatId = chat?.id ?? null;
    if (chat) {
      const icon = chat.title.icon instanceof LabIcon ? chat.title.icon : listIcon;
      n.add(
        makeButton(icon, 'Chat', { showLabel: true, target: 'chat' })
      ).addEventListener('click', () => this._toggleSide(chat.id));
    } else {
      n.add(
        makeButton(tocIcon, 'Outline', { showLabel: true, target: 'outline' })
      ).addEventListener('click', () => this._toggleSide('table-of-contents'));
    }
    const tabs = n.add(
      makeButton(tabIcon, 'Tabs', { showLabel: true, target: 'tabs' })
    );
    this._tabsBadge.className = 'jpm-badge';
    tabs.querySelector('.jpm-btn-icon')?.appendChild(this._tabsBadge);
    tabs.addEventListener('click', () => this.openTabs());
    n.add(
      makeButton(ellipsesIcon, 'More', { showLabel: true, target: 'more' })
    ).addEventListener('click', () => this.openMore());
  }

  private _toggleSide(id: string): void {
    BottomSheet.closeAll();
    const all = [...this._shell.widgets('left'), ...this._shell.widgets('right')];
    const w = all.find(x => x.id === id);
    if (!w) {
      return;
    }
    if (w.isVisible) {
      this._closeSidePanels();
      this._shell.currentWidget?.activate();
    } else {
      this._shell.activateById(id);
    }
    this._refreshNav();
  }

  private _refreshNav(): void {
    if (!this._active) {
      return;
    }
    let target = 'doc';
    for (const side of ['left', 'right'] as const) {
      const collapsed =
        side === 'left' ? this._shell.leftCollapsed : this._shell.rightCollapsed;
      if (collapsed) {
        continue;
      }
      for (const w of this._shell.widgets(side)) {
        if (w.isVisible) {
          target =
            w.id === 'filebrowser'
              ? 'files'
              : w.id === this._chatId
                ? 'chat'
                : w.id === 'table-of-contents' && !this._chatId
                  ? 'outline'
                  : 'more';
        }
      }
    }
    document.body.classList.toggle('jpm-mod-panel-open', target !== 'doc');
    this._refreshCellbar();
    this.nav.setActive(target);
    const count = Array.from(this._shell.widgets('main')).length;
    this._tabsBadge.textContent = count > 1 ? String(count) : '';
    this._tabsBadge.style.display = count > 1 ? '' : 'none';
    // The "Document" item mirrors the current document's icon.
    const docIcon = this.nav.node.querySelector(
      '[data-target="doc"] .jpm-btn-icon'
    );
    const icon = this._shell.currentWidget?.title.icon;
    if (docIcon && icon instanceof LabIcon) {
      docIcon.textContent = '';
      icon.element({ container: docIcon as HTMLElement });
    }
  }

  // ------------------------------------------------------------- cell bar

  /**
   * Notebook bar: notebook-wide actions only. Cell actions (Run, Edit, ⋯)
   * sit on the cells themselves.
   */
  private _buildCellbar(): void {
    const c = this.cellbar;
    const exec = (id: string) => () => void this.commands.execute(id);
    c.add(
      makeButton(fastForwardIcon, 'Run all', { showLabel: true, className: 'jpm-primary' })
    ).addEventListener('click', exec('notebook:run-all-cells'));
    const restart = c.add(
      makeButton(refreshIcon, 'Restart & run', { showLabel: true })
    );
    restart.setAttribute('aria-label', 'Restart kernel and run all cells');
    restart.addEventListener('click', exec('notebook:restart-run-all'));
    this._autorunBtn = c.add(
      makeButton(autorunIcon, 'Autorun', { showLabel: true, className: 'jpm-toggle' })
    );
    this._autorunBtn.setAttribute('aria-pressed', 'false');
    this._autorunBtn.addEventListener('click', () =>
      this.nbm.setAutorun(!this.nbm.isAutorun())
    );
    c.add(makeButton(stopIcon, 'Stop', { showLabel: true })).addEventListener(
      'click',
      () => {
        this.nbm.cancel();
        void this.commands.execute('notebook:interrupt-kernel');
      }
    );
    c.add(makeButton(addIcon, 'Add cell', { showLabel: true })).addEventListener(
      'click',
      () => {
        // Kept synchronous: iOS only opens the keyboard for a focus() made
        // inside the tap handler itself.
        void this.commands.execute('notebook:insert-cell-below');
        void this.commands.execute('notebook:enter-edit-mode');
        this._focusActiveEditor();
      }
    );
    // Tapping the bar must not steal focus from the editor.
    c.node.addEventListener('mousedown', e => e.preventDefault());
  }

  private _focusActiveEditor(): void {
    const cell = this._tracker?.currentWidget?.content.activeCell;
    cell?.editor?.focus();
  }

  private _refreshCellbar(): void {
    if (!this._active) {
      return;
    }
    const isNb = this._shell.currentWidget instanceof NotebookPanel;
    const editing = document.body.classList.contains('jpm-mod-keyboard');
    const panelOpen = document.body.classList.contains('jpm-mod-panel-open');
    this.cellbar.setHidden(!isNb || editing || panelOpen);
    this.nav.setHidden(editing);
    if (!isNb) {
      return;
    }
    const on = this.nbm.isAutorun(this._shell.currentWidget as NotebookPanel);
    this._autorunBtn.classList.toggle('jpm-mod-on', on);
    this._autorunBtn.setAttribute('aria-pressed', String(on));
  }

  // ------------------------------------------------------------- keyboard bar

  private _buildKeybar(): void {
    const kb = this.keybar;
    kb.className = 'jpm-keybar';
    kb.setAttribute('role', 'toolbar');
    kb.setAttribute('aria-label', 'Extra keys');
    const scroller = document.createElement('div');
    scroller.className = 'jpm-keybar-keys';
    for (const k of KEYBAR_KEYS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'jpm-key';
      b.textContent = k.label;
      b.setAttribute('aria-label', k.aria ?? k.label);
      this._bindKey(b, () => this._pressKey(k));
      scroller.appendChild(b);
    }
    const run = makeButton(runIcon, 'Run cell', { className: 'jpm-key jpm-key-run' });
    this._bindKey(run, () => {
      void this.commands.execute('notebook:run-cell-and-select-next');
    });
    kb.append(scroller, run);
    document.body.appendChild(kb);
  }

  /**
   * Act on pointerdown and cancel the default so the editor keeps focus and
   * the on-screen keyboard stays open.
   */
  private _bindKey(b: HTMLElement, fn: () => void): void {
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      fn();
    });
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => {
      if ((e as MouseEvent).detail === 0) {
        fn(); // keyboard activation (Enter/Space)
      }
    });
  }

  private _pressKey(k: (typeof KEYBAR_KEYS)[number]): void {
    const target = document.activeElement as HTMLElement | null;
    if (!target?.closest('.cm-editor')) {
      return;
    }
    if (k.text) {
      document.execCommand('insertText', false, k.text);
      return;
    }
    if (k.key === 'Escape' && this._shell.currentWidget instanceof NotebookPanel) {
      void this.commands.execute('notebook:enter-command-mode');
      return;
    }
    const keyCodes: Record<string, number> = {
      Tab: 9,
      Escape: 27,
      ArrowLeft: 37,
      ArrowUp: 38,
      ArrowRight: 39,
      ArrowDown: 40
    };
    for (const type of ['keydown', 'keyup']) {
      const ev = new KeyboardEvent(type, {
        key: k.key,
        code: k.key,
        shiftKey: !!k.shift,
        bubbles: true,
        cancelable: true
      });
      // Lumino keybindings still read keyCode.
      Object.defineProperty(ev, 'keyCode', { get: () => keyCodes[k.key!] });
      Object.defineProperty(ev, 'which', { get: () => keyCodes[k.key!] });
      target.dispatchEvent(ev);
    }
  }

  private _setKeybar(on: boolean): void {
    const show =
      on && this._active && this._settings.keyboardBar && this._coarse.matches;
    document.body.classList.toggle('jpm-mod-keyboard', show);
    this.keybar.querySelector<HTMLElement>('.jpm-key-run')!.style.display =
      this._shell.currentWidget instanceof NotebookPanel ? '' : 'none';
    if (show) {
      this._onViewport();
    }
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

  /** Text scale (A-/A+): scales code, output and markdown text together. */
  private _applyScale(): void {
    document.body.style.setProperty('--jpm-scale', String(this._scale));
  }

  private _stepScale(dir: number): number {
    const i = SCALES.indexOf(this._scale);
    const next = SCALES[Math.min(SCALES.length - 1, Math.max(0, i + dir))];
    this._scale = next;
    try {
      window.localStorage.setItem(SCALE_KEY, String(next));
    } catch {
      /* not persisted */
    }
    this._applyScale();
    // Editors cache line heights; nudge them to re-measure.
    window.dispatchEvent(new Event('resize'));
    return next;
  }

  private _renderScaleRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'jpm-sheet-row jpm-stepper';
    const label = document.createElement('span');
    label.className = 'jpm-stepper-label';
    label.textContent = 'Text size';
    const minus = document.createElement('button');
    minus.className = 'jpm-stepper-btn';
    minus.setAttribute('aria-label', 'Smaller text');
    minus.innerHTML = '<span style="font-size:13px">A</span>−';
    const value = document.createElement('span');
    value.className = 'jpm-stepper-value';
    value.setAttribute('aria-live', 'polite');
    const plus = document.createElement('button');
    plus.className = 'jpm-stepper-btn';
    plus.setAttribute('aria-label', 'Larger text');
    plus.innerHTML = '<span style="font-size:19px">A</span>+';
    const show = (v: number) => {
      value.textContent = `${Math.round(v * 100)}%`;
      minus.disabled = v <= SCALES[0];
      plus.disabled = v >= SCALES[SCALES.length - 1];
    };
    minus.addEventListener('click', () => show(this._stepScale(-1)));
    plus.addEventListener('click', () => show(this._stepScale(1)));
    show(this._scale);
    row.append(label, minus, value, plus);
    return row;
  }

  // ------------------------------------------------------------- pill

  /** When a small screen is showing the desktop layout, offer a way back. */
  private _refreshPill(): void {
    const show = !this._active && this.screenIsSmall;
    if (show && !this._pill) {
      const pill = document.createElement('button');
      pill.className = 'jpm-pill';
      pill.textContent = 'Mobile layout';
      pill.addEventListener('click', () =>
        this.setOverride(this._settings.mode === 'auto' ? null : 'mobile')
      );
      document.body.appendChild(pill);
      this._pill = pill;
    } else if (!show && this._pill) {
      this._pill.remove();
      this._pill = null;
    }
  }

  // ------------------------------------------------------------- sheets

  openTabs(): void {
    const current = this._shell.currentWidget;
    const items: ISheetItem[] = Array.from(this._shell.widgets('main')).map(
      w => ({
        label: w.title.label || w.id,
        detail: /\bjp-mod-dirty\b/.test(w.title.className) ? 'Unsaved' : undefined,
        icon: w.title.icon instanceof LabIcon ? w.title.icon : fileIcon,
        active: w === current,
        action: () => {
          this._closeSidePanels();
          this._shell.activateById(w.id);
        },
        trailing: w.title.closable
          ? {
              icon: closeIcon,
              label: `Close ${w.title.label}`,
              action: () => w.close()
            }
          : undefined
      })
    );
    new BottomSheet(this.commands, 'Open documents', [
      { items },
      {
        title: 'New',
        items: [
          { label: 'New notebook', icon: notebookIcon, command: 'notebook:create-new' },
          { label: 'New terminal', icon: terminalIcon, command: 'terminal:create-new' },
          { label: 'Launcher', icon: launcherIcon, command: 'launcher:create' }
        ]
      }
    ]).open();
  }

  openKernelSheet(): void {
    const sc = sessionOf(this._shell.currentWidget);
    new BottomSheet(this.commands, sc?.kernelDisplayName ?? 'Kernel', [
      {
        items: [
          { label: 'Interrupt', icon: stopIcon, command: 'notebook:interrupt-kernel' },
          { label: 'Restart', icon: refreshIcon, command: 'notebook:restart-kernel' },
          { label: 'Restart and run all', icon: fastForwardIcon, command: 'notebook:restart-run-all' },
          { label: 'Change kernel', icon: kernelIcon, command: 'notebook:change-kernel' },
          { label: 'Shut down kernel', icon: closeIcon, command: 'kernelmenu:shutdown', danger: true }
        ]
      }
    ]).open();
  }

  openCellSheet(): void {
    new BottomSheet(this.commands, 'Cell', [
      {
        title: 'Run',
        items: [
          { label: 'Run and go to next cell', icon: runIcon, command: 'notebook:run-cell-and-select-next' },
          { label: 'Run all above', command: 'notebook:run-all-above' },
          { label: 'Run this and below', command: 'notebook:run-all-below' }
        ]
      },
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
    ]).open();
  }

  openPanels(): void {
    const items: ISheetItem[] = [];
    for (const side of ['left', 'right'] as const) {
      for (const w of this._shell.widgets(side)) {
        items.push({
          label: w.title.caption || w.title.label || w.id,
          icon: w.title.icon instanceof LabIcon ? w.title.icon : listIcon,
          action: () => {
            this._shell.activateById(w.id);
            this._refreshNav();
          }
        });
      }
    }
    new BottomSheet(this.commands, 'Panels', [{ items }]).open();
  }

  openMore(): void {
    const isNb = this._shell.currentWidget instanceof NotebookPanel;
    const sections: ISheetSection[] = [];
    if (isNb) {
      sections.push({
        title: 'Notebook',
        items: [
          { label: 'Run all cells', icon: fastForwardIcon, command: 'notebook:run-all-cells' },
          {
            label: this.nbm.isAutorun() ? 'Turn Autorun off' : 'Turn Autorun on',
            detail: 'Run cells in order as you scroll to them',
            icon: autorunIcon,
            action: () => this.nbm.setAutorun(!this.nbm.isAutorun())
          },
          { label: 'Restart kernel and run all', icon: refreshIcon, command: 'notebook:restart-run-all' },
          { label: 'Interrupt kernel', icon: stopIcon, command: 'notebook:interrupt-kernel' },
          { label: 'Clear all outputs', command: 'notebook:clear-all-cell-outputs' },
          { label: 'Change kernel', icon: kernelIcon, command: 'notebook:change-kernel' }
        ]
      });
    }
    sections.push(
      {
        title: 'File',
        items: [
          { label: 'Save', icon: saveIcon, command: 'docmanager:save' },
          { label: 'Rename', icon: editIcon, command: 'docmanager:rename' },
          { label: 'Download', icon: downloadIcon, command: 'docmanager:download' },
          { label: 'New notebook', icon: notebookIcon, command: 'notebook:create-new' },
          { label: 'New terminal', icon: terminalIcon, command: 'terminal:create-new' }
        ]
      },
      {
        title: 'Tools',
        items: [
          ...(this._chatId
            ? [{ label: 'Outline', icon: tocIcon, action: () => this._toggleSide('table-of-contents') }]
            : []),
          { label: 'Find in document', icon: searchIcon, command: 'documentsearch:start' },
          { label: 'Command palette', icon: paletteIcon, command: 'apputils:activate-command-palette' },
          { label: 'Running sessions', icon: runningIcon, action: () => this._toggleSide('jp-running-sessions') },
          { label: 'Property inspector', icon: inspectorIcon, action: () => this._toggleSide('jp-property-inspector') },
          { label: 'Debugger', icon: bugIcon, action: () => this._toggleSide('jp-debugger-sidebar') },
          { label: 'All panels…', icon: extensionIcon, action: () => this.openPanels() },
          { label: 'Settings', icon: settingsIcon, command: 'settingeditor:open' }
        ].filter(
          i =>
            !('action' in i) ||
            i.label === 'All panels…' ||
            i.label === 'Outline' ||
            this._hasSideWidget(i.label)
        )
      },
      {
        title: 'Display',
        items: [
          { label: 'Text size', render: () => this._renderScaleRow() },
          {
            label: 'Switch to desktop layout',
            detail: 'On this device. Use the "Mobile layout" button to return.',
            action: () => this.setOverride('desktop')
          }
        ]
      }
    );
    new BottomSheet(this.commands, 'More', sections).open();
  }

  private _hasSideWidget(label: string): boolean {
    const ids: Record<string, string> = {
      'Running sessions': 'jp-running-sessions',
      'Property inspector': 'jp-property-inspector',
      Debugger: 'jp-debugger-sidebar'
    };
    const id = ids[label];
    return [...this._shell.widgets('left'), ...this._shell.widgets('right')].some(
      w => w.id === id
    );
  }
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description:
    'A touch-friendly mobile layout that switches on automatically on small screens.',
  autoStart: true,
  requires: [ILabShell, IStateDB],
  optional: [ISettingRegistry, INotebookTracker, ICommandPalette],
  activate: (
    app: JupyterFrontEnd,
    shell: ILabShell,
    state: IStateDB,
    registry: ISettingRegistry | null,
    tracker: INotebookTracker | null,
    palette: ICommandPalette | null
  ) => {
    const layout = new MobileLayout(app, shell, state, tracker);

    app.commands.addCommand(CommandIDs.toggle, {
      label: 'Use Mobile Layout on This Device',
      isToggled: () => layout.active,
      execute: () => layout.setOverride(layout.active ? 'desktop' : 'mobile')
    });
    app.commands.addCommand(CommandIDs.useAuto, {
      label: 'Mobile Layout: Follow Screen Size on This Device',
      execute: () => layout.setOverride(null)
    });
    palette?.addItem({ command: CommandIDs.toggle, category: 'View' });
    palette?.addItem({ command: CommandIDs.useAuto, category: 'View' });

    // Start once the workspace layout is restored, otherwise the restorer
    // would undo our changes. Not awaited: app.restored itself waits for
    // every plugin (this one included) to activate.
    void Promise.all([
      app.restored,
      registry ? registry.load(PLUGIN_ID).catch(() => null) : null
    ]).then(([, settings]) => {
      if (settings) {
        const read = () => layout.applySettings(settings.composite as any);
        settings.changed.connect(read);
        read();
      } else {
        layout.applySettings({});
      }
    });
  }
};

export default plugin;
