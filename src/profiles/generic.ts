import {
  LabIcon,
  addIcon,
  bugIcon,
  buildIcon,
  clearIcon,
  copyIcon,
  deleteIcon,
  editIcon,
  ellipsesIcon,
  listIcon,
  redoIcon,
  refreshIcon,
  runIcon,
  saveIcon,
  searchIcon,
  stopIcon,
  undoIcon,
} from "@jupyterlab/ui-components";
import { CommandRegistry } from "@lumino/commands";
import { Widget } from "@lumino/widgets";
import {
  IMobileAction,
  IMobileLayout,
  IMobileMenuItem,
  IMobileMenuSection,
  IMobileProfile,
} from "../tokens";

/** Visible buttons in the action bar before the rest go to "Tools". */
const MAX_ACTIONS = 4;

interface IToolbarEntry {
  action: IMobileAction | null;
  /** A widget we can't turn into a button (dropdown, text, status). */
  custom: boolean;
}

/**
 * Any document without a dedicated profile: its own toolbar, turned into
 * the mobile action bar. Command buttons map to their commands; plain
 * buttons are pressed on the user's behalf. If the toolbar holds things that
 * are not buttons (a dropdown, a kernel picker), the toolbar is kept visible
 * so nothing becomes unreachable, and its buttons are also offered in the
 * More sheet.
 */
export class GenericProfile implements IMobileProfile {
  readonly id = "generic";
  readonly rank = -1000;
  private _hidden = new Set<Widget>();
  /** Re-hide toolbars that their app shows again (JupyterGIS does). */
  private _watchers = new Map<Widget, MutationObserver>();
  /** Toolbars the user asked to see again. */
  private _forced = new WeakSet<Widget>();
  private _pending = 0;

  constructor(
    private _commands: CommandRegistry,
    private _layout: IMobileLayout,
  ) {
    // Toolbar buttons enable and toggle with their commands.
    _commands.commandChanged.connect(() => {
      if (!this._pending && _layout.isActive) {
        this._pending = requestAnimationFrame(() => {
          this._pending = 0;
          _layout.refresh();
        });
      }
    });
  }

  matches(): boolean {
    return true;
  }

  /** A code console runs its prompt with the key bar's Run (JupyterLab's
   * Shift+Enter, which a phone keyboard can't type; Enter adds a line). */
  keyboardRun(w: Widget): (() => void) | null {
    if (!w.node.querySelector(".jp-CodeConsole")) {
      return null;
    }
    return () => void this._commands.execute("console:run-forced");
  }

  setup(w: Widget): void {
    const toolbar = this._toolbar(w);
    if (!toolbar || toolbar.isHidden) {
      return;
    }
    const entries = this._entries(w);
    const actions = entries.filter((e) => e.action).length;
    const custom = entries.some((e) => e.custom);
    // Replace the toolbar only when every item has a mobile equivalent.
    if (actions && !custom && !this._forced.has(w)) {
      this._hide(w, toolbar);
    }
  }

  private _hide(w: Widget, toolbar: Widget): void {
    toolbar.hide();
    this._hidden.add(w);
    if (!this._watchers.has(w)) {
      const obs = new MutationObserver(() => {
        if (this._hidden.has(w) && !toolbar.isHidden && !toolbar.isDisposed) {
          toolbar.hide();
        }
      });
      obs.observe(toolbar.node, {
        attributes: true,
        attributeFilter: ["class"],
      });
      this._watchers.set(w, obs);
    }
  }

  teardown(w: Widget): void {
    this._watchers.get(w)?.disconnect();
    this._watchers.delete(w);
    if (this._hidden.delete(w) && !w.isDisposed) {
      this._toolbar(w)?.show();
    }
  }

  actions(w: Widget): IMobileAction[] {
    if (!this._hidden.has(w)) {
      // The real toolbar is showing; don't repeat it.
      return [];
    }
    const actions = this._entries(w)
      .map((e) => e.action)
      .filter((a): a is IMobileAction => !!a);
    if (actions.length <= MAX_ACTIONS + 1) {
      return actions;
    }
    return [
      ...actions.slice(0, MAX_ACTIONS),
      {
        id: "generic-tools",
        label: "Tools",
        caption: "More tools for this document",
        icon: ellipsesIcon,
        execute: () =>
          this._layout.openSheet("Tools", [
            { items: actions.slice(MAX_ACTIONS).map((a) => this._asItem(a)) },
          ]),
      },
    ];
  }

  menu(w: Widget): IMobileMenuSection[] {
    const toolbar = this._toolbar(w);
    if (!toolbar) {
      return [];
    }
    const actions = this._entries(w)
      .map((e) => e.action)
      .filter((a): a is IMobileAction => !!a);
    if (!actions.length && !this._entries(w).some((e) => e.custom)) {
      return [];
    }
    const hidden = this._hidden.has(w);
    // The tools are either in the action bar or in the document's own
    // toolbar on screen; More only switches between the two.
    const items: IMobileMenuItem[] = [];
    items.push({
      label: hidden ? "Show document toolbar" : "Hide document toolbar",
      icon: buildIcon,
      action: () => {
        if (hidden) {
          this._forced.add(w);
          this.teardown(w);
        } else {
          this._forced.delete(w);
          this._hide(w, toolbar);
        }
        this._layout.refresh();
      },
    });
    return [{ title: "Document tools", items }];
  }

  private _asItem(a: IMobileAction): IMobileMenuItem {
    return {
      label: a.longLabel ?? a.label,
      icon: a.icon,
      active: a.isToggled?.(),
      action: a.execute,
    };
  }

