import { notify } from "./notify";

/**
 * A diagnostic for phones (setting "Report lost focus", off by default):
 * when a text field loses focus within two seconds of getting it, with no
 * touch in between, a toast says who took the focus: another element (and
 * the script that moved it, when one did), or the page as a whole (the
 * surrounding page or the browser took it, e.g. an iframe's host). It is
 * the case where a keyboard flashes up and goes away again (issue #12).
 * Also written to the browser console.
 */
export class FocusWatch {
  private _on = false;
  private _field: Element | null = null;
  private _since = 0;
  private _height = 0;

  enable(on: boolean): void {
    if (on === this._on) {
      return;
    }
    this._on = on;
    if (on) {
      document.addEventListener("focusin", this._onIn, true);
      document.addEventListener("focusout", this._onOut, true);
      window.addEventListener("touchstart", this._onTouch, true);
    } else {
      document.removeEventListener("focusin", this._onIn, true);
      document.removeEventListener("focusout", this._onOut, true);
      window.removeEventListener("touchstart", this._onTouch, true);
    }
  }

  private _onTouch = (): void => {
    this._field = null; // the person tapped: what follows is theirs
  };

  private _onIn = (e: FocusEvent): void => {
    const t = e.composedPath()[0];
    if (t instanceof Element && isTextField(t)) {
      this._field = t;
      this._since = performance.now();
      this._height = window.visualViewport?.height ?? window.innerHeight;
    }
  };

  private _onOut = (e: FocusEvent): void => {
    const t = e.composedPath()[0];
    if (!this._field || t !== this._field) {
      return;
    }
    const after = Math.round(performance.now() - this._since);
    this._field = null;
    if (after > 2000) {
      return;
    }
    // the stack shows the script that called blur() or focus(), if one did
    const frames = (new Error().stack ?? "")
      .split("\n")
      .slice(1)
      .map((l) => l.trim().replace(/^at /, ""))
      .filter((l) => l && !/FocusWatch|focuswatch|\._onOut\b/.test(l))
      .slice(0, 4);
    // function names only in the toast (JupyterLab shortens long ones)
    const names = frames
      .map((l) => l.replace(/\s*\(.*\)$/, "").replace(/@.*$/, ""))
      .filter((n) => n && !n.startsWith("http"))
      .join(" ← ");
    const to = e.relatedTarget;
    const field = describe(t as Element);
    const height = Math.round(
      window.visualViewport?.height ?? window.innerHeight,
    );
    const inside = to instanceof Element && to.contains(t as Element);
    const thief = to ? describe(to as Element, true) : "";
    // look again a little later: did the focus come back (the layout gives
    // it back to a just-tapped field when its own panel takes it)?
    window.setTimeout(() => {
      const who = to
        ? `taken by ${thief}${inside ? " (contains the field)" : ""}`
        : document.hasFocus()
          ? "dropped (nothing took it)"
          : "the page lost focus (the surrounding page or the browser took it)";
      const back = deepActive() === t ? "came back" : "stayed away";
      const text =
        `Lost focus after ${after} ms, ${back}: ${field}, ${who}; ` +
        `view ${Math.round(this._height)}→${height}px` +
        (names ? `; by ${names}` : "");
      console.warn("[jupyterlab-mobile] " + text + "\n" + frames.join("\n"));
      notify(text, { duration: 15000 });
    }, 400);
  };
}

function isTextField(e: Element): boolean {
  return (
    (e.tagName === "INPUT" &&
      !["checkbox", "radio", "button", "submit", "range"].includes(
        (e as HTMLInputElement).type,
      )) ||
    e.tagName === "TEXTAREA" ||
    (e as HTMLElement).isContentEditable
  );
}

function describe(e: Element, full = false): string {
  const host = (e.getRootNode() as ShadowRoot).host;
  // the distinctive classes: Lumino's generic ones say little
  const cls = (e.getAttribute("class") ?? "")
    .split(/\s+/)
    .filter((c) => c && (!full || !/^lm-(Widget|Panel)$/.test(c)))
    .slice(0, full ? 3 : 2);
  const id = full && e.id ? `#${e.id}` : "";
  const own = [e.tagName.toLowerCase() + id, ...cls].join(".");
  return host ? `${describe(host)} › ${own}` : own;
}

function deepActive(): Element | null {
  let a: Element | null = document.activeElement;
  while (a?.shadowRoot?.activeElement) {
    a = a.shadowRoot.activeElement;
  }
  return a;
}
