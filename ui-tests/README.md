# UI tests

Playwright scripts that drive JupyterLab in an emulated phone (touch,
390×844) and check the mobile layout.

```bash
pip install playwright ipykernel        # plus jupytergis to run its suite
python -m playwright install chromium
ui-tests/run_all.sh                      # all suites, fresh server and fixtures
SUITES="t_cells.py t_editing.py" ui-tests/run_all.sh
```

Suites (each prints PASS/FAIL lines and exits non-zero on failure):

| Suite | Checks | What it covers |
|---|---|---|
| `t_regress.py` | 31 | layout, dialogs, files, terminal, rotation, tablet, desktop restore, settings |
| `t_cells.py` | 22 | run/edit/⋯ on cells, stop, notebook bar |
| `t_autorun.py` | 22 | Autorun (setting on): runs cells on screen in full, resistance and its ring, order, error stop, no re-runs, restart |
| `t_editing.py` | 16 | completion, tooltip, undo/redo, comment, indent, Esc, no autocorrect |
| `t_gis_mobile.py` | 12 | JupyterGIS through the generic profile, pinned commands |
| `t_debugger.py` | 89 | the debugger with touch: breakpoint by line number, stop, step over / in / out, values at stops, variables drawer, continue (ipykernel; xeus-python 0.19 short, 1.0 full); inlineValues from `kernels/inline_kernel.py`, with and without a session; desktop shows nothing of ours; widening ends the session and keeps breakpoints; desktop values without a session, `valueLanguages`, `desktopValues`, `jpm-mod-values`; a step into another module (#7) |
| `t_screens.py` | 16 | More repeats nothing one tap away; the title opens the document sheet; the header and bars stay put while a cell runs, Autorun or the debugger turn on, editing starts; screenshots of sheets, files, tabs |
| `t_stability.py` | 18 | reading taps select nothing; nothing moves when Edit turns on or off, a cell is selected while editing, or a cell runs (phone and desktop) |
| `t_multi.py` | 64 | several notebooks (page and iframe): cell row, title and JupyterLab's current widget follow; JupyterLab's cell and notebook toolbars and notifications at 390 and 320px |
| `t_inspect.py` | 16 | what tap-to-inspect sends (name / whole cell), definition links to a cell and a file, hide on scroll, markdown buttons at the bottom |
| `t_touch.py` | 10 | long press selects text, no jump on first tap, Vega container width |
| `t_extras.py` | 24 | Run all past `raises-exception`, follow-along, sideways code and fades, tap to inspect, startup document (also in an iframe) |
| `t_jupyterlite.py` | 14 | inside a JupyterLite site; run with `run_jupyterlite.sh` (needs `jupyterlite-core jupyterlite-pyodide-kernel jupyter_server`) |

Exploratory scripts that print measurements and take screenshots, rather
than pass/fail: `t_themes.py` (contrast in three themes), `t_fonts.py`,
`t_text.py`, `t_plots.py`, `t_plots2.py`, `t_viewer.py`, `t_ai4.py`
(Jupyter AI). These expect a server you start yourself from `fixtures/`.

Environment: `JUPYTER_BASE` (server URL, default http://localhost:8899),
`CHROME_PATH` (default: Playwright's Chromium), `SHOTS_DIR`. Regenerate
fixtures with `python3 make_fixtures.py`.
