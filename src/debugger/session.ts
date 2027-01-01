/**
 * A debug session with one kernel (DEBUGGER.md, section 3): its state,
 * breakpoints per cell, the cell ↔ source path map, stops and frames, and
 * the requests the UI makes. No JupyterLab imports: the kernel is reached
 * through an ITransport, so this runs in Node tests.
 *
 * States: off → starting → running ⇄ stopped → off.
 */
import { cellPath } from "./hash";
import {
  ICapabilities,
  IDebugInfo,
  IEvent,
  IInlineValuesArguments,
  IInlineValuesBody,
  IResponse,
  IScope,
  IStackFrame,
  IVariable,
  IDerivationArguments,
  IDerivationBody,
} from "./protocol";

export interface ITransport {
  /** Send a DAP request; resolves with the response content. Rejects on
   * timeout or transport failure. */
  request(command: string, args: any, timeoutMs: number): Promise<IResponse>;
  /** Subscribe to debug events; returns an unsubscribe function. */
  onEvent(listener: (event: IEvent) => void): () => void;
}

export interface ICellSource {
  id: string;
  code: string;
}

export type SessionState = "off" | "starting" | "running" | "stopped";

export interface IStop {
  threadId: number;
  reason: string;
  frames: IStackFrame[];
  /** Exception message when reason is "exception". */
  description?: string;
}

type Listener<T> = (value: T) => void;

class Emitter<T> {
  private _listeners = new Set<Listener<T>>();
  connect(l: Listener<T>): () => void {
    this._listeners.add(l);
    return () => this._listeners.delete(l);
  }
  emit(v: T): void {
    for (const l of [...this._listeners]) {
      try {
        l(v);
      } catch (e) {
        console.error(e);
      }
    }
  }
}

export interface ISessionOptions {
  /** The notebook's code cells, in order (for path → cell lookups). */
  cells: () => ICellSource[];
  timeout?: number;
  clientID?: string;
  clientName?: string;
  adapterID?: string;
  /** "uncaught" etc., sent with setExceptionBreakpoints when non-empty. */
  exceptionFilters?: () => string[];
}

const STACK_LEVELS = 20;
export const PAGE = 100;

export class DebugSession {
  readonly stateChanged = new Emitter<SessionState>();
  readonly stopped = new Emitter<IStop>();
  readonly continued = new Emitter<void>();
  readonly breakpointsChanged = new Emitter<string>();

  private _state: SessionState = "off";
  private _info: IDebugInfo | null = null;
  private _caps: ICapabilities = {};
  private _unsubscribe: (() => void) | null = null;
  private _breakpoints = new Map<string, number[]>();
  /** cell id → path the kernel has its current code under (dumpCell). */
  private _pathOf = new Map<string, string>();
  /** path → cell id (dumpCell results and hash lookups). */
  private _cellAt = new Map<string, string>();
  /** Paths with breakpoints set in the kernel, so they can be cleared. */
  private _setPaths = new Map<string, string>();
  private _stop: IStop | null = null;
  private _stopGeneration = 0;
  private _cache = new Map<string, Promise<any>>();
  private _foreignBreakpoints = false;
  /** Counts `stopped` events as they arrive (before their stackTrace). */
  private _stopEvents = 0;

  constructor(
    private _transport: ITransport,
    private _opts: ISessionOptions,
  ) {}

  get state(): SessionState {
    return this._state;
  }

  get capabilities(): ICapabilities {
    return this._caps;
  }

  get info(): IDebugInfo | null {
    return this._info;
  }

  get stop(): IStop | null {
    return this._stop;
  }

  /** debugInfo had breakpoints in sources this client can't map to cells
   * (another frontend's session, e.g. JupyterLab's debugger). */
  get hasForeignBreakpoints(): boolean {
    return this._foreignBreakpoints;
  }

  get supportsInlineValues(): boolean {
    return !!(
      this._caps.supportsInlineValues || this._info?.supportsInlineValues
    );
  }

  get inlineValuesOptions(): { afterRun: boolean; atStop: boolean } {
    const o =
      this._caps.inlineValuesOptions ?? this._info?.inlineValuesOptions ?? {};
    return { afterRun: o.afterRun !== false, atStop: o.atStop !== false };
  }

