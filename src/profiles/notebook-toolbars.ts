import { Cell } from "@jupyterlab/cells";
import { NotebookPanel } from "@jupyterlab/notebook";
import { ISettingRegistry } from "@jupyterlab/settingregistry";
import { LabIcon, extensionIcon } from "@jupyterlab/ui-components";
import { ReadonlyJSONObject } from "@lumino/coreutils";
import { CommandRegistry } from "@lumino/commands";
import { ISignal, Signal } from "@lumino/signaling";
import { Widget } from "@lumino/widgets";
import { IMobileMenuItem, IMobileMenuSection } from "../tokens";

/**
 * JupyterLab's own toolbars, brought to the phone layout. Other extensions
 * add to them the usual way and appear here without knowing about this one:
 *
 * - the cell toolbar (`"Cell"` in `jupyter.lab.toolbars`): its commands
 *   become buttons in the active cell's row, beside Run, and the ones that
 *   don't fit go to the cell's ⋯ sheet;
 * - the notebook toolbar (`"Notebook"` in `jupyter.lab.toolbars`, or
 *   `panel.toolbar.insertItem`): its buttons become entries in More.
 *
 * Items the phone layout already has (move, insert, duplicate, delete; save,
 * run, kernel…) are left out.
 */

const CELL_TOOLBAR_PLUGIN = "@jupyterlab/cell-toolbar-extension:plugin";

/** Cell toolbar commands the cell's ⋯ sheet already has. */
const CELL_BUILTIN = new Set([
  "notebook:duplicate-below",
  "notebook:move-cell-up",
  "notebook:move-cell-down",
  "notebook:insert-cell-above",
  "notebook:insert-cell-below",
  "notebook:delete-cell",
  "cell-toolbar:delete",
]);

/** Notebook toolbar items the header, the bars and More already cover. */
const NOTEBOOK_BUILTIN = new Set([
  "save",
  "insert",
  "cut",
  "copy",
  "paste",
  "run",
  "interrupt",
  "restart",
  "restart-and-run",
  "cellType",
  "spacer",
  "kernelName",
  "kernelStatus",
  "executionProgress",
  // JupyterLab's debugger toggle: the phone layout has its own Debug.
  "debugger-icon",
]);

/** An item of a toolbar definition (ToolbarRegistry.IWidget). */
interface IToolbarItem {
  name: string;
  command?: string;
  args?: ReadonlyJSONObject;
  icon?: string;
  label?: string;
  caption?: string;
  type?: string;
  rank?: number;
  disabled?: boolean;
}

/** A button in a cell's row, from a cell toolbar item. */
export interface ICellButton {
  /** The item's name; also a class on the button: `jpm-cellbtn-x-<name>`. */
  id: string;
  command: string;
  args: ReadonlyJSONObject;
  /** The item's own label or icon, if it sets one (else the command's). */
  label?: string;
  icon?: string;
  rank: number;
}

const byRank = (a: { rank: number }, b: { rank: number }) => a.rank - b.rank;

export class CellToolbarItems {
  private _buttons: ICellButton[] = [];
  private _changed = new Signal<CellToolbarItems, void>(this);

  constructor(
    private _commands: CommandRegistry,
    registry: ISettingRegistry | null,
  ) {
    // Command state (enabled, toggled, visible) may change any time.
    _commands.commandChanged.connect(() => this._changed.emit());
    if (registry) {
      // The cell toolbar plugin composes "Cell" items from every plugin's
      // schema with the user's settings into this setting.
      void registry
        .load(CELL_TOOLBAR_PLUGIN)
        .then((s) => {
          const read = () => this._read(s.composite.toolbar);
          read();
          s.changed.connect(read);
        })
        .catch(() => undefined);
    }
  }

  get changed(): ISignal<CellToolbarItems, void> {
    return this._changed;
  }

  /** How many buttons fit in a row beside Run, Edit and ⋯. */
  static get maxShown(): number {
    return window.innerWidth < 360 ? 1 : 2;
  }

  private _read(items: unknown): void {
    const list = (Array.isArray(items) ? items : []) as IToolbarItem[];
    this._buttons = list
      .filter(
        (i) =>
          i &&
          !i.disabled &&
          i.type !== "spacer" &&
          typeof i.command === "string" &&
          i.command &&
          !CELL_BUILTIN.has(i.command),
      )
      .map((i) => ({
        id: i.name,
        command: i.command!,
        args: i.args ?? {},
        label: i.label,
        icon: i.icon,
        rank: typeof i.rank === "number" ? i.rank : 50,
      }))
      .sort(byRank);
    this._changed.emit();
  }

  private _visible(b: ICellButton): boolean {
    if (!this._commands.hasCommand(b.command)) {
      return false;
    }
    try {
      return this._commands.isVisible(b.command, b.args);
    } catch {
      return false;
    }
  }

  label(b: ICellButton): string {
    if (b.label) {
      return b.label;
    }
    try {
      return (
        this._commands.label(b.command, b.args) ||
        this._commands.caption(b.command, b.args) ||
        b.id
      );
    } catch {
      return b.id;
    }
  }

