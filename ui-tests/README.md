# UI tests

Playwright scripts that drive JupyterLab in an emulated phone (touch, 390×844)
and check the mobile layout. They need a JupyterLab server on
`http://localhost:8899` started from this folder, with no token:

```bash
pip install playwright matplotlib pandas plotly altair bokeh ipywidgets jupyter-ai
cd ui-tests && jupyter lab --no-browser --port 8899 --IdentityProvider.token='' &
python3 t_cells.py       # 15 checks: run/edit/⋯ on cells, stop, notebook bar
python3 t_autorun.py     # 15 checks: Autorun order, error stop, no re-runs, restart (uses autorun.ipynb)
python3 t_regress.py     # 31 pass/fail checks: layout, editing, dialogs, files, terminal, rotation, desktop restore
python3 t_themes.py      # light / dark / high-contrast screenshots + WCAG contrast of every text element
python3 t_fonts.py       # font-size audit (add any argument to emulate iOS)
python3 t_text.py        # code wrapping and the A-/A+ text size control
python3 t_plots.py       # matplotlib, plotly, altair, bokeh, pandas, ipywidgets (run plots.ipynb)
python3 t_viewer.py      # image viewer
python3 t_ai4.py         # Jupyter AI chat panel
```

`harness.py` sets the Chrome path to `/usr/bin/google-chrome`; change it, or
use Playwright's bundled Chromium, if yours differs. Screenshots go to
`SHOTS` in `harness.py`.