  breakpoints(cellId: string): number[] {
    return this._breakpoints.get(cellId) ?? [];
  }

  allBreakpoints(): Map<string, number[]> {
    return new Map(this._breakpoints);
  }

  // ------------------------------------------------------------ lifecycle

  /** Look at the kernel's debugger without starting it (debugInfo only). */
  async probe(): Promise<IDebugInfo | null> {
    const r = await this._send("debugInfo", {});
    return r.success ? (r.body as IDebugInfo) : null;
  }

  /** Start the kernel's debugger (once; a call while starting waits for it). */
  start(): Promise<boolean> {
    if (this._state === "starting" && this._starting) {
      return this._starting;
    }
    if (this._state !== "off") {
      return Promise.resolve(true);
    }
    const p = this._start().finally(() => {
      if (this._starting === p) {
        this._starting = null;
      }
    });
    this._starting = p;
    return p;
  }

  private _starting: Promise<boolean> | null = null;

  /** Breakpoints changed while starting: send them once started (start's own
   * pass may already be past them). */
  private async _syncWhenStarted(cellId: string): Promise<void> {
    if (this._state === "starting" && this._starting) {
      await this._starting;
    }
    if (this._state !== "off" && this._state !== "starting") {
      await this._sync(cellId);
    }
  }

  private async _start(): Promise<boolean> {
    this._setState("starting");
    this._unsubscribe = this._transport.onEvent((e) => this._onEvent(e));
    const info = await this._send("debugInfo", {});
    if (!info.success) {
      this._teardown();
      return false;
    }
    this._info = info.body as IDebugInfo;
    let initialized = false;
    if (!this._info.isStarted) {
      const init = await this._send("initialize", {
        clientID: this._opts.clientID ?? "jupyterlab-mobile",
        clientName: this._opts.clientName ?? "JupyterLab mobile",
        adapterID: this._opts.adapterID ?? "python",
        pathFormat: "path",
        linesStartAt1: true,
        columnsStartAt1: true,
        supportsVariableType: true,
        supportsVariablePaging: true,
        supportsRunInTerminalRequest: false,
        locale: "en-us",
      });
      if (!init.success) {
        this._teardown();
        return false;
      }
      this._caps = (init.body as ICapabilities) ?? {};
      const attach = await this._send("attach", {});
      if (!attach.success) {
        this._teardown();
        return false;
      }
      initialized = true;
      // Paths may change once started (debugInfo before attach can lack them).
      const again = await this._send("debugInfo", {});
      if (again.success) {
        this._info = again.body as IDebugInfo;
      }
    }
    this._restoreFromInfo();
    const filters = this._opts.exceptionFilters?.() ?? [];
    if (filters.length) {
      await this._send("setExceptionBreakpoints", { filters });
    }
    for (const id of new Set([
      ...this._breakpoints.keys(),
      ...this._oneOff.keys(),
    ])) {
      await this._sync(id);
    }
    if (initialized) {
      await this._send("configurationDone", {});
    }
    if ((this._state as SessionState) === "starting") {
      this._setState("running");
    }
    const stoppedThreads = this._info.stoppedThreads ?? [];
    if (stoppedThreads.length && !this._stop) {
      await this._enterStop(stoppedThreads[0], "breakpoint");
    }
    return true;
  }

  /** Turn the debugger off in the kernel (it drops its breakpoints too);
   * this client keeps them for the next start. */
  async stopSession(): Promise<void> {
    if (this._state === "off") {
      return;
    }
    // terminateDebuggee: false, or debugpy ends the kernel process.
    await this._send("disconnect", {
      restart: false,
      terminateDebuggee: false,
    });
    this._teardown();
  }

  /** The kernel restarted or changed: forget everything kernel-side. */
  reset(): void {
    this._teardown();
  }

  private _teardown(): void {
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._pathOf.clear();
    this._cellAt.clear();
    this._setPaths.clear();
    this._cache.clear();
    this._info = null;
    this._caps = {};
    const wasStopped = this._stop !== null;
    this._stop = null;
    this._stopGeneration++;
    this._setState("off");
    if (wasStopped) {
      this.continued.emit();
    }
  }