  icon(b: ICellButton): LabIcon {
    const named = b.icon ? LabIcon.resolve({ icon: b.icon }) : null;
    if (named instanceof LabIcon) {
      return named;
    }
    try {
      const own = this._commands.icon(b.command, b.args);
      if (own instanceof LabIcon) {
        return own;
      }
    } catch {
      // fall through
    }
    return extensionIcon;
  }

  enabled(b: ICellButton): boolean {
    try {
      return this._commands.isEnabled(b.command, b.args);
    } catch {
      return true;
    }
  }

  toggled(b: ICellButton): boolean {
    try {
      return this._commands.isToggled(b.command, b.args);
    } catch {
      return false;
    }
  }

  isToggleable(b: ICellButton): boolean {
    try {
      return this._commands.isToggleable(b.command, b.args);
    } catch {
      return false;
    }
  }

  /** Buttons for the active cell (JupyterLab shows its cell toolbar on the
   * active cell only): those in its row, and those moved to ⋯. Commands act
   * on the active cell, so the row's cell is made active before one runs. */
  buttonsFor(active: boolean): {
    shown: ICellButton[];
    overflow: ICellButton[];
  } {
    if (!active) {
      return { shown: [], overflow: [] };
    }
    const all = this._buttons.filter((b) => this._visible(b));
    const max = CellToolbarItems.maxShown;
    return { shown: all.slice(0, max), overflow: all.slice(max) };
  }

  run(b: ICellButton): void {
    void this._commands.execute(b.command, b.args);
  }

  /** The ⋯ sheet's section for buttons that didn't fit. */
  menuFor(
    cell: Cell,
    panel: NotebookPanel,
    activate: () => void,
  ): IMobileMenuSection[] {
    const overflow = this.buttonsFor(true).overflow;
    if (!overflow.length) {
      return [];
    }
    return [
      {
        title: "Actions",
        items: overflow.map((b) => ({
          label: this.label(b),
          icon: this.icon(b),
          action: () => {
            activate();
            this.run(b);
          },
        })),
      },
    ];
  }
}

const svgIcons = new Map<string, LabIcon>();

/** A LabIcon for a toolbar button's own SVG (cached by markup). */
function iconFromSvg(svg: string): LabIcon {
  let icon = svgIcons.get(svg);
  if (!icon) {
    icon = new LabIcon({
      name: `jupyterlab-mobile:toolbar-${svgIcons.size}`,
      svgstr: svg,
    });
    svgIcons.set(svg, icon);
  }
  return icon;
}

/** Press a toolbar button the way a mouse would: JupyterLab's toolbar
 * buttons act on mousedown, unless they ask for click (`actualOnClick`). */
function press(button: HTMLElement): void {
  const opts = { bubbles: true, cancelable: true, button: 0, view: window };
  button.dispatchEvent(new MouseEvent("mousedown", opts));
  button.dispatchEvent(new MouseEvent("mouseup", opts));
  button.dispatchEvent(new MouseEvent("click", opts));
}

/**
 * Every item of a notebook's toolbar, in order. On a narrow screen
 * JupyterLab's responsive toolbar moves the items that don't fit into its
 * "…" popup; those count too. Each item's node carries its name
 * (`data-jp-item-name`).
 */
function toolbarWidgets(panel: NotebookPanel): Widget[] {
  const toolbar = panel.toolbar as any;
  const out: Widget[] = [...toolbar.children()];
  const opener = toolbar.popupOpener;
  if (opener && typeof opener.widgetCount === "function") {
    for (let i = 0; i < opener.widgetCount(); i++) {
      const w = opener.widgetAt(i);
      if (w) {
        out.push(w);
      }
    }
  }
  return out;
}

/**
 * Entries for More from the notebook's own toolbar (hidden on phones):
 * every button another extension put there, whether through settings or
 * `insertItem`. Each entry presses the toolbar's own button, so it does
 * exactly what it does on desktop. Widgets that aren't buttons are left out.
 */
export function notebookToolbarSection(
  panel: NotebookPanel,
): IMobileMenuSection | null {
  const items: IMobileMenuItem[] = [];
  for (const w of toolbarWidgets(panel)) {
    const name = w.node.dataset.jpItemName ?? "";
    if (
      !name ||
      NOTEBOOK_BUILTIN.has(name) ||
      w.isHidden ||
      w.node.hidden ||
      w.hasClass("jp-Toolbar-spacer") ||
      w.hasClass("jp-Toolbar-responsive-opener")
    ) {
      continue;
    }
    // JupyterLab 4 toolbar buttons are <jp-button> elements; others may be
    // plain <button>s.
    const button = w.node.matches("jp-button, button")
      ? w.node
      : w.node.querySelector<HTMLElement>("jp-button, button");
    if (
      !button ||
      (button as HTMLButtonElement).disabled ||
      button.getAttribute("aria-disabled") === "true"
    ) {
      continue;
    }
    const text = button.textContent?.trim() ?? "";
    const tip = button.getAttribute("aria-label") || button.title || "";
    const svg = button.querySelector("svg");
    const pressed = button.getAttribute("aria-pressed");
    items.push({
      label: text || tip || name,
      detail: text && tip && tip !== text ? tip : undefined,
      icon: svg ? iconFromSvg(svg.outerHTML) : extensionIcon,
      active: pressed === "true" || button.classList.contains("lm-mod-toggled"),
      action: () => press(button),
    });
  }
  return items.length ? { title: "Toolbar", items } : null;
}
