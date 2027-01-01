import { FocusWatch } from "./focuswatch";
import { JupyterFrontEnd } from "@jupyterlab/application";
import { ISessionContext } from "@jupyterlab/apputils";
import {
  LabIcon,
  closeIcon,
  downloadIcon,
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
  notebookIcon,
  paletteIcon,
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
} from "@jupyterlab/ui-components";
import { DisposableDelegate, IDisposable } from "@lumino/disposable";
import { MessageLoop } from "@lumino/messaging";
import { ISignal, Signal } from "@lumino/signaling";
import { Widget } from "@lumino/widgets";
import {
  IMobileAction,
  IMobileActionProvider,
  IMobileDestination,
  IMobileLayout,
  IMobileMenuSection,
  IMobileProfile,
} from "../tokens";
import { IShellAdapter } from "./adapter";
import { EdgeFades } from "./fades";
import { BottomSheet } from "./sheet";
import { SettingsEditorAdapter } from "./settings";
import { ImageViewer, imageForTap } from "./viewer";
import { ButtonBar, bellIcon, MobileHeader, makeButton } from "./widgets";
import { buildKeybar } from "./keybar";
import { Notification } from "@jupyterlab/apputils";
import {
  hideKeptToasts,
  keptNotifications,
  notificationSection,
} from "./notifications";

/** Per-device override kept in localStorage: 'mobile' | 'desktop'. */
const OVERRIDE_KEY = "jupyterlab-mobile:override";
/** Per-device wrap choice kept in localStorage: 'wrap' | 'scroll'. */
const WRAP_KEY = "jupyterlab-mobile:wrap";
/** Per-device text scale kept in localStorage (the user's A-/A+ choice). */
const SCALE_KEY = "jupyterlab-mobile:text-scale";
const SCALES = [0.85, 1, 1.15, 1.3, 1.5];
const BODY_CLASS = "jp-mod-mobile";

export interface ISettings {
  mode: "auto" | "always" | "never";
  breakpoint: number;
  touchBreakpoint: number;
  keyboardBar: boolean;
  codeFontSize: number;
  compactPrompts: boolean;
  singleTapOpen: boolean;
  /** Diagnostic: toast when a text field loses focus right after getting it. */
  reportLostFocus: boolean;
  wrapCode: boolean;
  /** File extension (".jgis") -> command ids for the action bar. */
  pinned: Record<string, string[]>;
  /** Open this document on start when none is open ('' = launcher). */
  startupDocument: string;
  /** Kernel name for startupDocument ('' = the notebook's own). */
  startupKernel: string;
  /** Offer Autorun (in the notebook bar and More). */
  autorun: boolean;
  /** How far (px) to scroll on past a cell that is on screen in full before
   * Autorun runs it (0: as soon as it is on screen). */
  autorunResistance: number;
  /** Pause (ms) between cells started by Autorun, so it can be followed. */
  autorunPace: number;
  /** Tap a name in code to see its type (kernel inspect request). */
  tapToInspect: boolean;
  /** What tap-to-inspect sends: the whole cell with the cursor (like
   * Shift+Tab), just the name, or auto (name for IPython, whose answer
   * inside a call's parentheses describes the call; cell for others). */
  inspectCode: "auto" | "cell" | "name";
  /** Where a selected markdown cell's buttons go: over its top-right
   * corner, or floating at the bottom of the notebook. */
  markdownButtons: "corner" | "bottom";
}

export const DEFAULTS: ISettings = {
  mode: "auto",
  breakpoint: 768,
  touchBreakpoint: 900,
  keyboardBar: true,
  codeFontSize: 14,
  compactPrompts: true,
  singleTapOpen: true,
  reportLostFocus: false,
  wrapCode: false,
  pinned: {},
  startupDocument: "",
  startupKernel: "",
  autorun: false,
  autorunResistance: 96,
  autorunPace: 350,
  tapToInspect: true,
  inspectCode: "auto",
  markdownButtons: "corner",
};

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function store(key: string, value: string | null): void {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    /* storage unavailable (private mode): lasts for this page only */
  }
}