  private _setState(s: SessionState): void {
    if (this._state !== s) {
      this._state = s;
      this.stateChanged.emit(s);
    }
  }

  /** Breakpoints from debugInfo (a reload, or another client) → cells. */
  private _restoreFromInfo(): void {
    this._foreignBreakpoints = false;
    for (const entry of this._info?.breakpoints ?? []) {
      const id = this.cellForPath(entry.source);
      const lines = (entry.breakpoints ?? [])
        .map((b) => b.line)
        .filter((n) => n > 0);
      if (!id) {
        if (lines.length) {
          this._foreignBreakpoints = true;
        }
        continue;
      }
      this._setPaths.set(id, entry.source);
      if (!this._breakpoints.has(id) && lines.length) {
        this._breakpoints.set(
          id,
          [...new Set(lines)].sort((a, b) => a - b),
        );
        this.breakpointsChanged.emit(id);
      }
    }
  }

  // ------------------------------------------------------------ breakpoints

  /** One-off lines per cell (stepping through a cell from its first
   * line): sent with the cell's breakpoints, never listed or saved. */
  private _oneOff = new Map<string, number>();

  /** Stop on `line` of this cell the next time it runs (see clearOneOff). */
  async stopOnceAt(cellId: string, line: number): Promise<void> {
    this._oneOff.set(cellId, line);
    await this._syncWhenStarted(cellId);
  }

  /** Remove the one-off stops (after the stop), or only one cell's (when
   * that cell ended: another cell's stop, asked for meanwhile, stays). */
  async clearOneOff(cellId?: string): Promise<void> {
    const ids =
      cellId === undefined
        ? [...this._oneOff.keys()]
        : this._oneOff.has(cellId)
          ? [cellId]
          : [];
    for (const id of ids) {
      this._oneOff.delete(id);
    }
    for (const id of ids) {
      await this._syncWhenStarted(id);
    }
  }

  /** Any breakpoint of the user's (in any cell). */
  get hasBreakpoints(): boolean {
    return [...this._breakpoints.values()].some((l) => l.length > 0);
  }

  get hasOneOff(): boolean {
    return this._oneOff.size > 0;
  }

  /** Set a cell's breakpoints (1-based lines); sent if the session is on. */
  async setBreakpoints(cellId: string, lines: number[]): Promise<void> {
    const clean = [...new Set(lines.filter((n) => n > 0))].sort(
      (a, b) => a - b,
    );
    if (clean.length) {
      this._breakpoints.set(cellId, clean);
    } else {
      this._breakpoints.delete(cellId);
    }
    this.breakpointsChanged.emit(cellId);
    if (this._state !== "off") {
      await this._syncWhenStarted(cellId);
    }
  }

  async toggleBreakpoint(cellId: string, line: number): Promise<void> {
    const lines = this.breakpoints(cellId);
    await this.setBreakpoints(
      cellId,
      lines.includes(line) ? lines.filter((n) => n !== line) : [...lines, line],
    );
  }

  /** The cell's code changed (its path too): re-send its breakpoints. */
  async sourceChanged(cellId: string): Promise<void> {
    this._pathOf.delete(cellId);
    if (this._state === "running" || this._state === "stopped") {
      if (this._breakpoints.has(cellId) || this._setPaths.has(cellId)) {
        await this._sync(cellId);
      }
    }
  }

  /** The cell's code was edited: its breakpoints (moved with the edit)
   * and code are sent again under the new path. */
  async updateCell(cellId: string, lines: number[]): Promise<void> {
    const clean = [...new Set(lines.filter((n) => n > 0))].sort(
      (a, b) => a - b,
    );
    const before = this.breakpoints(cellId);
    if (clean.length) {
      this._breakpoints.set(cellId, clean);
    } else {
      this._breakpoints.delete(cellId);
    }
    if (before.join() !== clean.join()) {
      this.breakpointsChanged.emit(cellId);
    }
    await this.sourceChanged(cellId);
  }

