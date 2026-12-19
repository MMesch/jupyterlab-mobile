import { CommandRegistry } from '@lumino/commands';
import { ReadonlyPartialJSONObject } from '@lumino/coreutils';
import { LabIcon } from '@jupyterlab/ui-components';

/**
 * One row in a bottom sheet. It either runs a JupyterLab command or a callback.
 */
export interface ISheetItem {
  label: string;
  icon?: LabIcon;
  detail?: string;
  command?: string;
  args?: ReadonlyPartialJSONObject;
  action?: () => void;
  active?: boolean;
  danger?: boolean;
  /** Render a custom row instead of a button (e.g. a stepper). */
  render?: () => HTMLElement;
  /** Optional secondary button on the right of the row (e.g. close a tab). */
  trailing?: { icon: LabIcon; label: string; action: () => void };
}

export interface ISheetSection {
  title?: string;
  items: ISheetItem[];
}

/**
 * A modal bottom sheet: the mobile replacement for menus and context menus.
 * Rows are at least 48px tall, the sheet respects the safe-area inset and it
 * closes on backdrop tap, Escape, or a downward swipe on the grab handle.
 */
export class BottomSheet {
  private static _current: BottomSheet | null = null;
  private _backdrop: HTMLElement | null = null;
  private _previousFocus: Element | null = null;
  private _sheet: HTMLElement | null = null;

  constructor(
    private _commands: CommandRegistry,
    private _title: string,
    private _sections: ISheetSection[]
  ) {}

  static closeAll(): void {
    BottomSheet._current?.close();
  }

  static get isOpen(): boolean {
    return BottomSheet._current !== null;
  }

  open(): void {
    BottomSheet.closeAll();
    BottomSheet._current = this;
    this._previousFocus = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.className = 'jpm-sheet-backdrop';
    backdrop.addEventListener('click', e => {
      if (e.target === backdrop) {
        this.close();
      }
    });

    const sheet = document.createElement('div');
    sheet.className = 'jpm-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', this._title);
    sheet.tabIndex = -1;

    const handle = document.createElement('div');
    handle.className = 'jpm-sheet-handle';
    sheet.appendChild(handle);
    this._enableSwipeToClose(handle, sheet);

    const header = document.createElement('div');
    header.className = 'jpm-sheet-title';
    header.textContent = this._title;
    sheet.appendChild(header);

    const body = document.createElement('div');
    body.className = 'jpm-sheet-body';
    for (const section of this._sections) {
      const items = section.items.filter(
        i => !i.command || this._commands.hasCommand(i.command)
      );
      if (!items.length) {
        continue;
      }
      if (section.title) {
        const h = document.createElement('div');
        h.className = 'jpm-sheet-section';
        h.textContent = section.title;
        body.appendChild(h);
      }
      for (const item of items) {
        body.appendChild(this._renderItem(item));
      }
    }
    sheet.appendChild(body);
    backdrop.appendChild(sheet);
    document.body.appendChild(backdrop);
    this._backdrop = backdrop;

    // On the document, not the sheet: focus can land on <body> (e.g. after
    // a row is removed) and Escape must still close the sheet.
    document.addEventListener('keydown', this._onKeydown, true);
    this._sheet = sheet;
    requestAnimationFrame(() => {
      backdrop.classList.add('jpm-mod-open');
      // Focus the sheet itself so screen readers and keyboards land inside
      // it, without drawing a focus ring on the first row for touch users.
      sheet.focus({ preventScroll: true });
    });
  }

  close(): void {
    if (!this._backdrop) {
      return;
    }
    const el = this._backdrop;
    this._backdrop = null;
    if (BottomSheet._current === this) {
      BottomSheet._current = null;
    }
    document.removeEventListener('keydown', this._onKeydown, true);
    el.classList.remove('jpm-mod-open');
    window.setTimeout(() => el.remove(), 180);
    if (this._previousFocus instanceof HTMLElement) {
      this._previousFocus.focus({ preventScroll: true });
    }
  }

  private _renderItem(item: ISheetItem): HTMLElement {
    if (item.render) {
      return item.render();
    }
    const row = document.createElement('div');
    row.className = 'jpm-sheet-row';

    const btn = document.createElement('button');
    btn.className = 'jpm-sheet-item';
    if (item.active) {
      btn.classList.add('jpm-mod-active');
    }
    if (item.danger) {
      btn.classList.add('jpm-mod-danger');
    }
    const enabled =
      !item.command || this._commands.isEnabled(item.command, item.args ?? {});
    btn.disabled = !enabled;

    const iconHost = document.createElement('span');
    iconHost.className = 'jpm-sheet-icon';
    if (item.icon) {
      item.icon.element({ container: iconHost });
    }
    btn.appendChild(iconHost);

    const text = document.createElement('span');
    text.className = 'jpm-sheet-label';
    text.textContent = item.label;
    if (item.detail) {
      const d = document.createElement('span');
      d.className = 'jpm-sheet-detail';
      d.textContent = item.detail;
      text.appendChild(d);
    }
    btn.appendChild(text);

    btn.addEventListener('click', () => {
      this.close();
      if (item.action) {
        item.action();
      } else if (item.command) {
        void this._commands.execute(item.command, item.args ?? {});
      }
    });
    row.appendChild(btn);

    if (item.trailing) {
      const t = item.trailing;
      const tb = document.createElement('button');
      tb.className = 'jpm-sheet-trailing';
      tb.setAttribute('aria-label', t.label);
      tb.title = t.label;
      t.icon.element({ container: tb });
      tb.addEventListener('click', e => {
        e.stopPropagation();
        t.action();
        row.remove();
        this._sheet?.focus({ preventScroll: true });
      });
      row.appendChild(tb);
    }
    return row;
  }

  private _onKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  private _enableSwipeToClose(handle: HTMLElement, sheet: HTMLElement): void {
    let startY: number | null = null;
    handle.addEventListener('pointerdown', e => {
      startY = e.clientY;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', e => {
      if (startY !== null) {
        const dy = Math.max(0, e.clientY - startY);
        sheet.style.transform = `translateY(${dy}px)`;
      }
    });
    const end = (e: PointerEvent) => {
      if (startY === null) {
        return;
      }
      const dy = e.clientY - startY;
      startY = null;
      sheet.style.transform = '';
      if (dy > 80) {
        this.close();
      }
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
}
