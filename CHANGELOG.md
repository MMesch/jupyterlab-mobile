# Changelog

## 0.3.0
* Cell actions moved onto the cells: ▶ Run on every code cell (■ Stop while
  it runs), and Edit/Done and ⋯ on the active cell, including markdown. No
  more trips to the bottom of the screen to run or edit a cell.
* The bottom cell bar became a notebook bar: Run all, Restart & run,
  Autorun, Stop, Add cell. Move up/down and cell type are in the cell menu.
* Autorun: cells run in order as you scroll to them. It stops at the first
  error and starts over after a kernel restart.
* The kernel chip shows a short name ("Python 3").
* Scrolling past the end of a notebook is limited to 45% of the screen, so
  flinging to the bottom no longer shows an empty screen.
* Tests: `t_cells.py` (15 checks) and `t_autorun.py` (15 checks) added.

## 0.2.0
* Plots: matplotlib SVG/PNG images now scale to the screen (previously
  cropped). Tap an image to open a full-screen viewer (Actual size/Fit,
  pinch zoom, download).
* Text size control (A−/A+, 85–150%, saved per device) in More → Display.
* Code cells soft-wrap in the mobile layout (`wrapCode` setting), and wrapping
  is undone when you return to desktop.
* Larger text: bar labels 12px, prompts 12px, markdown 16px, kernel chip 13px.
* Contrast: bar labels, sheet headings and prompts now meet WCAG AA in the
  Light, Dark and Dark High Contrast themes. Fixed the active-tab highlight
  in Dark.
* Jupyter AI / jupyterlab-chat: Chat gets a bottom-bar slot (Outline moves to
  More), with touch-sized chat controls, a 16px input, and code blocks and
  tables that scroll inside the message.
* Fixed: context-menu separators were 42px tall.
* Fixed: Escape stopped closing a sheet after a tab was closed from it.
* Added the Playwright UI test suite (`ui-tests/`).

## 0.1.0
* First version.
