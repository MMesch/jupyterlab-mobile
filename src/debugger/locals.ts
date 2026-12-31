import { IVariable } from "./protocol";

/**
 * The stopped frame's variables, below the cell being stepped through: a
 * short list, with the names the last step changed marked. Tapping a row
 * shows its value in full (the caller's `open`). In a cell's top level
 * (frame `<module>`), only the names this cell binds are listed (the whole
 * namespace is in the Variables drawer); in a function, its locals.
 * Its height is fixed (it scrolls inside), and it is put in place when Step
 * through is tapped: the cells below move once then, never while stepping.
 */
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

  /** Show `vars` (in order), marking those new or changed since last time. */
  render(title: string, vars: IVariable[], max = 12): void {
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
  waiting(): void {
    this.render("Variables so far", []);
    const none = this._list.querySelector(".jpm-dbg-locals-none");
    if (none) {
      none.textContent = "Waiting for the first line…";
    }
    this.node.classList.add("jpm-mod-stale");
  }

  /** A new run: nothing counts as changed on its first stop. */
  reset(): void {
    this._previous.clear();
  }
}
