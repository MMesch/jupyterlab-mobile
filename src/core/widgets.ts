import { Widget } from "@lumino/widgets";
import { LabIcon, caretDownIcon, saveIcon } from "@jupyterlab/ui-components";
import { IMobileBadge } from "../tokens";

/** Build a touch-sized button with an icon and an optional visible label. */
export function makeButton(
  icon: LabIcon | null,
  label: string,
  options: { showLabel?: boolean; className?: string; target?: string } = {},
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `jpm-btn ${options.className ?? ""}`.trim();
  btn.setAttribute("aria-label", label);
  btn.title = label;
  if (options.target) {
    btn.dataset.target = options.target;
  }
  if (icon) {
    const host = document.createElement("span");
    host.className = "jpm-btn-icon";
    icon.element({ container: host });
    btn.appendChild(host);
  }
  if (options.showLabel) {
    const span = document.createElement("span");
    span.className = "jpm-btn-label";
    span.textContent = label;
    // Reserves the bold label's width (style/base.css), so a button that
    // turns on doesn't widen and push its neighbours.
    span.dataset.text = label;
    btn.appendChild(span);
  }
  return btn;
}

/**
 * Compact top app bar: document title (tap to switch documents), kernel
 * status chip (tap for kernel actions) and a save button. Replaces the menu
 * bar, the dock tab bar and the notebook toolbar.
 */
/** A plain bell (outline), drawn for this extension; themed like
 * JupyterLab's icons (jp-icon3). */
export const bellIcon = new LabIcon({
  name: "jupyterlab-mobile:bell",
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path class="jp-icon3" fill="none" stroke="#616161" stroke-width="1.8" stroke-linejoin="round" d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.8 2H4.7z"/><path class="jp-icon3" fill="#616161" d="M9.8 19.6h4.4a2.2 2.2 0 0 1-4.4 0zM11 4.2a1 1 0 0 1 2 0v1h-2z"/></svg>',
});

export class MobileHeader extends Widget {
  readonly titleButton: HTMLButtonElement;
  readonly kernelButton: HTMLButtonElement;
  readonly saveButton: HTMLButtonElement;
  readonly badgeButton: HTMLButtonElement;
  private _label: HTMLSpanElement;
  private _dirty: HTMLSpanElement;
  private _kernelName: HTMLSpanElement;
  private _kernelDot: HTMLSpanElement;

  constructor() {
    super();
    this.id = "jpm-header";
    this.addClass("jpm-header");
    this.node.setAttribute("role", "banner");

    this.titleButton = document.createElement("button");
    this.titleButton.type = "button";
    this.titleButton.className = "jpm-title";
    this.titleButton.setAttribute("aria-label", "This document");
    this._label = document.createElement("span");
    this._label.className = "jpm-title-label";
    this._dirty = document.createElement("span");
    this._dirty.className = "jpm-dirty";
    this._dirty.title = "Unsaved changes";
    const caret = document.createElement("span");
    caret.className = "jpm-title-caret";
    caretDownIcon.element({ container: caret });
    this.titleButton.append(this._label, this._dirty, caret);

    this.kernelButton = document.createElement("button");
    this.kernelButton.type = "button";
    this.kernelButton.className = "jpm-kernel";
    this._kernelDot = document.createElement("span");
    this._kernelDot.className = "jpm-kernel-dot";
    this._kernelName = document.createElement("span");
    this._kernelName.className = "jpm-kernel-name";
    this.kernelButton.append(this._kernelDot, this._kernelName);

    this.saveButton = makeButton(saveIcon, "Save", { className: "jpm-save" });

    this.badgeButton = document.createElement("button");
    this.badgeButton.type = "button";
    this.badgeButton.className = "jpm-badge-pill";
    this.badgeButton.style.display = "none";

    this.node.append(
      this.titleButton,
      this.badgeButton,
      this.kernelButton,
      this.saveButton,
    );
  }

