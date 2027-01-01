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
    # the one-time hint may still cover the top of a short notebook
    pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].node.scrollIntoView({block: 'center'})")
    pg.wait_for_timeout(300)
    md = pg.evaluate("(r => [r.left + r.width / 2, r.top + r.height / 2])(window.jupyterapp.shell.currentWidget.content.widgets[0].node.querySelector('.jp-MarkdownOutput').getBoundingClientRect())")
    hold(pg, *md)
    src = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].rendered")
    check("reading, long press on markdown: its source, for editing", src is False and editing(pg),
          [src, editing(pg), md, pg.evaluate(f"(e => e && (e.tagName + '.' + e.className).slice(0, 80))(document.elementFromPoint({md[0]}, {md[1]}))"),
           pg.evaluate("window.jupyterapp.shell.currentWidget.content.activeCellIndex"), pg.evaluate("window.__toasts || []")[-3:]])
    x, y = point(pg, 2, "print")
    pg.touchscreen.tap(x, y)
    pg.wait_for_timeout(600)
    check("markdown left after editing renders again (no run)", pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].rendered") is True)
    # again, then Edit off
    pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].node.scrollIntoView({block: 'center'})")
    pg.wait_for_timeout(300)
    hold(pg, *pg.evaluate("(r => [r.left + r.width / 2, r.top + r.height / 2])(window.jupyterapp.shell.currentWidget.content.widgets[0].node.querySelector('.jp-MarkdownOutput').getBoundingClientRect())"))
    set_edit(pg, False)
    check("Edit off: markdown renders again", pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].rendered") is True and not editing(pg))
    # #25: no Edit in the bar; the popup closes on a tap on it, or a second tap on the name
    bar = pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn-label')].map(l => l.textContent)")
    check("no Edit button in the bar (#25)", "Edit" not in bar, bar)
    x, y = point(pg, 1, "value")
    pg.mouse.click(x, y)
    bubble = pg.locator(".jpm-inspect")
    try:
        bubble.wait_for(state="visible", timeout=6000)
        r = pg.evaluate("(r => [r.left + 10, r.top + r.height / 2])(document.querySelector('.jpm-inspect').getBoundingClientRect())")
        pg.mouse.click(*r)
        pg.wait_for_timeout(500)
        check("a tap on the type popup closes it (#25)", bubble.count() == 0)
        pg.mouse.click(x, y)
        bubble.wait_for(state="visible", timeout=6000)
        pg.mouse.click(x, y)
        pg.wait_for_timeout(1200)
        check("a second tap on the same name closes it (#25)", bubble.count() == 0)
    except Exception as ex:
        check("the type popup opens on a tap while reading", False, str(ex)[:150])
    # Done on the cell, and a tap beside the cells, go back to reading
    x, y = point(pg, 1, "result")
    hold(pg, x, y)
    done = pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-done")
    check("editing: ✓ Done on the cell being edited (#25)", editing(pg) and done.count() == 1 and done.is_visible())
    done.first.click()
    pg.wait_for_timeout(400)
    check("✓ Done goes back to reading", not editing(pg))
    hold(pg, x, y)
    below = pg.evaluate("(r => [r.left + 40, Math.min(r.bottom + 60, window.innerHeight - 160)])(window.jupyterapp.shell.currentWidget.content.widgets.at(-1).node.getBoundingClientRect())")
    pg.mouse.click(*below)
    pg.wait_for_timeout(400)
    check("a tap below the cells goes back to reading (#25)", not editing(pg), below)
    check("no page errors", not errors(pg), errors(pg)[:3])

print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
