/**
 * The debugger's bottom drawer: Variables (a lazy tree), Call stack, and a
 * value shown in full. Not modal: it sits just above the bottom bars, so
 * the step bar stays usable and the current line stays visible above it.
 */
import { IDerivationNode, IStackFrame, IVariable } from "./protocol";
import { DebugSession, PAGE } from "./session";

export type DrawerTab = "variables" | "stack" | "value" | "how";

/** "How was this computed?": the tree, fetched a level at a time. */
export interface IDerivationView {
  root: IDerivationNode;
  nodes: IDerivationNode[];
  /** The children of a node (null: failed). */
  expand(id: string): Promise<IDerivationNode[] | null>;
  /** Scroll to a node's place and mark its line. */
  reveal(node: IDerivationNode): void;
}

export interface IValueView {
  title: string;
  type: string;
  text: string;
  /** Rich data from richInspectVariables (text/plain, text/html, image/png). */
  data?: Record<string, any>;
}

export interface IDrawerHooks {
  /** The frame the drawer shows (null when not stopped). */
  frame(): IStackFrame | null;
  frames(): IStackFrame[];
  selectFrame(frame: IStackFrame): void;
  /** Where the bars start, in px from the top of the window. */
  bottom(): number;
  richRendering(): boolean;
}

export class DebugDrawer {
  readonly node: HTMLElement;
  private _tabs: HTMLElement;
  private _body: HTMLElement;
  private _tab: DrawerTab = "variables";
  private _value: IValueView | null = null;
  private _how: IDerivationView | null = null;
  private _open = false;
  private _full = false;
  private _generation = 0;

