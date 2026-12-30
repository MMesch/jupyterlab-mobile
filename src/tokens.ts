import { LabIcon } from '@jupyterlab/ui-components';
import { Token } from '@lumino/coreutils';
import { IDisposable } from '@lumino/disposable';
import { ISignal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';

/**
 * Public API of the mobile layout.
 *
 * Apps (notebooks, JupyterGIS, chat, ...) describe how their document type
 * behaves on a phone by registering an {@link IMobileProfile}. The core owns
 * the frame: header, bottom bar, sheets, extra keys, viewport. A profile owns
 * what is specific to its documents: the action bar, extra menu sections,
 * which side panels deserve a bottom-bar slot, and any changes it makes to
 * its widgets while the mobile layout is on.
 *
 * To depend on this optionally from another extension, list
 * `jupyterlab-mobile` in `optional` and mark it as a shared singleton in
 * your package.json: `"jupyterlab": { "sharedPackages": {
 * "jupyterlab-mobile": { "bundled": false, "singleton": true } } }`.
 */

/** A row in a bottom sheet (menus are sheets on mobile). */
export interface IMobileMenuItem {
  label: string;
  icon?: LabIcon;
  detail?: string;
  /** A JupyterLab command to run; hidden if the command does not exist. */
  command?: string;
  args?: any;
  /** Or a callback. */
  action?: () => void;
  active?: boolean;
  danger?: boolean;
  /** Render a custom row instead of a button. */
  render?: () => HTMLElement;
  trailing?: { icon: LabIcon; label: string; action: () => void };
}

export interface IMobileMenuSection {
  title?: string;
  items: IMobileMenuItem[];
}

/** A button in the action bar above the bottom navigation. */
export interface IMobileAction {
  id: string;
  label: string;
  icon: LabIcon;
  /** Accessible label when it differs from the visible one. */
  caption?: string;
  /** Full name for menus, where there is more room than in the bar. */
  longLabel?: string;
  /**
   * Called synchronously from the tap handler, so it may focus an editor
   * (iOS opens the keyboard only then).
   */
  execute: () => void;
  /** For toggles: drawn as pressed when true. */
  isToggled?: () => boolean;
  isEnabled?: () => boolean;
  /** Drawn as the main action (filled circle). */
  primary?: boolean;
}

/** A side panel offered as a bottom-bar destination. */
export interface IMobileDestination {
  /** Id of a widget in the left or right area. */
  id: string;
  label: string;
  icon?: LabIcon;
  /**
   * Take the bar's contextual slot even over global destinations such as a
   * chat (e.g. a map's layer list).
   */
  preferred?: boolean;
}

/** A small tappable status shown in the header (e.g. "Autorun"). */
export interface IMobileBadge {
  label: string;
  caption?: string;
  onClick?: () => void;
}

/**
 * How one kind of document behaves in the mobile layout. Every hook is
 * optional. The highest-ranked profile whose `matches` returns true is used;
 * the built-in generic profile (rank -1000) matches every document.
 */
export interface IMobileProfile {
  readonly id: string;
  readonly rank?: number;
  matches(widget: Widget): boolean;
  /** Once per widget, the first time it is shown in the mobile layout. */
  setup?(widget: Widget): void;
  /** When the mobile layout ends (or the widget is disposed): undo setup. */
  teardown?(widget: Widget): void;
  /** The widget became the current document. */
  activate?(widget: Widget): void;
  /** The widget stopped being the current document. */
  deactivate?(widget: Widget): void;
  /** Action bar buttons; about five fit a phone. */
  actions?(widget: Widget): IMobileAction[];
  /** Sections added at the top of the More sheet. */
  menu?(widget: Widget): IMobileMenuSection[];
  /** Side panels relevant to this document. */
  destinations?(widget: Widget): IMobileDestination[];
  /** What the Run key of the extra-keys bar does; null hides it. */
  keyboardRun?(widget: Widget): (() => void) | null;
  /** Header badge, if any. */
  badge?(widget: Widget): IMobileBadge | null;
}

export interface IMobileLayout {
  /** Whether the mobile layout is on right now. */
  readonly isActive: boolean;
  readonly activeChanged: ISignal<IMobileLayout, boolean>;
  registerProfile(profile: IMobileProfile): IDisposable;
  /** Re-read the current profile (call after a toggle or state change). */
  refresh(): void;
  openSheet(title: string, sections: IMobileMenuSection[]): void;
  /** Whether an editor has focus with the on-screen keyboard bar showing. */
  readonly isEditing: boolean;
  readonly editingChanged: ISignal<IMobileLayout, boolean>;
  /** A setting of this extension (e.g. 'wrapCode'), with per-device choices applied. */
  setting<T = unknown>(name: string): T;
  /**
   * A short status message in a pill above the bottom bars (about 1.8 s),
   * e.g. "Running 3 cells above first…". It never takes taps.
   */
  /**
   * Add actions to the bottom action bar. `actions` are appended to the
   * document's own; `override`, when it returns actions, replaces them (a
   * debugger's step bar while stopped). Call refresh() when they change.
   */
  addActionProvider(provider: IMobileActionProvider): IDisposable;
  /** The bottom bars' top edge in px from the top of the window (for
   * panels that sit just above them). */
  readonly barsTop: number;
  toast(text: string, options?: { duration?: number }): void;
}

export const IMobileLayout = new Token<IMobileLayout>(
  'jupyterlab-mobile:IMobileLayout',
  'The mobile layout: register how your document type behaves on phones.'
);

/** Extra actions for the bottom bar, see IMobileLayout.addActionProvider. */
export interface IMobileActionProvider {
  /** Higher ranks win when several providers override. */
  rank?: number;
  actions?(widget: Widget): IMobileAction[];
  override?(widget: Widget): IMobileAction[] | null;
}

// ---------------------------------------------------------------- cell actions

/**
 * A button in a notebook cell's action row (Run, [your buttons], Edit, ⋯).
 * Rows show at most two extra buttons (one under 360px); the rest move into
 * the cell's ⋯ sheet, under "Actions".
 */
export interface IMobileCellButton {
  /** Unique id; also a class on the button: `jpm-cellbtn-x-<id>`. */
  id: string;
  /** Accessible name and tooltip. */
  label: string;
  icon: LabIcon;
  /** A command to run. The cell is made the active cell first, so commands
   * that act on the active cell act on this one. Hidden if it doesn't exist
   * or isn't visible; disabled if it isn't enabled. */
  command?: string;
  /** Arguments for the command (default: `{}`). */
  args?: (cell: any, panel: any) => any;
  /** Or a callback, called after the cell is made active. */
  execute?: (cell: any, panel: any) => void;
  /** Whether this cell gets the button (default: every cell). Re-checked when
   * the active cell, the kernel or the cells change, and on refresh(). */
  when?: (cell: any, panel: any) => boolean;
  /** 'active' (default): only on the active cell, like Edit. 'always': on
   * every matching cell, like Run. */
  show?: 'active' | 'always';
  /** Order among extra buttons, lower first (default 100). */
  rank?: number;
  isToggled?: (cell: any, panel: any) => boolean;
}

/** An entry in the cell's ⋯ sheet. */
export interface IMobileCellMenuItem {
  id: string;
  label: string;
  icon?: LabIcon;
  /** Section title; entries with the same section are grouped (default
   * "Actions"). Extension sections come after "Run". */
  section?: string;
  command?: string;
  args?: (cell: any, panel: any) => any;
  execute?: (cell: any, panel: any) => void;
  when?: (cell: any, panel: any) => boolean;
  rank?: number;
  danger?: boolean;
}

/**
 * Add your own cell actions to the mobile notebook. `cell` is a JupyterLab
 * `Cell`, `panel` its `NotebookPanel`.
 *
 * Without a dependency on this package, use the commands
 * `mobile-notebook:add-cell-action` / `mobile-notebook:remove-cell-action`
 * (JSON arguments; see README).
 */
export interface IMobileCellActions {
  addButton(button: IMobileCellButton): IDisposable;
  addMenuItem(item: IMobileCellMenuItem): IDisposable;
  /** Re-check `when`, `isToggled` and commands' state on every cell. */
  refresh(): void;
  readonly changed: ISignal<IMobileCellActions, void>;
}

export const IMobileCellActions = new Token<IMobileCellActions>(
  'jupyterlab-mobile:IMobileCellActions',
  'Add buttons to notebook cells and entries to their ⋯ sheet in the mobile layout.'
);

// ---------------------------------------------------------------- debugger

/** A value beside a line (the inlineValues reply, DEBUGGER.md section 4.3). */
export interface IMobileInlineValue {
  line: number;
  endLine?: number;
  text: string;
  fullText: string;
  type: string;
  name?: string;
  count?: number;
  variablesReference?: number;
}

export interface IMobileDebuggerStop {
  threadId: number;
  reason: string;
  frames: { id: number; name: string; line: number; column: number; source?: { path?: string } }[];
  description?: string;
}

export type MobileDebuggerState = 'off' | 'starting' | 'running' | 'stopped';

/**
 * The mobile debugger (plugin jupyterlab-mobile:debugger). `panel` is a
 * NotebookPanel, `cell` a Cell. For jupyterlab-reactive: pause scheduling
 * between `stopped` and `continued`, and ask for values after own runs.
 */
export interface IMobileDebugger {
  readonly stateChanged: ISignal<IMobileDebugger, { panel: any; state: MobileDebuggerState }>;
  readonly stopped: ISignal<IMobileDebugger, { panel: any; stop: IMobileDebuggerStop }>;
  readonly continued: ISignal<IMobileDebugger, { panel: any }>;
  state(panel: any): MobileDebuggerState;
  /** Values beside the cell's lines from the kernel (inlineValues), also
   * with the debugger off for kernels that announce values without a
   * session. Null when the kernel has none. */
  inlineValues(panel: any, cell: any): Promise<IMobileInlineValue[] | null>;
  /** Whether this plugin shows values beside lines in this notebook now
   * (layout, settings, kernel, debugger state). A kernel's own extension
   * that draws values can step aside while this is true. */
  showsValues(panel: any): boolean;
  readonly showsValuesChanged: ISignal<IMobileDebugger, { panel: any; shows: boolean }>;
}

export const IMobileDebugger = new Token<IMobileDebugger>(
  'jupyterlab-mobile:IMobileDebugger',
  'The mobile debugger: its state per notebook, stops, and values beside lines.'
);