  setTitle(label: string, dirty: boolean): void {
    this._label.textContent = label || "JupyterLab";
    this._dirty.style.display = dirty ? "" : "none";
    this.saveButton.classList.toggle("jpm-mod-dirty", dirty);
  }

  setKernel(name: string | null, status: string): void {
    if (name === null) {
      this.kernelButton.style.display = "none";
      return;
    }
    this.kernelButton.style.display = "";
    // "Python 3 (ipykernel)" -> "Python 3": the chip has little room;
    // the full name stays in the tooltip and accessible label.
    this._kernelName.textContent = name.replace(/\s*\([^)]*\)\s*$/, "") || name;
    this.kernelButton.dataset.status = status;
    this.kernelButton.setAttribute("aria-label", `Kernel ${name}, ${status}`);
    this.kernelButton.title = `${name} — ${status}`;
  }

  /** A profile's status badge (e.g. "Autorun"), or null to hide it. */
  setBadge(badge: IMobileBadge | null): void {
    this.badgeButton.style.display = badge ? "" : "none";
    if (badge) {
      this.badgeButton.textContent = badge.label;
      this.badgeButton.setAttribute("aria-label", badge.caption ?? badge.label);
      this.badgeButton.title = badge.caption ?? badge.label;
    }
  }

  setSaveVisible(visible: boolean): void {
    this.saveButton.style.display = visible ? "" : "none";
  }
}

/** Generic horizontal bar of buttons, laid out by the shell's bottom area. */
export class ButtonBar extends Widget {
  constructor(id: string, className: string, role = "toolbar") {
    super();
    this.id = id;
    this.addClass("jpm-bar");
    this.addClass(className);
    this.node.setAttribute("role", role);
  }

  add(btn: HTMLButtonElement): HTMLButtonElement {
    this.node.appendChild(btn);
    return btn;
  }

  setActive(target: string | null): void {
    this.node.querySelectorAll<HTMLElement>("[data-target]").forEach((el) => {
      const on = el.dataset.target === target;
      el.classList.toggle("jpm-mod-active", on);
      if (on) {
        el.setAttribute("aria-current", "page");
      } else {
        el.removeAttribute("aria-current");
      }
    });
  }
}

/** A key of the extra-keys bar. */
export interface IKeybarKey {
  label: string;
  /** KeyboardEvent.key to send (Tab, Escape, ArrowLeft, z, /, ...). */
  key?: string;
  /** Text to insert instead of a key press. */
  text?: string;
  shift?: boolean;
  /** Ctrl (Cmd on Apple platforms), like CodeMirror's "Mod". */
  mod?: boolean;
  /** Use a different key on Apple platforms (redo is Mod-Shift-z there). */
  mac?: { key: string; shift?: boolean };
  aria?: string;
}

/** Keys that phone keyboards hide behind several taps. */
export const KEYBAR_KEYS: IKeybarKey[] = [
  { label: "Esc", key: "Escape", aria: "Escape" },
  { label: "Tab", key: "Tab", aria: "Tab: complete, or indent" },
  {
    label: "⇧Tab",
    key: "Tab",
    shift: true,
    aria: "Shift Tab: show documentation",
  },
  { label: "↶", key: "z", mod: true, aria: "Undo" },
  {
    label: "↷",
    key: "y",
    mod: true,
    mac: { key: "z", shift: true },
    aria: "Redo",
  },
  { label: "←", key: "ArrowLeft", aria: "Cursor left" },
  { label: "→", key: "ArrowRight", aria: "Cursor right" },
  { label: "↑", key: "ArrowUp", aria: "Cursor up" },
  { label: "↓", key: "ArrowDown", aria: "Cursor down" },
  { label: "#⇆", key: "/", mod: true, aria: "Comment or uncomment lines" },
  ...[
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    ":",
    "=",
    "_",
    '"',
    "'",
    "#",
    ".",
    ",",
    "+",
    "-",
    "*",
    "/",
    "<",
    ">",
    "!",
    "|",
    "\\",
    "@",
    "%",
  ].map((c) => ({ label: c, text: c })),
];
