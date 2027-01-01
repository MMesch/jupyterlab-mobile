"""How was this computed? (#24): a kernel announcing derivation gets a link in
the type popup; it opens the drawer's How tab with the tree, a level at a
time; a node with a place scrolls there and marks its line. Kernels without
it show no link."""
import sys

from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


def point(pg, i, needle):
    return pg.evaluate(f"""(() => {{ const c = window.jupyterapp.shell.currentWidget.content.widgets[{i}]; const ed = c.editor;
        const off = c.model.sharedModel.getSource().indexOf({needle!r}) + 1;
        const r = ed.getCoordinateForPosition(ed.getPositionAt(off)); return [r.left + 3, (r.top + r.bottom) / 2]; }})()""")


def open_nb(pg, path, ws):
    pg.goto(f"{BASE}/lab/workspaces/{ws}/tree/{path}")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.evaluate("window.jupyterapp.commands.execute('notebook:run-all-cells')")
    pg.wait_for_timeout(3000)


HOW = ".jpm-dbg-drawer:not([hidden]) .jpm-dbg-how"
# the test kernel isn't "ipython", so auto would send the whole cell
set_mobile(inspectCode="name")

with phone() as pg:
    open_nb(pg, "how.ipynb", "how")
    pg.mouse.click(*point(pg, 2, "faster"))
    link = pg.locator(".jpm-inspect-how")
    try:
        link.wait_for(state="visible", timeout=8000)
        ok = True
    except Exception:
        ok = False
    check("the type popup offers How was this computed?", ok, [pg.evaluate("document.querySelector('.jpm-inspect')?.textContent"),
          pg.evaluate("[window.jupyterapp.shell.currentWidget.sessionContext.session?.kernel?.name, ...window.jupyterapp.shell.currentWidget.content.widgets.map(c => c.model.executionCount)]")])
    shot(pg, "how_popup")
    if ok:
        link.click()
        try:
            pg.wait_for_selector(HOW, timeout=8000)
        except Exception:
            pass
        rows = pg.evaluate(f"[...document.querySelectorAll('{HOW} .jpm-dbg-how-text')].map(t => t.textContent)")
        check("the How tab: the value and what its line used", len(rows) == 2 and rows[0].startswith("faster = 9") and rows[1].startswith("fast = 8"), rows)
        pg.locator(f"{HOW} .jpm-dbg-how-chevron:visible").first.click()
        pg.wait_for_timeout(1200)
        rows = pg.evaluate(f"[...document.querySelectorAll('{HOW} .jpm-dbg-how-text')].map(t => t.textContent.split(' = ')[0])")
        check("opening a node asks for its children (ball, speed)", rows == ["faster", "fast", "ball", "speed"], rows)
        pg.locator(f"{HOW} .jpm-dbg-how-text", has_text="speed = 3").click()
        pg.wait_for_timeout(1000)
        mark = pg.evaluate("""(() => { const el = document.querySelector('.jpm-dbg-traced'); if (!el) return null;
            const cells = [...window.jupyterapp.shell.currentWidget.content.widgets]; const r = el.getBoundingClientRect();
            return [cells.findIndex(c => c.node.contains(el)), el.textContent.trim(), r.top > 0 && r.bottom < document.querySelector('.jpm-dbg-drawer').getBoundingClientRect().top]; })()""")
        check("a node with a place: its line is marked and in view above the drawer", mark and mark[0] == 0 and mark[1].startswith("speed = 3") and mark[2], mark)
        shot(pg, "how")
    check("no page errors", not errors(pg), errors(pg)[:3])

with phone() as pg:
    open_nb(pg, "press.ipynb", "how-plain")
    pg.mouse.click(*point(pg, 1, "result"))
    pg.wait_for_timeout(2500)
    check("a kernel without derivation: the popup has no How link",
          pg.locator(".jpm-inspect").count() == 1 and pg.locator(".jpm-inspect-how").count() == 0,
          pg.evaluate("document.querySelector('.jpm-inspect')?.textContent"))

set_mobile()
print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
