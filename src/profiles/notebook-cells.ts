import { Cell, CodeCell, ICellModel } from "@jupyterlab/cells";
import { Notebook, NotebookActions, NotebookPanel } from "@jupyterlab/notebook";
import {
  LabIcon,
  checkIcon,
  ellipsesIcon,
  runIcon,
  stepOverIcon,
  stopIcon,
} from "@jupyterlab/ui-components";
import { CodeMirrorEditor } from "@jupyterlab/codemirror";
import { Compartment } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { CommandRegistry } from "@lumino/commands";
import { IMobileLayout } from "../tokens";
import { CellToolbarItems } from "./notebook-toolbars";
import { CellRunner } from "./notebook-runner";
import { notify } from "../core/notify";

/** Play-and-scroll icon for Autorun. */
export const autorunIcon = new LabIcon({
  name: "jupyterlab-mobile:autorun",
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g class="jp-icon3" fill="#616161"><path d="M8.5 3v9.5l7.5-4.75z"/><path d="M4.6 14.2 12 19.4l7.4-5.2-1.2-1.6L12 17l-6.2-4.4z"/></g></svg>',
});

/** Step through a cell: lines of code with a pointer at one (unlike Run's
 * triangle: it goes line by line). */
export const stepCellIcon = new LabIcon({
  name: "jupyterlab-mobile:step-cell",
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g class="jp-icon3" fill="#616161"><path d="M9 5h12v2H9zM9 11h12v2H9zM9 17h8v2H9z"/><path d="M2.5 8.5 6.5 12l-4 3.5z"/></g></svg>',
});

export interface INotebookMobileOptions {
  commands: CommandRegistry;
  layout: IMobileLayout;
  runner: CellRunner;
  actions: CellToolbarItems;
  /** Open the cell menu (⋯) for the active cell. */
  openCellSheet: () => void;
  /** Called when Autorun is switched on or off for a notebook. */
  onAutorunChanged: () => void;
  /** Called when a notebook switches between reading and editing. */
  onEditingChanged: (panel: NotebookPanel, on: boolean) => void;
  /** The type of the name at `offset` (a long press on code while editing). */
  inspectAt?: (cell: Cell, offset: number) => void;
}

/**
 * Notebook-specific mobile behaviour:
 * - reading and editing: a notebook is read until Edit is turned on.
 *   While reading, a tap selects nothing and opens nothing (a name still
 *   shows its type); while editing, a tap opens the cell for typing and the
 *   cell being edited shows ⋯ for its actions;
 * - a row on each cell: Run on every code cell (|▶ "step through" while
 *   the debugger is on), buttons other extensions add, and ⋯ while editing;
 * - Autorun: code cells run in notebook order as they scroll into the
 *   upper part of the screen, paced so they can be followed.
 */
