import { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker, NotebookActions, NotebookPanel } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { ICompletionProviderManager } from '@jupyterlab/completer';
import { PausedFrameCompletions } from './completion';
import {
  LabIcon,
  bugIcon,
  refreshIcon,
  listIcon,
  runIcon,
  stepIntoIcon,
  stepOutIcon,
  stepOverIcon
} from '@jupyterlab/ui-components';
import { Signal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';

import {
  IMobileAction,
  IMobileDebugger,
  IMobileDebuggerStop,
  IMobileInlineValue,
  IMobileLayout,
  MobileDebuggerState
} from '../tokens';
import { IDebuggerSettings, NotebookDebugger } from './controller';

/** Trace: a dotted path with a pointer, for stepping through code. */
const traceIcon = new LabIcon({
  name: 'jupyterlab-mobile:trace',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g class="jp-icon3" fill="#616161"><circle cx="5" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><path d="M10 4h10v2H10zM10 11h10v2H10zM10 18h6v2h-6z"/><path d="M1.5 10.2 3.2 12l-1.7 1.8z"/></g></svg>'
});

const DEFAULTS: IDebuggerSettings & { enabled: boolean } = {
  enabled: true,
  inlineValues: true,
  desktopValues: true,
  valueLanguages: [],
  stepOutOfLibraries: true,
  stopOnErrors: false,
  maxTextLength: 40,
  requestTimeout: 10000
};

export const CMD = {
  toggle: 'mobile-debugger:toggle',
  continue: 'mobile-debugger:continue',
  next: 'mobile-debugger:next',
  stepIn: 'mobile-debugger:step-in',
  stepOut: 'mobile-debugger:step-out',
  variables: 'mobile-debugger:variables',
  stepCell: 'mobile-debugger:step-cell'
};

class MobileDebugger implements IMobileDebugger {
  readonly stateChanged: Signal<IMobileDebugger, { panel: any; state: MobileDebuggerState }> =
    new Signal(this);
  readonly stopped: Signal<IMobileDebugger, { panel: any; stop: IMobileDebuggerStop }> =
    new Signal(this);
  readonly continued: Signal<IMobileDebugger, { panel: any }> = new Signal(this);
  readonly showsValuesChanged: Signal<IMobileDebugger, { panel: any; shows: boolean }> =
    new Signal(this);
  private _shows = new WeakMap<NotebookPanel, boolean>();
  readonly controllers = new Map<NotebookPanel, NotebookDebugger>();
  private _lastState = new WeakMap<NotebookPanel, MobileDebuggerState>();
  settings = { ...DEFAULTS };

  constructor(private _layout: IMobileLayout) {}

  get(panel: NotebookPanel, create = true): NotebookDebugger | null {
    let c = this.controllers.get(panel) ?? null;
    // Created on desktop too: values beside lines without a debug session.
    if (!c && create && !panel.isDisposed) {
      c = new NotebookDebugger(panel, {
        layout: this._layout,
        settings: () => this.settings,
        changed: ctl => this._changed(ctl),
        stopped: (ctl, stop) => this.stopped.emit({ panel: ctl.panel, stop }),
        continued: ctl => this.continued.emit({ panel: ctl.panel }),
        confirm: (title, detail, ok) => this._confirm(title, detail, ok)
      });
      this.controllers.set(panel, c);
      panel.disposed.connect(() => this.controllers.delete(panel));
      void c.refreshSupport();
      panel.content.outerNode.addEventListener('scroll', () => c?.checkPending(), {
        passive: true
      });
    }
    return c;
  }

  state(panel: any): MobileDebuggerState {
    return this.controllers.get(panel)?.state ?? 'off';
  }

  showsValues(panel: any): boolean {
    const c = panel instanceof NotebookPanel ? this.get(panel) : null;
    return !!c?.showsValues();
  }

  /** While the debugger is on, the notebook's Run buttons show |▶ and step
   * through their cell (class jpm-mod-debugging, see notebook-cells.ts). */
  private _markPanel(ctl: NotebookDebugger): void {
    const on = ctl.enabled && this._layout.isActive;
    if (ctl.panel.hasClass('jpm-mod-debugging') === on) {
      return;
    }
    ctl.panel.toggleClass('jpm-mod-debugging', on);
    const label = on ? 'Step through this cell' : 'Run this cell';
    ctl.panel.node.querySelectorAll<HTMLElement>('.jpm-cellbtn-run').forEach(b => {
      b.setAttribute('aria-label', label);
      b.title = label;
    });
  }

  /** Emit showsValuesChanged where the answer changed (and take values away
   * where they are no longer shown). */
  checkShows(): void {
    for (const c of this.controllers.values()) {
      const shows = c.showsValues();
      // For CSS: a kernel's own extension can hide its hints under this.
      c.panel.toggleClass('jpm-mod-values', shows);
      if ((this._shows.get(c.panel) ?? false) !== shows) {
        this._shows.set(c.panel, shows);
        if (!shows) {
          c.hideValues();
        }
        this.showsValuesChanged.emit({ panel: c.panel, shows });
      }
    }
  }

  async inlineValues(panel: any, cell: any): Promise<IMobileInlineValue[] | null> {
    const c = panel instanceof NotebookPanel ? this.get(panel) : null;
    return c ? c.valuesFor(cell) : null;
  }

  private _changed(ctl: NotebookDebugger): void {
    const state = ctl.state;
    if (this._lastState.get(ctl.panel) !== state) {
      this._lastState.set(ctl.panel, state);
      this.stateChanged.emit({ panel: ctl.panel, state });
    }
    this.checkShows();
    this._markPanel(ctl);
    this._layout.refresh();
  }

  private _confirm(title: string, detail: string, ok: string): Promise<boolean> {
    return new Promise(resolve => {
      let answered = false;
      const answer = (v: boolean) => {
        if (!answered) {
          answered = true;
          resolve(v);
        }
      };
      this._layout.openSheet(title, [
        {
          items: [
            { label: ok, detail, icon: bugIcon, action: () => answer(true) },
            { label: 'Cancel', action: () => answer(false) }
          ]
        }
      ]);
      // A sheet closed without a choice counts as Cancel.
      const check = window.setInterval(() => {
        if (!document.querySelector('.jpm-sheet')) {
          window.clearInterval(check);
          window.setTimeout(() => answer(false), 0);
        }
      }, 300);
    });
  }

  /** The mobile layout ended: debugging moves back to JupyterLab's own.
   * Values without a session carry on (desktopValues). */
  async layoutEnded(): Promise<void> {
    for (const c of this.controllers.values()) {
      if (c.enabled) {
        await c.disable();
      }
      c.drawer?.close();
    }
  }
}

export const debuggerPlugin: JupyterFrontEndPlugin<IMobileDebugger> = {
  id: 'jupyterlab-mobile:debugger',
  description: 'A touch-friendly debugger for notebooks, while the mobile layout is active.',
  autoStart: true,
  requires: [IMobileLayout, INotebookTracker],
  optional: [ISettingRegistry, ICompletionProviderManager],
  provides: IMobileDebugger,
  activate: (
    app: JupyterFrontEnd,
    layout: IMobileLayout,
    tracker: INotebookTracker,
    registry: ISettingRegistry | null,
    completions: ICompletionProviderManager | null
  ): IMobileDebugger => {
    const dbg = new MobileDebugger(layout);
    const current = (): NotebookDebugger | null => {
      const w = tracker.currentWidget;
      return w && layout.isActive ? dbg.get(w) : null;
    };
    tracker.forEach(panel => dbg.get(panel));

    if (registry) {
      void registry
        .load(debuggerPlugin.id)
        .then(s => {
          const apply = () => {
            dbg.settings = { ...DEFAULTS, ...(s.composite as any) };
            dbg.checkShows();
            layout.refresh();
          };
          apply();
          s.changed.connect(apply);
        })
        .catch(() => undefined);
    }

    // Tab completion from the paused frame (the kernel is busy running the
    // paused cell and can't answer its usual completion requests).
    completions?.registerProvider(
      new PausedFrameCompletions(panel => dbg.controllers.get(panel) ?? null)
    );

    const { commands } = app;
    commands.addCommand(CMD.toggle, {
      label: 'Turn the debugger on or off (mobile)',
      isEnabled: () => !!current()?.support?.debugger,
      isToggled: () => !!current()?.enabled,
      execute: async () => {
        const c = current();
        if (!c) {
          return false;
        }
        return c.enabled ? (await c.disable(), false) : c.enable();
      }
    });
    const stepCmd = (id: string, kind: 'continue' | 'next' | 'stepIn' | 'stepOut', label: string) =>
      commands.addCommand(id, {
        label,
        isEnabled: () => current()?.state === 'stopped',
        execute: () => current()?.step(kind)
      });
    stepCmd(CMD.continue, 'continue', 'Continue');
    stepCmd(CMD.next, 'next', 'Step over');
    stepCmd(CMD.stepIn, 'stepIn', 'Step in');
    stepCmd(CMD.stepOut, 'stepOut', 'Step out');
    commands.addCommand(CMD.stepCell, {
      label: 'Step through this cell',
      caption: 'Run the active cell, stopping on its first line',
      isEnabled: () => !!current()?.support?.debugger,
      execute: async args => {
        // The notebook whose ▶ was tapped (args.panel: its widget id); the
        // tracker's current notebook otherwise.
        const id = typeof args.panel === 'string' ? args.panel : '';
        const c = (id && [...dbg.controllers.values()].find(x => x.panel.id === id)) || current();
        const panel = c?.panel;
        const cell = panel?.content.activeCell;
        if (!c || !panel || !cell) {
          return false;
        }
        if (await c.prepareStep(cell)) {
          await NotebookActions.run(panel.content, panel.sessionContext);
          return true;
        }
        return false;
      }
    });
    commands.addCommand(CMD.variables, {
      label: 'Variables',
      execute: () => current()?.drawer?.toggle()
    });

    layout.addActionProvider({
      rank: 100,
      actions: (w: Widget): IMobileAction[] => {
        if (!(w instanceof NotebookPanel) || !dbg.settings.enabled || !layout.isActive) {
          return [];
        }
        const c = dbg.get(w);
        if (!c?.support?.debugger) {
          return [];
        }
        return [
          {
            id: 'debug',
            // Trace: step through cells line by line, seeing values (the
            // debugger, for learning and looking closely).
            label: 'Trace',
            icon: traceIcon,
            caption: c.enabled
              ? 'Stop tracing'
              : 'Trace: step through cells line by line and see the values',
            isToggled: () => c.enabled,
            execute: () => void (c.enabled ? c.disable() : c.enable())
          }
        ];
      },
      override: (w: Widget): IMobileAction[] | null => {
        if (!(w instanceof NotebookPanel)) {
          return null;
        }
        const c = dbg.controllers.get(w);
        if (!c || c.state !== 'stopped') {
          return null;
        }
        // Stopped outside the notebook: Out is the way back.
        const outside = !!c.outside;
        return [
          // Next is the step a reader takes most; Out is the way back when
          // stopped outside the notebook.
          { id: 'dbg-over', label: 'Next', icon: stepOverIcon, caption: 'Run this line, stop at the next', primary: !outside, execute: () => void c.step('next') },
          { id: 'dbg-in', label: 'Into', icon: stepIntoIcon, caption: 'Step into the call on this line', execute: () => void c.step('stepIn') },
          { id: 'dbg-out', label: 'Out', icon: stepOutIcon, caption: 'Run to the end of this function', primary: outside, execute: () => void c.step('stepOut') },
          ...(c.editedSinceStop
            ? [
                {
                  id: 'dbg-again',
                  label: 'Again',
                  icon: refreshIcon,
                  caption: 'Run the edited cell again, pausing here',
                  execute: () => void c.againToHere()
                }
              ]
            : []),
          { id: 'dbg-continue', label: 'Continue', icon: runIcon, caption: 'Run on to the end or the next breakpoint', execute: () => void c.step('continue') },
          {
            id: 'dbg-vars',
            label: 'Variables',
            icon: listIcon,
            caption: 'All variables (the whole namespace)',
            isToggled: () => !!c.drawer?.isOpen,
            execute: () => c.drawer?.toggle()
          }
        ];
      }
    });

    // JupyterLab's own debugger opens its sidebar when it sees the kernel's
    // debugger start, also when we started it; on a phone that sidebar
    // would cover the notebook. Close it while ours is on.
    const shell = app.shell as any;
    shell.layoutModified?.connect(() => {
      if (!layout.isActive || shell.rightCollapsed) {
        return;
      }
      const ours = [...dbg.controllers.values()].some(c => c.enabled);
      const builtin = [...(shell.widgets?.('right') ?? [])].some(
        (w: Widget) => w.id === 'jp-debugger-sidebar' && w.isVisible
      );
      if (ours && builtin) {
        shell.collapseRight();
      }
    });

    layout.activeChanged.connect((_, active) => {
      if (!active) {
        void dbg.layoutEnded().then(() => dbg.checkShows());
      } else {
        dbg.checkShows();
        layout.refresh();
      }
    });
    tracker.currentChanged.connect(() => {
      if (tracker.currentWidget) {
        dbg.get(tracker.currentWidget);
      }
    });
    tracker.widgetAdded.connect((_, panel) => dbg.get(panel));

    NotebookActions.executed.connect((_, { notebook, cell }) => {
      for (const c of dbg.controllers.values()) {
        if (c.panel.content === notebook) {
          c.cellFinished();
          void c.afterRun(cell);
        }
      }
    });

    return dbg;
  }
};
