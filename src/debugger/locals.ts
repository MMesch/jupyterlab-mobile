import { IVariable } from "./protocol";

/**
 * The stopped frame's variables, below the cell being stepped through: a
 * short list, with the names the last step changed marked. Tapping a row
 * shows its value in full (the caller's `open`). In a cell's top level
 * (frame `<module>`), only the names this cell binds are listed (the whole
 * namespace is in the Variables drawer); in a function, its locals.
 * It is put in place when Step through is tapped, with room for the names
 * the cell binds; it grows as names appear (never scrolling inside, #23),
 * and is fitted again when the focus changes (into or out of a function).
 */
/** Heights (px) of the title and of a row (style/base.css). */
const TITLE = 34;
const ROW = 37;
/** Rows listed; more are in the Variables drawer. */
const MAX = 12;

export class LocalsPanel {
  readonly node: HTMLElement;
  private _list: HTMLElement;
  private _previous = new Map<string, string>();

  constructor(
    private _open: (v: IVariable) => void,
    private _all?: () => void,
  ) {
    this.node = document.createElement("div");
    this.node.className = "jpm-dbg-locals";
    this.node.setAttribute("role", "region");
    this.node.setAttribute("aria-label", "Variables at this line");
    this._list = document.createElement("div");
    this._list.className = "jpm-dbg-locals-list";
    this.node.appendChild(this._list);
  }

  private _focus = "";

  private _rows = 0;

  /**
   * The list's height: its rows, all of them (no scrolling inside, where a
   * new name would be out of view, #23). Within one focus (the stepped
   * cell's top level, a function) it only grows, as names appear; it is
   * fitted again when the focus changes.
   */
  private _size(focus: string, rows: number): void {
    const n = Math.max(1, Math.min(MAX + 1, rows));
    if (focus !== this._focus) {
      this._focus = focus;
      this._previous.clear(); // another frame's names: nothing counts as changed
      this._rows = n;
    } else if (n > this._rows) {
      this._rows = n;
    } else {
      return;
    }
    this._list.style.height = `${TITLE + this._rows * ROW}px`;
  }

  /** Show `vars` (in order), marking those new or changed since last time;
   * `focus` as for the height. */
  render(title: string, vars: IVariable[], focus = "", max = MAX): void {
    // rows shown: the variables (up to max) and a "more in Variables" line
    this._size(
      focus || `${title}`,
      Math.min(vars.length, max) + (vars.length > max ? 1 : 0),
    );
    this._list.textContent = "";
    const head = document.createElement("div");
    head.className = "jpm-dbg-locals-title";
    const label = document.createElement("span");
    label.textContent = title;
    head.appendChild(label);
    if (this._all) {
      // The whole namespace and the call stack: the Variables drawer.
      const all = document.createElement("button");
      all.type = "button";
      all.className = "jpm-dbg-locals-all";
      all.textContent = "All variables ›";
      all.dataset.action = "dbg-vars";
      all.addEventListener("click", () => this._all?.());
      head.appendChild(all);
    }
    this._list.appendChild(head);
    if (!vars.length) {
      const none = document.createElement("div");
      none.className = "jpm-dbg-locals-none";
      none.textContent = "No variables yet";
      this._list.appendChild(none);
    }
    const now = new Map<string, string>();
    for (const v of vars.slice(0, max)) {
      now.set(v.name, v.value);
      const row = document.createElement("button");
      row.type = "button";
      row.className = "jpm-dbg-locals-row";
      const changed =
        this._previous.size > 0 && this._previous.get(v.name) !== v.value;
      row.classList.toggle("jpm-mod-changed", changed);
      const name = document.createElement("span");
      name.className = "jpm-dbg-locals-name";
      name.textContent = v.name;
      const value = document.createElement("span");
      value.className = "jpm-dbg-locals-value";
      value.textContent = v.value;
      const type = document.createElement("span");
      type.className = "jpm-dbg-locals-type";
      type.textContent = v.type ?? "";
      row.append(name, value, type);
      row.setAttribute(
        "aria-label",
        `${v.name} = ${v.value}${changed ? ", changed" : ""}`,
      );
      row.addEventListener("click", () => this._open(v));
      this._list.appendChild(row);
    }
    if (vars.length > max) {
      const more = document.createElement("div");
      more.className = "jpm-dbg-locals-none";
      more.textContent = `${vars.length - max} more in Variables`;
      this._list.appendChild(more);
    }
    for (const v of vars) {
      now.set(v.name, v.value);
    }
    this._previous = now;
  }

  /** Before the first stop: the panel, its height already reserved, saying
   * it waits (so nothing below moves when the stop comes). */
  waiting(focus: string, rows: number): void {
    this._focus = "";
    this._rows = 0;
    this._size(focus, rows);
    this.render("Variables so far", [], focus);
    const none = this._list.querySelector(".jpm-dbg-locals-none");
    if (none) {
      none.textContent = "Waiting for the first line…";
    }
    this.node.classList.add("jpm-mod-stale");
  }

  /** A new run: nothing counts as changed on its first stop. */
  reset(): void {
    this._previous.clear();
    this._focus = "";
    this._rows = 0;
  }
}
