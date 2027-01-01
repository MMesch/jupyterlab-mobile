import { CodeMirrorEditor } from "@jupyterlab/codemirror";
import { Cell } from "@jupyterlab/cells";
import { NotebookPanel } from "@jupyterlab/notebook";
import { CommandRegistry } from "@lumino/commands";

/** Where a name is defined, as a kernel may return it with an inspect reply
 * (`data["application/vnd.jupyter.definition+json"]` or
 * `metadata.definition`). Lines and columns count from 1. */
export interface IDefinition {
  cell_id?: string;
  path?: string;
  line?: number;
  column?: number;
  /** Text for the link (default "Go to definition"). */
  label?: string;
}

export const DEFINITION_MIME = "application/vnd.jupyter.definition+json";

/** The debugger plugin's "How was this computed?" (args cellId, line, column). */
const HOW_COMMAND = "mobile-debugger:how-computed";

/**
 * Tap a name in code to see what it is: an inspect request (detail level 0)
 * answered in a small bubble near it until the next tap or scroll. While
 * reading, a tap does it; while editing a tap only places the cursor, and a
 * long press on a name does it (`inspectAt`, from the notebook's cells). With
 * `inspectCode: cell` the kernel gets the whole cell and the cursor, as with
 * Shift+Tab. A definition in the reply adds a "Go to definition" link.
 */
export class TapInspector {
  private _panel: NotebookPanel | null = null;
  private _bubble: HTMLElement | null = null;
  private _token = 0;
  private _downTarget: EventTarget | null = null;

  constructor(
    private _enabled: () => boolean,
    private _mode: () => "auto" | "cell" | "name",
    private _commands: CommandRegistry,
  ) {}

  attach(panel: NotebookPanel): void {
    if (this._panel === panel) {
      return;
    }
    this.detach();
    this._panel = panel;
    panel.node.addEventListener("pointerdown", this._onDown, true);
    panel.node.addEventListener("pointerup", this._onTap);
    panel.content.outerNode.addEventListener("scroll", this._hide, {
      passive: true,
    });
    document.addEventListener("pointerdown", this._onAnyDown, true);
    document.addEventListener("keydown", this._hide, true);
  }

  detach(): void {
    const p = this._panel;
    p?.node.removeEventListener("pointerdown", this._onDown, true);
    p?.node.removeEventListener("pointerup", this._onTap);
    p?.content.outerNode.removeEventListener("scroll", this._hide);
    document.removeEventListener("pointerdown", this._onAnyDown, true);
    document.removeEventListener("keydown", this._hide, true);
    this._panel = null;
    this._hide();
  }

  private _onDown = (e: PointerEvent): void => {
    // Use where the finger went down: by pointerup the element under it
    // may have changed (cell buttons appearing).
    this._downTarget = e.target;
  };

  /** Whether this tap's pointerdown closed a bubble (a second tap on the
   * same name then leaves it closed: a toggle, #25). */
  private _hiddenByThisDown = false;

  private _onAnyDown = (e: PointerEvent): void => {
    const t = e.target as HTMLElement;
    const inBubble = !!t?.closest?.(".jpm-inspect");
    // A tap on the bubble closes it, except on its links (#25).
    if (inBubble && t.closest("a, button")) {
      return;
    }
    this._hiddenByThisDown = !!this._bubble;
    this._hide();
  };

  private _hide = (): void => {
    this._token++;
    this._bubble?.remove();
    this._bubble = null;
  };

  /** The name the last bubble was about. */
  private _shownStart = -1;
  private _shownCell: Cell | null = null;

