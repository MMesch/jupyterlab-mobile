/**
 * The debugger for one notebook: its session with the kernel, the editors'
 * gutters and values, the drawer, and the actions it adds to the bars.
 */
import { Cell, CodeCell } from "@jupyterlab/cells";
import { CodeMirrorEditor } from "@jupyterlab/codemirror";
import { NotebookPanel } from "@jupyterlab/notebook";
import { EditorView } from "@codemirror/view";

import { IMobileLayout } from "../tokens";
import { DebugDrawer } from "./drawer";
import {
  EditorSlot,
  IEditorHooks,
  debuggerExtension,
  readBreakpoints,
  showGutter,
  readCurrentLine,
  setBreakpoints,
  setCallerLine,
  setTracedLine,
  setCurrentLine,
  setValues,
} from "./editor";
import { cellPath } from "./hash";
import { KernelTransport } from "./kernel";
import {
  IInlineValue,
  IStackFrame,
  StepKind,
  kernelSupport,
  IKernelSupport,
  IDerivationNode,
  supportedSteps,
} from "./protocol";
import { DebugSession, IStop, SessionState } from "./session";
import {
  IVariableValue,
  boundNames,
  displayLines,
  stillValid,
  stopValues,
} from "./values";
import { LocalsPanel } from "./locals";
import { StepControls } from "./steps";
import { IVariable } from "./protocol";
import { cellFrameIndex, firstCodeLine, placeOf, shouldStepOut } from "./stops";
import { notify } from "../core/notify";

const STORE_KEY = "jupyterlab-mobile:breakpoints";

/** Breakpoints per notebook path and cell id, kept in this browser. */
function loadStored(path: string): Map<string, number[]> {
  try {
    const all = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return new Map(Object.entries<number[]>(all[path] ?? {}));
  } catch {
    return new Map();
  }
}

