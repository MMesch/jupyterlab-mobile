import { Cell } from '@jupyterlab/cells';
import { NotebookPanel } from '@jupyterlab/notebook';
import { LabIcon, extensionIcon } from '@jupyterlab/ui-components';
import { CommandRegistry } from '@lumino/commands';
import { DisposableDelegate, IDisposable } from '@lumino/disposable';
import { ISignal, Signal } from '@lumino/signaling';
import {
  IMobileCellActions,
  IMobileCellButton,
  IMobileCellMenuItem,
  IMobileMenuSection
} from '../tokens';

const byRank = (a: { rank?: number }, b: { rank?: number }) =>
  (a.rank ?? 100) - (b.rank ?? 100);

/** Extra cell buttons and ⋯ entries registered by other extensions. */
export class CellActions implements IMobileCellActions {
  private _buttons = new Map<string, IMobileCellButton>();
  private _items = new Map<string, IMobileCellMenuItem>();
  private _changed = new Signal<IMobileCellActions, void>(this);

  constructor(private _commands: CommandRegistry) {
    // Command state (enabled, toggled) may change any time.
    _commands.commandChanged.connect(() => this._changed.emit());
  }

  get changed(): ISignal<IMobileCellActions, void> {
    return this._changed;
  }

  addButton(button: IMobileCellButton): IDisposable {
    this._buttons.set(button.id, button);
    this._changed.emit();
    return new DisposableDelegate(() => {
      if (this._buttons.get(button.id) === button) {
        this._buttons.delete(button.id);
        this._changed.emit();
      }
    });
  }

  addMenuItem(item: IMobileCellMenuItem): IDisposable {
    this._items.set(item.id, item);
    this._changed.emit();
    return new DisposableDelegate(() => {
      if (this._items.get(item.id) === item) {
        this._items.delete(item.id);
        this._changed.emit();
      }
    });
  }

  remove(id: string): void {
    const had = this._buttons.delete(id) || this._items.delete(id);
    if (had) {
      this._changed.emit();
    }
  }

  refresh(): void {
    this._changed.emit();
  }

  /** How many extra buttons fit in a row. */
  static get maxShown(): number {
    return window.innerWidth < 360 ? 1 : 2;
  }

  private _applies(
    b: IMobileCellButton | IMobileCellMenuItem,
    cell: Cell,
    panel: NotebookPanel
  ): boolean {
    if (b.command) {
      if (!this._commands.hasCommand(b.command)) {
        return false;
      }
      try {
        if (!this._commands.isVisible(b.command, this.args(b, cell, panel))) {
          return false;
        }
      } catch {
        // ignore
      }
    }
    try {
      return b.when ? !!b.when(cell, panel) : true;
    } catch (e) {
      console.warn(`jupyterlab-mobile: cell action ${b.id}: when() failed`, e);
      return false;
    }
  }

  args(b: IMobileCellButton | IMobileCellMenuItem, cell: Cell, panel: NotebookPanel): any {
    try {
      return b.args ? b.args(cell, panel) ?? {} : {};
    } catch {
      return {};
    }
  }

  enabled(b: IMobileCellButton, cell: Cell, panel: NotebookPanel): boolean {
    if (!b.command) {
      return true;
    }
    try {
      return this._commands.isEnabled(b.command, this.args(b, cell, panel));
    } catch {
      return true;
    }
  }

  toggled(b: IMobileCellButton, cell: Cell, panel: NotebookPanel): boolean {
    try {
      if (b.isToggled) {
        return !!b.isToggled(cell, panel);
      }
      return !!b.command && this._commands.isToggled(b.command, this.args(b, cell, panel));
    } catch {
      return false;
    }
  }

  /** Buttons for a cell: those shown in its row, and those moved to ⋯.
   * `active` buttons count only on the active cell. */
  buttonsFor(cell: Cell, panel: NotebookPanel, active: boolean): {
    shown: IMobileCellButton[];
    overflow: IMobileCellButton[];
  } {
    const all = [...this._buttons.values()]
      .filter(b => (b.show === 'always' || active) && this._applies(b, cell, panel))
      .sort(byRank);
    const max = CellActions.maxShown;
    return { shown: all.slice(0, max), overflow: all.slice(max) };
  }

  /** Run a button or menu item for a cell (already made active). */
  run(b: IMobileCellButton | IMobileCellMenuItem, cell: Cell, panel: NotebookPanel): void {
    if (b.execute) {
      b.execute(cell, panel);
    } else if (b.command) {
      void this._commands.execute(b.command, this.args(b, cell, panel));
    }
  }

  /** Sections for the ⋯ sheet: overflowed buttons and menu items. */
  menuFor(
    cell: Cell,
    panel: NotebookPanel,
    activate: () => void
  ): IMobileMenuSection[] {
    const sections = new Map<string, IMobileMenuSection>();
    const add = (title: string, entry: IMobileCellButton | IMobileCellMenuItem) => {
      let s = sections.get(title);
      if (!s) {
        s = { title, items: [] };
        sections.set(title, s);
      }
      s.items.push({
        label: entry.label,
        icon: entry.icon,
        danger: (entry as IMobileCellMenuItem).danger,
        action: () => {
          activate();
          this.run(entry, cell, panel);
        }
      });
    };
    for (const b of this.buttonsFor(cell, panel, true).overflow) {
      add('Actions', b);
    }
    for (const item of [...this._items.values()].sort(byRank)) {
      if (this._applies(item, cell, panel)) {
        add(item.section || 'Actions', item);
      }
    }
    return [...sections.values()];
  }
}

/** Icon from a command argument: a LabIcon name or an SVG string. */
export function iconFrom(id: string, icon: unknown): LabIcon {
  if (typeof icon === 'string' && icon.trim().startsWith('<svg')) {
    return new LabIcon({ name: `jupyterlab-mobile:cell-action-${id}`, svgstr: icon });
  }
  if (typeof icon === 'string' && icon) {
    const found = LabIcon.resolve({ icon });
    if (found instanceof LabIcon) {
      return found;
    }
  }
  return extensionIcon;
}

/** `when` from JSON: { cellType?: [...], kernel?: [...], language?: [...], tags?: [...] }. */
export function whenFrom(spec: any): ((cell: Cell, panel: NotebookPanel) => boolean) | undefined {
  if (!spec || typeof spec !== 'object') {
    return undefined;
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : null);
  const types = list(spec.cellType);
  const kernels = list(spec.kernel);
  const languages = list(spec.language);
  const tags = list(spec.tags);
  return (cell, panel) => {
    if (types && !types.includes(cell.model.type)) {
      return false;
    }
    const kernel = panel.sessionContext.session?.kernel;
    if (kernels && !(kernel && kernels.includes(kernel.name))) {
      return false;
    }
    if (languages) {
      const lang = String((panel.model?.metadata as any)?.language_info?.name ?? '').toLowerCase();
      if (!languages.map(l => l.toLowerCase()).includes(lang)) {
        return false;
      }
    }
    if (tags) {
      const cellTags = (cell.model.getMetadata('tags') as string[] | undefined) ?? [];
      if (!tags.some(t => cellTags.includes(t))) {
        return false;
      }
    }
    return true;
  };
}