  constructor(
    private _session: DebugSession,
    private _hooks: IDrawerHooks,
  ) {
    const node = document.createElement("section");
    node.className = "jpm-dbg-drawer";
    node.setAttribute("aria-label", "Debugger");
    node.hidden = true;

    const handle = document.createElement("div");
    handle.className = "jpm-dbg-handle";
    handle.setAttribute("role", "button");
    handle.setAttribute("aria-label", "Resize or close");
    this._drag(handle);
    node.appendChild(handle);

    const tabs = document.createElement("div");
    tabs.className = "jpm-dbg-tabs";
    tabs.setAttribute("role", "tablist");
    for (const [id, label] of [
      ["variables", "Variables"],
      ["stack", "Call stack"],
      ["value", "Value"],
      ["how", "How"],
    ] as [DrawerTab, string][]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "jpm-dbg-tab";
      b.dataset.tab = id;
      b.setAttribute("role", "tab");
      b.textContent = label;
      b.addEventListener("click", () => this.show(id));
      tabs.appendChild(b);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "jpm-dbg-close";
    close.setAttribute("aria-label", "Close");
    close.textContent = "×";
    close.addEventListener("click", () => this.close());
    tabs.appendChild(close);
    node.appendChild(tabs);

    const body = document.createElement("div");
    body.className = "jpm-dbg-body";
    node.appendChild(body);

    this.node = node;
    this._tabs = tabs;
    this._body = body;
    document.body.appendChild(node);
    window.addEventListener("resize", this._place);
  }

  get isOpen(): boolean {
    return this._open;
  }

  get tab(): DrawerTab {
    return this._tab;
  }

  dispose(): void {
    window.removeEventListener("resize", this._place);
    this.node.remove();
  }

  /** Open on a tab (Variables by default). */
  show(tab: DrawerTab = this._tab): void {
    this._tab = tab;
    this._open = true;
    this.node.hidden = false;
    this._place();
    this.refresh();
  }

  /** "How was this computed?" for a value: its derivation tree. */
  showDerivation(view: IDerivationView): void {
    this._how = view;
    this.show("how");
  }

  /** Show a value in full (a tapped inline value). */
  showValue(value: IValueView): void {
    this._value = value;
    this.show("value");
  }

  close(): void {
    this._open = false;
    this.node.hidden = true;
    this._generation++;
  }

  toggle(): void {
    if (this._open) {
      this.close();
    } else {
      this.show();
    }
  }

  /** Re-render the current tab (a new stop, a frame change). */
  refresh(): void {
    if (!this._open) {
      return;
    }
    for (const b of this._tabs.querySelectorAll<HTMLElement>(".jpm-dbg-tab")) {
      const on = b.dataset.tab === this._tab;
      b.classList.toggle("jpm-mod-active", on);
      b.setAttribute("aria-selected", String(on));
      if (b.dataset.tab === "value") {
        b.hidden = !this._value;
      }
      if (b.dataset.tab === "how") {
        b.hidden = !this._how;
      }
    }
    const gen = ++this._generation;
    this._body.textContent = "";
    if (this._tab === "variables") {
      void this._renderVariables(gen);
    } else if (this._tab === "stack") {
      this._renderStack();
    } else if (this._tab === "how") {
      this._renderHow();
    } else {
      this._renderValue();
    }
  }

  private _place = (): void => {
    const bottom = Math.max(0, window.innerHeight - this._hooks.bottom());
    this.node.style.bottom = `${bottom}px`;
    const avail = window.innerHeight - bottom;
    this.node.style.height = `${Math.round(avail * (this._full ? 0.85 : 0.45))}px`;
  };

  private _note(text: string): void {
    const p = document.createElement("div");
    p.className = "jpm-dbg-note";
    p.textContent = text;
    this._body.appendChild(p);
  }

  private async _renderVariables(gen: number): Promise<void> {
    const frame = this._hooks.frame();
    if (!frame) {
      this._note("Variables show here when the code stops at a breakpoint.");
      return;
    }
    const scopes = await this._session.scopes(frame.id);
    if (gen !== this._generation) {
      return;
    }
    if (!scopes.length) {
      this._note("No variables.");
      return;
    }
    scopes.forEach((scope, i) => {
      const section = document.createElement("div");
      section.className = "jpm-dbg-scope";
      const head = document.createElement("button");
      head.type = "button";
      head.className = "jpm-dbg-scope-head";
      head.textContent = scope.name;
      const list = document.createElement("div");
      list.className = "jpm-dbg-list";
      section.append(head, list);
      this._body.appendChild(section);
      // Locals open, the rest on demand (and not when "expensive").
      let loaded = false;
      const load = () => {
        loaded = true;
        void this._fill(list, scope.variablesReference, frame.id, gen);
      };
      const expanded = i === 0 && !scope.expensive;
      head.setAttribute("aria-expanded", String(expanded));
      if (expanded) {
        load();
      } else {
        list.hidden = true;
      }
      head.addEventListener("click", () => {
        const open = list.hidden;
        list.hidden = !open;
        head.setAttribute("aria-expanded", String(open));
        if (open && !loaded) {
          load();
        }
      });
    });
  }

  /**
   * Fill a list with a variable's children. Large ones (by the kernel's
   * indexedVariables/namedVariables hints) are fetched a page at a time;
   * others in one request, rendered a page at a time.
   */
  private async _fill(
    list: HTMLElement,
    ref: number,
    frameId: number,
    gen: number,
    size?: number,
  ): Promise<void> {
    const paged = (size ?? 0) > PAGE;
    let start = 0;
    let all: IVariable[] | null = null;
    const page = async (): Promise<void> => {
      let vars: IVariable[];
      if (paged) {
        vars = await this._session.variables(ref, start, PAGE);
      } else {
        all = all ?? (await this._session.variables(ref));
        vars = all.slice(start, start + PAGE);
      }
      if (gen !== this._generation) {
        return;
      }
      for (const v of vars) {
        list.appendChild(this._row(v, frameId, gen));
      }
      start += vars.length;
      const more = paged
        ? vars.length === PAGE && start < (size ?? 0)
        : start < (all?.length ?? 0);
      if (more) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "jpm-dbg-more";
        btn.textContent = "Show more";
        btn.addEventListener("click", () => {
          btn.remove();
          void page();
        });
        list.appendChild(btn);
      }
      if (!start) {
        const empty = document.createElement("div");
        empty.className = "jpm-dbg-note";
        empty.textContent = "Empty";
        list.appendChild(empty);
      }
    };
    await page();
  }