  /** The cell was deleted: clear its breakpoints in the kernel. */
  async cellRemoved(cellId: string): Promise<void> {
    this._breakpoints.delete(cellId);
    const old = this._setPaths.get(cellId);
    this._setPaths.delete(cellId);
    this._pathOf.delete(cellId);
    if (old && this._state !== "off") {
      await this._send("setBreakpoints", {
        source: { path: old },
        breakpoints: [],
        sourceModified: false,
      });
    }
  }

  private async _sync(cellId: string): Promise<void> {
    const cell = this._opts.cells().find((c) => c.id === cellId);
    const own = this._breakpoints.get(cellId) ?? [];
    const once = this._oneOff.get(cellId);
    const lines =
      once && !own.includes(once) ? [...own, once].sort((a, b) => a - b) : own;
    const old = this._setPaths.get(cellId);
    if (!cell) {
      return;
    }
    let path = this._pathOf.get(cellId);
    if (!path) {
      const dump = await this._send("dumpCell", { code: cell.code });
      if (!dump.success || !dump.body?.sourcePath) {
        return;
      }
      path = dump.body.sourcePath as string;
      this._pathOf.set(cellId, path);
      this._cellAt.set(path, cellId);
    }
    if (old && old !== path) {
      await this._send("setBreakpoints", {
        source: { path: old },
        breakpoints: [],
        sourceModified: false,
      });
    }
    await this._send("setBreakpoints", {
      source: { path },
      breakpoints: lines.map((line) => ({ line })),
      sourceModified: false,
    });
    if (lines.length) {
      this._setPaths.set(cellId, path);
    } else {
      this._setPaths.delete(cellId);
    }
  }

  // ------------------------------------------------------------ paths

  /** The cell whose code the kernel has at this path, if any. */
  cellForPath(path: string | undefined): string | null {
    if (!path) {
      return null;
    }
    const known = this._cellAt.get(path);
    if (known && this._opts.cells().some((c) => c.id === known)) {
      return known;
    }
    if (!this._info) {
      return null;
    }
    for (const cell of this._opts.cells()) {
      const p = cellPath(cell.code, this._info);
      if (p) {
        this._cellAt.set(p, cell.id);
        if (p === path) {
          return cell.id;
        }
      }
    }
    return null;
  }

  // ------------------------------------------------------------ stops

  private _onEvent(e: IEvent): void {
    switch (e.event) {
      case "stopped":
        this._stopEvents++;
        void this._enterStop(e.body?.threadId ?? 1, e.body?.reason ?? "pause");
        break;
      case "continued":
        this._leaveStop();
        break;
      case "terminated":
      case "exited":
        this._teardown();
        break;
      default:
        break;
    }
  }

  private async _enterStop(threadId: number, reason: string): Promise<void> {
    const generation = ++this._stopGeneration;
    this._cache.clear();
    const st = await this._send("stackTrace", {
      threadId,
      startFrame: 0,
      levels: STACK_LEVELS,
    });
    if (
      generation !== this._stopGeneration ||
      (this._state as SessionState) === "off"
    ) {
      return;
    }
    const frames: IStackFrame[] = st.success
      ? (st.body?.stackFrames ?? [])
      : [];
    let description: string | undefined;
    if (reason === "exception") {
      const ex = await this._send("exceptionInfo", { threadId });
      if (ex.success) {
        description = [ex.body?.exceptionId, ex.body?.description]
          .filter(Boolean)
          .join(": ");
      }
    }
    if (
      generation !== this._stopGeneration ||
      (this._state as SessionState) === "off"
    ) {
      return;
    }
    this._stop = { threadId, reason, frames, description };
    this._setState("stopped");
    this.stopped.emit(this._stop);
  }

  private _leaveStop(): void {
    this._stopGeneration++;
    this._cache.clear();
    const was = this._stop !== null;
    this._stop = null;
    if (this._state === "stopped") {
      this._setState("running");
    }
    if (was) {
      this.continued.emit();
    }
  }

  async step(
    kind: "continue" | "next" | "stepIn" | "stepOut",
  ): Promise<boolean> {
    const stop = this._stop;
    if (!stop) {
      return false;
    }
    const events = this._stopEvents;
    const r = await this._send(kind, { threadId: stop.threadId });
    if (r.success && this._stop === stop && this._stopEvents === events) {
      // Kernels send `continued` (or the next `stopped`); some don't for
      // `continue`, so leave the stop here.
      this._leaveStop();
    }
    return r.success;
  }