export class NotebookMobile {
  private _panel: NotebookPanel | null = null;
  private _heads = new WeakMap<Cell, HTMLElement>();
  private _autorun = new WeakSet<NotebookPanel>();
  /** Notebooks in editing (the Edit toggle); the others are being read. */
  private _editing = new WeakSet<NotebookPanel>();
  private _decided = new WeakSet<NotebookPanel>();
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
    _opts.runner.ran.connect((_, { panel, cell }) =>
      this._markExecuted(panel, cell),
    );
    _opts.actions.changed.connect(() => this._refreshExtras());
    window.addEventListener("resize", () => this._refreshExtras());
  }

  get panel(): NotebookPanel | null {
    return this._panel;
  }

  isEditing(panel: NotebookPanel | null = this._panel): boolean {
    return !!panel && this._editing.has(panel);
  }

  /**
   * Edit on: a tap opens a cell for typing, and the cell being edited shows
   * ⋯. Edit off: back to reading; the keyboard closes and nothing is
   * selected.
   */
  setEditing(on: boolean, panel: NotebookPanel | null = this._panel): void {
    if (!panel) {
      return;
    }
    if (on) {
      this._editing.add(panel);
    } else {
      this._editing.delete(panel);
      if (panel.content.mode === "edit") {
        panel.content.mode = "command";
      }
      const focused = document.activeElement as HTMLElement | null;
      if (focused && panel.node.contains(focused)) {
        focused.blur();
      }
      // back to reading: markdown being edited shows rendered again
      panel.content.widgets.forEach(renderMarkdown);
    }
    panel.toggleClass("jpm-mod-reading", !on);
    panel.toggleClass("jpm-mod-editing", on);
    for (const cell of panel.content.widgets) {
      this._applyEditable(cell);
    }
    this._opts.onEditingChanged(panel, on);
    this._refreshExtras();
  }

  /** Once per browser: how to edit, now that there is no Edit button. */
  private _hintLongPress(panel: NotebookPanel): void {
    const KEY = "jupyterlab-mobile:hint-long-press";
    try {
      if (localStorage.getItem(KEY)) {
        return;
      }
      void panel.context.ready.then(() => {
        if (panel.isDisposed || this._editing.has(panel)) {
          return;
        }
        localStorage.setItem(KEY, "1");
        notify(
          "Long press a cell to edit it; ✓ or a tap beside the cells when done.",
          {
            duration: 5000,
          },
        );
      });
    } catch {
      // no storage: no hint
    }
  }

  private _lastActive: Cell | null = null;

  /** Markdown shows rendered on a phone: a markdown cell left after editing
   * (another cell became active) renders again, without running it. */
  private _renderLeftMarkdown(): void {
    const left = this._lastActive;
    this._lastActive = this._panel?.content.activeCell ?? null;
    if (left && left !== this._lastActive) {
      renderMarkdown(left);
    }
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
    panel.content.activeCellChanged.connect(this._renderLeftMarkdown, this);
    this._lastActive = panel.content.activeCell;
    panel.sessionContext.kernelChanged.connect(this._refreshExtras, this);
    const outer = panel.content.outerNode;
    outer.addEventListener("scroll", this._onScroll, { passive: true });
    outer.addEventListener("touchstart", this._onTouchStart, { passive: true });
    outer.addEventListener("touchmove", this._onTouchMove, { passive: true });
    outer.addEventListener("wheel", this._onWheel, { passive: true });
    panel.content.node.addEventListener("click", this._onFooterClick, true);
    outer.addEventListener("click", this._onOutsideClick);
    outer.addEventListener("pointerdown", this._onOutsideDown);
    panel.node.addEventListener("jpm-paused-cell", this._onPausedCell);
    panel.content.node.addEventListener("mousedown", this._onFooterPress, true);
    this._lastTop = outer.scrollTop;
    if (!this._watched.has(panel)) {
      this._watched.add(panel);
      // A restarted kernel has run nothing: Autorun starts over.
      const reset = () => {
        this._executed.set(panel, new WeakSet());
        this._opts.runner.cancel(panel);
      };
      panel.sessionContext.statusChanged.connect((_, status) => {
        if (status === "restarting" || status === "autorestarting") {
          reset();
        }
      });
      panel.sessionContext.kernelChanged.connect(reset);
    }
    this.setEditing(this._editing.has(panel), panel);
    this._hintLongPress(panel);
    if (!this._decided.has(panel)) {
      // Once its content is in: a new or empty notebook starts in editing;
      // any other is read.
      this._decided.add(panel);
      void panel.context.ready.then(() => {
        const blank = panel.content.widgets.every(
          (c) => !c.model.sharedModel.getSource().trim(),
        );
        if (blank && !panel.isDisposed && this._decided.has(panel)) {
          this.setEditing(true, panel);
        }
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
    panel.content.activeCellChanged.disconnect(this._refreshExtras, this);
    panel.content.activeCellChanged.disconnect(this._placeMarkdownHead, this);
    panel.content.activeCellChanged.disconnect(this._renderLeftMarkdown, this);
    this._restoreMarkdownHead();
    panel.sessionContext.kernelChanged.disconnect(this._refreshExtras, this);
    const outer = panel.content.outerNode;
    outer.removeEventListener("scroll", this._onScroll);
    outer.removeEventListener("click", this._onOutsideClick);
    outer.removeEventListener("pointerdown", this._onOutsideDown);
    outer.removeEventListener("touchstart", this._onTouchStart);
    outer.removeEventListener("touchmove", this._onTouchMove);
    outer.removeEventListener("wheel", this._onWheel);
    panel.content.node.removeEventListener("click", this._onFooterClick, true);
    panel.node.removeEventListener("jpm-paused-cell", this._onPausedCell);
    panel.content.node.removeEventListener(
      "mousedown",
      this._onFooterPress,
      true,
    );
    this._charge = 0;
    this._hideChips();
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
      cell.node.classList.remove("jpm-has-head");
    }
    panel.node.querySelectorAll(".jpm-cellhead").forEach((h) => h.remove());
    panel.removeClass("jpm-mod-reading");
    panel.removeClass("jpm-mod-editing");
    this._decided.delete(panel);
    this._editing.delete(panel);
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
      this._opts.layout.setting<string>("markdownButtons") !== "bottom"
    ) {
      return;
    }
    const head = this._heads.get(cell);
    if (!head) {
      return;
    }
    let host = panel.node.querySelector<HTMLElement>(":scope > .jpm-mdhost");
    if (!host) {
      host = document.createElement("div");
      host.className = "jpm-mdhost";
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

  /** Buttons from JupyterLab's cell toolbar (other extensions' "Cell" items). */
  private _refreshExtras(): void {
    const panel = this._panel;
    if (!panel) {
      return;
    }
    const actions = this._opts.actions;
    const active = panel.content.activeCell;
    for (const cell of panel.content.widgets) {
      const slot = this._heads
        .get(cell)
        ?.querySelector<HTMLElement>(".jpm-cellhead-extra");
      if (!slot) {
        continue;
      }
      // Reading: on every code cell, beside Run. Editing: on the cell being
      // edited, like JupyterLab's cell toolbar.
      const editing = this._editing.has(panel);
      const { shown } = actions.buttonsFor(
        editing ? cell === active : cell instanceof CodeCell,
      );
      const states = shown.map((b) => ({
        b,
        label: actions.label(b),
        on: actions.toggled(b),
        enabled: actions.enabled(b),
      }));
      const key = states
        .map((x) => `${x.b.id}:${x.label}:${x.on ? 1 : 0}:${x.enabled ? 1 : 0}`)
        .join("|");
      if (slot.dataset.key === key) {
        continue;
      }
      slot.dataset.key = key;
      slot.textContent = "";
      for (const { b, label, on, enabled } of states) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `jpm-cellbtn jpm-cellbtn-x jpm-cellbtn-x-${b.id.replace(/[^\w-]/g, "-")}`;
        btn.setAttribute("aria-label", label);
        btn.title = label;
        btn.disabled = !enabled;
        if (actions.isToggleable(b)) {
          btn.setAttribute("aria-pressed", on ? "true" : "false");
        }
        const span = document.createElement("span");
        actions.icon(b).element({ container: span });
        btn.appendChild(span);
        btn.addEventListener("click", () => {
          this._activate(cell);
          actions.run(b);
          window.setTimeout(() => this._refreshExtras(), 0);
        });
        slot.appendChild(btn);
      }
    }
  }

  private _createHead(cell: Cell): HTMLElement {
    const head = document.createElement("div");
    head.className = "jpm-cellhead";
    // Keep the notebook from starting a drag or a selection, and keep the
    // keyboard up if another cell is being edited.
    head.addEventListener("mousedown", (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    head.addEventListener("pointerdown", (e) => e.stopPropagation());

    const btn = (cls: string, label: string, icons: [LabIcon, string][]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `jpm-cellbtn ${cls}`;
      b.setAttribute("aria-label", label);
      b.title = label;
      for (const [icon, iconCls] of icons) {
        const span = document.createElement("span");
        span.className = iconCls;
        icon.element({ container: span });
        b.appendChild(span);
      }
      head.appendChild(b);
      return b;
    };

    if (cell instanceof CodeCell) {
      // Step through (kernels that can debug: the notebook has jpm-mod-can-step)
      btn("jpm-cellbtn-step", "Step through this cell", [
        [stepCellIcon, "jpm-i-stepcell"],
      ]).addEventListener("click", () => this._stepCell(cell));
      btn("jpm-cellbtn-run", "Run this cell", [
        [runIcon, "jpm-i-run"],
        [stepOverIcon, "jpm-i-next"],
        [stopIcon, "jpm-i-stop"],
      ]).addEventListener("click", () => this._runCell(cell));
      this._watchOutputHeight(cell);
      // JupyterLab clears a cell's outputs before it marks the cell running:
      // hold the height from the clearing on, or the cells below jump up and
      // back (#18). No run following (Clear outputs): let go.
      cell.model.outputs.changed.connect(() => {
        if (cell.model.outputs.length === 0 && !this._held.has(cell)) {
          this._holdOutputHeight(cell, true);
          window.setTimeout(() => {
            if (cell.model.executionState !== "running") {
              this._holdOutputHeight(cell, false);
            }
          }, 300);
        }
      });
      cell.model.stateChanged.connect((_, args) => {
        if (args.name === "executionState") {
          this._scheduleChips();
          this._holdOutputHeight(
            cell,
            (args.newValue as unknown) === "running",
          );
          head.classList.toggle(
            "jpm-mod-running",
            (args.newValue as unknown) === "running",
          );
        }
      });
      head.classList.toggle(
        "jpm-mod-running",
        cell.model.executionState === "running",
      );
    }
    const extra = document.createElement("span");
    extra.className = "jpm-cellhead-extra";
    head.appendChild(extra);
    // Back to reading, next to where the editing happens (there is no Edit
    // button: a long press opens a cell for editing, #25).
    btn("jpm-cellbtn-done", "Done editing", [
      [checkIcon, "jpm-i-done"],
    ]).addEventListener("click", () => this.setEditing(false));
    btn("jpm-cellbtn-more", "Cell actions", [
      [ellipsesIcon, "jpm-i-more"],
    ]).addEventListener("click", () => {
      this._activate(cell);
      this._opts.openCellSheet();
    });

    cell.node.appendChild(head);
    cell.node.classList.add("jpm-has-head");
    this._watchTaps(cell);
    void cell.ready.then(() => this._applyEditable(cell));
    return head;
  }

  /**
   * "Click to add a cell" (shown while editing): add the cell and focus it
   * in the tap itself, since iOS opens the keyboard only for a focus made
   * inside the tap handler (JupyterLab focuses it a moment later).
   */
  private _onFooterClick = (e: MouseEvent): void => {
    const panel = this._panel;
    if (!panel || !(e.target as HTMLElement).closest?.(".jp-Notebook-footer")) {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    const nb = panel.content;
    if (nb.widgets.length) {
      nb.activeCellIndex = nb.widgets.length - 1;
    }
    void this._opts.commands.execute("notebook:insert-cell-below");
    void this._opts.commands.execute("notebook:enter-edit-mode");
    const focus = () => nb.activeCell?.editor?.focus();
    focus();
    // The new cell may be attached a frame later (windowed notebook).
    requestAnimationFrame(() => {
      if (!nb.activeCell?.node.contains(document.activeElement)) {
        focus();
      }
    });
  };

  /** The footer shouldn't take the focus on press (it would keep it). */
  /** Editing: a tap in the notebook outside any cell (its margins, below
   * the last cell) goes back to reading (#25). */
  private _outsideDownAt = 0;

  private _onOutsideDown = (e: PointerEvent): void => {
    this._outsideDownAt = isOutsideCells(e.target as HTMLElement)
      ? Date.now()
      : 0;
  };

  private _onOutsideClick = (e: MouseEvent): void => {
    const panel = this._panel;
    const t = e.target as HTMLElement;
    // The tap must have started here too: a sheet closing on pointerdown
    // lets its click land on the notebook behind it.
    const started = Date.now() - this._outsideDownAt < 800;
    this._outsideDownAt = 0;
    if (
      !started ||
      !panel ||
      !this._editing.has(panel) ||
      t.closest?.(
        ".jp-Cell, .jp-Notebook-footer, button, a, input, .jpm-inspect",
      )
    ) {
      return;
    }
    this.setEditing(false);
  };

  private _onFooterPress = (e: MouseEvent): void => {
    if ((e.target as HTMLElement).closest?.(".jp-Notebook-footer")) {
      e.preventDefault();
    }
  };

  private _outputHeights = new WeakMap<Cell, number>();
  private _held = new WeakSet<Cell>();
  private _outputObserver = new ResizeObserver((entries) => {
    for (const e of entries) {
      const cell = (e.target as any).__jpmCell as Cell | undefined;
      if (cell && !this._held.has(cell) && e.contentRect.height > 0) {
        this._outputHeights.set(cell, (e.target as HTMLElement).offsetHeight);
      }
    }
  });

  /** What keeps its height: the whole cell (JupyterLab also changes the
   * cell's spacing when it has no outputs). */
  private _outputBox(cell: CodeCell): HTMLElement {
    return cell.node;
  }

  private _watchOutputHeight(cell: CodeCell): void {
    const node = this._outputBox(cell) as any;
    node.__jpmCell = cell;
    this._outputObserver.observe(node);
  }

  /**
   * A cell that runs again loses its outputs at once (JupyterLab clears
   * them when the run starts), so it shrinks and everything below jumps,
   * then grows back (#15). The cell keeps its last height while it runs;
   * the new outputs fill it, and it settles once the run ends.
   */
  private _holdOutputHeight(cell: CodeCell, running: boolean): void {
    const node = this._outputBox(cell);
    if (running) {
      const h = this._outputHeights.get(cell) ?? 0;
      if (h > 0 && cell.model.outputs.length === 0) {
        this._held.add(cell);
        node.style.minHeight = `${h}px`;
      }
    } else if (this._held.has(cell)) {
      requestAnimationFrame(() => {
        node.style.minHeight = "";
        this._held.delete(cell);
      });
    }
  }

  /** The cell paused in (stepping): editable while reading, so it can be
   * changed and run "Again" (event from the debugger, see controller.ts). */
  private _paused: Cell | null = null;

  private _onPausedCell = (e: Event): void => {
    const cell = ((e as CustomEvent).detail?.cell as Cell | null) ?? null;
    const before = this._paused;
    this._paused = cell;
    if (before && before !== cell) {
      this._applyEditable(before);
      this._markPaused(before, false);
    }
    if (cell) {
      this._applyEditable(cell);
      this._markPaused(cell, true);
    }
  };

  /** The paused cell: its ▶ becomes Next (the step), and its head stays at
   * the top while its lines scroll by, so Next stays under the thumb. */
  private _markPaused(cell: Cell, on: boolean): void {
    cell.toggleClass("jpm-mod-paused", on);
    // A sticky row has to be in the flow: while paused the head is the
    // cell's first child (a zero-height row), and goes back to the end after.
    const head = cell.node.querySelector<HTMLElement>(":scope > .jpm-cellhead");
    if (head) {
      if (on && cell.node.firstElementChild !== head) {
        cell.node.insertBefore(head, cell.node.firstChild);
      } else if (!on && cell.node.lastElementChild !== head) {
        cell.node.appendChild(head);
      }
    }
    const b = cell.node.querySelector<HTMLElement>(".jpm-cellbtn-run");
    if (b) {
      const label = on ? "Next line" : "Run this cell";
      b.title = label;
      b.setAttribute("aria-label", label);
    }
  }

  private _tapsWatched = new WeakSet<Cell>();
  private _editableSlots = new WeakMap<EditorView, Compartment>();

  /**
   * Reading: cell editors can't take focus, so a tap never opens the
   * keyboard (text can still be selected, and a name still shows its type).
   */
  private _applyEditable(cell: Cell): void {
    const editor = cell.editor;
    if (!(editor instanceof CodeMirrorEditor) || !this._panel) {
      return;
    }
    const on = this._editing.has(this._panel) || cell === this._paused;
    const view = editor.editor;
    let slot = this._editableSlots.get(view);
    if (!slot) {
      slot = new Compartment();
      this._editableSlots.set(view, slot);
      editor.injectExtension(slot.of(EditorView.editable.of(on)));
    } else {
      view.dispatch({ effects: slot.reconfigure(EditorView.editable.of(on)) });
    }
  }

  /**
   * Reading: a press on a cell doesn't reach the notebook, so it selects
   * nothing, and a double tap doesn't open markdown. (Its own content, such
   * as a link, a widget or a line number for a breakpoint, still gets it.)
   * Editing: a tap on rendered markdown opens its source.
   */
  private _watchTaps(cell: Cell): void {
    if (this._tapsWatched.has(cell)) {
      return;
    }
    this._tapsWatched.add(cell);
    const reading = () =>
      !!this._panel && !this._editing.has(this._panel) && cell !== this._paused;
    const stop = (e: Event) => {
      if (reading()) {
        e.stopPropagation();
      }
    };
    cell.node.addEventListener("mousedown", (e) => {
      stop(e);
      // A read-only editor can still take focus (and the notebook would
      // select its cell): not while reading.
      if (reading() && (e.target as HTMLElement).closest?.(".cm-content")) {
        e.preventDefault();
      }
    });
    cell.node.addEventListener("pointerdown", (e) => {
      this._pressStart(cell, e, reading());
      stop(e);
    });
    cell.node.addEventListener("dblclick", stop);
    cell.node.addEventListener("focusin", stop);
    cell.node.addEventListener("click", (e) => {
      if (reading() || cell instanceof CodeCell || cell.model.type === "raw") {
        return;
      }
      const t = e.target as HTMLElement;
      if (t.closest(".jpm-cellhead, a, button, input")) {
        return;
      }
      const md = cell as any;
      if (md.rendered === true) {
        this._activate(cell);
        md.rendered = false;
        void this._opts.commands.execute("notebook:enter-edit-mode");
        cell.editor?.focus();
      }
    });
  }

  private _press: {
    timer: number;
    x: number;
    y: number;
    cancel: () => void;
  } | null = null;

  /**
   * A long press (450 ms, still) on a cell. Reading: it opens the cell for
   * editing where the finger is (a markdown cell shows its source). Editing:
   * on a name in code it shows the name's type (a tap places the cursor).
   */
  private _pressStart(cell: Cell, e: PointerEvent, reading: boolean): void {
    this._press?.cancel();
    if (e.pointerType === "mouse" || !e.isPrimary) {
      return;
    }
    const t = e.target as HTMLElement;
    if (
      t.closest?.(
        ".jpm-cellhead, a, button, input, select, textarea, .jp-OutputArea",
      )
    ) {
      return;
    }
    const x = e.clientX;
    const y = e.clientY;
    const node = cell.node;
    const move = (m: PointerEvent) => {
      if (Math.hypot(m.clientX - x, m.clientY - y) > 10) {
        cancel();
      }
    };
    const cancel = () => {
      window.clearTimeout(timer);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", cancel);
      node.removeEventListener("pointercancel", cancel);
      if (this._press?.timer === timer) {
        this._press = null;
      }
    };
    const timer = window.setTimeout(() => {
      cancel();
      this._longPress(cell, x, y, reading, t);
    }, 450);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", cancel);
    node.addEventListener("pointercancel", cancel);
    this._press = { timer, x, y, cancel };
  }

  private _longPress(
    cell: Cell,
    x: number,
    y: number,
    reading: boolean,
    target: HTMLElement,
  ): void {
    const panel = this._panel;
    if (!panel || cell.isDisposed) {
      return;
    }
    const view =
      cell.editor instanceof CodeMirrorEditor ? cell.editor.editor : null;
    const inCode = !!target.closest?.(".cm-content");
    if (!reading) {
      if (cell instanceof CodeCell && inCode && view) {
        const at = view.posAtCoords({ x, y });
        if (at !== null) {
          this._opts.inspectAt?.(cell, at);
        }
      }
      return;
    }
    navigator.vibrate?.(8);
    // The browser's own long-press (select a word) would follow: not now.
    const once = (c: Event) => c.preventDefault();
    window.addEventListener("contextmenu", once, { capture: true, once: true });
    window.setTimeout(
      () => window.removeEventListener("contextmenu", once, true),
      1000,
    );
    this.setEditing(true, panel);
    this._activate(cell);
    const md = cell as any;
    if (cell.model.type === "markdown" && md.rendered === true) {
      md.rendered = false;
    }
    void this._opts.commands.execute("notebook:enter-edit-mode");
    window.requestAnimationFrame(() => {
      const v =
        cell.editor instanceof CodeMirrorEditor ? cell.editor.editor : null;
      if (!v) {
        return;
      }
      const at = inCode ? v.posAtCoords({ x, y }) : null;
      v.focus();
      if (at !== null) {
        v.dispatch({ selection: { anchor: at } });
      }
    });
  }

  /** Step through a cell from its first line (the debugger plugin's command;
   * it attaches the kernel's debugger if needed). Nothing moves. */
  private _stepCell(cell: CodeCell): void {
    const panel = this._panel;
    if (
      !panel ||
      cell === this._paused ||
      cell.model.executionState === "running"
    ) {
      return;
    }
    if (this._activate(cell)) {
      this._holdInPlace(cell);
      void this._opts.commands.execute("mobile-debugger:step-cell", {
        panel: panel.id,
      });
    }
  }

  /**
   * Keep a cell where it is on screen while its run gets going: cells above
   * it can grow (outputs of what it needs, run first) and would push it down.
   * Scrolls by what they add, until the cell is paused or has run, the user
   * touches or scrolls, or `ms` pass.
   */
  private _holdInPlace(cell: Cell, ms = 8000): void {
    const scroller = this._panel?.content.outerNode;
    if (!scroller) {
      return;
    }
    let top = cell.node.getBoundingClientRect().top;
    const end = performance.now() + ms;
    let stop = false;
    let started = false;
    const cancel = () => (stop = true);
    scroller.addEventListener("touchstart", cancel, { passive: true });
    scroller.addEventListener("wheel", cancel, { passive: true });
    const tick = () => {
      const state = (cell.model as { executionState?: string }).executionState;
      started ||= state === "running";
      const finished = started && state !== "running";
      if (
        stop ||
        finished ||
        cell.hasClass("jpm-mod-paused") ||
        !cell.node.isConnected ||
        performance.now() > end
      ) {
        scroller.removeEventListener("touchstart", cancel);
        scroller.removeEventListener("wheel", cancel);
        return;
      }
      const now = cell.node.getBoundingClientRect().top;
      if (Math.abs(now - top) > 0.5) {
        scroller.scrollTop += now - top;
        top = cell.node.getBoundingClientRect().top;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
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
    const panel = this._panel;
    if (!panel) {
      return;
    }
    if (cell === this._paused) {
      // Paused here (stepping): ▶ is Next.
      void this._opts.commands.execute("mobile-debugger:step-cell", {
        panel: panel.id,
      });
      this._activate(cell);
      return;
    }
    if (
      cell.model.executionState === "running" ||
      this._opts.runner.isQueued(cell)
    ) {
      this.cancel(panel);
      void this._opts.commands.execute("notebook:interrupt-kernel");
      return;
    }
    const nb = panel.content;
    const before = nb.activeCellIndex;
    const editing = nb.mode === "edit";
    if (this._activate(cell)) {
      const top = nb.outerNode.scrollTop;
      {
        // Running moves nothing (#15): once JupyterLab has scheduled this
        // cell's run, the selection goes back where it was.
        let restored = false;
        const onScheduled = (
          _: unknown,
          args: { notebook: Notebook; cell: Cell },
        ) => {
          if (args.cell === cell) {
            queueMicrotask(restore);
          }
        };
        const restore = () => {
          if (!restored) {
            restored = true;
            NotebookActions.executionScheduled.disconnect(onScheduled);
            this._restoreActive(nb, before, editing, top);
          }
        };
        NotebookActions.executionScheduled.connect(onScheduled);
        window.setTimeout(restore, 1500);
      }
      // "Run" stays put: the cell stays where the user's thumb is, also when
      // cells above it grow (what it needs, run first)
      this._holdInPlace(cell);
      void this._opts.commands.execute("notebook:run-cell");
    }
  }

  private _restoreActive(
    nb: Notebook,
    index: number,
    editing: boolean,
    top: number,
  ): void {
    if (
      index < 0 ||
      index >= nb.widgets.length ||
      index === nb.activeCellIndex
    ) {
      return;
    }
    nb.activeCellIndex = index;
    nb.deselectAll();
    if (editing) {
      nb.mode = "edit";
    }
    nb.outerNode.scrollTop = top;
  }

  // ------------------------------------------------------------ autorun

  setAutorun(on: boolean, panel: NotebookPanel | null = this._panel): void {
    if (!panel) {
      return;
    }
    if (on) {
      this._autorun.add(panel);
      this._runVisible = true;
      this._charge = 0;
      notify(
        this._resistance()
          ? "Autorun on: scroll on past a cell to run it"
          : "Autorun on: each cell runs once all of it is on screen",
        { duration: 2600 },
      );
      this._scheduleCheck();
    } else {
      this._autorun.delete(panel);
      this._opts.runner.cancel(panel);
      this._markNext(panel);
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
    this._markNext(panel);
    if (wasOn) {
      this._opts.onAutorunChanged();
    }
  }

  /** Re-check after something other than scrolling (e.g. editing ended). */
  check(): void {
    this._scheduleCheck();
  }

  // Autorun with resistance: once the next cell is on screen in full, it
  // runs after you keep scrolling down a little further (setting
  // autorunResistance, in px). The ring around its Run button fills as you
  // do, and empties again if you stop or scroll back. With no resistance,
  // cells run when scrolling pauses, as soon as they're on screen.

  /** Downward scrolling (px) counted towards the next cell. */
  private _charge = 0;
  private _lastTop = -1;
  private _decayTimer = 0;
  private _touchY: number | null = null;
  /** Run what's on screen at the next check (Autorun just turned on). */
  private _runVisible = false;

  private _resistance(): number {
    return Math.max(
      0,
      this._opts.layout.setting<number>("autorunResistance") ?? 96,
    );
  }

  private _onScroll = (): void => {
    this._scheduleChips();
    const user = Date.now() - this._programmaticScroll > 300;
    const panel = this._panel;
    if (!panel) {
      return;
    }
    const top = panel.content.outerNode.scrollTop;
    const delta = this._lastTop < 0 ? 0 : top - this._lastTop;
    this._lastTop = top;
    if (!this._autorun.has(panel)) {
      return;
    }
    if (this._resistance() > 0) {
      if (user) {
        this._feed(delta);
      }
      return;
    }
    // Start cells when scrolling pauses, not the moment they're on screen.
    window.clearTimeout(this._scrollTimer);
    this._scrollTimer = window.setTimeout(
      () => this._scheduleCheck(),
      Math.min(this._opts.layout.setting<number>("autorunPace") ?? 350, 350),
    );
  };

  /** At the end of the notebook there is no more to scroll: a finger (or
   * wheel) still pushing up counts, at half rate. */
  private _onTouchStart = (e: TouchEvent): void => {
    this._touchY = e.touches.length === 1 ? e.touches[0].clientY : null;
  };

  private _onTouchMove = (e: TouchEvent): void => {
    if (this._touchY === null || e.touches.length !== 1) {
      return;
    }
    const y = e.touches[0].clientY;
    const push = this._touchY - y;
    this._touchY = y;
    if (push > 0 && this._atEnd()) {
      this._feed(push / 2);
    }
  };

  private _onWheel = (e: WheelEvent): void => {
    if (e.deltaY > 0 && this._atEnd()) {
      this._feed(e.deltaY / 2);
    }
  };

  private _atEnd(): boolean {
    const o = this._panel?.content.outerNode;
    return !!o && o.scrollTop + o.clientHeight >= o.scrollHeight - 2;
  }

  /** Count scrolling towards the next cell; run it once it's enough. */
  private _feed(delta: number): void {
    const panel = this._panel;
    const limit = this._resistance();
    if (
      !panel ||
      !this._autorun.has(panel) ||
      !limit ||
      this._opts.layout.isEditing
    ) {
      return;
    }
    const frontier = this._frontier(panel);
    let next = this._nextIndex(panel);
    if (next < 0) {
      return;
    }
    if (delta < 0 || next > frontier) {
      // Scrolling back, or the next cell isn't on screen in full yet.
      this._charge = delta < 0 ? Math.max(0, this._charge + 2 * delta) : 0;
    } else {
      this._charge += delta;
      while (next >= 0 && next <= frontier && this._charge >= limit) {
        this._charge -= limit;
        this._queue(panel, next);
        next = this._nextIndex(panel);
      }
      if (next < 0 || next > frontier) {
        this._charge = 0;
      }
    }
    this._markNext(panel);
    // Let go, and the ring empties again.
    window.clearTimeout(this._decayTimer);
    if (this._charge > 0) {
      this._decayTimer = window.setTimeout(() => {
        this._charge = 0;
        if (this._panel) {
          this._markNext(this._panel);
        }
      }, 700);
    }
  }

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

  /**
   * The last cell that has been on screen in full: its bottom edge is
   * visible above the bars (a cell taller than the screen counts once its
   * top reaches the upper quarter). Cells above it count as seen too.
   */
  private _frontier(panel: NotebookPanel): number {
    const nb = panel.content;
    const outer = nb.outerNode.getBoundingClientRect();
    const bars = this._opts.layout.barsTop;
    const bottom =
      bars > outer.top ? Math.min(outer.bottom, bars) : outer.bottom;
    const visible = bottom - outer.top;
    // Cells windowed out of the DOM above the first rendered one have
    // already been scrolled past.
    const first = nb.widgets.findIndex((c) => c.node.isConnected);
    let frontier = first > 0 ? first - 1 : -1;
    nb.widgets.forEach((cell, i) => {
      if (cell.node.isConnected) {
        const r = cell.node.getBoundingClientRect();
        const whole = r.bottom <= bottom + 1;
        const tall =
          r.height > visible * 0.9 && r.top <= outer.top + visible * 0.25;
        if (r.height && (whole || tall)) {
          frontier = Math.max(frontier, i);
        }
      }
    });
    return frontier;
  }

  /** The first code cell Autorun hasn't run or queued yet (-1: none). */
  private _nextIndex(panel: NotebookPanel): number {
    const done = this._executedSet(panel);
    return panel.content.widgets.findIndex(
      (c) =>
        c instanceof CodeCell &&
        !done.has(c.model) &&
        !this._opts.runner.isQueued(c),
    );
  }

  /** Run, in order, every code cell up to `upto` not run or queued yet. */
  private _queue(panel: NotebookPanel, upto: number): void {
    const done = this._executedSet(panel);
    const todo: CodeCell[] = [];
    for (let i = 0; i <= upto; i++) {
      const cell = panel.content.widgets[i];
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
        pace: this._opts.layout.setting<number>("autorunPace") ?? 350,
        failToast: (c) =>
          `Autorun stopped: cell [${c.model.executionCount ?? "?"}] failed.`,
      })
      .then((ok) => {
        if (!ok && this._autorun.has(panel)) {
          this._autorun.delete(panel);
          this._opts.runner.cancel(panel);
          this._charge = 0;
          this._markNext(panel);
          this._opts.onAutorunChanged();
        } else {
          this._markNext(panel);
        }
      });
  }

  /**
   * Run what's due and mark the next cell. Without resistance, every cell
   * on screen in full is due; with it, only right after Autorun turns on.
   */
  private _check(): void {
    const panel = this._panel;
    if (!panel || !this._autorun.has(panel)) {
      return;
    }
    // Typing: don't run cells while the user is editing.
    if (this._opts.layout.isEditing) {
      return;
    }
    if (this._runVisible || !this._resistance()) {
      this._runVisible = false;
      this._queue(panel, this._frontier(panel));
    }
    this._markNext(panel);
  }

  /**
   * Mark the code cell Autorun runs next: a faint ring around its Run
   * button, which fills as you scroll on (`--jpm-charge`, 0 to 1).
   */
  private _markNext(panel: NotebookPanel): void {
    const on = this._autorun.has(panel);
    const i = on ? this._nextIndex(panel) : -1;
    const next = i >= 0 ? panel.content.widgets[i] : null;
    const limit = this._resistance();
    for (const c of panel.content.widgets) {
      const is = c === next;
      if (c.hasClass("jpm-mod-autorun-next") !== is) {
        c.toggleClass("jpm-mod-autorun-next", is);
        const run = this._heads
          .get(c)
          ?.querySelector<HTMLElement>(".jpm-cellbtn-run");
        if (run) {
          run.title = is
            ? limit
              ? "Autorun runs this cell when you scroll on once all of it is on screen"
              : "Autorun runs this cell once all of it is on screen"
            : "Run this cell";
        }
      }
      if (!is) {
        c.node.style.removeProperty("--jpm-charge");
      }
    }
    if (next) {
      next.node.style.setProperty(
        "--jpm-charge",
        limit ? String(Math.min(1, this._charge / limit)) : "0",
      );
    }
  }

  // ------------------------------------------------------------ running chips

  /**
   * While a cell that is off screen runs (a dependency run by another
   * extension, Run all far below, …), a small chip at the top or bottom edge
   * of the notebook says so: "↑ Running 2 cells above". Tapping it scrolls
   * there. It reads only the cells' own state, whoever runs them.
   */
  private _chips: { up: HTMLButtonElement; down: HTMLButtonElement } | null =
    null;
  private _chipRaf = 0;

  private _scheduleChips(): void {
    if (!this._chipRaf) {
      this._chipRaf = requestAnimationFrame(() => {
        this._chipRaf = 0;
        this._updateChips();
      });
    }
  }

  private _hideChips(): void {
    if (this._chips) {
      this._chips.up.hidden = true;
      this._chips.down.hidden = true;
    }
  }

  private _ensureChips(): { up: HTMLButtonElement; down: HTMLButtonElement } {
    if (!this._chips) {
      const make = (dir: "up" | "down") => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `jpm-runchip jpm-runchip-${dir}`;
        b.hidden = true;
        b.addEventListener("click", () => this._jumpToRunning(dir));
        document.body.appendChild(b);
        return b;
      };
      this._chips = { up: make("up"), down: make("down") };
    }
    return this._chips;
  }

  private _offscreenRunning(): { up: number[]; down: number[] } {
    const out = { up: [] as number[], down: [] as number[] };
    const panel = this._panel;
    if (!panel || !panel.isVisible) {
      return out;
    }
    const nb = panel.content;
    const outer = nb.outerNode.getBoundingClientRect();
    const bars = this._opts.layout.barsTop;
    const bottom =
      bars > outer.top ? Math.min(outer.bottom, bars) : outer.bottom;
    const first = nb.widgets.findIndex((c) => c.node.isConnected);
    nb.widgets.forEach((cell, i) => {
      if (
        !(cell instanceof CodeCell) ||
        cell.model.executionState !== "running"
      ) {
        return;
      }
      if (!cell.node.isConnected) {
        (i < first ? out.up : out.down).push(i);
        return;
      }
      const r = cell.node.getBoundingClientRect();
      if (r.bottom <= outer.top + 4) {
        out.up.push(i);
      } else if (r.top >= bottom - 4) {
        out.down.push(i);
      }
    });
    return out;
  }

  private _updateChips(): void {
    const panel = this._panel;
    if (!panel || !this._opts.layout.isActive) {
      this._hideChips();
      return;
    }
    const { up, down } = this._offscreenRunning();
    if (!up.length && !down.length && !this._chips) {
      return;
    }
    const chips = this._ensureChips();
    const outer = panel.content.outerNode.getBoundingClientRect();
    const bars = this._opts.layout.barsTop;
    const bottom =
      bars > outer.top ? Math.min(outer.bottom, bars) : outer.bottom;
    const say = (n: number, where: string) =>
      `Running ${n} cell${n > 1 ? "s" : ""} ${where}`;
    chips.up.hidden = !up.length;
    chips.down.hidden = !down.length;
    if (up.length) {
      chips.up.textContent = `↑ ${say(up.length, "above")}`;
      chips.up.style.top = `${Math.round(outer.top + 8)}px`;
    }
    if (down.length) {
      chips.down.textContent = `↓ ${say(down.length, "below")}`;
      chips.down.style.top = `${Math.round(bottom - 8 - 32)}px`;
    }
  }

  private _jumpToRunning(dir: "up" | "down"): void {
    const panel = this._panel;
    const list = this._offscreenRunning()[dir];
    if (!panel || !list.length) {
      return;
    }
    // The one running now is the first in notebook order.
    const i = Math.min(...list);
    this._programmaticScroll = Date.now();
    void panel.content
      .scrollToItem(i, "center")
      .then(() => this._scheduleChips());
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

/** A markdown cell shown as source (being edited) renders again. */
function renderMarkdown(cell: Cell): void {
  const md = cell as any;
  if (cell.model.type === "markdown" && md.rendered === false) {
    md.rendered = true;
  }
}

/** A place in the notebook outside any cell and its controls. */
function isOutsideCells(t: HTMLElement | null): boolean {
  return !t?.closest?.(
    ".jp-Cell, .jp-Notebook-footer, button, a, input, .jpm-inspect, .jpm-mdhost",
  );
}