  private _onTap = (e: PointerEvent): void => {
    const target = (this._downTarget ?? e.target) as HTMLElement | null;
    this._downTarget = null;
    if (!this._enabled() || !target?.closest?.(".jp-CodeCell .cm-content")) {
      return;
    }
    // Editing: a tap places the cursor (a long press asks for the type).
    if (!this._panel?.hasClass("jpm-mod-reading")) {
      return;
    }
    // The tapped position, from the tap itself: while reading, the editor
    // takes no focus and places no cursor, and the cell isn't selected.
    const panel = this._panel;
    const cell =
      panel?.content.widgets.find((c) => c.node.contains(target)) ?? null;
    const editor = cell?.editor;
    let offset: number | null = null;
    if (editor instanceof CodeMirrorEditor) {
      offset = editor.editor.posAtCoords({ x: e.clientX, y: e.clientY });
    }
    const toggle = this._hiddenByThisDown;
    this._hiddenByThisDown = false;
    // Otherwise let the editor place the cursor first.
    window.setTimeout(
      () => void this._inspect(cell, offset, toggle),
      offset === null ? 60 : 0,
    );
  };

  /** The type of the name at `offset` in `cell` (a long press while editing). */
  inspectAt(cell: Cell, offset: number): void {
    if (this._enabled()) {
      void this._inspect(cell, offset);
    }
  }

  private async _sendCell(panel: NotebookPanel): Promise<boolean> {
    const mode = this._mode();
    if (mode !== "auto") {
      return mode === "cell";
    }
    try {
      const info = await panel.sessionContext.session?.kernel?.info;
      return (info?.implementation ?? "").toLowerCase() !== "ipython";
    } catch {
      return true;
    }
  }

  private async _inspect(
    tapped: Cell | null = null,
    at: number | null = null,
    toggle = false,
  ): Promise<void> {
    const panel = this._panel;
    const cell = tapped ?? panel?.content.activeCell;
    const editor = cell?.editor;
    const kernel = panel?.sessionContext.session?.kernel;
    if (!panel || !cell || cell.model.type !== "code" || !editor || !kernel) {
      return;
    }
    const code = cell.model.sharedModel.getSource();
    let offset = at ?? editor.getOffsetAt(editor.getCursorPosition());
    const word = /[\w.]/;
    // Only on a name: a character of one just before or after the cursor.
    if (!word.test(code[offset - 1] ?? "") && !word.test(code[offset] ?? "")) {
      return;
    }
    let start = offset;
    while (start > 0 && word.test(code[start - 1])) {
      start--;
    }
    while (offset < code.length && /\w/.test(code[offset])) {
      offset++;
    }
    const name = code.slice(start, offset).replace(/^\.+|\.+$/g, "");
    if (!/^[A-Za-z_]/.test(name)) {
      return;
    }
    if (toggle && cell === this._shownCell && start === this._shownStart) {
      this._shownCell = null; // the same name again: it stays closed
      return;
    }
    const token = ++this._token;
    const whole = await this._sendCell(panel);
    if (token !== this._token) {
      return;
    }
    let reply;
    try {
      reply = await kernel.requestInspect(
        whole
          ? {
              code,
              // The protocol counts unicode code points, not UTF-16 units.
              cursor_pos: Array.from(code.slice(0, offset)).length,
              detail_level: 0,
            }
          : { code: name, cursor_pos: name.length, detail_level: 0 },
      );
    } catch {
      return;
    }
    const content = reply.content as any;
    if (token !== this._token || content.status !== "ok" || !content.found) {
      return;
    }
    const text = summarize(String(content.data?.["text/plain"] ?? ""));
    const def = definitionFrom(content);
    if (!text && !def) {
      return;
    }
    const coords = editor.getCoordinateForPosition(
      editor.getPositionAt(offset)!,
    );
    if (!coords) {
      return;
    }
    this._shownCell = cell;
    this._shownStart = start;
    // "How was this computed?" (#24) when a kernel offers it: the command
    // of the debugger plugin, at the name (line and column from 1).
    const pos = editor.getPositionAt(start);
    const how = pos
      ? {
          cellId: cell.model.sharedModel.getId(),
          line: pos.line + 1,
          column: pos.column + 1,
        }
      : null;
    this._show(text, def, panel, coords.left, coords.top, coords.bottom, how);
  }

