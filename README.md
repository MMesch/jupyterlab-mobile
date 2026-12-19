# jupyterlab-mobile

A touch-friendly layout for JupyterLab 4 on phones and small tablets. It turns
on automatically on small screens, turns off again when the window gets wide
(rotation, resizing, a desktop browser on the same workspace), and leaves the
desktop UI exactly as it was.

## What's wrong with stock JupyterLab on a phone

Measured at 390×844 (an iPhone 14-sized screen) with JupyterLab 4.7:

| Problem | Effect |
|---|---|
| Left sidebar opens at 250px next to a 33px activity bar | The notebook gets **72px** of width, about 3 characters per line |
| Menu bar (File, Edit, View, Run, Kernel, Tabs, Settings, Help) | Runs off the right edge, and its menus expect hover and keyboard shortcuts |
| Dock tab bar, notebook toolbar and status bar always shown | About 110px of a 844px screen goes on chrome you can barely tap |
| Toolbar buttons are about 21px tall | Under half the 44px minimum touch target |
| Input/output prompts reserve about 70px on every line | Roughly 18% of the remaining width is lost |
| Cell toolbar floats over the top-right of the active cell | It covers code on a narrow screen |
| Files open with a **double click** | Double-tap is unreliable on touch, and on iOS it often zooms instead |
| No Tab, Esc, arrow keys or `()[]{}:=` on phone keyboards | Indenting, completion and leaving edit mode are close to impossible |
| Code font under 16px, viewport without `viewport-fit` | iOS zooms the page when you tap into a cell, and the notch and home bar overlap the UI |
| Dialogs and toasts are sized for desktop | Buttons get cut off, and toasts cover the controls |

## What the extension does

* **Turns on only when it's relevant.** It applies to windows under 768px, to
  touch screens under 900px (phones and tablets in portrait), and to phones in
  landscape (touch screen, under 500px tall). It follows rotation and resizing
  live. You can also switch layouts per device: *More → Switch to desktop
  layout*, and a "Mobile layout" button takes you back.
* **Single-document layout** with a compact header. The header shows the
  document name (tap to switch documents), an unsaved-changes dot, a kernel
  status chip (tap to interrupt, restart or change the kernel) and a Save
  button.
* **Bottom navigation:** Document · Files · Outline · Tabs · More. Files,
  Outline and the other side panels open full screen instead of as 250px
  columns, and they close when you open a document.
* **Actions on the cell itself:** every code cell has a ▶ button on its
  `[n]:` line, so one tap runs that cell without selecting it first and
  without scrolling. A running cell's button turns into ■ to stop it. The
  active cell (code or markdown) also shows Edit/Done and ⋯, which opens the
  cell menu: run options, move up/down, insert, duplicate, copy/cut/paste,
  split/merge, output, cell type, undo/redo and delete.
* **Notebook bar** (above the bottom bar) for notebook-wide actions: Run all
  · Restart & run · Autorun · Stop · Add cell.
* **Autorun:** while it's on, code cells run in notebook order as they
  scroll past a line 60% down the screen. Scrolling fast runs the skipped
  cells too, still in order. Scrolling back up re-runs nothing, and cells
  already run in this kernel session (by any means) aren't repeated. It
  pauses while you type and switches itself off at the first error, with a
  notice. After a kernel restart it starts again from the top. A header
  pill shows it's on; tap the pill to turn it off.
* **Extra keys bar** above the on-screen keyboard while you edit: Esc, Tab
  (completion or indent, as on desktop), ⇧Tab (tooltip), arrow keys, the
  common code symbols, and Run. Tapping a key keeps the keyboard open.
* **Notebook readability:** prompts move above the cell as a small `[3]:`, so
  the code gets the full width. Long output lines and wide tables scroll
  inside the output rather than widening the page. Images scale down to fit.
  The code font is 14px (you can change it).
* **Touch details:** 44–48px touch targets, single tap to open files, no
  300ms tap delay, safe-area insets for the notch and home bar, full-width
  dialogs with stacked buttons, toasts above the bars, and no keyboard-shortcut
  hints in context menus. On iOS it stops the zoom when you tap into a field,
  while pinch zoom still works. On Android the layout resizes when the
  keyboard opens (`interactive-widget=resizes-content`).
* **Plots:** matplotlib PNG and SVG images and markdown images shrink to
  fit the screen. Tap one to open a full-screen viewer with Actual size/Fit,
  pinch zoom and download. Plotly resizes on its own. Vega, Bokeh and wide
  tables keep their size and scroll sideways inside the output, because
  scaling interactive charts with CSS would break their hover and clicks.
