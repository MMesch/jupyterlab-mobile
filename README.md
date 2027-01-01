# jupyterlab-mobile

A touch-friendly layout for JupyterLab 4 on phones and small tablets. It turns
on automatically on small screens, turns off again when the window gets wide
(rotation, resizing, a desktop browser on the same workspace), and leaves the
desktop UI exactly as it was.

<p>
  <img src="https://raw.githubusercontent.com/mmesch/jupyterlab-mobile/main/docs/phone-notebook.png" width="260" alt="A notebook on a phone: cells with ▶ and Step through, outputs, the notebook bar (Run all, Restart and run, Stop) and the bottom navigation">
  <img src="https://raw.githubusercontent.com/mmesch/jupyterlab-mobile/main/docs/phone-stepping.png" width="260" alt="Stepping through a cell: the paused line marked, values beside the lines, step controls on the cell, the variables so far below it">
  <img src="https://raw.githubusercontent.com/mmesch/jupyterlab-mobile/main/docs/phone-how.png" width="260" alt="How was this computed?: the drawer's How tab showing faster = fast + 1, opened to what fast was computed from">
</p>

Reading a notebook · stepping through a cell · How was this computed?
(screenshots: `ui-tests/readme_shots.py`)

> **A stopgap until there is a better solution.** This extension reshapes
> JupyterLab's layout from the outside, through its extension points, and in
> a few places it works around JupyterLab's behaviour rather than with it.
> It exists to make phones usable now and to try out what works on a small
> touch screen. The better home for mobile support is JupyterLab itself,
> worked out together with the Jupyter community. Ideas, findings and code
> from here are offered for that, and this extension should give way to it
> once JupyterLab supports phones well. Earlier discussion:
> [jupyterlab/jupyterlab#3275](https://github.com/jupyterlab/jupyterlab/issues/3275)
> (closed in 2023); new issues and the
> [Jupyter forum](https://discourse.jupyter.org/) are the places to continue.

## Why a mobile layout

JupyterLab's layout is made for a wide window, a mouse and a keyboard, and
it is built to be extended: the shell, the notebook, the commands and the
settings are all open to extensions. This extension uses those extension
points to give small touch screens a layout of their own, and leaves
everything else to JupyterLab, unchanged.

What a phone meets, measured at 390×844 (an iPhone 14-sized screen) with
JupyterLab 4.7:

| The desktop layout has                                             | On a small touch screen                                                       |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| A left sidebar (250px) beside the activity bar                     | The notebook keeps about 72px of width, about 3 characters per line           |
| The menu bar (File, Edit, View, Run, Kernel, Tabs, Settings, Help) | It is wider than the screen, and its menus are made for hover and shortcuts   |
| Dock tabs, the notebook toolbar and the status bar                 | Together about 110px of an 844px screen, with controls sized for a mouse      |
| Toolbar buttons about 21px tall                                    | Under half the 44px recommended for a finger                                  |
| Input and output prompts beside every cell                         | About 18% of the width left                                                   |
| The cell toolbar at the top right of the active cell               | It covers code on a narrow screen                                             |
| Files opened with a double click                                   | A double tap is unreliable on touch; on iOS it zooms                          |
| Tab, Esc, arrows and `()[]{}:=` from the keyboard                  | Phone keyboards lack them or hide them, so indenting and completion are hard  |
| Code at under 16px, no `viewport-fit`                              | iOS zooms when a cell is tapped, and the notch and home bar overlap the edges |
| Dialogs and notifications sized for a desktop                      | Buttons can be cut off and notifications cover controls                       |

On a wide window the extension switches itself off, and JupyterLab is
exactly as it was.

## What the extension does

- **Turns on only when it's relevant.** It applies to windows under 768px, to
  touch screens under 900px (phones and tablets in portrait), and to phones in
  landscape (touch screen, under 500px tall). It follows rotation and resizing
  live. You can also switch layouts per device: _More → Switch to desktop
  layout_, and a "Mobile layout" button takes you back.
- **Single-document layout** with a compact header. The header shows the
  document name (tap for this document: rename, save as, download, show in
  the file browser, close), an unsaved-changes dot, a kernel status chip
  (tap to restart, change or shut down the kernel) and a Save button. Each
  action has one place: switching and new documents are in Tabs, and More
  holds only what isn't one tap away elsewhere.
- **Bottom navigation:** Document · Files · Outline · Tabs · Inbox · More. Files,
  Outline and the other side panels open full screen instead of as 250px
  columns, and they close when you open a document.
- **Reading and editing:** a notebook opens for reading. A tap on a cell
  selects nothing and opens no keyboard (a tap on a name shows its type; a
  tap on that popup, or on the name again, closes it), and no selection is
  drawn. **A long press on a cell** switches the notebook to editing, with
  the cursor where the finger is (markdown shows its source). While
  editing, a tap opens a cell for typing and places the cursor, a long
  press on a name shows its type, the cell being edited shows ✓ (done) and
  ⋯ for the cell menu (run options, move, insert, duplicate,
  copy/cut/paste, split/merge, output, cell type, undo/redo, delete), and
  "Click to add a cell" at the end adds one. ✓, or a tap beside the cells,
  goes back to reading; markdown left after editing renders again. A new
  or empty notebook opens in editing. The first time, a hint says so.
  (Command `mobile-layout:edit-notebook`, with `on: true|false`, does the
  same from a keyboard or another extension.)
- **▶ on every code cell:** on its `[n]:` line, so one tap runs that cell
  without selecting it and without scrolling. A running cell's button turns
  into ■ to stop it. Beside it, for kernels that can debug, a quiet **Step
  through** starts the cell paused on its first line, to follow it line by
  line.
- **Cells running off screen** (a dependency another extension runs, Run
  all far below): a small chip at the notebook's top or bottom edge says
  "↑ Running 2 cells above"; tap it to go there. Nothing scrolls by itself.
- **Notebook bar** (above the bottom bar) for notebook-wide actions: Run all
  · Restart & run · Stop (and Autorun when set or on).
- **Autorun** (off by default; turn it on from More, or set `autorun` to
  keep it in the notebook bar; while it's on it's in the bar): while it's on, code cells run in notebook
  order as you scroll past them. Turning it on runs the cells that are on
  screen in full. After that, the next cell waits until all of it is on
  screen and you keep scrolling a little further (`autorunResistance`,
  96px); a faint ring around its Run button fills as you scroll and empties
  again if you stop or scroll back. At the end of the notebook, keep
  pushing up. A cell taller than the screen counts as on screen once its
  top reaches the upper quarter. Scrolling fast runs the cells you pass,
  still in order. Scrolling back up re-runs nothing, and cells already run
  in this kernel session (by any means) aren't repeated. It pauses while
  you type and switches itself off at the first error, with a notice.
  After a kernel restart it starts again from the top. The Autorun button
  in the notebook bar shows when it's on. Cells run at a readable pace
  (setting `autorunPace`, 350 ms). Running never moves the selection or
  scrolls.
- **Run all and Restart & run** run cells one at a time, without moving the
  selection or scrolling, and carry on past cells tagged `raises-exception` (as
  nbconvert does), stopping at any other error with a short message.
- **Step through code line by line** (`DEBUGGER.md`), for any kernel with
  the Jupyter Debug Protocol (ipykernel, xeus-python). Not a mode: the
  kernel's debugger is attached on the first step and let go when nothing
  needs it.
  - **Step through** beside a cell's ▶ starts it paused on its first line;
    while stepping, tap a line number to set a breakpoint;
  - when the code stops, the current line is highlighted, **Variables so
    far** shows below the cell (what the lines before have set, changes
    marked), and the cell's ▶ becomes **Next**, with Continue / Out / Into
    beside it; **All variables ›** opens a drawer with the whole namespace
    and the call stack;
  - edit the paused cell and tap **Again** to run the edited version up to
    the same line; Tab completes from what exists at the paused line;
  - values beside lines: at stops, and after every run for kernels that
    answer the optional `inlineValues` request.

  It is shown only while the mobile layout is active; on desktop,
  JupyterLab's own debugger is used. **On desktop, values beside lines**
  still show for kernels that provide them without a debug session (e.g.
  quiri): the kernel's debugger is never started, so JupyterLab's debugger
  is not affected. Settings `desktopValues` and `valueLanguages` (limit to
  some languages). Other extensions can follow it with the
  `IMobileDebugger` token.

- **Reactive notebooks** (running what a cell needs first, marking or
  re-running what depends on it) are not part of this extension: use
  [jupyterlab-reactive](https://github.com/mmesch/jupyterlab-reactive),
  which works in the phone layout too.
- **Tap a name to see its type:** while editing, tapping a name shows what
  the kernel knows about it (type, signature, value preview) in a small
  bubble until the next tap or scroll. Like Shift+Tab, the kernel gets the
  whole cell and the cursor position (setting `inspectCode`), so it can see
  local names; IPython gets just the name by default, because inside a
  call's parentheses it describes the call instead. If the reply says where
  the name is defined, the bubble has a **Go to definition** link (see
  "Definitions in inspect replies"). Setting `tapToInspect`.
- **Extra keys bar** above the on-screen keyboard while you edit: Esc, Tab
  (completion, or indent where there's nothing to complete), ⇧Tab
  (documentation), ↶ undo, ↷ redo, arrow keys, #⇆ (comment or uncomment),
  the common code symbols, and Run. Tapping a key keeps the keyboard open.
  Completion rows are 44px tall, and tapping one inserts it. The
  documentation tooltip spans the screen at up to half its height and closes
  when you tap elsewhere. Code editors tell phone keyboards not to
  autocorrect, capitalise or spellcheck.
- **Notebook readability:** prompts move above the cell as a small `[3]:`, so
  the code gets the full width. Long output lines and wide tables scroll
  inside the output rather than widening the page. Images scale down to fit.
  The code font is 14px (you can change it).
- **Touch details:** long press selects text in cells and outputs (JupyterLab's context menu stays for the mouse and the file browser), 44–48px touch targets, single tap to open files, no
  300ms tap delay, safe-area insets for the notch and home bar, full-width
  dialogs with stacked buttons, compact notifications under the header, and no keyboard-shortcut
  hints in context menus. On iOS it stops the zoom when you tap into a field,
  while pinch zoom still works. On Android the layout resizes when the
  keyboard opens (`interactive-widget=resizes-content`).
- **Plots:** matplotlib PNG and SVG images and markdown images shrink to
  fit the screen. Tap one to open a full-screen viewer with Actual size/Fit,
  pinch zoom and download. Plotly resizes on its own. Vega, Bokeh and wide
  tables keep their size and scroll sideways inside the output, because
  scaling interactive charts with CSS would break their hover and clicks.
- **Text size:** More → Display → Text size (A−/A+, 85–150%) scales code,
  outputs and markdown. It's saved per device. Long code lines scroll
  sideways inside their cell, with no scrollbar and a soft fade on the edge
  where text is hidden, so indentation stays readable. More → Display
  switches to wrapping instead (per device; default from `wrapCode`).
- **Opens a notebook on start** (`startupDocument`, `startupKernel`) when
  nothing else is open, with the notebook bar ready before the first tap,
  also inside an iframe where the page gets focus only on the first tap.
- **Notifications:** JupyterLab's own notifications (`Notification` from
  `@jupyterlab/apputils`, which this extension also uses for its short
  messages) show as compact toasts under the header. Ones that ask for an
  answer, like a tour's "Try the Welcome Tour", wait in the **Inbox** in
  the bottom bar (a bell with a quiet count) instead of covering the first
  cells.
  Warnings and errors still show as toasts.
- **Jupyter AI and jupyterlab-chat:** when a chat side panel is installed,
  Chat takes a slot in the bottom bar (Outline moves into More). The chat
  controls are touch-sized, the input uses 16px text, and code blocks and
  tables in answers scroll inside the message.
- **Themes:** tested with JupyterLab Light, Dark and Dark High Contrast.
  Every text element the extension draws meets WCAG AA contrast (4.5:1) in
  all three.
- **Leaves desktop untouched.** Before it changes anything, it saves the
  desktop layout (mode, sidebars, top bar) in the workspace and restores it
  when you leave mobile. A desktop browser that opens the same workspace
  later gets its layout back, even if the phone tab was closed without
  switching back. It hides the menu bar and status bar for the session only,
  so your user settings don't change.

All of the styling is under `body.jp-mod-mobile`. Colours come from
JupyterLab theme variables, so light, dark and high-contrast themes work.

## Works with other apps

Documents without their own mobile support get a **generic profile**. It
turns the document's toolbar into the action bar: the first four buttons,
then a Tools sheet for the rest. If the toolbar holds things that aren't
buttons (dropdowns, inputs), it stays visible instead, so nothing becomes
unreachable. More → "Show document toolbar" brings the original back.

This is tested with **JupyterGIS** (0.19). Its toolbar becomes Layer
browser · Add layer · Search · Identify · Tools, and its own bottom drawer
(layers, annotations, identified features) works as is.

To choose the buttons yourself, use the `pinned` setting (by file type,
command ids):

```json
{
  "pinned": {
    ".jgis": [
      "jupytergis:identify",
      "jupytergis:addMarker",
      "jupytergis:togglePanel"
    ]
  }
}
```

## For app developers: a mobile profile

An extension can describe its document type's phone layout through the
`IMobileLayout` token (see `src/tokens.ts`). Make the dependency
optional, so your extension works without this one:

```ts
import { IMobileLayout } from "jupyterlab-mobile";

const plugin = {
  id: "my-app:mobile",
  autoStart: true,
  optional: [IMobileLayout],
  activate: (app, mobile: IMobileLayout | null) => {
    mobile?.registerProfile({
      id: "my-app",
      rank: 50,
      matches: (w) => w instanceof MyDocumentWidget,
      actions: (w) => [
        {
          id: "identify",
          label: "Identify",
          icon: myIcon,
          isToggled: () => app.commands.isToggled("my-app:identify"),
          execute: () => app.commands.execute("my-app:identify"),
        },
      ],
      destinations: () => [
        { id: "my-app-layers", label: "Layers", preferred: true },
      ],
      setup: (w) => {
        /* hide your toolbar, adapt your widget */
      },
      teardown: (w) => {
        /* undo setup when the mobile layout ends */
      },
    });
  },
};
```

In your extension's package.json, list `jupyterlab-mobile` under
`jupyterlab.sharedPackages` with `{ "bundled": false, "singleton": true }`.
That way both extensions share one copy of the token.

Profile hooks, all optional: `setup` / `teardown` (once per document while
mobile is on), `activate` / `deactivate` (the document became current or
stopped being current), `actions` (the action bar), `menu` (sections at the
top of More), `destinations` (side panels for the bottom bar's contextual
slot; `preferred` wins over a chat), `keyboardRun` (what Run on the
extra-keys bar does), and `badge` (a status pill in the header). The
highest `rank` that `matches` wins. The generic profile has rank -1000.

## For extension developers: buttons and messages, the JupyterLab way

Nothing here needs a dependency on this extension. The phone layout picks
up what you add to JupyterLab itself:

| You add                                                                           | On desktop                           | On a phone                                                                                                                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A `"Cell"` item in `jupyter.lab.toolbars` (your settings schema)                  | JupyterLab's cell toolbar            | a button beside Run: on every code cell while reading, on the cell being edited while editing (two fit, one under 360px; the rest go to the cell's ⋯ sheet under "Actions") |
| A `"Notebook"` item in `jupyter.lab.toolbars`, or `panel.toolbar.insertItem(...)` | the notebook toolbar                 | an entry in More, under "Toolbar"                                                                                                                                           |
| `Notification.info(...)` and friends                                              | a toast, and the notification center | a compact toast under the header; if it has buttons, in the Inbox (bottom bar)                                                                                              |

For example, in your plugin's schema:

```json
"jupyter.lab.toolbars": {
  "Cell": [{ "name": "quiri-step", "command": "quiri:step", "rank": 60 }]
}
```

Notes:

- The command decides when the button shows (`isVisible`, checked for the
  active cell), whether it's greyed out (`isEnabled`) and pressed
  (`isToggled`). Its label and icon are used unless the item sets its own
  `label` or `icon`. Each button has the class `jpm-cellbtn-x-<name>`.
- Items the phone layout already has are left out: move, insert,
  duplicate and delete for cells; save, cut/copy/paste, run, interrupt,
  restart, the cell type, the kernel name and the debugger toggle for
  notebooks.
- A notebook toolbar entry presses the toolbar's own button, so it does
  what it does on desktop. Toolbar items that aren't buttons (a select, a
  status) are left out.
- Toolbar items made by your own widget factory (no `command`) can't be
  shown in a cell's row.

## Definitions in inspect replies

A kernel can say where a name is defined, in its `inspect_reply`, either as
`data["application/vnd.jupyter.definition+json"]` or as
`metadata.definition`:

```json
{"cell_id": "c1a2…", "line": 3, "column": 5, "label": "Go to definition"}
{"path": "lib/helpers.py", "line": 42}
```

`cell_id` is a cell of the same notebook (or of the notebook at `path`);
`path` alone opens that file. Lines and columns count from 1; `label` is
optional. A list is accepted (the first entry is used). The tap-to-inspect
bubble then shows a link that selects the cell or opens the file, with the
cursor there.

## How it's built

```
src/
  tokens.ts            public API: IMobileLayout, IMobileProfile, ...
  core/adapter.ts      IShellAdapter + LabShellAdapter (the only JupyterLab-shell code)
  core/layout.ts       the frame: header, bottom bar, action bar, sheets, extra keys, viewport
  core/sheet.ts        bottom sheets
  core/viewer.ts       full-screen image viewer
  core/widgets.ts      header, bars, extra-key definitions
  profiles/generic.ts  any document: toolbar -> action bar
  profiles/notebook.ts notebooks: notebook bar, cell menu, Outline
  profiles/notebook-cells.ts  per-cell actions and Autorun
  profiles/notebook-toolbars.ts  JupyterLab's cell and notebook toolbars on the phone
```

A Notebook 7 adapter would implement `IShellAdapter` for its shell. The
core and the profiles stay as they are.

## Install

```bash
pip install jupyterlab-mobile
jupyter labextension list              # should show jupyterlab-mobile enabled
```

Or from a release (no Node needed): download the wheel attached to the
[latest release](https://github.com/mmesch/jupyterlab-mobile/releases) and
install it:

```bash
pip install jupyterlab_mobile-*-py3-none-any.whl
jupyter labextension list              # should show jupyterlab-mobile enabled
```

From GitHub or a clone (builds the extension, so it needs Node.js 18 or
newer):

```bash
pip install git+https://github.com/mmesch/jupyterlab-mobile
# or, in a clone: pip install .
```

Then open JupyterLab on a phone, or narrow a desktop window below 768px.

### JupyterLite

JupyterLite bundles extensions when the site is built, so add the extension
before `jupyter lite build`. Either install the wheel in the environment
you build from:

```bash
pip install jupyterlab_mobile-*-py3-none-any.whl
jupyter lite build --contents <your-notebooks> --output-dir _output
```

or, without installing anything, point the build at the wheel in
`jupyter_lite_config.json` next to where you build:

```json
{
  "LiteBuildConfig": {
    "federated_extensions": ["jupyterlab_mobile-<version>-py3-none-any.whl"]
  }
}
```

Check that `_output/extensions/jupyterlab-mobile/` exists, then serve
`_output` as before. The mobile layout applies to the JupyterLab interface
(`/lab/`). JupyterLite's Notebook-style interface (`/notebooks/`) is left
unchanged. Tested with JupyterLite 0.9 (JupyterLab 4.7) and the Pyodide
kernel; see `ui-tests/run_jupyterlite.sh`.

## Settings (Settings → Settings Editor → Mobile layout)

| Setting             | Default  |                                                                                                                                          |
| ------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`              | `auto`   | `auto`, `always` or `never`                                                                                                              |
| `breakpoint`        | `768`    | width (px) below which any device uses the mobile layout                                                                                 |
| `touchBreakpoint`   | `900`    | width (px) below which touch devices use it                                                                                              |
| `keyboardBar`       | `true`   | show the extra keys bar                                                                                                                  |
| `codeFontSize`      | `14`     | code font size (px) in mobile                                                                                                            |
| `compactPrompts`    | `true`   | show `[n]:` above cells                                                                                                                  |
| `singleTapOpen`     | `true`   | one tap opens files in the file browser                                                                                                  |
| `wrapCode`          | `false`  | wrap long code lines instead of scrolling them sideways (each device can switch in More → Display)                                       |
| `startupDocument`   | `""`     | notebook to open when the app starts with nothing open, e.g. `index.ipynb`                                                               |
| `startupKernel`     | `""`     | kernel for it (default: the notebook's own)                                                                                              |
| `autorun`           | `false`  | keep Autorun in the notebook bar (otherwise it's in More, and in the bar while it's on)                                                  |
| `autorunResistance` | `96`     | how far (px) to keep scrolling past a cell on screen in full before Autorun runs it; 0 runs it right away                                |
| `autorunPace`       | `350`    | pause (ms) between cells in Autorun, so you can follow                                                                                   |
| `tapToInspect`      | `true`   | tap a name while editing to see its type                                                                                                 |
| `inspectCode`       | `auto`   | what a tap on a name sends: `cell` (whole cell and cursor, like Shift+Tab), `name`, or `auto` (name for IPython, cell for other kernels) |
| `markdownButtons`   | `corner` | a selected markdown cell's buttons: over its top-right `corner`, or at the `bottom` of the notebook, never over the text                 |

Commands in the command palette: _Use Mobile Layout on This Device_ (toggle)
and _Mobile Layout: Follow Screen Size on This Device_.

## Tests and CI

`ui-tests/run_all.sh` starts a throwaway JupyterLab, copies
`ui-tests/fixtures/` into it and runs every suite (264 checks, with
JupyterGIS and both xeus-python versions). It needs
`pip install playwright ipykernel` and `python -m playwright install
chromium`. The JupyterGIS suite runs if `jupytergis` is installed, the
xeus-python debugger runs if `xeus-python` is, and
`XEUS_PREFIX=/path/to/env` adds a second xeus-python (for example 1.0
from conda-forge). See `ui-tests/README.md`.

`npm run test:unit` runs the debugger's unit tests in Node, without
JupyterLab (session states, Murmur2 against ipykernel's, line values).

GitHub Actions (`.github/workflows/`):

- `build.yml` runs on every push and pull request. It builds the extension,
  wheel and standalone installer, then runs the UI tests twice: with plain
  JupyterLab and with JupyterGIS. Screenshots are uploaded on failure.
- `release.yml` runs when you push a tag like `v0.4.0`. It builds and
  creates a GitHub release with the wheel and `install_jupyterlab_mobile.py`
  attached, using that version's section of CHANGELOG.md as the notes. The
  tag must match `package.json`.

For testing on a real phone, see PHONE_TESTING.md.

## Develop

```bash
jlpm install          # or npm install
./build.sh            # tsc + jupyter labextension build (uses your installed JupyterLab's core metadata)
jupyter labextension develop . --overwrite
```

`build.sh` passes `--core-package-file` from your installed JupyterLab, so the
build works without network access to look up `@jupyterlab/core-meta`.

## Layout

- `src/index.ts`: when to switch, entering and leaving mobile, shell
  changes, header, navigation, cell bar, extra keys bar, and sheets
- `src/sheet.ts`: the bottom-sheet component, used in place of menus
- `src/widgets.ts`: the header and bar widgets, and the extra keys list
- `style/base.css`: all styles, scoped under `body.jp-mod-mobile`
- `schema/plugin.json`: settings

## Known limitations

- Tested in Chromium with mobile emulation against JupyterLab 4.7 (with and
  without jupyter-collaboration):
  390×844 portrait, 844×390 landscape, an 820×1180 touch tablet, and desktop
  windows (mouse) at 700, 860 and 1280px. Also tested with Jupyter AI 3.3 /
  jupyterlab-chat 0.26 and the three bundled themes. See `ui-tests/`. It
  has not been tested on a physical iPhone or Android device yet. The
  keyboard handling there (visualViewport offsets, iOS focus rules) is the
  part most likely to need adjusting.
- Charts: JupyterLab 4.7 renders Vega-Lite 5 (Altair 5). Altair 6 makes
  Vega-Lite 6, which isn't supported there yet, on desktop either.
- AI answers were not tested end to end, because no model was configured.
  The chat UI, sending, and how code blocks and tables render were tested.
- With wrapping switched on, wrapped code lines continue at column 0 rather
  than under their indentation.
- Autorun runs cells that are new to this kernel session. A cell you edit
  after it ran is not re-run by scrolling; use its ▶ button.
- Debugger: xeus-python 0.19.0 (the pip version) can stop answering when
  several `variables` requests arrive at once after a step (JupyterLab's
  debugger asks for variables on every stop too). Fixed in xeus-python
  0.19.2; 1.0 works fully. With 0.19.0, stopping at a breakpoint and
  continuing work.
- Debugger: JupyterLab's debugger and the mobile one speak the same
  protocol to the same kernel. On a phone the mobile debugger is used and
  JupyterLab's debugger sidebar stays closed; on desktop it's JupyterLab's
  debugger, as always.
- Debugger in JupyterLite: the Pyodide kernel can't debug. xeus-python can
  since December 2026 (xeus-python 1.0, jupyterlite-xeus 8), with
  JupyterLite 0.10 or a cross-origin-isolated site; not tested here (see
  DEBUGGER.md, section 8).
- At phone width, opening a notebook from a `/lab/tree/…` link logs
  `Cannot read properties of null (reading 'observe')` in the browser
  console, with or without this extension. It's harmless, and the tests
  ignore it.
- Rarely (3 times in about 40 page loads during long test runs), opening a
  `/lab/tree/…` link showed the previously open document instead. It didn't
  reproduce in 12 targeted runs with or without the extension, and the
  cause isn't known yet.
- Third-party sidebar panels that lay out their content in JavaScript with
  fixed widths may not fill the full-screen panel width.
- Drag-and-drop of cells or files is not adapted for touch. Use Up/Down and
  Cut/Paste instead.

## How this was made

Most of the code, tests and documentation, and many replies in the issues,
were written with an AI coding assistant, directed and reviewed by the
author, who is responsible for the result.
