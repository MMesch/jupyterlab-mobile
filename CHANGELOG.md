# Changelog

## 0.8.0

Highlights: stepping through code without a mode (a quiet Step through
beside ▶, the paused cell's ▶ becomes Next, variables so far below the
cell, callers stay marked); long press to edit a cell, with no Edit
button; a code console that works on phones; **How was this computed?**
for kernels that explain their values; and a steadier screen while
running and stepping: nothing moves after the tap.

- **How was this computed?** (#24): with a kernel that announces
  `derivation`, the type popup has a link that opens the value's
  derivation in the Variables drawer's How tab: one row per step,
  `label = value` with its code, children fetched when opened, and a tap
  on a step with a place scrolls there and marks its line. A new,
  kernel-neutral `derivation` debug request, answered without a debug
  session (DEBUGGER.md). Command `mobile-debugger:how-computed`.

* **No Edit button** (#25): a long press on a cell edits it; ✓ on the cell
  being edited, or a tap beside the cells, goes back to reading. A one-time
  hint says so. Command `mobile-layout:edit-notebook` (`on: true|false`)
  for keyboards and other extensions.
* The type popup closes on a tap on it, or on a second tap on the same
  name (#25).
* **The keyboard stays up for the Settings search** (#12): right after a
  tap focused it, JupyterLab re-focused the Settings editor's panel (a
  document's mousedown handler, with the mouse events phones send after a
  tap), and the keyboard flashed up and went away. When one of a field's
  own containers takes the focus within 400 ms of the tap that focused
  the field, with no new tap, the focus goes back to the field. Found with
  the Report lost focus diagnostic.
* The variables panel under a stepped cell no longer scrolls inside: it
  grows to show every variable as names appear, and is fitted again when
  stepping goes into or out of a function (#23). Room reserved at the tap
  now also counts definitions with parameters (`speed p := …`,
  `double x = …`).
* **Long press on a cell** (#21, #22): while reading, it opens that cell
  for editing with the cursor where the finger is (a markdown cell shows
  its source). While editing, a tap only places the cursor (no type
  bubble); a long press on a name shows its type. While reading, a tap on
  a name still shows it.
* **Markdown renders again after editing** (#22): a markdown cell left for
  another cell, or Edit turned off, shows rendered, without running it.
* **Step through is smoother** (#21): JupyterLab's own debugger sidebar no
  longer opens on a phone when a debug session starts. For one frame it
  took the notebook's width, so cells rewrapped and the scroll jumped. Now
  the only movement on the tap is the variables panel making its room.
* Stepping into a function in another cell no longer makes the calling
  cell look abandoned (#20): its line stays marked, dimmed, with its values
  so far beside lines (asked for its own frame); the paused cell keeps the
  controls.
* The variables panel is sized to its rows (up to four, then it scrolls),
  reserving room at the tap for the names the cell binds; its height
  changes only when the focus does (into or out of a function). It stays
  in the cell it was put in, showing the function's variables after Into
  (#20).
* Bar buttons whose command has no icon of its own (the console's Run,
  Restart, Clear) get one from what they do, instead of all showing the
  same list icon (#19).
* New diagnostic setting **Report lost focus**: when a text field loses
  focus right after getting it, with no tap in between (a keyboard that
  flashes up and goes away), a toast says who took it and which script
  did; the full stack goes to the browser console (#12).
* **The code console works on phones:** its prompt stays above the key
  bar while typing (it was covered), the key bar's Run runs it
  (JupyterLab runs a console line with Shift+Enter, which a phone keyboard
  can't type; Enter adds a line), and a tap anywhere on the prompt, its
  "[ ]:" or the space around the code, types into it. The key bar's keys
  fade at the right edge while more keys are that way.
* Stepping: the "Variables so far" panel takes its room when Step through
  is tapped, with a fixed height that scrolls inside; nothing below moves
  when the stop comes or while stepping (#18). Inline values no longer
  make a line 1px taller.
* Step through no longer makes the notebook flash (#17): line numbers show
  only in the cell being stepped, the one paused in and cells with
  breakpoints; other editors don't move. While a tapped cell's run gets
  going (▶ or Step through), it stays where it is on screen when cells
  above it grow (outputs of what it needs, run first).
* **Stepping is no longer a mode:** a quiet **Step through** (code lines
  with a pointer) beside each code cell's ▶ starts the cell paused on its
  first line; ▶ always runs. The kernel's debugger is attached on the first
  step and let go once nothing is paused and no breakpoint is left. The
  Step button in the notebook bar is gone.
* Room for other extensions' marks on cells (seen with jupyterlab-reactive):
  a note under the prompt (its `::after`, such as "stale +2") shows beside
  "[3]:" instead of being cut off; reading mode hides only JupyterLab's
  focus ring, so a cell's own shadow (a stale bar) stays; with compact
  prompts `--jp-cell-prompt-width` is 0, so lines aligned to the prompt
  column line up with the code.
* Stepping: the step controls are on the paused cell, beside its ▶, which
  is now **Next**; the cell's head stays at the top while its lines scroll.
  The notebook bar doesn't change while paused; **All variables ›** is in
  the panel below the cell. Kernels can list their steps with the
  `supportedSteps` capability (DEBUGGER.md). Tab asks the paused frame
  only when the kernel announces `supportsCompletionsRequest`; Again
  interrupts only a kernel still running the cell.
* Phone: a tap anywhere on a search box (beside its inner input too)
  focuses the input from the tap, so the keyboard comes up (#12).
* One way to step through code replaces Debug and the separate stepping:
  a cell starts paused on its first line; **Variables so far** shows
  below the paused cell (changed names marked), while the drawer keeps the
  whole namespace; the paused cell can be edited, and **Again** runs the
  edited cell up to the same line; Tab completes from the paused frame
  (DAP `completions`).
* **Running moves nothing:** Run all, Restart & run, Autorun and a cell's ▶
  no longer move the selection or scroll; a cell running off screen shows
  the chip at the edge instead. A cell that runs again keeps its height
  until the run ends, so nothing below jumps when its outputs are cleared
  (#15).
* **The Variables drawer follows the finger** when dragged, then settles
  at the nearest height, or closes when pulled or flicked down (#13).
* **|▶ has the debugger's colour** (orange), so it isn't mistaken for Run
  (#14).
* **The Settings editor shows one column at a time:** the list of settings,
  then the chosen one's form full width with "‹ All settings" to go back.
* **Breakpoints are a small dot** beside the line number, which keeps its
  colour; the whole gutter still toggles them (#9).
* **A line's value stands alone** (`1` beside `a = x`, not `a = 1`); a line
  with several values names each (`a = 1 · b = 2`). DEBUGGER.md recommends
  the same to kernels (#10).
* **Autorun is always reachable:** "Turn Autorun on" is in More; the
  `autorun` setting keeps it in the notebook bar instead, and it is in the
  bar while it's on (#11).
* **Fields JupyterLab focused on its own** (the Settings search) are focused
  anew by a tap, so iOS raises the keyboard (#12).
* **Inbox:** JupyterLab's notifications that wait for an answer (a tour's
  prompt, news) sit behind a bell in the bottom bar, next to More, with a
  quiet count (no red, no motion), instead of over the cells or in More.
* **Reading and editing.** A notebook opens for reading: a tap selects
  nothing and opens no keyboard, and no selection is drawn. One **Edit**
  toggle in the notebook bar (instead of an Edit button on each cell and
  Add cell in the bar) switches to editing, where a tap opens a cell for
  typing, the cell being edited shows ⋯, and "Click to add a cell" adds
  one. New or empty notebooks open in editing.
* **Step through a cell:** while the debugger is on, ▶ shows |▶ and starts
  the cell paused on its first line (a one-off stop, not one of your
  breakpoints).
* **Cells running off screen** show a small chip at the notebook's edge
  ("↓ Running 1 cell below"); tap it to go there.
* Tap-to-inspect works from the tap position, so it works while reading.
* qurio is now **quiri** in the docs (#8).
* **One place per action.** The Autorun pill in the header is gone (the
  notebook bar's button shows it's on). More no longer repeats the notebook
  bar (Run all, Restart & run, Interrupt, Autorun), the kernel chip (Change
  kernel), the header's Save, or Tabs (New notebook, New terminal), and no
  longer lists JupyterLab's debugger panel next to Debug. The title now
  opens a sheet for the document itself (rename, save as, download, show in
  the file browser, close) instead of a second copy of Tabs. The kernel
  chip leaves out Interrupt and Restart & run where the notebook bar has
  them. The cell's ⋯ sheet drops "Run and go to next cell" (▶ is on the
  cell). A document whose own toolbar is on screen no longer has its tools
  repeated in More. `t_screens.py` checks that More repeats nothing.
* **Autorun is off by default** and offered only with the new `autorun`
  setting. When on, a cell runs once all of it is on screen and you keep
  scrolling a little further (`autorunResistance`, 96px; 0 for right
  away). A faint ring around the next cell's Run button fills as you
  scroll and empties if you stop, so it's clear which cell runs and when.
  Turning Autorun on runs what's on screen in full.
* **Calmer screens.** Turning a toggle on (Autorun, Debug) no longer
  widens its button and shifts the bar; status messages have no close
  button; the selected file in the file browser is marked softly instead
  of with a solid blue row. New suite `t_screens.py` checks that the
  header and bars stay put while a cell runs, Autorun or the debugger turn
  on, and editing starts, and screenshots each screen.

## 0.7.0

- **Breaking: extensions add buttons and messages the JupyterLab way.**
  The phone layout now shows JupyterLab's cell toolbar items (`"Cell"` in
  `jupyter.lab.toolbars`) as buttons in the active cell's row, the
  notebook toolbar's extra buttons in More, and JupyterLab's notifications
  as compact toasts under the header. Notifications with buttons wait in
  More under "Notifications", with a count. Removed: the
  `IMobileCellActions` token, the `mobile-notebook:add-cell-action` /
  `remove-cell-action` commands and `IMobileLayout.toast()`. See the
  README, "For extension developers".
- **Nothing moves when a cell is selected.** Run stays at the right edge of
  the cell row, with Edit and ⋯ appearing to its left; markdown cells keep
  their top-right corner free, so their buttons never cover text, and look
  like a code cell's. Selection no longer adds a second frame around
  rendered markdown or heading anchors (¶). Text output wraps at spaces
  instead of inside numbers. New suite `t_stability.py` measures every
  cell, button and bar before and after each step.
- **Debugger: stops outside the notebook** (#7). A note says where the
  debugger stopped and Out becomes the main action; a step that leaves
  every cell is stepped out of automatically (`stepOutOfLibraries`).
- **Debugger: `showsValues(panel)`, `showsValuesChanged` and the
  `jpm-mod-values` class** (#6), so a kernel's own extension can hide its
  value hints while this plugin shows values.

- **Removed: run plans.** Planning runs from cell dependencies, and showing
  it (the ↑/↓/+N counts on Run buttons, "out of date" marks, the flash on
  updated cells), now belongs to
  [jupyterlab-reactive](https://github.com/mmesch/jupyterlab-reactive),
  which draws its own marks and works in the phone layout. Gone from
  here: the `jupyter.run_plan` comm and MIME types (also the R4TIO ones),
  `RUN_PLAN.md`, `jupyterlab_mobile.run_plan`, the `mobile-notebook:mark-cells`
  command and the `runPlans` setting. Run all, Restart & run and Autorun
  keep their pacing, follow-along and `raises-exception` handling.
- A debugger on the phone (plugin `jupyterlab-mobile:debugger`, spec in
  `DEBUGGER.md`): Debug in the notebook bar, breakpoints by tapping line
  numbers, the current line highlighted, a step bar (Continue / Over /
  Into / Out / Variables), and a drawer with variables, call stack and full
  values. Values beside lines at stops, and after runs for kernels with the
  optional `inlineValues` request (also without a debug session, issue
  #2). Breakpoints are kept per notebook in the browser. Only while the
  mobile layout is active; JupyterLab's own debugger on desktop.
- On desktop: values beside lines for kernels that provide them without a
  debug session, never starting the kernel's debugger, so JupyterLab's own
  is unaffected (issue #3). Settings `desktopValues` (on) and
  `valueLanguages` (empty: every such kernel).
- `IMobileDebugger` token (state, stopped / continued, inline values), for
  jupyterlab-reactive (issue #4).
- `IMobileLayout.addActionProvider` and `barsTop`: extensions can add
  actions to the bottom bar, or replace it (the step bar).
- Tests: `npm run test:unit` (30 Node tests), `t_debugger.py` (72 checks:
  ipykernel, xeus-python 0.19 and 1.0, an inlineValues test kernel, desktop
  and layout switches).

## 0.6.1

- Runs on any JupyterLab 4 without "Unsatisfied version" warnings: the
  shared packages now ask for `^4.0.0` (the build used to copy the
  building JupyterLab's own ranges, e.g. `^4.7.0`). Tested with
  JupyterLite 0.8.8 (JupyterLab 4.6) and 0.9.0 (4.7); CI runs both.
- Tap to inspect sends the whole cell and the cursor position, like
  Shift+Tab (setting `inspectCode`: `auto` keeps sending only the name to
  IPython, whose answer inside a call describes the call). A definition in
  the reply (`application/vnd.jupyter.definition+json` or
  `metadata.definition`: cell id or path, line, column) adds a "Go to
  definition" link. The bubble now opens above the line when there is room,
  hides on scroll, and uses the element touched at pointerdown.
- Setting `markdownButtons`: `bottom` puts a selected markdown cell's
  buttons in a pill at the bottom of the notebook instead of its corner.
- Tests: `t_inspect.py` (16 checks); JupyterLite suite checks for version
  warnings.

## 0.6.0

- Fixed: only the first notebook got cell buttons, and the title stayed on
  it. Opening a document while focus is elsewhere (filebrowser:open-path
  focuses the hidden file browser; an iframe has no focus before the first
  tap) left JupyterLab's current widget on the previous document. The
  mobile layout now treats the document on screen as current, and tells
  JupyterLab (focus, and the notebook tracker that notebook commands use).
- Opening a document with filebrowser:open-path no longer leaves the Files
  panel covering it.
- Cell actions for other extensions: the `IMobileCellActions` token
  (`addButton`, `addMenuItem`, `refresh`) and the JSON commands
  `mobile-notebook:add-cell-action` / `mobile-notebook:remove-cell-action`.
  Up to two extra buttons per row (one under 360px), the rest in ⋯.
- Tests: `t_multi.py` (52 checks): several notebooks, in a page and an
  iframe; cell actions at 390 and 320px.

## 0.5.1

From the R4TIO handoff:

- Long press selects text in cells, outputs and editors again (JupyterLab's
  context menu cancelled it). Mouse right-click, and long press in the file
  browser and tabs, still open JupyterLab's menu.
- The notebook no longer jumps up 32px on the first tap: the hidden
  toolbar's space is given back when the notebook is shown and whenever
  something shows the toolbar again.
- Vega-Lite charts with `width: "container"` fill the output (up to 760px);
  the ⋯ menu no longer reserves a column.
- Autorun starts cells when scrolling pauses, not the moment they cross the
  reading line.
- Run badges show direction: ↑2 (cells above run first), ↓3 (cells below
  re-run).
- Accepts R4TIO's renamed formats: `application/vnd.r4tio.rerun+json` and
  `application/vnd.r4tio.badges+json` (and the older `r4tiox` names).
- Tests: `t_touch.py` (10 checks); `t_plans.py` now 52.

## 0.5.0

- Run plans: a vendor-neutral protocol (`RUN_PLAN.md`, comm target
  `jupyter.run_plan`, MIME `application/vnd.jupyter.run-plan+json`) for
  kernels to ask for prerequisites to run first, dependents to re-run or be
  marked out of date, and to preview what a Run will run ("+N" on ▶). Also
  accepts R4TIOX's `application/vnd.r4tiox.rerun+json`. Reference IPython
  kernel side: `%load_ext jupyterlab_mobile.run_plan`.
- Cell marks: _out of date_ (dimmed output, label by the prompt, cleared
  when the cell runs) and _updated_ (a short flash), with the
  `mobile-notebook:mark-cells` command for other extensions.
- Run all and Restart & run run cells one by one, follow along, and carry
  on past `raises-exception` cells (JupyterLite's kernel cancels queued
  cells after any error).
- Autorun is paced (`autorunPace`) and the selection follows the running
  cell without fighting your scrolling. Its messages are toasts.
- Long code lines scroll sideways with edge fades by default; wrapping is a
  per-device switch in More → Display.
- Tap a name while editing to see its type (`tapToInspect`).
- `startupDocument` / `startupKernel`: open a notebook on start, with the
  notebook bar shown before the first tap (also in iframes).
- `IMobileLayout.toast()` for short messages.
- Selecting a markdown cell no longer pushes the page down: its buttons
  float over the cell's corner.
- Tests: `t_plans.py` (50 checks).

## 0.4.0

- Restructured into a core, a JupyterLab shell adapter and per-document
  profiles, with a public `IMobileLayout` API (`registerProfile`) for other
  extensions.
- Generic profile: any app's toolbar becomes the mobile action bar (first
  four buttons, then a Tools sheet). Tested with JupyterGIS 0.19.
- `pinned` setting: choose the action-bar commands per file type.
- The bottom bar's contextual slot is chosen per document: a preferred
  panel (e.g. a map's layers), else Chat, else the document's panel (e.g.
  Outline).
- Kernel sheet uses the Kernel menu's commands, so it works for consoles too.
- Extra keys: ↶ undo, ↷ redo, #⇆ comment/uncomment. Completion rows are
  44px and tappable. The documentation tooltip (⇧Tab) is full width, at most
  half the screen tall, and closes when you tap elsewhere.
- CI: GitHub Actions build and UI tests (with and without JupyterGIS), and
  tag-triggered releases with the wheel and the standalone installer.
- Tests: `t_editing.py` (16 checks) and `t_gis_mobile.py` (12 checks).
  `ui-tests/run_all.sh` uses a throwaway server and fixtures.
- PHONE_TESTING.md: a 15-minute checklist for real devices.

## 0.3.0

- Cell actions moved onto the cells: ▶ Run on every code cell (■ Stop while
  it runs), and Edit/Done and ⋯ on the active cell, including markdown. No
  more trips to the bottom of the screen to run or edit a cell.
- The bottom cell bar became a notebook bar: Run all, Restart & run,
  Autorun, Stop, Add cell. Move up/down and cell type are in the cell menu.
- Autorun: cells run in order as you scroll to them. It stops at the first
  error and starts over after a kernel restart.
- The kernel chip shows a short name ("Python 3").
- Scrolling past the end of a notebook is limited to 45% of the screen, so
  flinging to the bottom no longer shows an empty screen.
- Tests: `t_cells.py` (15 checks) and `t_autorun.py` (15 checks) added.

## 0.2.0

- Plots: matplotlib SVG/PNG images now scale to the screen (previously
  cropped). Tap an image to open a full-screen viewer (Actual size/Fit,
  pinch zoom, download).
- Text size control (A−/A+, 85–150%, saved per device) in More → Display.
- Code cells soft-wrap in the mobile layout (`wrapCode` setting), and wrapping
  is undone when you return to desktop.
- Larger text: bar labels 12px, prompts 12px, markdown 16px, kernel chip 13px.
- Contrast: bar labels, sheet headings and prompts now meet WCAG AA in the
  Light, Dark and Dark High Contrast themes. Fixed the active-tab highlight
  in Dark.
- Jupyter AI / jupyterlab-chat: Chat gets a bottom-bar slot (Outline moves to
  More), with touch-sized chat controls, a 16px input, and code blocks and
  tables that scroll inside the message.
- Fixed: context-menu separators were 42px tall.
- Fixed: Escape stopped closing a sheet after a tab was closed from it.
- Added the Playwright UI test suite (`ui-tests/`).

## 0.1.0

- First version.