  private _toolbar(w: Widget): Widget | null {
    const t = (w as any).toolbar;
    return t instanceof Widget ? t : null;
  }

  /** Read the document toolbar's items. */
  private _entries(w: Widget): IToolbarEntry[] {
    const toolbar = this._toolbar(w);
    if (!toolbar) {
      return [];
    }
    const out: IToolbarEntry[] = [];
    // A narrow ReactiveToolbar moves overflowing items into a popup.
    const popup: Widget | undefined = (toolbar as any).popupOpener?.popup;
    const items = [
      ...Array.from(toolbar.children()),
      ...(popup ? Array.from(popup.children()) : []),
    ];
    let i = 0;
    for (const item of items) {
      i++;
      const node = item.node;
      if (
        node.classList.contains("jp-Toolbar-spacer") ||
        node.classList.contains("jp-Toolbar-kernelStatus") ||
        node.classList.contains("jp-Toolbar-responsive-opener") ||
        (item.isHidden && !this._hidden.has(w))
      ) {
        continue;
      }
      const commandId: string | undefined =
        (item as any).commandId ||
        node.querySelector("[data-command]")?.getAttribute("data-command") ||
        undefined;
      if (commandId && this._commands.hasCommand(commandId)) {
        if (!this._commands.isVisible(commandId)) {
          continue;
        }
        const icon = this._commands.icon(commandId);
        const label =
          this._commands.label(commandId) ||
          this._commands.caption(commandId) ||
          commandId;
        out.push({
          custom: false,
          action: {
            id: `cmd:${commandId}`,
            label: shortLabel(label),
            longLabel: label.replace(/\.$/, ""),
            caption: this._commands.caption(commandId) || label,
            icon: icon instanceof LabIcon ? icon : iconFor(commandId, label),
            execute: () => void this._commands.execute(commandId),
            isToggled: this._commands.isToggleable(commandId)
              ? () => this._commands.isToggled(commandId)
              : undefined,
            isEnabled: () => this._commands.isEnabled(commandId),
          },
        });
        continue;
      }
      const button = node.matches("button, jp-button")
        ? node
        : (node.querySelector("button, jp-button") as HTMLElement | null);
      const text =
        button?.getAttribute("aria-label") ||
        button?.getAttribute("title") ||
        node.getAttribute("title") ||
        button?.textContent?.trim() ||
        "";
      const onlyButton =
        !!button &&
        node.querySelectorAll("button, jp-button, select, input").length <= 1 &&
        !node.querySelector("select, input");
      if (button && text && onlyButton) {
        const icon = (item as any).props?.icon;
        out.push({
          custom: false,
          action: {
            id: `btn:${i}:${text}`,
            label: shortLabel(text),
            longLabel: text.replace(/\.$/, ""),
            caption: text,
            icon: icon instanceof LabIcon ? icon : iconFor("", text),
            // The original button still works while its toolbar is hidden.
            execute: () => pressHidden(button),
            isToggled:
              button.getAttribute("aria-pressed") !== null
                ? () => button.getAttribute("aria-pressed") === "true"
                : undefined,
          },
        });
        continue;
      }
      // Something that isn't a single button: keep the real toolbar.
      if (node.textContent?.trim() || node.querySelector("select, input")) {
        out.push({ action: null, custom: true });
      }
    }
    return out;
  }
}

/** Toolbar labels are often long tooltips; keep the first words. */
function shortLabel(text: string): string {
  const clean = text.replace(/\s*\(.*?\)\s*$/, "").trim();
  const words = clean.split(/\s+/);
  return words.length > 2 ? words.slice(0, 2).join(" ") : clean;
}

/**
 * Press a button of a hidden toolbar. A menu it opens is anchored to the
 * hidden button (top-left of the screen); move it above the action the user
 * tapped instead.
 */
function pressHidden(button: HTMLElement): void {
  const tapped = document.activeElement?.closest?.("#jpm-cellbar .jpm-btn");
  const anchor = (
    tapped ?? document.getElementById("jpm-cellbar")
  )?.getBoundingClientRect();
  const before = new Set(document.querySelectorAll(".lm-Menu"));
  button.click();
  requestAnimationFrame(() => {
    const menu = [...document.querySelectorAll<HTMLElement>(".lm-Menu")].find(
      (m) => !before.has(m),
    );
    if (!menu || !anchor) {
      return;
    }
    const r = menu.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(anchor.left, window.innerWidth - r.width - 8),
    );
    const top = Math.max(8, anchor.top - r.height - 8);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  });
}

/** Toolbar items whose command has no icon of its own (the console's Run,
 * Restart, Clear): one from what it does, so they don't all look the same
 * (issue #19); a list icon when nothing fits. */
const GUESSES: [RegExp, LabIcon][] = [
  [/restart|reload|refresh/, refreshIcon],
  [/interrupt|\bstop\b|shutdown/, stopIcon],
  [/debug/, bugIcon],
  [/clear/, clearIcon],
  [/\brun|execute/, runIcon],
  [/save/, saveIcon],
  [/undo/, undoIcon],
  [/redo/, redoIcon],
  [/delete|remove/, deleteIcon],
  [/copy|duplicate/, copyIcon],
  [/\bedit|rename/, editIcon],
  [/search|find/, searchIcon],
  [/\badd\b|\bnew\b|insert|create/, addIcon],
];

export function iconFor(commandId: string, label: string): LabIcon {
  const text = `${commandId} ${label}`.toLowerCase().replace(/[:-]/g, " ");
  return GUESSES.find(([re]) => re.test(text))?.[1] ?? listIcon;
}
