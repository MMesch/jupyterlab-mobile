"""The README's screenshots (docs/), taken the same way as the tests:
SUITES=readme_shots.py bash ui-tests/run_all.sh"""
import os
import sys

from harness import *

OUT = os.path.join(os.path.dirname(__file__), "..", "docs")
os.makedirs(OUT, exist_ok=True)
NO_HINT = "try { localStorage.setItem('jupyterlab-mobile:hint-long-press', '1'); } catch (e) {}"
done = []


def open_nb(pg, path, ws):
    pg.add_init_script(NO_HINT)
    pg.goto(f"{BASE}/lab/workspaces/{ws}/tree/{path}")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.wait_for_timeout(800)


def save(pg, name):
    pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")
    pg.wait_for_timeout(300)
    pg.screenshot(path=os.path.join(OUT, name))
    done.append(name)


# 1. A notebook being read: outputs, ▶ and Step through on each cell, the bars
with phone() as pg:
    open_nb(pg, "demo.ipynb", "readme-read")
    pg.evaluate("window.jupyterapp.commands.execute('notebook:run-all-cells')")
    pg.wait_for_timeout(3000)
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.outerNode.scrollTop = 0")
    pg.wait_for_timeout(400)
    save(pg, "phone-notebook.png")

# 2. Stepping: paused on a line, values beside lines, variables so far
with phone() as pg:
    open_nb(pg, "debug.ipynb", "readme-step")
    pg.locator(".jp-CodeCell").nth(0).locator(".jpm-cellbtn-run").tap()
    pg.wait_for_timeout(1500)
    pg.locator(".jp-CodeCell").nth(1).locator(".jpm-cellbtn-step").tap()
    pg.wait_for_selector(".jpm-dbg-current", timeout=30000)
    for _ in range(2):
        pg.wait_for_timeout(1200)
        pg.locator(".jp-Cell.jpm-mod-paused .jpm-cellbtn-run").first.tap()
    pg.wait_for_timeout(2000)
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[1].node.scrollIntoView({block: 'start'})")
    pg.wait_for_timeout(600)
    save(pg, "phone-stepping.png")
    pg.locator(".jp-Cell.jpm-mod-paused [data-action='dbg-continue']").first.tap()
    pg.wait_for_timeout(1500)

# 3. How was this computed? (a kernel that explains its values)
set_mobile(inspectCode="name")
with phone() as pg:
    open_nb(pg, "how.ipynb", "readme-how")
    pg.evaluate("window.jupyterapp.commands.execute('notebook:run-all-cells')")
    pg.wait_for_timeout(3000)
    c = pg.evaluate("""(() => { const c = window.jupyterapp.shell.currentWidget.content.widgets[2]; const ed = c.editor;
        const r = ed.getCoordinateForPosition(ed.getPositionAt(2)); return [r.left + 3, (r.top + r.bottom) / 2]; })()""")
    pg.mouse.click(*c)
    pg.locator(".jpm-inspect-how").wait_for(state="visible", timeout=8000)
    pg.locator(".jpm-inspect-how").click()
    pg.wait_for_selector(".jpm-dbg-how", timeout=8000)
    pg.locator(".jpm-dbg-how .jpm-dbg-how-chevron:visible").first.click()
    pg.wait_for_timeout(1500)
    save(pg, "phone-how.png")
set_mobile()

print("saved: " + ", ".join(done))
print(f"{len(done)}/3 passed")
sys.exit(0 if len(done) == 3 else 1)