  private _show(
    text: string,
    def: IDefinition | null,
    panel: NotebookPanel,
    x: number,
    top: number,
    bottom: number,
    how: { cellId: string; line: number; column: number } | null = null,
  ): void {
    this._bubble?.remove();
    const el = document.createElement("div");
    el.className = "jpm-inspect";
    el.setAttribute("role", "tooltip");
    if (text) {
      const t = document.createElement("div");
      t.className = "jpm-inspect-text";
      t.textContent = text;
      el.appendChild(t);
    }
    if (def) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "jpm-inspect-def";
      link.textContent = def.label || "Go to definition";
      link.addEventListener("click", () => {
        this._hide();
        void goToDefinition(def, panel, this._commands);
      });
      el.appendChild(link);
    }
    if (
      how &&
      this._commands.hasCommand(HOW_COMMAND) &&
      this._commands.isEnabled(HOW_COMMAND, how)
    ) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "jpm-inspect-def jpm-inspect-how";
      link.textContent = "How was this computed?";
      link.addEventListener("click", () => {
        this._hide();
        void this._commands.execute(HOW_COMMAND, how);
      });
      el.appendChild(link);
    }
    document.body.appendChild(el);
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x - 16, window.innerWidth - r.width - 8));
    // Above the line if there is room (the finger is below it), else below.
    const above = top - r.height - 6 > 60;
    el.style.left = `${left}px`;
    el.style.top = `${above ? top - r.height - 6 : bottom + 6}px`;
    this._bubble = el;
  }
}

function definitionFrom(content: any): IDefinition | null {
  let d = content?.data?.[DEFINITION_MIME] ?? content?.metadata?.definition;
  if (Array.isArray(d)) {
    d = d[0];
  }
  if (!d || typeof d !== "object" || (!d.cell_id && !d.path)) {
    return null;
  }
  return d as IDefinition;
}

/** Open the definition: a cell of this notebook, or a file (and line). */
export async function goToDefinition(
  def: IDefinition,
  panel: NotebookPanel,
  commands: CommandRegistry,
): Promise<void> {
  const line = Math.max(0, (Number(def.line) || 1) - 1);
  const column = Math.max(0, (Number(def.column) || 1) - 1);
  let target: NotebookPanel | null = panel;
  if (def.path && def.path !== panel.context.path) {
    const w: any = await commands.execute("docmanager:open", {
      path: def.path,
    });
    if (w instanceof NotebookPanel) {
      target = w;
      await w.revealed;
    } else {
      await w?.context?.ready;
      await new Promise((r) => requestAnimationFrame(r));
      const editor = w?.content?.editor;
      if (editor) {
        const last = Math.max(0, (editor.lineCount ?? 1) - 1);
        editor.setCursorPosition({ line: Math.min(line, last), column });
        editor.revealPosition?.({ line, column });
        editor.focus();
      }
      return;
    }
  }
  if (!def.cell_id || !target) {
    return;
  }
  const nb = target.content;
  const i = nb.widgets.findIndex(
    (c: Cell) => c.model.sharedModel.getId() === def.cell_id,
  );
  if (i < 0) {
    return;
  }
  nb.activeCellIndex = i;
  nb.deselectAll();
  await nb.scrollToItem(i, "center");
  const cell = nb.widgets[i];
  nb.mode = "edit";
  const lines = cell.editor?.lineCount ?? 1;
  cell.editor?.setCursorPosition({
    line: Math.min(line, Math.max(0, lines - 1)),
    column,
  });
  cell.editor?.focus();
}

/** The essentials of an inspect answer: type and signature, not the docs. */
export function summarize(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/\x1b\[[0-9;]*m/g, "").trim();
  if (!text) {
    return "";
  }
  const lines = text.split("\n").map((l) => l.trimEnd());
  if (lines.length <= 3 && text.length <= 200) {
    return text;
  }
  const keep = lines.filter((l) =>
    /^(Type|Signature|Init signature|String form|Length|File):/.test(l),
  );
  const picked = (keep.length ? keep : lines.slice(0, 2))
    .slice(0, 3)
    .map((l) => l.replace(/\s{2,}/g, " "));
  const out = picked.join("\n");
  return out.length > 240 ? out.slice(0, 239) + "…" : out;
}