* **Text size:** More → Display → Text size (A−/A+, 85–150%) scales code,
  outputs and markdown. It's saved per device. Code cells soft-wrap in the
  mobile layout (setting `wrapCode`), because only about 40 monospace
  characters fit across a phone.
* **Jupyter AI and jupyterlab-chat:** when a chat side panel is installed,
  Chat takes a slot in the bottom bar (Outline moves into More). The chat
  controls are touch-sized, the input uses 16px text, and code blocks and
  tables in answers scroll inside the message.
* **Themes:** tested with JupyterLab Light, Dark and Dark High Contrast.
  Every text element the extension draws meets WCAG AA contrast (4.5:1) in
  all three.
* **Leaves desktop untouched.** Before it changes anything, it saves the
  desktop layout (mode, sidebars, top bar) in the workspace and restores it
  when you leave mobile. A desktop browser that opens the same workspace
  later gets its layout back, even if the phone tab was closed without
  switching back. It hides the menu bar and status bar for the session only,
  so your user settings don't change.

All of the styling is under `body.jp-mod-mobile`. Colours come from
JupyterLab theme variables, so light, dark and high-contrast themes work.

## Install

```bash
pip install ./jupyterlab-mobile        # uses the prebuilt extension, no Node needed
jupyter labextension list              # should show jupyterlab-mobile enabled
```

Then open JupyterLab on a phone, or narrow a desktop window below 768px.

## Settings (Settings → Settings Editor → Mobile layout)

| Setting | Default | |
|---|---|---|
| `mode` | `auto` | `auto`, `always` or `never` |
| `breakpoint` | `768` | width (px) below which any device uses the mobile layout |
| `touchBreakpoint` | `900` | width (px) below which touch devices use it |
| `keyboardBar` | `true` | show the extra keys bar |
| `codeFontSize` | `14` | code font size (px) in mobile |
| `compactPrompts` | `true` | show `[n]:` above cells |
| `singleTapOpen` | `true` | one tap opens files in the file browser |
| `wrapCode` | `true` | soft-wrap code cells in the mobile layout (the notebook itself is not changed) |

Commands in the command palette: *Use Mobile Layout on This Device* (toggle)
and *Mobile Layout: Follow Screen Size on This Device*.

## Develop

```bash
jlpm install          # or npm install
./build.sh            # tsc + jupyter labextension build (uses your installed JupyterLab's core metadata)
jupyter labextension develop . --overwrite
```

`build.sh` passes `--core-package-file` from your installed JupyterLab, so the
build works without network access to look up `@jupyterlab/core-meta`.

## Layout

* `src/index.ts`: when to switch, entering and leaving mobile, shell
  changes, header, navigation, cell bar, extra keys bar, and sheets
* `src/sheet.ts`: the bottom-sheet component, used in place of menus
* `src/widgets.ts`: the header and bar widgets, and the extra keys list
* `style/base.css`: all styles, scoped under `body.jp-mod-mobile`
* `schema/plugin.json`: settings

## Known limitations

* Tested in Chromium with mobile emulation against JupyterLab 4.7:
  390×844 portrait, 844×390 landscape, an 820×1180 touch tablet, and desktop
  windows (mouse) at 700, 860 and 1280px. Also tested with Jupyter AI 3.3 /
  jupyterlab-chat 0.26 and the three bundled themes. See `ui-tests/`. It
  has not been tested on a physical iPhone or Android device yet. The
  keyboard handling there (visualViewport offsets, iOS focus rules) is the
  part most likely to need adjusting.
* Altair 6 produces Vega-Lite 6, which JupyterLab 4.7 can't render (on
  desktop either). Vega-Lite 5 works.
* AI answers were not tested end to end, because no model was configured.
  The chat UI, sending, and how code blocks and tables render were tested.
* Wrapped code lines continue at column 0 rather than under their
  indentation.
* Autorun runs cells that are new to this kernel session. A cell you edit
  after it ran is not re-run by scrolling; use its ▶ button.
* JupyterLab 4.7 itself logs `Cannot read properties of null (reading
  'observe')` when a notebook opens from a `/lab/tree/…` link at phone width.
  This happens with the extension disabled too, and the tests ignore it.
* Rarely (3 times in about 40 page loads during long test runs), opening a
  `/lab/tree/…` link showed the previously open document instead. It didn't
  reproduce in 12 targeted runs with or without the extension, and the
  cause isn't known yet.
* Third-party sidebar panels that lay out their content in JavaScript with
  fixed widths may not fill the full-screen panel width.
* Drag-and-drop of cells or files is not adapted for touch. Use Up/Down and
  Cut/Paste instead.
