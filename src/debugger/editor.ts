/**
 * The debugger in a code cell's editor (CodeMirror 6): a gutter with line
 * numbers that toggles breakpoints when tapped, the current line, and
 * values at the ends of lines. Each editor gets a compartment once; turning
 * the debugger off empties it.
 */
import {
  Compartment,
  Extension,
  RangeSet,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
} from "@codemirror/view";

import { ILineDisplay } from "./values";

export const setBreakpoints = StateEffect.define<number[]>();
export const setCurrentLine = StateEffect.define<number | null>();
export const setValues = StateEffect.define<ILineDisplay[]>();
/** A caller's line: the line of a cell whose call execution is inside (a
 * function in another cell), marked dimmed; null for none. */
export const setCallerLine = StateEffect.define<number | null>();

/** A line marked by "How was this computed?": the place of a step. */
export const setTracedLine = StateEffect.define<number | null>();

const tracedField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setTracedLine)) {
        value = e.value;
      }
    }
    return tr.docChanged ? null : value;
  },
});

const callerField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setCallerLine)) {
        value = e.value;
      }
    }
    return tr.docChanged ? null : value;
  },
});

class BreakpointMarker extends GutterMarker {
  toDOM(): Node {
    const el = document.createElement("span");
    el.className = "jpm-dbg-bp";
    return el;
  }
}
const BREAKPOINT = new BreakpointMarker();

/** Breakpoints as markers, moving with edits. */
const breakpointField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setBreakpoints)) {
        const doc = tr.state.doc;
        const lines = e.value
          .filter((n) => n >= 1 && n <= doc.lines)
          .sort((a, b) => a - b);
        next = RangeSet.of(
          lines.map((n) => BREAKPOINT.range(doc.line(n).from)),
        );
      }
    }
    return next;
  },
});

const currentField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setCurrentLine)) {
        value = e.value;
      }
    }
    if (tr.docChanged && value !== null) {
      // Edited while stopped: the paused line moves with the edit, so it
      // stays marked (and "Again to here" knows where to stop).
      const before = tr.startState.doc;
      if (value < 1 || value > before.lines) {
        return null;
      }
      const pos = tr.changes.mapPos(before.line(value).from, 1);
      return tr.state.doc.lineAt(pos).number;
    }
    return value;
  },
});

/** The marked (paused) line, after edits moved it; null if none. */
export function readCurrentLine(view: EditorView): number | null {
  return view.state.field(currentField, false) ?? null;
}

class ValueWidget extends WidgetType {
  constructor(
    readonly display: ILineDisplay,
    readonly onOpen: (d: ILineDisplay) => void,
  ) {
    super();
  }
  eq(other: ValueWidget): boolean {
    return (
      other.display.text === this.display.text &&
      other.display.line === this.display.line
    );
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "jpm-dbg-value";
    el.textContent = this.display.text;
    el.setAttribute("role", "button");
    el.title = "Show the full value";
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onOpen(this.display);
    });
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

export interface IEditorHooks {
  /** A line number was tapped (1-based). */
  toggle(line: number): void;
  /** A value was tapped. */
  open(display: ILineDisplay): void;
}

function decorations(
  state: {
    doc: { lines: number; line(n: number): { from: number; to: number } };
  },
  current: number | null,
  values: ILineDisplay[],
  hooks: IEditorHooks,
  caller: number | null = null,
  traced: number | null = null,
): DecorationSet {
  const ranges = [];
  for (const d of values) {
    if (d.line >= 1 && d.line <= state.doc.lines) {
      const l = state.doc.line(d.line);
      ranges.push(
        Decoration.widget({
          widget: new ValueWidget(d, hooks.open),
          side: 1,
        }).range(l.to),
      );
    }
  }
  if (current !== null && current >= 1 && current <= state.doc.lines) {
    ranges.push(
      Decoration.line({ class: "jpm-dbg-current" }).range(
        state.doc.line(current).from,
      ),
    );
  }
  if (
    caller !== null &&
    caller !== current &&
    caller >= 1 &&
    caller <= state.doc.lines
  ) {
    ranges.push(
      Decoration.line({ class: "jpm-dbg-caller" }).range(
        state.doc.line(caller).from,
      ),
    );
  }
  if (traced !== null && traced >= 1 && traced <= state.doc.lines) {
    ranges.push(
      Decoration.line({ class: "jpm-dbg-traced" }).range(
        state.doc.line(traced).from,
      ),
    );
  }
  return Decoration.set(ranges, true);
}