function load(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function sessionOf(w: Widget | null): ISessionContext | null {
  const sc = w && (w as any).sessionContext;
  return sc && typeof sc.kernelDisplayName === "string" ? sc : null;
}

/** File extension of a document widget, e.g. ".jgis"; '' if none. */
export function extensionOf(w: Widget | null): string {
  const path: string | undefined = (w as any)?.context?.path;
  const m = path ? /\.[^./]+$/.exec(path) : null;
  return m ? m[0].toLowerCase() : "";
}

/** Global destinations: chat panels (Jupyter AI 3 / jupyterlab-chat, AI 2). */
const CHAT_PATTERN = /chat/i;

/**
 * The mobile frame: decides when the layout applies, owns the header,
 * bottom navigation, action bar, sheets, extra-keys bar and viewport, and
 * delegates everything document-specific to the current profile.
 */
/** Commands that open documents (their result is the opened widget). */
const OPENING_COMMANDS = new Set([
  "filebrowser:open-path",
  "docmanager:open",
  "filebrowser:open",
  "docmanager:open-browser-tab",
]);

export class MobileLayout implements IMobileLayout {
  private _settings: ISettings = { ...DEFAULTS };
  private _mql: MediaQueryList | null = null;
  private _active = false;
  private _queue: Promise<void> = Promise.resolve();
  private _scale = (() => {
    const v = parseFloat(load(SCALE_KEY) ?? "1");
    return SCALES.includes(v) ? v : 1;
  })();
  private _override = ((v: string | null) =>
    v === "mobile" || v === "desktop" ? v : null)(load(OVERRIDE_KEY));
  private _bound: Widget | null = null;
  private _boundProfile: IMobileProfile | null = null;
  private _setUp = new Map<Widget, IMobileProfile>();
  private _profiles: IMobileProfile[] = [];
  private _originalViewport: string | null = null;
  private _pill: HTMLButtonElement | null = null;
  private _coarse = window.matchMedia("(pointer: coarse)");
  private _blurTimer = 0;
  private _editing = false;
  private _activeChanged = new Signal<IMobileLayout, boolean>(this);
  private _editingChanged = new Signal<IMobileLayout, boolean>(this);
  private _slotId: string | null = null;
  private _fades = new EdgeFades();
  private _wrap = ((v: string | null) =>
    v === "wrap" ? true : v === "scroll" ? false : null)(load(WRAP_KEY));

  readonly header = new MobileHeader();
  readonly nav = new ButtonBar("jpm-nav", "jpm-nav", "navigation");
  readonly actionbar = new ButtonBar("jpm-cellbar", "jpm-cellbar");
  readonly keybar = document.createElement("div");
  readonly viewer = new ImageViewer();
  private _settingsEditors = new SettingsEditorAdapter();
  private _tabsBadge = document.createElement("span");

  constructor(
    private _app: JupyterFrontEnd,
    private _shell: IShellAdapter,
  ) {
    this._buildHeader();
    this._buildKeybar();
    // Tapping the action bar must not steal focus from an editor.
    this.actionbar.node.addEventListener("mousedown", (e) =>
      e.preventDefault(),
    );

    // Our bars live in the shell's own areas so it sizes the document
    // around them; they stay hidden on desktop.
    _shell.addHeader(this.header);
    _shell.addBottom(this.nav);
    _shell.addBottom(this.actionbar);
    _shell.setOwnWidgets([this.header, this.nav, this.actionbar]);

    _shell.currentChanged.connect(() => this._bindCurrent(), this);
    // Commands that open a document may also reveal it in the file browser
    // (filebrowser:open-path does). On a phone, show the document.
    this.commands.commandExecuted.connect((_, args) => {
      if (!OPENING_COMMANDS.has(args.id)) {
        return;
      }
      void Promise.resolve(args.result)
        .then((result) => {
          if (
            !this._active ||
            !(result instanceof Widget) ||
            !this._shell.isMainWidget(result)
          ) {
            return;
          }
          this._shell.closePanels();
          this._shell.activate(result.id);
          this._bindCurrent();
        })
        .catch(() => undefined);
    }, this);
    _shell.activeChanged.connect(this._onActiveChanged, this);
    _shell.layoutChanged.connect(() => {
      if (this._active && this._bound !== this._shell.currentWidget) {
        this._bindCurrent();
      } else {
        this._refreshNav();
      }
    }, this);
  }

  // ------------------------------------------------------------ public API

  /** Let makeCurrent() also update a widget tracker's focus tracker. */
  addFocusTracker(tracker: unknown): void {
    (this._shell as any).addFocusTracker?.(tracker);
  }

  get isActive(): boolean {
    return this._active;
  }

  get activeChanged(): ISignal<IMobileLayout, boolean> {
    return this._activeChanged;
  }

  get isEditing(): boolean {
    return this._editing;
  }

  get editingChanged(): ISignal<IMobileLayout, boolean> {
    return this._editingChanged;
  }

  get commands() {
    return this._app.commands;
  }

  setting<T = unknown>(name: string): T {
    if (name === "wrapCode" && this._wrap !== null) {
      return this._wrap as unknown as T;
    }
    return (this._settings as any)[name] as T;
  }

  /** Code lines: wrap, or scroll sideways with edge fades (per device). */
  private _applyWrap(): void {
    const wrap = this.setting<boolean>("wrapCode");
    document.body.classList.toggle("jpm-mod-nowrap", !wrap);
    if (this._active && !wrap) {
      this._fades.start(document.getElementById("main") ?? document.body);
    } else {
      this._fades.stop();
    }
  }

  private _setWrap(wrap: boolean): void {
    this._wrap = wrap;
    store(WRAP_KEY, wrap ? "wrap" : "scroll");
    this._teardownAll();
    this._bindCurrent(true);
    this._applyWrap();
  }

  registerProfile(profile: IMobileProfile): IDisposable {
    this._profiles.push(profile);
    this._profiles.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
    if (this._active) {
      this._bindCurrent(true);
    }
    return new DisposableDelegate(() => {
      for (const [w, p] of [...this._setUp]) {
        if (p === profile) {
          profile.teardown?.(w);
          this._setUp.delete(w);
        }
      }
      this._profiles = this._profiles.filter((p) => p !== profile);
      if (this._active) {
        this._bindCurrent(true);
      }
    });
  }

  refresh(): void {
    if (this._active) {
      this._refreshHeader();
      this._refreshActions();
      this._refreshNav();
    }
  }

  openSheet(title: string, sections: IMobileMenuSection[]): void {
    new BottomSheet(this.commands, title, sections).open();
  }

  // ------------------------------------------------------------ when

  /** Whether the screen alone (ignoring overrides) calls for mobile. */
  get screenIsSmall(): boolean {
    return !!this._mql?.matches;
  }

  get wantsMobile(): boolean {
    if (this._override) {
      return this._override === "mobile";
    }
    if (this._settings.mode === "always") {
      return true;
    }
    if (this._settings.mode === "never") {
      return false;
    }
    return this.screenIsSmall;
  }

  setOverride(v: "mobile" | "desktop" | null): void {
    this._override = v;
    store(OVERRIDE_KEY, v);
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
      "(pointer: coarse) and (max-height: 500px)",
    ].join(", ");
    this._mql?.removeEventListener("change", this._onMedia);
    this._mql = window.matchMedia(query);
    this._mql.addEventListener("change", this._onMedia);

    document.body.style.setProperty(
      "--jpm-code-font-size",
      `${this._settings.codeFontSize}px`,
    );
    this._applyScale();
    this._applyWrap();
    this._focusWatch.enable(this._settings.reportLostFocus);
    document.body.classList.toggle(
      "jpm-mod-compact-prompts",
      this._settings.compactPrompts,
    );
    document.body.classList.toggle(
      "jpm-mod-md-buttons-bottom",
      this._settings.markdownButtons === "bottom",
    );
    if (this._active) {
      // Settings such as wrapCode or pinned commands may have changed.
      this._teardownAll();
      this._bindCurrent(true);
    }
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
          await this._shell.restoreSaved();
        }
        this._refreshPill();
      })
      .catch((err) => console.error("jupyterlab-mobile:", err));
  }

  /**
   * Open the configured start document when no document is open, so a
   * notebook (and its bar) is there before the first tap. Closes launchers.
   */
  async openStartupDocument(): Promise<void> {
    await this._queue;
    const path = this._settings.startupDocument;
    if (!path || !this.commands.hasCommand("docmanager:open")) {
      return;
    }
    const isLauncher = (w: Widget) => !!w.node.querySelector(".jp-Launcher");
    const main = this._shell.mainWidgets();
    if (main.some((w) => !isLauncher(w))) {
      return;
    }
    try {
      const kernel = this._settings.startupKernel;
      const widget = (await this.commands.execute("docmanager:open", {
        path,
        ...(kernel ? { kernel: { name: kernel } } : {}),
      })) as Widget | undefined;
      if (widget) {
        this._shell.activate(widget.id);
      }
      for (const w of main) {
        if (isLauncher(w)) {
          w.close();
        }
      }
      this._bindCurrent(true);
    } catch (err) {
      console.warn("jupyterlab-mobile: could not open", path, err);
    }
  }

  // ------------------------------------------------------------ enter/exit

  private async _enter(): Promise<void> {
    await this._shell.enter();
    this._active = true;
    document.body.classList.add(BODY_CLASS);
    document.body.dataset.jpmPlatform = isIOS ? "ios" : "other";
    this._setViewport(true);
    this._buildNav();
    this.header.show();
    this.nav.show();
    this._installListeners();
    this._applyWrap();
    this._bindCurrent(true);
    if (
      this._shell.mainWidgets().length === 0 &&
      !this._settings.startupDocument &&
      this.commands.hasCommand("launcher:create")
    ) {
      void this.commands.execute("launcher:create");
    }
    this._activeChanged.emit(true);
  }

  private async _exit(): Promise<void> {
    BottomSheet.closeAll();
    this.viewer.close();
    if (this._bound && this._boundProfile) {
      this._boundProfile.deactivate?.(this._bound);
    }
    this._boundProfile = null;
    this._teardownAll();
    this._settingsEditors.detachAll();
    this._removeListeners();
    this._fades.stop();
    this._setEditing(false);
    this.header.hide();
    this.nav.hide();
    this.actionbar.hide();
    document.body.classList.remove(BODY_CLASS, "jpm-mod-panel-open");
    this._setViewport(false);
    this._active = false;
    await this._shell.exit();
    this._activeChanged.emit(false);
  }

  private _teardownAll(): void {
    for (const [w, p] of this._setUp) {
      if (!w.isDisposed) {
        p.teardown?.(w);
      }
    }
    this._setUp.clear();
  }

  private _onMedia = (): void => this.update();

  /** Bar heights change with orientation (CSS); ask Lumino to re-measure. */
  private _onResize = (): void => {
    for (const w of [this.header, this.nav, this.actionbar]) {
      if (w.parent) {
        MessageLoop.postMessage(w.parent, Widget.Msg.FitRequest);
      }
    }
  };

  // ------------------------------------------------------------ profiles

  private _profileFor(w: Widget | null): IMobileProfile | null {
    if (!w) {
      return null;
    }
    return this._profiles.find((p) => p.matches(w)) ?? null;
  }

  private _bindCurrent(force = false): void {
    const w = this._shell.currentWidget;
    if (this._bound !== w || force) {
      if (this._bound && this._bound !== w) {
        this._bound.title.changed.disconnect(this._refreshHeader, this);
        const sc = sessionOf(this._bound);
        sc?.statusChanged.disconnect(this._refreshHeader, this);
        sc?.kernelChanged.disconnect(this._refreshHeader, this);
      }
      if (this._bound && this._boundProfile && this._active) {
        this._boundProfile.deactivate?.(this._bound);
      }
      if (w && this._bound !== w) {
        w.title.changed.connect(this._refreshHeader, this);
        const sc = sessionOf(w);
        sc?.statusChanged.connect(this._refreshHeader, this);
        sc?.kernelChanged.connect(this._refreshHeader, this);
      }
      this._bound = w;
      this._boundProfile = null;
      if (w && this._active) {
        const profile = this._profileFor(w);
        this._boundProfile = profile;
        if (profile) {
          if (this._setUp.get(w) !== profile) {
            const previous = this._setUp.get(w);
            previous?.teardown?.(w);
            profile.setup?.(w);
            this._setUp.set(w, profile);
            w.disposed.connect(() => this._setUp.delete(w));
          }
          profile.activate?.(w);
        }
      }
    }
    if (w && this._active) {
      this._shell.makeCurrent(w);
      // JupyterLab's Settings editor: one column at a time (its content may
      // arrive a moment later).
      for (const ms of [0, 300, 1000, 2500]) {
        window.setTimeout(() => {
          if (this._active && this._shell.currentWidget === w) {
            this._settingsEditors.attach(w);
          }
        }, ms);
      }
    }
    this._refreshHeader();
    this._refreshActions();
    this._refreshNav();
  }

  // ------------------------------------------------------------ listeners

  private _installListeners(): void {
    window.addEventListener("resize", this._onResize);
    document.addEventListener("focusin", this._onFocusIn);
    document.addEventListener("focusout", this._onFocusOut);
    document.addEventListener("click", this._onClickCapture, true);
    document.addEventListener("dblclick", this._onDblClickCapture, true);
    window.visualViewport?.addEventListener("resize", this._onViewport);
    window.visualViewport?.addEventListener("scroll", this._onViewport);
    window.addEventListener("touchstart", this._onTouchStart, {
      capture: true,
      passive: true,
    });
    window.addEventListener("touchend", this._onTouchEnd, {
      capture: true,
      passive: false,
    });
    window.addEventListener("contextmenu", this._onContextMenu, true);
  }

  private _removeListeners(): void {
    window.removeEventListener("resize", this._onResize);
    document.removeEventListener("focusin", this._onFocusIn);
    document.removeEventListener("focusout", this._onFocusOut);
    document.removeEventListener("click", this._onClickCapture, true);
    document.removeEventListener("dblclick", this._onDblClickCapture, true);
    window.visualViewport?.removeEventListener("resize", this._onViewport);
    window.visualViewport?.removeEventListener("scroll", this._onViewport);
    window.removeEventListener("touchstart", this._onTouchStart, true);
    window.removeEventListener("touchend", this._onTouchEnd, true);
    window.removeEventListener("contextmenu", this._onContextMenu, true);
  }

  private _lastTouch = 0;
  private _focusWatch = new FocusWatch();

  private _onTouchStart = (e: TouchEvent): void => {
    this._lastTouch = Date.now();
    // iOS raises the keyboard only for a focus made by the tap itself. A
    // field JupyterLab focused on its own (the Settings editor's search,
    // a dialog's input) has focus but no keyboard, and tapping it again
    // changes nothing. Let go of that focus first, so the tap focuses it
    // anew and the keyboard comes up (issue #12).
    const field = e
      .composedPath()
      .find(
        (n): n is HTMLElement =>
          n instanceof HTMLElement &&
          (n.tagName === "INPUT" || n.tagName === "TEXTAREA"),
      );
    if (field && deepActiveElement() === field && !this._keyboardUp()) {
      field.blur();
    }
  };

  /**
   * A tap on a web-component field's box but beside its inner input (the
   * Settings search's magnifier and end, its edges) moves focus by
   * `delegatesFocus`, which iOS doesn't take as a reason to raise the
   * keyboard. Focus the inner input from the tap itself (touchend is a user
   * gesture), so the keyboard comes up wherever the box is tapped (#12).
   */
  private _onTouchEnd = (e: TouchEvent): void => {
    const path = e.composedPath();
    if (
      path.some(
        (n) =>
          n instanceof HTMLElement &&
          (n.tagName === "INPUT" || n.tagName === "TEXTAREA"),
      )
    ) {
      return; // on the input itself: the browser focuses it
    }
    // A console's prompt: a tap anywhere on it (its frame, the "[ ]:", the
    // padding around the code) types into it. Otherwise the input panel
    // takes the focus and the keyboard and key bar go away.
    const prompt = (e.target as Element | null)?.closest?.(
      ".jp-CodeConsole-input",
    );
    if (prompt && !(e.target as Element).closest(".cm-content")) {
      const editor = prompt.querySelector<HTMLElement>(
        ".jp-CodeConsole-promptCell .cm-content",
      );
      if (editor) {
        e.preventDefault();
        editor.focus();
        return;
      }
    }
    const host = path.find(
      (n): n is HTMLElement =>
        n instanceof HTMLElement &&
        TEXT_HOSTS.has(n.tagName) &&
        !!n.shadowRoot?.querySelector("input, textarea"),
    );
    const input = host?.shadowRoot?.querySelector<
      HTMLInputElement | HTMLTextAreaElement
    >("input, textarea");
    if (
      !input ||
      input.disabled ||
      (input as HTMLInputElement).type === "checkbox"
    ) {
      return;
    }
    e.preventDefault(); // no synthetic click moving focus again
    if (deepActiveElement() === input && !this._keyboardUp()) {
      input.blur();
    }
    input.focus();
  };

  /** Whether the on-screen keyboard is probably up (the visual viewport is
   * much shorter than the layout). */
  private _keyboardUp(): boolean {
    const vv = window.visualViewport;
    return !!vv && window.innerHeight - vv.height > 120;
  }

  /**
   * A long press fires contextmenu; JupyterLab's menu handler cancels it,
   * which also cancels the text selection. In text (cells, outputs,
   * editors) let the browser select instead; a mouse right-click, and long
   * presses elsewhere (file browser, tabs), still get JupyterLab's menu.
   */
  private _onContextMenu = (e: MouseEvent): void => {
    const pt = (e as PointerEvent).pointerType;
    const touch =
      pt === "touch" ||
      pt === "pen" ||
      !!(e as any).sourceCapabilities?.firesTouchEvents ||
      Date.now() - this._lastTouch < 2000;
    if (!touch || e.shiftKey) {
      return;
    }
    const target = e.target as Element | null;
    if (
      target?.closest?.(
        ".jp-Notebook, .jp-FileEditor, .jp-CodeConsole, .jp-OutputArea, .jp-RenderedHTMLCommon, .jp-RenderedText, .cm-editor",
      )
    ) {
      e.stopImmediatePropagation();
    }
  };

  /** Opening or focusing a document closes the full-screen side panels. */
  private _onActiveChanged(_: IShellAdapter, w: Widget | null): void {
    if (!this._active) {
      return;
    }
    if (this._shell.isMainWidget(w)) {
      this._shell.closePanels();
    }
    this._refreshNav();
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
    const item = t.closest?.(".jp-DirListing-item");
    if (!item || t.closest("input, .jp-DirListing-checkboxWrapper")) {
      return;
    }
    const { clientX, clientY } = e;
    const isDir = item.getAttribute("data-isdir") === "true";
    window.setTimeout(() => {
      item.dispatchEvent(
        new MouseEvent("dblclick", {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
          button: 0,
        }),
      );
      if (!isDir) {
        // Covers re-opening the document that is already current, where
        // the shell's active widget does not change.
        this._shell.closePanels();
        this._refreshNav();
      }
    }, 0);
  };

  /** Swallow real double taps on file rows so they don't open twice. */
  private _onDblClickCapture = (e: MouseEvent): void => {
    if (
      this._settings.singleTapOpen &&
      e.isTrusted &&
      (e.target as HTMLElement).closest?.(".jp-DirListing-item")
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
      "--jpm-kb-offset",
      `${Math.round(offset)}px`,
    );
  };

  private _onFocusIn = (e: FocusEvent): void => {
    window.clearTimeout(this._blurTimer);
    const t = e.target as HTMLElement;
    this._keepField(e);
    this._setEditing(!!t.closest?.("#main .cm-editor"));
  };

  /** The text field a tap just focused, and when. */
  private _field: { el: HTMLElement; at: number } | null = null;

  /**
   * A tap focused a text field, and right after, one of the field's own
   * containers takes the focus, with no new tap: give it back to the field.
   * JupyterLab does this on phones: a document's mousedown (the one phones
   * send after the tap) re-focuses the document's content node when focus
   * isn't inside yet, taking it from the Settings search 45 ms after the tap;
   * the keyboard flashed up and went away (#12).
   */
  private _keepField(e: FocusEvent): void {
    const t = e.composedPath()[0] as Element | null;
    const kept = this._field;
    if (isTextField(t)) {
      this._field =
        Date.now() - this._lastTouch < 600 ? { el: t, at: Date.now() } : null;
      return;
    }
    if (
      kept &&
      Date.now() - kept.at < 400 &&
      kept.at >= this._lastTouch &&
      kept.el.isConnected &&
      !!t &&
      composedContains(t, kept.el)
    ) {
      this._field = null;
      kept.el.focus();
    }
  }

  private _onFocusOut = (): void => {
    window.clearTimeout(this._blurTimer);
    this._blurTimer = window.setTimeout(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a?.closest?.("#main .cm-editor") && !a?.closest?.(".jpm-keybar")) {
        this._setEditing(false);
      }
    }, 120);
  };

  private _setViewport(mobile: boolean): void {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "viewport";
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
        "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" +
        (isIOS ? ", maximum-scale=1" : "");
    } else if (this._originalViewport !== null) {
      meta.content = this._originalViewport;
      this._originalViewport = null;
    }
  }

  // ------------------------------------------------------------ header

  private _buildHeader(): void {
    this.header.titleButton.addEventListener("click", () =>
      this.openDocumentSheet(),
    );
    this.header.badgeButton.addEventListener("click", () => {
      const w = this._bound;
      const badge = w && this._boundProfile?.badge?.(w);
      badge?.onClick?.();
    });
    this.header.kernelButton.addEventListener("click", () =>
      this.openKernelSheet(),
    );
    this.header.saveButton.addEventListener("click", () => {
      void this.commands.execute("docmanager:save");
    });
  }

  private _refreshHeader(): void {
    const w = this._shell.currentWidget;
    const dirty = !!w && /\bjp-mod-dirty\b/.test(w.title.className);
    this.header.setTitle(w?.title.label ?? "", dirty);
    const sc = sessionOf(w);
    if (sc) {
      this.header.setKernel(
        sc.kernelDisplayName || "No kernel",
        sc.kernelDisplayStatus,
      );
    } else {
      this.header.setKernel(null, "");
    }
    this.header.setSaveVisible(
      !!w && this.commands.isEnabled("docmanager:save"),
    );
    const badge =
      w && this._boundProfile?.badge ? this._boundProfile.badge(w) : null;
    this.header.setBadge(badge);
  }

  // ------------------------------------------------------------ action bar

  /** Pinned commands from settings for this file type, as actions. */
  private _pinnedActions(w: Widget): IMobileAction[] | null {
    const ids = this._settings.pinned?.[extensionOf(w)];
    if (!ids || !ids.length) {
      return null;
    }
    return ids
      .filter((id) => this.commands.hasCommand(id))
      .map((id) => {
        const icon = this.commands.icon(id);
        return {
          id,
          label: this.commands.label(id) || id,
          caption: this.commands.caption(id) || undefined,
          icon: icon instanceof LabIcon ? icon : runIcon,
          execute: () => void this.commands.execute(id),
          isToggled: () => this.commands.isToggled(id),
          isEnabled: () => this.commands.isEnabled(id),
        };
      });
  }

  private _actions(): IMobileAction[] {
    const w = this._bound;
    if (!w || !this._boundProfile) {
      return [];
    }
    const providers = [...this._actionProviders].sort(
      (a, b) => (b.rank ?? 0) - (a.rank ?? 0),
    );
    for (const p of providers) {
      const over = p.override?.(w);
      if (over) {
        return over;
      }
    }
    const base =
      this._pinnedActions(w) ?? this._boundProfile.actions?.(w) ?? [];
    const extra = providers.flatMap((p) => p.actions?.(w) ?? []);
    return [...base, ...extra];
  }

  private _actionProviders = new Set<IMobileActionProvider>();

  addActionProvider(provider: IMobileActionProvider): IDisposable {
    this._actionProviders.add(provider);
    this._refreshActions();
    return new DisposableDelegate(() => {
      this._actionProviders.delete(provider);
      this._refreshActions();
    });
  }

  get barsTop(): number {
    const bars = [this.actionbar.node, this.nav.node].filter(
      (n) => n.isConnected && n.offsetParent !== null,
    );
    const tops = bars
      .map((n) => n.getBoundingClientRect().top)
      .filter((t) => t > 0);
    return tops.length ? Math.min(...tops) : window.innerHeight;
  }

  private _refreshActions(): void {
    if (!this._active) {
      return;
    }
    const actions = this._actions();
    const bar = this.actionbar;
    bar.node.textContent = "";
    for (const a of actions) {
      const btn = bar.add(
        makeButton(a.icon, a.label, {
          showLabel: true,
          className: `${a.primary ? "jpm-primary" : ""} ${a.isToggled ? "jpm-toggle" : ""}`,
        }),
      );
      if (a.caption) {
        btn.setAttribute("aria-label", a.caption);
        btn.title = a.caption;
      }
      btn.dataset.action = a.id;
      if (a.isToggled) {
        const on = a.isToggled();
        btn.classList.toggle("jpm-mod-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }
      if (a.isEnabled && !a.isEnabled()) {
        btn.disabled = true;
      }
      btn.addEventListener("click", () => {
        a.execute();
        // Toggles and enablement may have changed.
        this._refreshActions();
      });
    }
    const panelOpen = document.body.classList.contains("jpm-mod-panel-open");
    bar.setHidden(!actions.length || this._editing || panelOpen);
    this.nav.setHidden(this._editing);
  }

  // ------------------------------------------------------------ nav

  private _globalDestinations(): IMobileDestination[] {
    return this._shell
      .sideWidgets()
      .filter((w) => CHAT_PATTERN.test(w.id))
      .slice(0, 1)
      .map((w) => ({
        id: w.id,
        label: "Chat",
        icon: w.title.icon instanceof LabIcon ? w.title.icon : listIcon,
      }));
  }

  private _docDestinations(): IMobileDestination[] {
    const w = this._bound;
    const fromProfile =
      w && this._boundProfile?.destinations
        ? this._boundProfile.destinations(w)
        : [];
    const exists = new Set(this._shell.sideWidgets().map((x) => x.id));
    return fromProfile.filter((d) => exists.has(d.id));
  }

  /**
   * The bar's contextual slot: a preferred document panel (e.g. a map's
   * layers), else a chat, else the document's own panel, else Outline.
   */
  private _slot(): IMobileDestination | null {
    const doc = this._docDestinations();
    const global = this._globalDestinations();
    const outline = this._shell
      .sideWidgets()
      .some((w) => w.id === "table-of-contents")
      ? [{ id: "table-of-contents", label: "Outline", icon: tocIcon }]
      : [];
    return (
      doc.find((d) => d.preferred) ?? global[0] ?? doc[0] ?? outline[0] ?? null
    );
  }

  private _buildNav(): void {
    const n = this.nav;
    n.node.textContent = "";
    n.add(
      makeButton(notebookIcon, "Document", { showLabel: true, target: "doc" }),
    ).addEventListener("click", () => {
      BottomSheet.closeAll();
      this._shell.closePanels();
      this._shell.currentWidget?.activate();
      this._refreshNav();
    });
    n.add(
      makeButton(folderIcon, "Files", { showLabel: true, target: "files" }),
    ).addEventListener("click", () => this._toggleSide("filebrowser"));
    const slot = n.add(
      makeButton(tocIcon, "Outline", { showLabel: true, target: "slot" }),
    );
    slot.classList.add("jpm-slot");
    slot.addEventListener("click", () => {
      if (this._slotId) {
        this._toggleSide(this._slotId);
      }
    });
    const tabs = n.add(
      makeButton(tabIcon, "Tabs", { showLabel: true, target: "tabs" }),
    );
    this._tabsBadge.className = "jpm-badge";
    tabs.querySelector(".jpm-btn-icon")?.appendChild(this._tabsBadge);
    tabs.addEventListener("click", () => this.openTabs());
    // JupyterLab's notifications that wait for an answer: an app-wide
    // Inbox with a quiet count (see notifications.ts).
    const inbox = n.add(
      makeButton(bellIcon, "Inbox", { showLabel: true, target: "inbox" }),
    );
    const inboxCount = document.createElement("span");
    inboxCount.className = "jpm-badge jpm-badge-quiet";
    inboxCount.hidden = true;
    inbox.querySelector(".jpm-btn-icon")?.appendChild(inboxCount);
    inbox.addEventListener("click", () => this.openNotifications());
    const count = () => {
      hideKeptToasts();
      const k = keptNotifications().length;
      inboxCount.textContent = k ? String(k) : "";
      inboxCount.hidden = !k;
      const label = k
        ? `Inbox, ${k} notification${k > 1 ? "s" : ""} waiting`
        : "Inbox: notifications";
      inbox.setAttribute("aria-label", label);
      inbox.title = label;
    };
    Notification.manager.changed.connect(count);
    count();
    n.add(
      makeButton(ellipsesIcon, "More", { showLabel: true, target: "more" }),
    ).addEventListener("click", () => this.openMore());
  }

  /** The Inbox: JupyterLab's notifications waiting for an answer. */
  openNotifications(): void {
    const section = notificationSection();
    this.openSheet("Inbox", [
      section
        ? { items: section.items }
        : {
            items: [
              {
                label: "Nothing waiting",
                render: () => {
                  const p = document.createElement("div");
                  p.className = "jpm-sheet-empty";
                  p.textContent =
                    "Nothing waiting. Short messages appear under the header and go away by themselves.";
                  return p;
                },
              },
            ],
          },
      ...(section
        ? [
            {
              items: [
                {
                  label: "Dismiss all",
                  icon: closeIcon,
                  action: () =>
                    keptNotifications().forEach((n) =>
                      Notification.dismiss(n.id),
                    ),
                },
              ],
            },
          ]
        : []),
    ]);
  }

  private _toggleSide(id: string): void {
    BottomSheet.closeAll();
    const w = this._shell.sideWidgets().find((x) => x.id === id);
    if (!w) {
      return;
    }
    if (w.isVisible) {
      this._shell.closePanels();
      this._shell.currentWidget?.activate();
    } else {
      this._shell.showPanel(id);
    }
    this._refreshNav();
  }

  private _refreshNav(): void {
    if (!this._active) {
      return;
    }
    // Contextual slot (Outline, Chat, Layers, ...)
    const slot = this._slot();
    this._slotId = slot?.id ?? null;
    const slotBtn = this.nav.node.querySelector<HTMLButtonElement>(".jpm-slot");
    if (slotBtn) {
      slotBtn.style.display = slot ? "" : "none";
      if (slot && slotBtn.dataset.for !== slot.id) {
        slotBtn.dataset.for = slot.id;
        const host = slotBtn.querySelector(".jpm-btn-icon") as HTMLElement;
        host.textContent = "";
        (slot.icon ?? listIcon).element({ container: host });
        const label = slotBtn.querySelector(".jpm-btn-label") as HTMLElement;
        label.textContent = slot.label;
        label.dataset.text = slot.label;
        slotBtn.setAttribute("aria-label", slot.label);
        slotBtn.title = slot.label;
      }
    }

    const targetNow = (): "doc" | "files" | "slot" | "more" => {
      const open = this._shell.openPanel();
      return !open
        ? "doc"
        : open.id === "filebrowser"
          ? "files"
          : open.id === this._slotId
            ? "slot"
            : "more";
    };
    const apply = (target: string) => {
      document.body.classList.toggle("jpm-mod-panel-open", target !== "doc");
      this._refreshActions();
      this.nav.setActive(target);
    };
    const target = targetNow();
    if (
      target === "doc" ||
      document.body.classList.contains("jpm-mod-panel-open")
    ) {
      apply(target);
    } else {
      // A panel that opens and closes at once (JupyterLab's debugger sidebar on
      // a stop, closed again by the debugger plugin) mustn't blink the bars:
      // it counts as open if it still is on the next frame.
      requestAnimationFrame(() => {
        const still = targetNow();
        if (still !== "doc") {
          apply(still);
        }
      });
    }
    const count = this._shell.mainWidgets().length;
    this._tabsBadge.textContent = count > 1 ? String(count) : "";
    this._tabsBadge.style.display = count > 1 ? "" : "none";
    // The "Document" item mirrors the current document's icon.
    const docIcon = this.nav.node.querySelector(
      '[data-target="doc"] .jpm-btn-icon',
    );
    const icon = this._shell.currentWidget?.title.icon;
    if (docIcon && icon instanceof LabIcon) {
      docIcon.textContent = "";
      icon.element({ container: docIcon as HTMLElement });
    }
  }

  // ------------------------------------------------------------ keyboard bar

  private _buildKeybar(): void {
    buildKeybar(this.keybar, () => {
      const w = this._bound;
      const fn = w && this._boundProfile?.keyboardRun?.(w);
      fn?.();
    });
  }

  private _setEditing(on: boolean): void {
    const show =
      on && this._active && this._settings.keyboardBar && this._coarse.matches;
    document.body.classList.toggle("jpm-mod-keyboard", show);
    const w = this._bound;
    const run = w && this._boundProfile?.keyboardRun?.(w);
    this.keybar.querySelector<HTMLElement>(".jpm-key-run")!.style.display = run
      ? ""
      : "none";
    if (show) {
      this._onViewport();
    }
    if (show !== this._editing) {
      this._editing = show;
      this._refreshActions();
      this._editingChanged.emit(show);
    }
  }

  // ------------------------------------------------------------ text size

  private _applyScale(): void {
    document.body.style.setProperty("--jpm-scale", String(this._scale));
  }

  private _stepScale(dir: number): number {
    const i = SCALES.indexOf(this._scale);
    const next = SCALES[Math.min(SCALES.length - 1, Math.max(0, i + dir))];
    this._scale = next;
    store(SCALE_KEY, String(next));
    this._applyScale();
    // Editors cache line heights; nudge them to re-measure.
    window.dispatchEvent(new Event("resize"));
    return next;
  }

  private _renderScaleRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "jpm-sheet-row jpm-stepper";
    const label = document.createElement("span");
    label.className = "jpm-stepper-label";
    label.textContent = "Text size";
    const minus = document.createElement("button");
    minus.className = "jpm-stepper-btn";
    minus.setAttribute("aria-label", "Smaller text");
    minus.innerHTML = '<span style="font-size:13px">A</span>−';
    const value = document.createElement("span");
    value.className = "jpm-stepper-value";
    value.setAttribute("aria-live", "polite");
    const plus = document.createElement("button");
    plus.className = "jpm-stepper-btn";
    plus.setAttribute("aria-label", "Larger text");
    plus.innerHTML = '<span style="font-size:19px">A</span>+';
    const show = (v: number) => {
      value.textContent = `${Math.round(v * 100)}%`;
      minus.disabled = v <= SCALES[0];
      plus.disabled = v >= SCALES[SCALES.length - 1];
    };
    minus.addEventListener("click", () => show(this._stepScale(-1)));
    plus.addEventListener("click", () => show(this._stepScale(1)));
    show(this._scale);
    row.append(label, minus, value, plus);
    return row;
  }

  // ------------------------------------------------------------ pill

  /** When a small screen is showing the desktop layout, offer a way back. */
  private _refreshPill(): void {
    const show = !this._active && this.screenIsSmall;
    if (show && !this._pill) {
      const pill = document.createElement("button");
      pill.className = "jpm-pill";
      pill.textContent = "Mobile layout";
      pill.addEventListener("click", () =>
        this.setOverride(this._settings.mode === "auto" ? null : "mobile"),
      );
      document.body.appendChild(pill);
      this._pill = pill;
    } else if (!show && this._pill) {
      this._pill.remove();
      this._pill = null;
    }
  }

  // ------------------------------------------------------------ sheets

  openTabs(): void {
    const current = this._shell.currentWidget;
    const items = this._shell.mainWidgets().map((w) => ({
      label: w.title.label || w.id,
      detail: /\bjp-mod-dirty\b/.test(w.title.className)
        ? "Unsaved"
        : undefined,
      icon: w.title.icon instanceof LabIcon ? w.title.icon : fileIcon,
      active: w === current,
      action: () => {
        this._shell.closePanels();
        this._shell.activate(w.id);
      },
      trailing: w.title.closable
        ? {
            icon: closeIcon,
            label: `Close ${w.title.label}`,
            action: () => w.close(),
          }
        : undefined,
    }));
    this.openSheet("Open documents", [
      { items },
      {
        title: "New",
        items: [
          {
            label: "New notebook",
            icon: notebookIcon,
            command: "notebook:create-new",
          },
          {
            label: "New terminal",
            icon: terminalIcon,
            command: "terminal:create-new",
          },
          // An open Launcher is listed above already.
          ...(this._shell
            .mainWidgets()
            .some((w) => !!w.node.querySelector(".jp-Launcher"))
            ? []
            : [
                {
                  label: "Launcher",
                  icon: launcherIcon,
                  command: "launcher:create",
                },
              ]),
        ],
      },
    ]);
  }

  /** The title's sheet: this document (switching documents is Tabs). */
  openDocumentSheet(): void {
    const w = this._shell.currentWidget;
    this.openSheet(w?.title.label || "Document", [
      {
        items: [
          { label: "Rename", icon: editIcon, command: "docmanager:rename" },
          { label: "Save as…", icon: saveIcon, command: "docmanager:save-as" },
          {
            label: "Download",
            icon: downloadIcon,
            command: "docmanager:download",
          },
          {
            label: "Show in file browser",
            icon: folderIcon,
            command: "docmanager:show-in-file-browser",
          },
          ...(w?.title.closable
            ? [{ label: "Close", icon: closeIcon, action: () => w.close() }]
            : []),
        ],
      },
    ]);
  }

  /** Kernel actions through the Kernel menu's commands: any kernel document. */
  openKernelSheet(): void {
    const sc = sessionOf(this._shell.currentWidget);
    // Interrupt and Restart & run are left out where the action bar has
    // them (Stop, Restart & run in a notebook).
    const bar = new Set(this._actions().map((a) => a.id));
    this.openSheet(sc?.kernelDisplayName ?? "Kernel", [
      {
        items: [
          ...(bar.has("stop")
            ? []
            : [
                {
                  label: "Interrupt",
                  icon: stopIcon,
                  command: "kernelmenu:interrupt",
                },
              ]),
          {
            label: "Restart",
            icon: refreshIcon,
            command: "kernelmenu:restart",
          },
          ...(bar.has("restart-run-all")
            ? []
            : [
                {
                  label: "Restart and run all",
                  icon: fastForwardIcon,
                  command: "runmenu:restart-and-run-all",
                },
              ]),
          {
            label: "Change kernel",
            icon: kernelIcon,
            command: "kernelmenu:change",
          },
          {
            label: "Shut down kernel",
            icon: closeIcon,
            command: "kernelmenu:shutdown",
            danger: true,
          },
        ],
      },
    ]);
  }

  openPanels(): void {
    const items = this._shell.sideWidgets().map((w) => ({
      label: w.title.caption || w.title.label || w.id,
      icon: w.title.icon instanceof LabIcon ? w.title.icon : listIcon,
      action: () => {
        this._shell.showPanel(w.id);
        this._refreshNav();
      },
    }));
    this.openSheet("Panels", [{ items }]);
  }

  openMore(): void {
    const w = this._bound;
    const sections: IMobileMenuSection[] = [
      ...(w && this._boundProfile?.menu ? this._boundProfile.menu(w) : []),
    ];
    const side = new Set(this._shell.sideWidgets().map((x) => x.id));
    // Destinations that didn't get the bar slot.
    const extraPanels = [
      ...this._docDestinations(),
      ...this._globalDestinations(),
      { id: "table-of-contents", label: "Outline", icon: tocIcon },
      {
        id: "jp-running-sessions",
        label: "Running sessions",
        icon: runningIcon,
      },
      {
        id: "jp-property-inspector",
        label: "Property inspector",
        icon: inspectorIcon,
      },
    ].filter(
      (d, i, all) =>
        side.has(d.id) &&
        d.id !== this._slotId &&
        all.findIndex((x) => x.id === d.id) === i,
    );
    sections.push(
      {
        title: "Tools",
        items: [
          ...extraPanels.map((d) => ({
            label: d.label,
            icon: d.icon,
            action: () => this._toggleSide(d.id),
          })),
          {
            label: "Find in document",
            icon: searchIcon,
            command: "documentsearch:start",
          },
          {
            label: "Command palette",
            icon: paletteIcon,
            command: "apputils:activate-command-palette",
          },
          {
            label: "All panels…",
            icon: extensionIcon,
            action: () => this.openPanels(),
          },
          {
            label: "Settings",
            icon: settingsIcon,
            command: "settingeditor:open",
          },
        ],
      },
      {
        title: "Display",
        items: [
          { label: "Text size", render: () => this._renderScaleRow() },
          {
            label: this.setting<boolean>("wrapCode")
              ? "Scroll long code lines sideways"
              : "Wrap long code lines",
            detail: "On this device",
            action: () => this._setWrap(!this.setting<boolean>("wrapCode")),
          },
          {
            label: "Switch to desktop layout",
            detail: 'On this device. Use the "Mobile layout" button to return.',
            action: () => this.setOverride("desktop"),
          },
        ],
      },
    );
    this.openSheet("More", sections);
  }
}

