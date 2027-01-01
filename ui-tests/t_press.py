"""Long press on a phone (#21, #22): reading, a long press opens the cell for
editing where the finger is; editing, a tap places the cursor (no type
bubble) and a long press on a name shows its type. A markdown cell left
after editing renders again."""
import sys

from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


def hold(pg, x, y, ms=700):
    """A long press with a finger (touch events through CDP)."""
    cdp = pg.context.new_cdp_session(pg)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    pg.wait_for_timeout(ms)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    pg.wait_for_timeout(400)


def point(pg, i, needle):
    return pg.evaluate(f"""(() => {{ const c = window.jupyterapp.shell.currentWidget.content.widgets[{i}]; const ed = c.editor;
        const off = c.model.sharedModel.getSource().indexOf({needle!r}) + 1;
        const r = ed.getCoordinateForPosition(ed.getPositionAt(off)); return [r.left + 3, (r.top + r.bottom) / 2]; }})()""")


def editing(pg):
    return pg.evaluate("window.jupyterapp.shell.currentWidget.hasClass('jpm-mod-editing')")


with phone() as pg:
    pg.goto(f"{BASE}/lab/workspaces/press/tree/press.ipynb")  # its own workspace: nothing left for other suites
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(2500)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.evaluate("window.jupyterapp.commands.execute('notebook:run-all-cells')")
    pg.wait_for_timeout(2500)
    check("opens reading", not editing(pg))

    # reading: a long press on code opens it for editing, the cursor where the finger is
    x, y = point(pg, 1, "result")
    hold(pg, x, y)
    state = pg.evaluate("""(() => { const nb = window.jupyterapp.shell.currentWidget.content; const c = nb.activeCell;
        return [nb.activeCellIndex, nb.mode, !!document.activeElement?.closest('.jp-Cell') && nb.widgets.indexOf([...nb.widgets].find(w => w.node.contains(document.activeElement))),
                c.editor.getOffsetAt(c.editor.getCursorPosition())]; })()""")
    check("reading, long press on code: editing, that cell, typing where the finger is", editing(pg) and state[0] == 1 and state[1] == "edit" and state[2] == 1 and 11 <= state[3] <= 20, state)
    check("...no type bubble for that long press", pg.locator(".jpm-inspect").count() == 0)

    # editing: a tap on a name places the cursor, no bubble
    x, y = point(pg, 2, "result")
    pg.touchscreen.tap(x, y)
    pg.wait_for_timeout(1200)
    check("editing, tap on a name: no type bubble (it places the cursor)", pg.locator(".jpm-inspect").count() == 0)
    # editing: a long press on a name shows its type
    hold(pg, x, y)
    try:
        pg.wait_for_selector(".jpm-inspect", state="visible", timeout=6000)
        txt = pg.locator(".jpm-inspect").text_content()
    except Exception:
        txt = None
    check("editing, long press on a name: its type", txt and "int" in txt, txt)
    pg.touchscreen.tap(200, 120)
    pg.wait_for_timeout(300)

    # markdown: edited, then another cell becomes active: rendered again
    set_edit(pg, False)
    md = pg.evaluate("(r => [r.left + 30, r.top + 20])(window.jupyterapp.shell.currentWidget.content.widgets[0].node.getBoundingClientRect())")
    hold(pg, *md)
    src = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].rendered")
    check("reading, long press on markdown: its source, for editing", src is False and editing(pg), src)
    x, y = point(pg, 2, "print")
    pg.touchscreen.tap(x, y)
    pg.wait_for_timeout(600)
    check("markdown left after editing renders again (no run)", pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].rendered") is True)
    # again, then Edit off
    hold(pg, *pg.evaluate("(r => [r.left + 30, r.top + 20])(window.jupyterapp.shell.currentWidget.content.widgets[0].node.getBoundingClientRect())"))
    set_edit(pg, False)
    check("Edit off: markdown renders again", pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].rendered") is True and not editing(pg))
    check("no page errors", not errors(pg), errors(pg)[:3])

print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