/** The extension for one editor (hooks are that cell's). */
export function debuggerExtension(
  hooks: IEditorHooks,
  withGutter = true,
): Extension {
  const valuesField = StateField.define<ILineDisplay[]>({
    create: () => [],
    update(value, tr) {
      for (const e of tr.effects) {
        if (e.is(setValues)) {
          value = e.value;
        }
      }
      // Editing hides values until the cell runs again.
      return tr.docChanged ? [] : value;
    },
  });
  const decoField = StateField.define<DecorationSet>({
    create: (s) =>
      decorations(s, s.field(currentField, false) ?? null, [], hooks),
    update(_, tr) {
      return decorations(
        tr.state,
        tr.state.field(currentField),
        tr.state.field(valuesField),
        hooks,
        tr.state.field(callerField),
        tr.state.field(tracedField),
      );
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const fields = [
    breakpointField,
    currentField,
    callerField,
    tracedField,
    valuesField,
    decoField,
  ];
  return [...fields, gutterSlot.of(withGutter ? lineGutter(hooks) : [])];
}

/**
 * Line numbers (tap one for a breakpoint), only in the editors that use them:
 * the cell being stepped, the one paused in, cells with breakpoints. Switched
 * per editor with `showGutter`, so other editors don't move.
 */
export const gutterSlot = new Compartment();

export function showGutter(
  view: EditorView,
  hooks: IEditorHooks,
  on: boolean,
): void {
  view.dispatch({
    effects: gutterSlot.reconfigure(on ? lineGutter(hooks) : []),
  });
}

function lineGutter(hooks: IEditorHooks): Extension {
  return gutter({
    class: "jpm-dbg-gutter",
    markers: (v) => v.state.field(breakpointField),
    lineMarker(view, line) {
      return new LineNumber(view.state.doc.lineAt(line.from).number);
    },
    lineMarkerChange: () => false,
    initialSpacer: () => new LineNumber(99),
    domEventHandlers: {
      click(view, line) {
        hooks.toggle(view.state.doc.lineAt(line.from).number);
        return true;
      },
      mousedown(_view, _line, e) {
        // Keep the tap from moving the cursor or opening the keyboard.
        e.preventDefault();
        return true;
      },
    },
  });
}

class LineNumber extends GutterMarker {
  constructor(readonly n: number) {
    super();
  }
  eq(other: LineNumber): boolean {
    return other.n === this.n;
  }
  toDOM(): Node {
    const el = document.createElement("span");
    el.className = "jpm-dbg-lineno";
    el.textContent = String(this.n);
    return el;
  }
}

/** 1-based lines of the breakpoints in an editor (after edits moved them). */
export function readBreakpoints(view: EditorView): number[] {
  const out: number[] = [];
  const set = view.state.field(breakpointField, false);
  if (!set) {
    return out;
  }
  set.between(0, view.state.doc.length, (from) => {
    out.push(view.state.doc.lineAt(from).number);
  });
  return [...new Set(out)];
}

/** Per-editor switch. */
export class EditorSlot {
  private static _compartments = new WeakMap<EditorView, Compartment>();

  static attach(
    view: EditorView,
    ext: Extension | null,
    inject: (e: Extension) => void,
  ): void {
    let c = EditorSlot._compartments.get(view);
    if (!c) {
      if (!ext) {
        return;
      }
      c = new Compartment();
      EditorSlot._compartments.set(view, c);
      inject(c.of(ext));
      return;
    }
    view.dispatch({ effects: c.reconfigure(ext ?? []) });
  }

  static has(view: EditorView): boolean {
    return EditorSlot._compartments.has(view);
  }
}
