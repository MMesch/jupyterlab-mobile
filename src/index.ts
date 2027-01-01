import {
  ILabShell,
  JupyterFrontEnd,
  JupyterFrontEndPlugin,
} from "@jupyterlab/application";
import { ICommandPalette } from "@jupyterlab/apputils";
import { INotebookTracker } from "@jupyterlab/notebook";
import { ISettingRegistry } from "@jupyterlab/settingregistry";
import { IStateDB } from "@jupyterlab/statedb";
import { LabShellAdapter } from "./core/adapter";
import { MobileLayout } from "./core/layout";
import { GenericProfile } from "./profiles/generic";
import { NotebookProfile } from "./profiles/notebook";
import { IMobileLayout } from "./tokens";

export * from "./tokens";
import { debuggerPlugin } from "./debugger/plugin";

const PLUGIN_ID = "jupyterlab-mobile:plugin";

const CommandIDs = {
  toggle: "mobile-layout:toggle",
  useAuto: "mobile-layout:use-auto",
  edit: "mobile-layout:edit-notebook",
};

/**
 * The mobile core for JupyterLab: frame, bars, sheets, extra keys, and the
 * generic profile that adapts any document's toolbar.
 */
const corePlugin: JupyterFrontEndPlugin<IMobileLayout> = {
  id: PLUGIN_ID,
  description:
    "A touch-friendly mobile layout that switches on automatically on small screens.",
  autoStart: true,
  provides: IMobileLayout,
  requires: [ILabShell, IStateDB],
  optional: [ISettingRegistry, ICommandPalette],
  activate: (
    app: JupyterFrontEnd,
    shell: ILabShell,
    state: IStateDB,
    registry: ISettingRegistry | null,
    palette: ICommandPalette | null,
  ): IMobileLayout => {
    const layout = new MobileLayout(app, new LabShellAdapter(shell, state));
    layout.registerProfile(new GenericProfile(app.commands, layout));

    app.commands.addCommand(CommandIDs.toggle, {
      label: "Use Mobile Layout on This Device",
      isToggled: () => layout.isActive,
      execute: () => layout.setOverride(layout.isActive ? "desktop" : "mobile"),
    });
    app.commands.addCommand(CommandIDs.useAuto, {
      label: "Mobile Layout: Follow Screen Size on This Device",
      execute: () => layout.setOverride(null),
    });
    palette?.addItem({ command: CommandIDs.toggle, category: "View" });
    palette?.addItem({ command: CommandIDs.useAuto, category: "View" });

    // Start once the workspace layout is restored, otherwise the restorer
    // would undo our changes. Not awaited: app.restored itself waits for
    // every plugin (this one included) to activate.
    void Promise.all([
      app.restored,
      registry ? registry.load(PLUGIN_ID).catch(() => null) : null,
    ]).then(([, settings]) => {
      if (settings) {
        const read = () => layout.applySettings(settings.composite as any);
        settings.changed.connect(read);
        read();
      } else {
        layout.applySettings({});
      }
      void layout.openStartupDocument();
    });
    return layout;
  },
};

/** Notebooks: cell rows (with JupyterLab's cell toolbar items), Autorun,
 * notebook bar (More includes the notebook toolbar's extra buttons). */
const notebookPlugin: JupyterFrontEndPlugin<void> = {
  id: "jupyterlab-mobile:notebook",
  description: "Mobile layout for notebooks.",
  autoStart: true,
  requires: [IMobileLayout],
  optional: [INotebookTracker, ISettingRegistry],
  activate: (
    app: JupyterFrontEnd,
    layout: IMobileLayout,
    notebooks: INotebookTracker | null,
    registry: ISettingRegistry | null,
  ) => {
    // Notebook commands act on the notebook tracker's current widget: keep
    // it on the notebook that is on screen.
    (layout as any).addFocusTracker?.((notebooks as any)?._focusTracker);
    const profile = new NotebookProfile(app.commands, layout, registry);
    layout.registerProfile(profile);
    // Edit or read the notebook on screen (no button: a long press on a cell
    // edits it, ✓ Done reads again). For keyboards, other extensions, tests.
    app.commands.addCommand(CommandIDs.edit, {
      label: "Mobile Layout: Edit the Notebook",
      isToggled: () => profile.isEditing(),
      execute: (args) =>
        profile.setEditing(
          args.on === undefined ? !profile.isEditing() : !!args.on,
        ),
    });
  },
};

export default [corePlugin, notebookPlugin, debuggerPlugin];