  // ------------------------------------------------------------ inspection

  scopes(frameId: number): Promise<IScope[]> {
    return this._cached(`s${frameId}`, async () => {
      const r = await this._send("scopes", { frameId });
      return r.success ? ((r.body?.scopes as IScope[]) ?? []) : [];
    });
  }

  /**
   * A variable's children. Paging (start/count) only when asked for: some
   * kernels (xeus-python 0.19) never answer a paged request, so callers
   * page only variables whose indexedVariables/namedVariables say they
   * are large.
   */
  variables(
    variablesReference: number,
    start?: number,
    count?: number,
  ): Promise<IVariable[]> {
    const paged = start !== undefined && count !== undefined;
    return this._cached(
      `v${variablesReference}:${paged ? `${start}:${count}` : "all"}`,
      async () => {
        const r = await this._send(
          "variables",
          paged ? { variablesReference, start, count } : { variablesReference },
        );
        return r.success ? ((r.body?.variables as IVariable[]) ?? []) : [];
      },
    );
  }

  async richInspect(
    variableName: string,
    frameId?: number,
  ): Promise<any | null> {
    const r = await this._send("richInspectVariables", {
      variableName,
      frameId,
    });
    return r.success ? (r.body ?? null) : null;
  }

  /**
   * Completions in a stopped frame (DAP `completions`): what the code could
   * name at the paused line. `text` is the line up to the cursor; `column`
   * is 1-based. Empty when the kernel doesn't answer.
   */
  async completions(
    frameId: number,
    text: string,
    column: number,
  ): Promise<
    {
      label: string;
      text?: string;
      type?: string;
      start?: number;
      length?: number;
    }[]
  > {
    if (this._state !== "stopped") {
      return [];
    }
    const r = await this._send("completions", {
      frameId,
      text,
      column,
      line: 1,
    });
    return r.success ? (r.body?.targets ?? []) : [];
  }

  async evaluate(expression: string, frameId?: number): Promise<IResponse> {
    return this._send("evaluate", { expression, frameId, context: "hover" });
  }

  /** inlineValues (section 4), or null when not supported or failed.
   * `withoutSession`: the kernel announced values without a debug session. */
  async inlineValues(
    args: IInlineValuesArguments,
    withoutSession = false,
  ): Promise<IInlineValuesBody | null> {
    if (
      !withoutSession &&
      (this._state === "off" || !this.supportsInlineValues)
    ) {
      return null;
    }
    const r = await this._send("inlineValues", args);
    if (!r.success || !Array.isArray(r.body?.values)) {
      return null;
    }
    return r.body as IInlineValuesBody;
  }

  /** "How was this computed?" (derivation), without a debug session;
   * null when it failed (the reply's message in `error`). */
  async derivation(
    args: IDerivationArguments,
  ): Promise<{ body: IDerivationBody | null; error?: string }> {
    try {
      const r = await this._send("derivation", args);
      if (!r.success || !r.body?.root) {
        return { body: null, error: r.message || "The kernel had no answer." };
      }
      return { body: r.body as IDerivationBody };
    } catch (e) {
      return { body: null, error: String((e as Error)?.message ?? e) };
    }
  }

  private _cached<T>(key: string, make: () => Promise<T>): Promise<T> {
    let p = this._cache.get(key);
    if (!p) {
      p = make();
      this._cache.set(key, p);
    }
    return p;
  }

  /** Requests go one at a time: kernels handle the control channel in
   * order anyway, and some (xeus-python 0.19.0) deadlock on concurrent
   * `variables` requests. */
  private _queue: Promise<unknown> = Promise.resolve();

  private _send(command: string, args: any): Promise<IResponse> {
    const run = async (): Promise<IResponse> => {
      try {
        return await this._transport.request(
          command,
          args,
          this._opts.timeout ?? 10000,
        );
      } catch (e: any) {
        return { success: false, message: String(e?.message ?? e) };
      }
    };
    const next = this._queue.then(run, run);
    this._queue = next.catch(() => undefined);
    return next;
  }
}