/** The focused element, looking inside shadow roots (web-component fields). */
/** Text fields that are web components (their input in a shadow root). */
const TEXT_HOSTS = new Set([
  "JP-SEARCH",
  "JP-TEXT-FIELD",
  "JP-TEXT-AREA",
  "JP-NUMBER-FIELD",
]);

function deepActiveElement(): Element | null {
  let a: Element | null = document.activeElement;
  while (a?.shadowRoot?.activeElement) {
    a = a.shadowRoot.activeElement;
  }
  return a;
}

/** A field the on-screen keyboard types into. */
function isTextField(e: Element | null): e is HTMLElement {
  if (!(e instanceof HTMLElement)) {
    return false;
  }
  if (e.tagName === "TEXTAREA") {
    return true;
  }
  if (e.tagName === "INPUT") {
    return ![
      "checkbox",
      "radio",
      "button",
      "submit",
      "range",
      "file",
      "color",
    ].includes((e as HTMLInputElement).type);
  }
  return false;
}

/** Whether `outer` contains `inner`, across shadow roots. */
function composedContains(outer: Element, inner: Node): boolean {
  let n: Node | null = inner;
  while (n) {
    if (n === outer) {
      return true;
    }
    n = n.parentNode ?? ((n as ShadowRoot).host || null);
  }
  return false;
}
