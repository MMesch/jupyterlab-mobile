import { IVariable } from "./protocol";

/**
 * The stopped frame's variables, below the cell being stepped through: a
 * short list, with the names the last step changed marked. Tapping a row
 * shows its value in full (the caller's `open`). In a cell's top level
 * (frame `<module>`), only the names this cell binds are listed (the whole
 * namespace is in the Variables drawer); in a function, its locals.
 * It is put in place when Step through is tapped, with room for the names
 * the cell binds; its height changes only when the focus does (into or out
 * of a function), and it scrolls inside beyond four rows.
 */
/** Heights (px) of the title and of a row (style/base.css). */
const TITLE = 34;
const ROW = 37;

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

  /**
   * The list's height: its rows (at least one, at most four; more scroll
   * inside). It is set only when the focus changes (`focus`: the stepped
   * cell's top level, a function), so stepping never moves what is below.
   */
  private _size(focus: string, rows: number): void {
    if (focus === this._focus) {
      return;
    }
    this._focus = focus;
    this._previous.clear(); // another frame's names: nothing counts as changed
    const n = Math.max(1, Math.min(4, rows));
    this._list.style.height = `${TITLE + n * ROW}px`;
  }

  /** Show `vars` (in order), marking those new or changed since last time;
   * `focus` as for the height. */
  render(title: string, vars: IVariable[], focus = "", max = 12): void {
    this._size(focus || `${title}`, vars.length);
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
  }
}
