import { runIcon } from "@jupyterlab/ui-components";
import { IKeybarKey, KEYBAR_KEYS, makeButton } from "./widgets";

/**
 * The bar of extra keys above the on-screen keyboard while editing code
 * (Tab, Esc, arrows, brackets, undo...) and a Run key (`onRun`). Keys act on
 * pointerdown without taking focus, so the editor keeps it and the keyboard
 * stays open.
 */
export function buildKeybar(kb: HTMLElement, onRun: () => void): void {
  kb.className = "jpm-keybar";
  kb.setAttribute("role", "toolbar");
  kb.setAttribute("aria-label", "Extra keys");
  const scroller = document.createElement("div");
  scroller.className = "jpm-keybar-keys";
  for (const k of KEYBAR_KEYS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "jpm-key";
    b.textContent = k.label;
    b.setAttribute("aria-label", k.aria ?? k.label);
    bindKey(b, () => pressKey(k));
    scroller.appendChild(b);
  }
  // the right edge fades while there are more keys that way
  const atEnd = () =>
    scroller.classList.toggle(
      "jpm-mod-end",
      scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2,
    );
  scroller.addEventListener("scroll", atEnd, { passive: true });
  new ResizeObserver(atEnd).observe(scroller);
  const run = makeButton(runIcon, "Run", { className: "jpm-key jpm-key-run" });
  bindKey(run, onRun);
  kb.append(scroller, run);
  document.body.appendChild(kb);
}

/**
 * Act on pointerdown and cancel the default so the editor keeps focus and
 * the on-screen keyboard stays open.
 */
function bindKey(b: HTMLElement, fn: () => void): void {
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    fn();
  });
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    if ((e as MouseEvent).detail === 0) {
      fn(); // keyboard activation (Enter/Space)
    }
  });
}

const CODES: Record<string, [string, number]> = {
  Tab: ["Tab", 9],
  Escape: ["Escape", 27],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  z: ["KeyZ", 90],
  y: ["KeyY", 89],
  "/": ["Slash", 191],
};

/** Type a key's text, or send its key events, into the focused code editor. */
function pressKey(k: IKeybarKey): void {
  const target = document.activeElement as HTMLElement | null;
  if (!target?.closest(".cm-editor")) {
    return;
  }
  if (k.text) {
    document.execCommand("insertText", false, k.text);
    return;
  }
  // CodeMirror's "Mod" is Cmd where navigator.platform says Mac, else Ctrl.
  const apple = /Mac/.test(navigator.platform);
  const key = apple && k.mac ? k.mac.key : k.key!;
  const shift = apple && k.mac ? !!k.mac.shift : !!k.shift;
  const [code, keyCode] = CODES[key] ?? [key, 0];
  for (const type of ["keydown", "keyup"]) {
    const ev = new KeyboardEvent(type, {
      key: shift && key.length === 1 ? key.toUpperCase() : key,
      code,
      shiftKey: shift,
      ctrlKey: !!k.mod && !apple,
      metaKey: !!k.mod && apple,
      bubbles: true,
      cancelable: true,
    });
    // Lumino keybindings still read keyCode.
    Object.defineProperty(ev, "keyCode", { get: () => keyCode });
    Object.defineProperty(ev, "which", { get: () => keyCode });
    target.dispatchEvent(ev);
  }
}