function saveStored(path: string, bps: Map<string, number[]>): void {
  try {
    const all = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    if (bps.size) {
      all[path] = Object.fromEntries(bps);
    } else {
      delete all[path];
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    // storage unavailable: breakpoints last for this page only
  }
}

export interface IDebuggerSettings {
  inlineValues: boolean;
  desktopValues: boolean;
  valueLanguages: string[];
  stepOutOfLibraries: boolean;
  stopOnErrors: boolean;
  maxTextLength: number;
  requestTimeout: number;
}

export interface IControllerHooks {
  layout: IMobileLayout;
  settings: () => IDebuggerSettings;
  /** Bars and listeners changed (state, stop). */
  changed: (c: NotebookDebugger) => void;
  stopped: (c: NotebookDebugger, stop: IStop) => void;
  continued: (c: NotebookDebugger) => void;
  /** Ask the user (a sheet); resolves true for "go ahead". */
  confirm: (title: string, detail: string, ok: string) => Promise<boolean>;
}

export class NotebookDebugger {
  /** What the kernel said in kernel_info (null until known). */
  support: IKernelSupport | null = null;
  /** The kernel's language (kernel_info language_info.name), lower case. */
  language = "";
  enabled = false;
  private _transport: KernelTransport | null = null;
  private _session: DebugSession | null = null;
  private _drawer: DebugDrawer | null = null;
  private _frameIndex = 0;
  /** Automatic step-outs in a row (stops outside the notebook). */
  private _autoOut = 0;
  /** Where the debugger stopped when the top frame is not in a cell ("helper.py:5"). */
  outside: string | null = null;
  private _attached = new Map<
    string,
    {
      view: EditorView;
      lineNumbers: boolean;
      hooks: IEditorHooks;
      gutter: boolean;
    }
  >();
  /** the cell Step through was tapped on (it shows line numbers until it ends) */
  private _steppedCell: string | null = null;
  /** The stopped frame's variables, below the cell being stepped. */
  private _locals = new LocalsPanel(
    (v) =>
      this.drawer?.showValue({
        title: v.name,
        type: v.type ?? "",
        text: v.value,
      }),
    () => this.drawer?.toggle(),
  );
  private _editTimers = new Map<string, number>();
  private _pendingValues = new Set<string>();
  private _stopValueCell: string | null = null;
  private _currentCell: string | null = null;
  private _disposed = false;
  private _kernelId = "";

  constructor(
    readonly panel: NotebookPanel,
    private _hooks: IControllerHooks,
  ) {
    panel.sessionContext.kernelChanged.connect(this._onKernelChanged, this);
    panel.sessionContext.statusChanged.connect(this._onStatus, this);
    panel.content.model?.cells.changed.connect(this._onCellsChanged, this);
    panel.content.cellInViewportChanged.connect(this._onCellInViewport, this);
    panel.disposed.connect(() => this.dispose());
  }

  get session(): DebugSession | null {
    return this._session;
  }

  /** The stop is resolved (where it is, which cell): until then nothing changes on screen. */
  get stopShown(): boolean {
    return this.state === "stopped" && this._stopShown;
  }

  private _stopShown = false;

  get state(): SessionState {
    return this._session?.state ?? "off";
  }

  get stop(): IStop | null {
    return this._session?.stop ?? null;
  }

  get frame(): IStackFrame | null {
    return this.stop?.frames[this._frameIndex] ?? null;
  }

  get drawer(): DebugDrawer | null {
    return this._drawer;
  }

  dispose(): void {
    if (this._disposed) {
      return;
    }
    this._disposed = true;
    void this.disable();
    this._drawer?.dispose();
    this._drawer = null;
  }

  // ------------------------------------------------------------ kernel

  async refreshSupport(): Promise<void> {
    const before = JSON.stringify(this.support);
    await this.panel.sessionContext.ready.catch(() => undefined);
    const kernel = this.panel.sessionContext.session?.kernel;
    if (!kernel) {
      this.support = null;
    } else {
      try {
        const info = await kernel.info;
        this.support = kernelSupport(info);
        this.language = String(
          (info as any)?.language_info?.name ?? "",
        ).toLowerCase();
      } catch {
        this.support = {
          debugger: false,
          inlineValues: false,
          derivation: false,
        };
      }
    }
    if (JSON.stringify(this.support) !== before) {
      this._changed();
    }
  }

  private _ensureSession(): DebugSession | null {
    const kernel = this.panel.sessionContext.session?.kernel;
    if (!kernel) {
      return null;
    }
    if (
      this._session &&
      this._kernelId === kernel.id &&
      !this._transport?.kernel.isDisposed
    ) {
      return this._session;
    }
    const keep =
      this._session?.allBreakpoints() ?? loadStored(this.panel.context.path);
    this._session?.reset();
    this._kernelId = kernel.id;
    this._transport = new KernelTransport(kernel);
    const lang = String(
      (this.panel.model?.metadata as any)?.language_info?.name ??
        this.panel.sessionContext.kernelDisplayName ??
        "python",
    ).toLowerCase();
    const session = new DebugSession(this._transport, {
      cells: () => this._cells(),
      timeout: this._hooks.settings().requestTimeout,
      adapterID: lang || "python",
      exceptionFilters: () =>
        this._hooks.settings().stopOnErrors ? ["uncaught"] : [],
    });
    for (const [id, lines] of keep) {
      void session.setBreakpoints(id, lines);
    }
    session.stateChanged.connect(() => this._changed());
    session.stopped.connect((stop) => void this._onStopped(stop));
    session.continued.connect(() => this._onContinued());
    session.breakpointsChanged.connect((id) => {
      this._pushBreakpoints(id);
      this._refreshGutters();
      saveStored(this.panel.context.path, session.allBreakpoints());
    });
    this._session = session;
    this._drawer?.dispose();
    this._drawer = new DebugDrawer(session, {
      frame: () => this.frame,
      frames: () => this.stop?.frames ?? [],
      selectFrame: (f) => this._selectFrame(f),
      bottom: () => this._hooks.layout.barsTop,
      richRendering: () => !!session.info?.richRendering,
    });
    return session;
  }

  private _onKernelChanged(): void {
    const wasOn = this.enabled;
    if (this._session) {
      this._session.reset();
    }
    this._session = null;
    this._detachEditors();
    void this.refreshSupport().then(() => {
      if (wasOn && this.support?.debugger) {
        void this.enable(true);
      } else {
        this.enabled = false;
        this._changed();
      }
    });
  }

  private _onStatus(_: unknown, status: string): void {
    if (status === "restarting" || status === "autorestarting") {
      this._session?.reset();
      this._clearAllValues();
    } else if (
      status === "idle" &&
      this.enabled &&
      this._session?.state === "off"
    ) {
      // After a restart: start again with the breakpoints we kept.
      void this._session.start();
    }
  }

  // ------------------------------------------------------------ on / off

  async enable(silent = false): Promise<boolean> {
    const session = this._ensureSession();
    if (!session || !this.support?.debugger) {
      return false;
    }
    if (!silent) {
      const info = await session.probe();
      // Breakpoints in sources that aren't this notebook's cells belong to
      // another frontend (ours, after a reload, map to cells and are kept).
      const mine = new Set(
        this._cells()
          .map((c) => cellPath(c.code, info ?? {}))
          .filter(Boolean) as string[],
      );
      const foreign = (info?.breakpoints ?? []).some(
        (b) => b.breakpoints?.length && !mine.has(b.source),
      );
      if (info?.isStarted && foreign) {
        const go = await this._hooks.confirm(
          "The debugger is already on",
          "Another window (perhaps JupyterLab’s own debugger) is debugging this kernel. Take over here? Its breakpoints in this notebook are kept.",
          "Take over",
        );
        if (!go) {
          return false;
        }
      }
    }
    this.enabled = true;
    const ok = await session.start();
    if (!ok) {
      this.enabled = false;
      notify("The kernel’s debugger did not start");
      this._changed();
      return false;
    }
    this._attachEditors();
    this._changed();
    return true;
  }

  async disable(): Promise<void> {
    this.enabled = false;
    this._locals.node.remove();
    this._locals.reset();
    this._drawer?.close();
    this._detachEditors();
    await this._session?.stopSession();
    this._changed();
  }

  // ------------------------------------------------------------ editors

  private _cells(): { id: string; code: string }[] {
    return this.panel.content.widgets
      .filter((c) => c.model.type === "code")
      .map((c) => ({
        id: c.model.sharedModel.getId(),
        code: c.model.sharedModel.getSource(),
      }));
  }

  private _cellById(id: string): Cell | null {
    return (
      this.panel.content.widgets.find(
        (c) => c.model.sharedModel.getId() === id,
      ) ?? null
    );
  }

  private _view(cell: Cell): EditorView | null {
    const ed = cell.editor;
    return ed instanceof CodeMirrorEditor ? ed.editor : null;
  }

  private _attachEditors(): void {
    for (const cell of this.panel.content.widgets) {
      this._attach(cell);
    }
  }

  private _attach(cell: Cell): void {
    if (!this.enabled || !(cell instanceof CodeCell)) {
      return;
    }
    const id = cell.model.sharedModel.getId();
    const view = this._view(cell);
    const editor = cell.editor;
    if (!view || !(editor instanceof CodeMirrorEditor)) {
      void cell.ready.then(() => this._attach(cell));
      return;
    }
    if (this._attached.get(id)?.view === view) {
      return;
    }
    this._valuesOnly.delete(id);
    const lineNumbers = !!editor.getOption("lineNumbers");
    const hooks: IEditorHooks = {
      toggle: (line) => {
        const lines = readBreakpoints(view);
        const next = lines.includes(line)
          ? lines.filter((n) => n !== line)
          : [...lines, line];
        void this._session?.setBreakpoints(id, next).then(() => {
          this._refreshGutters();
          this._detachWhenIdle();
        });
      },
      open: (display) => {
        const first = display.entries[0];
        const title =
          display.entries
            .map((e) => e.name)
            .filter(Boolean)
            .join(", ") || `Line ${display.line}`;
        this._drawer?.showValue({
          title,
          type: display.entries
            .map((e) => e.type)
            .filter(Boolean)
            .join(", "),
          text:
            display.entries.length > 1
              ? display.entries
                  .map(
                    (e) => `${e.name ?? ""}${e.name ? " = " : ""}${e.fullText}`,
                  )
                  .join("\n\n")
              : first.fullText,
        });
      },
    };
    const gutter = this._wantsGutter(id);
    // our line numbers replace JupyterLab's where they show
    if (lineNumbers && gutter) {
      editor.setOption("lineNumbers", false);
    }
    EditorSlot.attach(view, debuggerExtension(hooks, gutter), (e) =>
      editor.injectExtension(e),
    );
    this._attached.set(id, { view, lineNumbers, hooks, gutter });
    cell.model.contentChanged.connect(this._onCellEdited, this);
    this._pushBreakpoints(id);
    if (this._currentCell === id && this.frame) {
      view.dispatch({ effects: setCurrentLine.of(this.frame.line) });
    }
  }

  private _detachEditors(): void {
    for (const [id, { view, lineNumbers }] of this._attached) {
      EditorSlot.attach(view, null, () => undefined);
      const cell = this._cellById(id);
      cell?.model.contentChanged.disconnect(this._onCellEdited, this);
      if (lineNumbers && cell?.editor) {
        cell.editor.setOption("lineNumbers", true);
      }
    }
    this._attached.clear();
    this._steppedCell = null;
    this._currentCell = null;
    this._stopValueCell = null;
  }

  /** Line numbers in this cell: being stepped, paused in, or with breakpoints. */
  private _wantsGutter(id: string): boolean {
    return (
      id === this._steppedCell ||
      id === this._currentCell ||
      (this._session?.breakpoints(id).length ?? 0) > 0
    );
  }

  /** Show or hide each attached editor's line numbers, where that changed. */
  private _refreshGutters(): void {
    for (const [id, a] of this._attached) {
      const want = this._wantsGutter(id);
      if (want === a.gutter) continue;
      a.gutter = want;
      const editor = this._cellById(id)?.editor;
      if (a.lineNumbers && editor) {
        editor.setOption("lineNumbers", !want);
      }
      showGutter(a.view, a.hooks, want);
    }
  }

  private _onCellInViewport(_: unknown, cell: Cell): void {
    if (this.enabled) {
      this._attach(cell);
    }
    const id = cell.model.sharedModel.getId();
    if (this._pendingValues.has(id) && this._visible(cell)) {
      this._pendingValues.delete(id);
      void this.afterRun(cell);
    }
  }

  /** Check cells waiting for values when the notebook scrolls. */
  checkPending(): void {
    for (const id of [...this._pendingValues]) {
      const cell = this._cellById(id);
      if (!cell) {
        this._pendingValues.delete(id);
      } else if (this._visible(cell)) {
        this._pendingValues.delete(id);
        void this.afterRun(cell);
      }
    }
  }

  private _onCellEdited(model: any): void {
    const cell = this.panel.content.widgets.find((c) => c.model === model);
    if (!cell) {
      return;
    }
    const id = cell.model.sharedModel.getId();
    window.clearTimeout(this._editTimers.get(id));
    this._editTimers.set(
      id,
      window.setTimeout(() => {
        const view = this._attached.get(id)?.view;
        if (view && this._session) {
          void this._session.updateCell(id, readBreakpoints(view));
        }
      }, 300),
    );
  }

  private _onCellsChanged(_: unknown, change: any): void {
    if (change.type !== "remove" || !this._session) {
      return;
    }
    const remaining = new Set(this._cells().map((c) => c.id));
    for (const id of [...this._session.allBreakpoints().keys()]) {
      if (!remaining.has(id)) {
        void this._session.cellRemoved(id);
        this._attached.delete(id);
      }
    }
  }

  private _pushBreakpoints(id: string): void {
    const view = this._attached.get(id)?.view;
    if (view && this._session) {
      view.dispatch({
        effects: setBreakpoints.of(this._session.breakpoints(id)),
      });
    }
  }

  private _visible(cell: Cell): boolean {
    if (!cell.node.isConnected) {
      return false;
    }
    const r = cell.node.getBoundingClientRect();
    const outer = this.panel.content.outerNode.getBoundingClientRect();
    return r.height > 0 && r.bottom > outer.top && r.top < outer.bottom;
  }

  // ------------------------------------------------------------ stops

  private async _onStopped(stop: IStop): Promise<void> {
    const index = cellFrameIndex(
      stop.frames,
      (p) => !!this._session?.cellForPath(p),
    );
    const session = this._session;
    if (
      session &&
      shouldStepOut(
        stop.reason,
        index >= 0,
        this._hooks.settings().stepOutOfLibraries,
        this._autoOut,
      )
    ) {
      // A step landed in library or kernel code: go back towards the cell.
      this._autoOut++;
      if (await session.step("stepOut")) {
        return;
      }
    }
    this._autoOut = 0;
    this._frameIndex = Math.max(0, index);
    // The top frame is not in a cell: say where it is; Out goes back.
    this.outside = index !== 0 ? placeOf(stop.frames[0]) : null;
    if (stop.description) {
      notify(stop.description, { duration: 4000 });
    } else if (this.outside) {
      const where =
        index < 0
          ? `Stopped outside the notebook, in ${this.outside}.`
          : `Stopped in ${this.outside}, called from the marked line.`;
      notify(`${where} Out goes back.`, { duration: 5000 });
    }
    this._showFrame();
    this._stopShown = true;
    this._hooks.stopped(this, stop);
    this._changed();
    this._drawer?.refresh();
  }

  private _onContinued(): void {
    this._stopShown = false;
    this._detachWhenIdle();
    this.outside = null;
    this._watchEdits(null);
    this._locals.node.classList.add("jpm-mod-stale");
    this._setCurrent(null, 0);
    this._clearCallers();
    if (this._stopValueCell) {
      this._setValues(this._stopValueCell, []);
      this._stopValueCell = null;
    }
    this._hooks.continued(this);
    this._changed();
    this._drawer?.refresh();
  }

  private _selectFrame(f: IStackFrame): void {
    const i = this.stop?.frames.findIndex((x) => x.id === f.id) ?? -1;
    if (i >= 0) {
      this._frameIndex = i;
      this._showFrame();
    }
  }

  /** The stopped cell's code when it stopped (to tell if it was edited). */
  private _sourceAtStop: { id: string; code: string } | null = null;
  private _watchedEdit: Cell | null = null;

  /** The steps this kernel offers (`supportedSteps`, all by default). */
  get steps(): Set<StepKind> {
    return supportedSteps(this._session?.capabilities);
  }

  private _changed(): void {
    this._renderSteps();
    this._hooks.changed(this);
  }

  private _stepControls = new StepControls();

  /** The step controls on the paused cell (steps.ts). */
  private _renderSteps(): void {
    const id = this.pausedCellId;
    this._stepControls.render(id ? this._cellById(id) : null, {
      steps: this.steps,
      outside: this.outside,
      edited: this.editedSinceStop,
      step: (kind) => void this.step(kind),
      again: () => void this.againToHere(),
    });
  }

  /** The id of the cell execution is paused in (null if none, or outside the notebook). */
  get pausedCellId(): string | null {
    return this.state === "stopped" ? this._currentCell : null;
  }

  /** Whether the cell paused in has been edited since it stopped. */
  get editedSinceStop(): boolean {
    const at = this._sourceAtStop;
    const cell = at ? this._cellById(at.id) : null;
    return (
      !!cell &&
      this.state === "stopped" &&
      cell.model.sharedModel.getSource() !== at!.code
    );
  }

  private _onPausedCellEdited = (): void => this._changed();

  private _watchEdits(id: string | null): void {
    this._watchedEdit?.model.contentChanged.disconnect(
      this._onPausedCellEdited,
    );
    this._watchedEdit = id ? this._cellById(id) : null;
    this._sourceAtStop =
      id && this._watchedEdit
        ? { id, code: this._watchedEdit.model.sharedModel.getSource() }
        : null;
    this._watchedEdit?.model.contentChanged.connect(this._onPausedCellEdited);
  }

  private _showFrame(): void {
    const frame = this.frame;
    const id = frame
      ? (this._session?.cellForPath(frame.source?.path) ?? null)
      : null;
    this._watchEdits(id);
    if (this._stopValueCell && this._stopValueCell !== id) {
      this._setValues(this._stopValueCell, []);
      this._stopValueCell = null;
    }
    this._setCurrent(id, frame?.line ?? 0);
    this._showCallers(id);
    if (id && frame) {
      void this._stopValues(id, frame);
      void this._renderLocals(id, frame);
    } else {
      // stopped outside the notebook's cells: the panel stays (faded) until the cell's run ends
      this._locals.node.classList.add("jpm-mod-stale");
    }
  }

  /** Cells with a caller's line marked (their call is being worked out). */
  private _callerCells = new Set<string>();

  /**
   * The cells of the frames that called the one shown (execution went Into a
   * function in another cell): their line stays marked, dimmed, with their
   * values so far beside lines, so the cell doesn't look abandoned. The
   * nearest frame per cell; the shown cell keeps the controls.
   */
  private _showCallers(current: string | null): void {
    const frames = this.stop?.frames.slice(this._frameIndex + 1) ?? [];
    const want = new Map<string, IStackFrame>();
    for (const f of frames) {
      const id = this._session?.cellForPath(f.source?.path) ?? null;
      if (id && id !== current && !want.has(id)) {
        want.set(id, f);
      }
    }
    for (const id of this._callerCells) {
      if (!want.has(id)) {
        this._attached.get(id)?.view.dispatch({
          effects: setCallerLine.of(null),
        });
        this._setValues(id, []);
      }
    }
    this._callerCells = new Set(want.keys());
    for (const [id, f] of want) {
      const cell = this._cellById(id);
      if (!cell) {
        continue;
      }
      this._attach(cell);
      this._attached
        .get(id)
        ?.view.dispatch({ effects: setCallerLine.of(f.line) });
      void this._stopValues(id, f, true);
    }
  }

  private _clearCallers(): void {
    for (const id of this._callerCells) {
      this._attached.get(id)?.view.dispatch({
        effects: setCallerLine.of(null),
      });
      this._setValues(id, []);
    }
    this._callerCells.clear();
  }

  private _localsCell: Cell | null = null;

  private _onLocalsCellState(
    _: unknown,
    args: { name: string; newValue: unknown },
  ): void {
    if (args.name === "executionState" && args.newValue === "idle") {
      this._locals.node.remove();
      this._locals.reset();
      this._localsCell?.model.stateChanged.disconnect(
        this._onLocalsCellState,
        this,
      );
      this._localsCell = null;
    }
  }

  /**
   * Below the stopped cell: its variables at this line. At a cell's top
   * level, the names the cell binds up to here (in order); in a function,
   * its locals. The whole namespace stays in the Variables drawer.
   */
  private async _renderLocals(id: string, frame: IStackFrame): Promise<void> {
    const session = this._session;
    const cell = this._cellById(id);
    if (!session || !cell) {
      return;
    }
    const scopes = await session.scopes(frame.id);
    const scope = scopes[0];
    const all: IVariable[] = scope
      ? await session.variables(scope.variablesReference)
      : [];
    let vars = all.filter(
      (v) =>
        !v.name.startsWith("__") &&
        !/^(special|function|class) variables$/.test(v.name),
    );
    let title = `Variables in ${frame.name}`;
    if (frame.name === "<module>") {
      const lines = cell.model.sharedModel
        .getSource()
        .split("\n")
        .slice(0, Math.max(0, frame.line - 1));
      const order: string[] = [];
      for (const line of lines) {
        for (const n of boundNames(line)) {
          if (!order.includes(n)) {
            order.push(n);
          }
        }
      }
      const byName = new Map(vars.map((v) => [v.name, v]));
      vars = order.map((n) => byName.get(n)).filter((v): v is IVariable => !!v);
      title = "Variables so far";
    }
    if (this.frame !== frame) {
      return; // moved on meanwhile
    }
    // The panel stays in the cell it was put in (at the tap); in a function
    // of another cell it shows that function's variables, so nothing moves.
    const home = this._localsCell ?? cell;
    const frames = this.stop?.frames ?? [];
    const outermost = [...frames]
      .reverse()
      .find((f) => !!session.cellForPath(f.source?.path));
    const top = frame === outermost;
    if (home !== cell && frame.name === "<module>") {
      title = "Variables so far, in a cell above";
    }
    this._locals.render(title, vars, top ? `${id}:top` : `${id}:${frame.name}`);
    this._locals.node.classList.remove("jpm-mod-stale");
    this._placeLocals(home);
  }

  /** The variables panel between `cell`'s code and its output; it goes when
   * the cell's run ends, however it was run. */
  private _placeLocals(cell: Cell): void {
    const out = cell.node.querySelector(".jp-Cell-outputWrapper");
    if (
      this._locals.node.parentElement !== cell.node ||
      this._locals.node.nextElementSibling !== out
    ) {
      cell.node.insertBefore(this._locals.node, out);
    }
    // However the cell was run, the panel goes when its run ends.
    if (this._localsCell !== cell) {
      this._localsCell?.model.stateChanged.disconnect(
        this._onLocalsCellState,
        this,
      );
      this._localsCell = cell;
      cell.model.stateChanged.connect(this._onLocalsCellState, this);
    }
  }

  /** Tell the phone layout which cell is paused in (it lets that cell be
   * edited while reading, for "Again"): a `jpm-paused-cell` event on the
   * notebook with `detail.cell` (null when none). */
  private _announcePaused(id: string | null): void {
    const cell = id ? this._cellById(id) : null;
    this.panel.node.dispatchEvent(
      new CustomEvent("jpm-paused-cell", { detail: { cell } }),
    );
  }

  private _setCurrent(id: string | null, line: number): void {
    const changed = id !== this._currentCell;
    if (changed) {
      this._announcePaused(id);
    }
    if (this._currentCell && this._currentCell !== id) {
      this._attached
        .get(this._currentCell)
        ?.view.dispatch({ effects: setCurrentLine.of(null) });
    }
    this._currentCell = id;
    if (changed) {
      this._refreshGutters();
    }
    if (!id) {
      return;
    }
    const cell = this._cellById(id);
    if (!cell) {
      return;
    }
    this._attach(cell);
    this._attached.get(id)?.view.dispatch({ effects: setCurrentLine.of(line) });
    void this._reveal(cell);
  }

  /** Scroll the current line into the part of the notebook above the drawer. */
  private async _reveal(cell: Cell, mark = ".jpm-dbg-current"): Promise<void> {
    const nb = this.panel.content;
    const i = nb.widgets.indexOf(cell);
    if (i < 0) {
      return;
    }
    const top = nb.outerNode.scrollTop;
    nb.activeCellIndex = i;
    nb.deselectAll();
    nb.outerNode.scrollTop = top;
    await new Promise((r) => requestAnimationFrame(r));
    let line = cell.node.querySelector<HTMLElement>(mark);
    if (!line) {
      await nb.scrollToItem(i, "center");
      await new Promise((r) => requestAnimationFrame(r));
      line = cell.node.querySelector<HTMLElement>(mark);
    }
    const target = line ?? cell.node;
    const outer = nb.outerNode.getBoundingClientRect();
    const drawerTop = this._drawer?.isOpen
      ? this._drawer.node.getBoundingClientRect().top
      : outer.bottom;
    const visibleBottom = Math.min(outer.bottom, drawerTop);
    const r = target.getBoundingClientRect();
    if (r.top < outer.top + 8 || r.bottom > visibleBottom - 8) {
      const want = outer.top + (visibleBottom - outer.top) * 0.35;
      nb.outerNode.scrollTop += r.top - want;
    }
  }

  // ------------------------------------------------------------ values

  private _setValues(id: string, values: IInlineValue[]): void {
    const cell = this._cellById(id);
    const view =
      this._attached.get(id)?.view ?? (cell ? this._view(cell) : null);
    if (!view || !cell) {
      return;
    }
    if (!EditorSlot.has(view) || !this._attached.has(id)) {
      // Values without a debug session: the gutter-less variant.
      this._attachValuesOnly(cell, view);
    }
    view.dispatch({
      effects: setValues.of(displayLines(values, view.state.doc.lines)),
    });
  }

  private _valuesOnly = new Set<string>();

  /** Kernels with values without a session: values, no gutter. */
  private _attachValuesOnly(cell: Cell, view: EditorView): void {
    const id = cell.model.sharedModel.getId();
    if (this._attached.has(id) || this._valuesOnly.has(id)) {
      return;
    }
    const editor = cell.editor as CodeMirrorEditor;
    this._valuesOnly.add(id);
    EditorSlot.attach(
      view,
      debuggerExtension(
        {
          toggle: () => undefined,
          open: (display) =>
            this._ensureDrawer()?.showValue({
              title:
                display.entries
                  .map((e) => e.name)
                  .filter(Boolean)
                  .join(", ") || `Line ${display.line}`,
              type: display.entries
                .map((e) => e.type)
                .filter(Boolean)
                .join(", "),
              text: display.entries.map((e) => e.fullText).join("\n\n"),
            }),
        },
        false,
      ),
      (e) => editor.injectExtension(e),
    );
  }

  private _ensureDrawer(): DebugDrawer | null {
    if (!this._drawer) {
      this._ensureSession();
    }
    return this._drawer;
  }

  private _clearAllValues(): void {
    for (const id of [...this._attached.keys(), ...this._valuesOnly]) {
      this._setValues(id, []);
    }
  }

  private async _stopValues(
    id: string,
    frame: IStackFrame,
    caller = false,
  ): Promise<void> {
    const session = this._session;
    const cell = this._cellById(id);
    if (!session || !cell || !this._hooks.settings().inlineValues) {
      return;
    }
    const code = cell.model.sharedModel.getSource();
    let values: IInlineValue[] | null = null;
    if (session.supportsInlineValues && session.inlineValuesOptions.atStop) {
      const body = await session.inlineValues({
        cellId: id,
        code,
        source: frame.source,
        frameId: frame.id,
        maxTextLength: this._hooks.settings().maxTextLength,
      });
      values = body?.values ?? null;
    }
    if (!values) {
      const scopes = await session.scopes(frame.id);
      const vars = new Map<string, IVariableValue>();
      const wanted = scopes.slice(0, frame.name === "<module>" ? 2 : 1);
      for (const scope of wanted.reverse()) {
        for (const v of await session.variables(scope.variablesReference)) {
          if (v.variablesReference === 0 || v.type) {
            vars.set(v.name, {
              value: v.value,
              type: v.type,
              variablesReference: v.variablesReference,
            });
          }
        }
      }
      values = stopValues(
        code,
        frame.line,
        vars,
        this._hooks.settings().maxTextLength,
      );
    }
    if (caller) {
      if (this._callerCells.has(id) && this.stop?.frames.includes(frame)) {
        this._setValues(id, values);
      }
      return;
    }
    if (this.frame !== frame) {
      return;
    }
    this._stopValueCell = id;
    this._setValues(id, values);
  }

  /** A cell finished running: values beside its lines, if the kernel has them. */
  async afterRun(cell: Cell): Promise<void> {
    if (!(cell instanceof CodeCell) || !this._hooks.settings().inlineValues) {
      return;
    }
    const session = this._session;
    const withSession =
      !!session &&
      session.state !== "off" &&
      session.supportsInlineValues &&
      session.inlineValuesOptions.afterRun;
    const withoutSession =
      !!this.support?.inlineValues && this._valuesAllowed();
    if (!withSession && !withoutSession) {
      return;
    }
    const id = cell.model.sharedModel.getId();
    if (!this._visible(cell)) {
      this._pendingValues.add(id);
      return;
    }
    const s = withSession ? session! : this._ensureSession();
    if (!s) {
      return;
    }
    const code = cell.model.sharedModel.getSource();
    const count = cell.model.executionCount;
    const body = await s.inlineValues(
      { cellId: id, code, maxTextLength: this._hooks.settings().maxTextLength },
      !withSession,
    );
    if (!body) {
      return;
    }
    const edited = cell.model.sharedModel.getSource() !== code;
    if (
      !stillValid(
        body.executionCount,
        cell.model.executionCount ?? count,
        edited,
      )
    ) {
      return;
    }
    this._setValues(id, body.values);
  }

  /**
   * Values without a debug session: on mobile always (for kernels that
   * offer them), on desktop if desktopValues is on; both limited to
   * valueLanguages when that lists any.
   */
  private _valuesAllowed(): boolean {
    const s = this._hooks.settings();
    if (!this._hooks.layout.isActive && !s.desktopValues) {
      return false;
    }
    const langs = (s.valueLanguages ?? []).map((l) => l.toLowerCase());
    return !langs.length || langs.includes(this.language);
  }

  /**
   * Whether values beside lines are shown in this notebook now: during a
   * debug session (any kernel), or without one where the kernel offers
   * them and the layout and settings allow it (IMobileDebugger.showsValues).
   */
  showsValues(): boolean {
    if (!this._hooks.settings().inlineValues) {
      return false;
    }
    if (this.state !== "off") {
      return true;
    }
    return !!this.support?.inlineValues && this._valuesAllowed();
  }

  /** Values are no longer shown (settings or layout changed): take them away. */
  hideValues(): void {
    this._clearAllValues();
  }

  // ------------------------------------------------------------ derivation

  /** The cell whose line "How was this computed?" marked. */
  private _traced: string | null = null;

  /**
   * "How was this computed?" (#24) for the value at `line` (and `column`)
   * of `cell`: the kernel's derivation tree in the drawer's How tab, a level
   * at a time; a node with a place scrolls there and marks its line.
   */
  async derive(cell: Cell, line: number, column?: number): Promise<boolean> {
    const session = this._ensureSession();
    if (!session || !this.support?.derivation) {
      return false;
    }
    const code = cell.model.sharedModel.getSource();
    const { body, error } = await session.derivation({
      cellId: cell.model.sharedModel.getId(),
      code,
      line,
      ...(column !== undefined ? { column } : {}),
    });
    if (!body) {
      notify(error ?? "The kernel had no answer.", { duration: 4000 });
      return false;
    }
    this._ensureDrawer()?.showDerivation({
      root: body.root,
      nodes: body.nodes ?? [],
      expand: async (id) =>
        (await session.derivation({ node: id })).body?.nodes ?? null,
      reveal: (node) => this._revealTraced(node),
    });
    return true;
  }

  private _revealTraced(node: IDerivationNode): void {
    const src = node.source;
    const id =
      src?.cellId ??
      (src?.path ? this._session?.cellForPath(src.path) : null) ??
      null;
    const cell = id ? this._cellById(id) : null;
    if (this._traced && this._traced !== id) {
      const old = this._cellById(this._traced);
      const v = old ? this._view(old) : null;
      v?.dispatch({ effects: setTracedLine.of(null) });
    }
    this._traced = null;
    if (!cell || !id) {
      notify("That is not in this notebook.", { duration: 3000 });
      return;
    }
    const view = this._view(cell);
    if (!view) {
      return;
    }
    if (!EditorSlot.has(view)) {
      this._attachValuesOnly(cell, view);
    }
    view.dispatch({ effects: setTracedLine.of(src?.line ?? 1) });
    this._traced = id;
    void this._reveal(cell, ".jpm-dbg-traced");
  }

  /** For IMobileDebugger.inlineValues: ask now, whatever is on screen. */
  async valuesFor(cell: Cell): Promise<IInlineValue[] | null> {
    const id = cell.model.sharedModel.getId();
    const session = this._session?.state !== "off" ? this._session : null;
    const s =
      session ??
      (this.support?.inlineValues && this._valuesAllowed()
        ? this._ensureSession()
        : null);
    if (!s) {
      return null;
    }
    const body = await s.inlineValues(
      {
        cellId: id,
        code: cell.model.sharedModel.getSource(),
        maxTextLength: this._hooks.settings().maxTextLength,
      },
      !session,
    );
    return body?.values ?? null;
  }

  // ------------------------------------------------------------ steps

  /**
   * Step through a cell: the debugger is turned on if needed, and the cell
   * will stop on its first line that runs code (a one-off stop, not one of
   * the user's breakpoints). The caller then runs the cell.
   */
  async prepareStep(cell: Cell): Promise<boolean> {
    // The kernel's debugger is attached on the first step (asking first if
    // another window debugs this kernel), and let go when no longer needed.
    window.clearTimeout(this._idleTimer);
    this._steppedCell = cell.model.sharedModel.getId();
    this._refreshGutters();
    // the variables panel's room is taken now, at the tap, not when the stop comes
    this._locals.reset();
    const binds = new Set(
      cell.model.sharedModel
        .getSource()
        .split("\n")
        .flatMap((l) => boundNames(l)),
    );
    this._locals.waiting(`${cell.model.sharedModel.getId()}:top`, binds.size);
    this._placeLocals(cell);
    const drop = () => {
      this._locals.node.remove();
      return false;
    };
    if (!this.enabled && !(await this.enable())) {
      return drop();
    }
    const session = this._session;
    if (!session) {
      return drop();
    }
    // the line comment marker from the editor's language mode (a kernel's mode declares it)
    const view = this._view(cell);
    const tokens =
      view?.state.languageDataAt<{ line?: string }>("commentTokens", 0) ?? [];
    const comment = tokens.find((t) => t?.line)?.line;
    const line = firstCodeLine(
      cell.model.sharedModel.getSource(),
      comment,
      (this.language || "").toLowerCase() === "python",
    );
    if (!line) {
      this._locals.node.remove(); // nothing to stop at: the cell just runs
      return true;
    }
    await session.stopOnceAt(cell.model.sharedModel.getId(), line);
    return true;
  }

  /**
   * "Again to here": the paused cell was edited. Its current run ends (the
   * kernel is interrupted, then resumed, so the rest of the old code doesn't
   * run), and the edited cell runs again, pausing at the same line (moved
   * with the edit). Lines above it run once more: a running cell's code
   * can't be swapped.
   */
  async againToHere(): Promise<void> {
    const at = this._sourceAtStop;
    const session = this._session;
    const cell = at ? this._cellById(at.id) : null;
    const kernel = this.panel.sessionContext.session?.kernel;
    if (!at || !session || !(cell instanceof CodeCell) || !kernel) {
      return;
    }
    const view = this._attached.get(at.id)?.view;
    const line = (view && readCurrentLine(view)) || this.frame?.line || 1;
    // A kernel that replays stops (quiri) is idle while paused: nothing to
    // interrupt, and some JupyterLite kernels refuse an interrupt.
    if (cell.model.executionState === "running") {
      await kernel.interrupt().catch(() => undefined);
    }
    await this.step("continue");
    for (let i = 0; i < 100 && cell.model.executionState === "running"; i++) {
      await new Promise((r) => window.setTimeout(r, 100));
    }
    this._locals.reset();
    await session.stopOnceAt(at.id, line);
    void CodeCell.execute(cell, this.panel.sessionContext);
  }

  /** Tab can ask the paused frame: stopped, and the kernel announces
   * `supportsCompletionsRequest` (otherwise the kernel's own completion
   * answers, if it can while paused). */
  get canComplete(): boolean {
    return (
      this.state === "stopped" &&
      !!(
        this._session?.capabilities as
          { supportsCompletionsRequest?: boolean } | undefined
      )?.supportsCompletionsRequest
    );
  }

  /** Completions from the paused frame, for `text` (a line up to the
   * cursor). Null when not stopped. */
  async completionsAt(text: string): Promise<
    | {
        label: string;
        text?: string;
        type?: string;
        start?: number;
        length?: number;
      }[]
    | null
  > {
    const frame = this.frame;
    if (!this._session || this.state !== "stopped" || !frame) {
      return null;
    }
    return this._session.completions(frame.id, text, text.length + 1);
  }

  /** A cell finished: drop its one-off stop if it didn't reach it (a stop
   * asked for another cell meanwhile stays: |▶ tapped while a cell runs). */
  cellFinished(cell?: Cell): void {
    const id = cell?.model.sharedModel.getId();
    if (this._session?.hasOneOff && id) {
      void this._session.clearOneOff(id);
    }
    if (!cell || this._localsCell === cell) {
      this._locals.node.remove();
      this._locals.reset();
    }
    if (id && id === this._steppedCell) {
      this._steppedCell = null;
      this._refreshGutters();
    }
    this._detachWhenIdle();
    // A finished cell isn't paused, whatever the kernel's continued event
    // says or how late it comes (xeus-python 0.19.0).
    if (id && this._currentCell === id) {
      this._watchEdits(null);
      this._setCurrent(null, 0);
      this._changed();
    }
  }

  private _idleTimer = 0;

  /**
   * Let go of the kernel's debugger once nothing needs it: not paused, no
   * step on its way, no breakpoints, no cell running in this notebook (an
   * attached debugger slows the code down). A short wait, so stepping cell
   * after cell doesn't attach and detach each time.
   */
  private _detachWhenIdle(): void {
    window.clearTimeout(this._idleTimer);
    this._idleTimer = window.setTimeout(() => {
      const s = this._session;
      if (
        !this.enabled ||
        !s ||
        this.state === "stopped" ||
        s.hasBreakpoints ||
        s.hasOneOff
      ) {
        return; // still needed (a new stop or step re-arms this)
      }
      const running = this.panel.content.widgets.some(
        (c) =>
          c.model.type === "code" &&
          (c as CodeCell).model.executionState === "running",
      );
      if (running) {
        this._detachWhenIdle(); // a run on its way (Again's doesn't signal its end): look again
      } else {
        void this.disable();
      }
    }, 1500);
  }

  async step(kind: "continue" | "next" | "stepIn" | "stepOut"): Promise<void> {
    // A one-off first-line stop has done its job once the user moves on
    // (sent before the step, not during the stop: requests stay in order).
    if (this._session?.hasOneOff) {
      await this._session.clearOneOff();
    }
    await this._session?.step(kind);
  }
}