  private _row(v: IVariable, frameId: number, gen: number): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "jpm-dbg-var";
    const row = document.createElement("button");
    row.type = "button";
    row.className = "jpm-dbg-row";
    const expandable = v.variablesReference > 0;
    row.classList.toggle("jpm-mod-expandable", expandable);
    const name = document.createElement("span");
    name.className = "jpm-dbg-name";
    name.textContent = v.name;
    const type = document.createElement("span");
    type.className = "jpm-dbg-type";
    type.textContent = v.type ?? "";
    const value = document.createElement("span");
    value.className = "jpm-dbg-val";
    value.textContent = v.value;
    row.append(name, type, value);
    wrap.appendChild(row);
    let children: HTMLElement | null = null;
    row.addEventListener("click", () => {
      if (!expandable) {
        this.showValue({ title: v.name, type: v.type ?? "", text: v.value });
        void this._rich(v.evaluateName ?? v.name, frameId);
        return;
      }
      if (!children) {
        children = document.createElement("div");
        children.className = "jpm-dbg-list jpm-dbg-children";
        wrap.appendChild(children);
        void this._fill(
          children,
          v.variablesReference,
          frameId,
          gen,
          (v.indexedVariables ?? 0) + (v.namedVariables ?? 0),
        );
        row.setAttribute("aria-expanded", "true");
      } else {
        children.hidden = !children.hidden;
        row.setAttribute("aria-expanded", String(!children.hidden));
      }
    });
    // Long press: the value in full, even for containers.
    let timer = 0;
    row.addEventListener("pointerdown", () => {
      timer = window.setTimeout(() => {
        timer = 0;
        this.showValue({ title: v.name, type: v.type ?? "", text: v.value });
        void this._rich(v.evaluateName ?? v.name, frameId);
      }, 550);
    });
    const cancel = () => {
      window.clearTimeout(timer);
    };
    row.addEventListener("pointerup", cancel);
    row.addEventListener("pointercancel", cancel);
    row.addEventListener("pointerleave", cancel);
    return wrap;
  }

  private async _rich(name: string, frameId: number): Promise<void> {
    if (!this._hooks.richRendering() || !/^[A-Za-z_][\w.]*$/.test(name)) {
      return;
    }
    const value = this._value;
    const body = await this._session.richInspect(name, frameId);
    if (body?.data && this._value === value && value) {
      this._value = { ...value, data: body.data };
      if (this._tab === "value") {
        this.refresh();
      }
    }
  }

  private _renderStack(): void {
    const frames = this._hooks.frames();
    if (!frames.length) {
      this._note("The call stack shows here when the code stops.");
      return;
    }
    const current = this._hooks.frame();
    for (const f of frames) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "jpm-dbg-frame";
      b.classList.toggle("jpm-mod-active", f.id === current?.id);
      const name = document.createElement("span");
      name.className = "jpm-dbg-name";
      name.textContent = f.name;
      const where = document.createElement("span");
      where.className = "jpm-dbg-type";
      const file = (f.source?.path ?? "").split("/").pop() ?? "";
      where.textContent = `${file}:${f.line}`;
      b.append(name, where);
      b.addEventListener("click", () => {
        this._hooks.selectFrame(f);
        this.show("variables");
      });
      this._body.appendChild(b);
    }
  }

  private _renderHow(): void {
    const how = this._how;
    if (!how) {
      this._note("Tap a value's type, then How was this computed?");
      return;
    }
    const list = document.createElement("div");
    list.className = "jpm-dbg-how";
    list.setAttribute("role", "tree");
    list.appendChild(this._howRow(how, how.root, 0, true));
    for (const n of how.nodes) {
      list.appendChild(this._howRow(how, n, 1, false));
    }
    this._body.appendChild(list);
  }

  /** One node: `label = value`, its code, a chevron when it has children
   * (fetched when opened, shown below it one level in). A tap on a node
   * with a place scrolls there and marks the line; on one without, opens it. */
  private _howRow(
    how: IDerivationView,
    n: IDerivationNode,
    depth: number,
    open: boolean,
  ): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "jpm-dbg-how-node";
    wrap.setAttribute("role", "treeitem");
    const row = document.createElement("div");
    row.className = "jpm-dbg-how-row";
    row.dataset.kind = n.kind ?? "value";
    row.style.paddingLeft = `${8 + depth * 16}px`;
    const chevron = document.createElement("button");
    chevron.type = "button";
    chevron.className = "jpm-dbg-how-chevron";
    chevron.hidden = !n.expandable || depth === 0;
    chevron.setAttribute("aria-label", "Show how it was computed");
    chevron.textContent = "›";
    const kind = document.createElement("span");
    kind.className = "jpm-dbg-how-kind";
    kind.textContent = KIND[n.kind ?? "value"] ?? "=";
    kind.title = n.kind ?? "value";
    const text = document.createElement("button");
    text.type = "button";
    text.className = "jpm-dbg-how-text";
    const label = document.createElement("span");
    label.className = "jpm-dbg-name";
    label.textContent = n.label;
    text.appendChild(label);
    if (n.value !== undefined && n.value !== "") {
      const value = document.createElement("span");
      value.className = "jpm-dbg-value-text";
      value.textContent = ` = ${n.value}`;
      text.appendChild(value);
    }
    if (n.code) {
      const code = document.createElement("span");
      code.className = "jpm-dbg-how-code";
      code.textContent = n.code;
      text.appendChild(code);
    }
    row.append(chevron, kind, text);
    wrap.appendChild(row);
    const kids = document.createElement("div");
    kids.className = "jpm-dbg-how-kids";
    wrap.appendChild(kids);
    let loaded = open;
    const toggle = async () => {
      const opening = !wrap.classList.contains("jpm-mod-open");
      wrap.classList.toggle("jpm-mod-open", opening);
      chevron.setAttribute("aria-expanded", String(opening));
      kids.hidden = !opening;
      if (opening && !loaded) {
        loaded = true;
        const busy = document.createElement("div");
        busy.className = "jpm-dbg-note";
        busy.textContent = "…";
        kids.appendChild(busy);
        const children = await how.expand(n.id);
        busy.remove();
        if (!children) {
          loaded = false;
          const err = document.createElement("div");
          err.className = "jpm-dbg-note";
          err.textContent = "Couldn't ask the kernel.";
          kids.appendChild(err);
          return;
        }
        for (const c of children) {
          kids.appendChild(this._howRow(how, c, depth + 1, false));
        }
      }
    };
    if (open) {
      wrap.classList.add("jpm-mod-open");
    }
    chevron.addEventListener("click", () => void toggle());
    text.addEventListener("click", () => {
      if (n.source) {
        how.reveal(n);
      } else if (n.expandable && depth > 0) {
        void toggle();
      }
    });
    return wrap;
  }

  private _renderValue(): void {
    const v = this._value;
    if (!v) {
      this._note("Tap a value to see it in full.");
      return;
    }
    const head = document.createElement("div");
    head.className = "jpm-dbg-value-head";
    const name = document.createElement("span");
    name.className = "jpm-dbg-name";
    name.textContent = v.title;
    const type = document.createElement("span");
    type.className = "jpm-dbg-type";
    type.textContent = v.type;
    head.append(name, type);
    this._body.appendChild(head);
    const png = v.data?.["image/png"];
    if (typeof png === "string") {
      const img = document.createElement("img");
      img.className = "jpm-dbg-image";
      img.alt = v.title;
      img.src = `data:image/png;base64,${png}`;
      this._body.appendChild(img);
    }
    const pre = document.createElement("pre");
    pre.className = "jpm-dbg-full";
    pre.textContent =
      typeof v.data?.["text/plain"] === "string"
        ? v.data["text/plain"]
        : v.text;
    this._body.appendChild(pre);
  }

  /**
   * Drag by the handle: the drawer follows the finger, then settles at the
   * nearest height (45% or 85% of the room above the bars), or closes when
   * pulled down far or flicked down (#13). A tap toggles the two heights.
   */
  private _drag(handle: HTMLElement): void {
    let start: { y: number; h: number; t: number } | null = null;
    let last = { y: 0, t: 0 };
    let velocity = 0;
    handle.addEventListener("pointerdown", (e) => {
      start = {
        y: e.clientY,
        h: this.node.getBoundingClientRect().height,
        t: e.timeStamp,
      };
      last = { y: e.clientY, t: e.timeStamp };
      velocity = 0;
      handle.setPointerCapture(e.pointerId);
      this.node.classList.add("jpm-mod-dragging");
    });
    handle.addEventListener("pointermove", (e) => {
      if (!start) {
        return;
      }
      const avail = this._hooks.bottom();
      const h = Math.max(
        60,
        Math.min(avail * 0.92, start.h - (e.clientY - start.y)),
      );
      this.node.style.height = `${Math.round(h)}px`;
      const dt = e.timeStamp - last.t;
      if (dt > 0) {
        velocity = (e.clientY - last.y) / dt; // px per ms, down positive
      }
      last = { y: e.clientY, t: e.timeStamp };
    });
    const end = (e: PointerEvent) => {
      if (!start) {
        return;
      }
      const dy = e.clientY - start.y;
      const avail = this._hooks.bottom();
      const h = start.h - dy;
      start = null;
      this.node.classList.remove("jpm-mod-dragging");
      if (Math.abs(dy) < 6) {
        this._full = !this._full;
      } else if (velocity > 0.8 || h < avail * 0.25) {
        this.close();
        return;
      } else if (velocity < -0.8) {
        this._full = true;
      } else {
        this._full = h > avail * 0.65;
      }
      this._place();
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
}

/** A small sign per kind of node. */
const KIND: Record<string, string> = {
  value: "=",
  function: "ƒ",
  input: "⇢",
  step: "·",
  call: "( )",
  note: "i",
};
