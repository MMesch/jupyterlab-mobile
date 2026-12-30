"""Tap to inspect: what is sent (name for IPython by default, the whole cell
with inspectCode=cell), definition links (to a cell, to a file), hiding on
scroll; markdownButtons=bottom."""
from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


PATCH = r'''
import inspect as _i, json as _j
_k = get_ipython().kernel
_orig = getattr(_k, '_jpm_orig_inspect', None) or _k.do_inspect
_k._jpm_orig_inspect = _orig
_DEF = %s
async def _do_inspect(code, cursor_pos, detail_level=0, omit_sections=()):
    r = _orig(code, cursor_pos, detail_level, omit_sections)
    if _i.isawaitable(r):
        r = await r
    with open('inspect_log.json', 'a') as f:
        f.write(_j.dumps([code, cursor_pos]) + '\n')
    if _DEF:
        r['found'] = True
        r.setdefault('data', {})['application/vnd.jupyter.definition+json'] = _DEF
        r['data'].setdefault('text/plain', 'b: int')
    return r
_k.do_inspect = _do_inspect
open('inspect_log.json', 'w').close()
'''


def patch(pg, definition):
    code = PATCH % repr(definition)
    pg.evaluate(f"window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestExecute({{code: {code!r}, silent: true, store_history: false}}).done")


def log(pg):
    txt = pg.evaluate("fetch('/api/contents/inspect_log.json?content=1&type=file&format=text').then(r => r.json()).then(j => j.content)")
    return [json.loads(l) for l in txt.splitlines() if l.strip()]


def tap_name(pg, cell_index, needle, char=0):
    pt = pg.evaluate(f"""(() => {{
        const cell = window.jupyterapp.shell.currentWidget.content.widgets[{cell_index}]; const ed = cell.editor;
        const off = cell.model.sharedModel.getSource().indexOf({needle!r}) + {char};
        const r = ed.getCoordinateForPosition(ed.getPositionAt(off));
        return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; }})()""")
    pg.mouse.click(pt[0] + 2, pt[1])


def open_plans(pg, ws):
    pg.goto(f"{BASE}/lab/workspaces/{ws}")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(1500)
    pg.evaluate("void window.jupyterapp.commands.execute('filebrowser:open-path', {path: 'chain.ipynb'})")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent === 'chain.ipynb'", timeout=20000)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.wait_for_timeout(800)


C = 4  # notebook index of cell c: print('c', b + 1)
SRC_C = "print('c', b + 1)"

# ---- default (auto): IPython gets just the name
with phone() as pg:
    open_plans(pg, "inspect-auto")
    patch(pg, None)
    pg.evaluate("window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestExecute({code: 'b = 20', store_history: false}).done")
    tap_name(pg, C, "b + 1")
    try:
        pg.wait_for_selector(".jpm-inspect", state="visible", timeout=8000)
    except Exception:
        pass
    entries = log(pg)
    check("auto + IPython: sends only the tapped name", entries and entries[-1] == ["b", 1], entries)
    txt = pg.locator(".jpm-inspect").text_content() if pg.locator(".jpm-inspect").count() else None
    check("bubble shows b's type", txt and "int" in txt and "print" not in txt, txt)
    check("no definition link without one", pg.locator(".jpm-inspect-def").count() == 0)
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.outerNode.scrollTop += 40")
    pg.wait_for_timeout(300)
    check("scrolling hides the bubble", pg.locator(".jpm-inspect").count() == 0)

# ---- inspectCode: cell, with definitions
set_mobile(inspectCode="cell", markdownButtons="bottom")
with phone() as pg:
    open_plans(pg, "inspect-cell")
    patch(pg, {"cell_id": "b", "line": 1, "column": 5})
    tap_name(pg, C, "b + 1")
    pg.wait_for_selector(".jpm-inspect", state="visible", timeout=8000)
    entries = log(pg)
    pos = SRC_C.index("b + 1") + 1
    check("inspectCode=cell: sends the whole cell and the cursor after the name", entries and entries[-1] == [SRC_C, pos], entries)
    link = pg.locator(".jpm-inspect-def")
    check("definition link shown", link.count() == 1 and "definition" in link.text_content().lower())
    r = pg.evaluate("document.querySelector('.jpm-inspect').getBoundingClientRect().toJSON()")
    check("bubble on screen", r["left"] >= 0 and r["right"] <= 390 and r["top"] >= 0, r)
    shot(pg, "inspect_definition")
    link.click(); pg.wait_for_timeout(800)
    st = pg.evaluate("""(() => { const nb = window.jupyterapp.shell.currentWidget.content; const c = nb.activeCell;
        return [nb.activeCellIndex, c.model.sharedModel.getId(), nb.mode, c.editor.getCursorPosition()]; })()""")
    check("Go to definition: cell b is active, in edit mode, cursor at 1:5",
          st[1] == "b" and st[2] == "edit" and st[3] == {"line": 0, "column": 4}, st)
    check("the link closed the bubble", pg.locator(".jpm-inspect").count() == 0)

    # definition in a file
    pg.keyboard.press("Escape")
    patch(pg, {"path": "script.py", "line": 2, "column": 1, "label": "Open script.py, line 2"})
    tap_name(pg, C, "b + 1")
    pg.wait_for_selector(".jpm-inspect-def", state="visible", timeout=8000)
    check("custom link label", "script.py" in pg.locator(".jpm-inspect-def").text_content())
    pg.locator(".jpm-inspect-def").click()
    try:
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent === 'script.py'", timeout=15000)
        ok = True
    except Exception:
        ok = False
    pg.wait_for_timeout(600)
    cur = pg.evaluate("window.jupyterapp.shell.currentWidget.content?.editor?.getCursorPosition()")
    check("Go to definition in a file: opens it at line 2", ok and cur == {"line": 1, "column": 0}, [ok, cur])

    # ---- markdownButtons: bottom
    pg.evaluate("void window.jupyterapp.commands.execute('filebrowser:open-path', {path: 'chain.ipynb'})")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent === 'chain.ipynb'", timeout=20000)
    pg.wait_for_timeout(600)
    set_edit(pg, True)
    pg.evaluate("(() => { const nb = window.jupyterapp.shell.currentWidget.content; nb.mode = 'command'; nb.activeCellIndex = 1; })()")
    pg.wait_for_timeout(200)
    md_top = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].node.querySelector('.jp-MarkdownOutput').getBoundingClientRect().top")
    pg.evaluate("(() => { const nb = window.jupyterapp.shell.currentWidget.content; nb.activeCellIndex = 0; })()")
    pg.wait_for_timeout(400)
    g = pg.evaluate("""(() => { const w = window.jupyterapp.shell.currentWidget; const c = w.content.widgets[0];
        const hn = w.node.querySelector('.jpm-mdhost .jpm-cellhead'); const h = hn ? hn.getBoundingClientRect() : {top: -1, bottom: -1, right: -1, height: 0}; const o = w.content.outerNode.getBoundingClientRect();
        const bar = document.querySelector('#jpm-cellbar')?.getBoundingClientRect();
        return {head: [h.top, h.bottom, h.right, h.height], outer: [o.top, o.bottom, o.right], bar: bar ? bar.top : null,
                md: c.node.querySelector('.jp-MarkdownOutput').getBoundingClientRect().top}; })()""")
    check("bottom: markdown text doesn't move when selected", abs(g["md"] - md_top) < 1, (md_top, g["md"]))
    check("bottom: buttons float at the bottom of the notebook, above the bars",
          g["head"][3] > 30 and g["outer"][1] - 60 < g["head"][1] <= g["outer"][1] and (g["bar"] is None or g["head"][1] <= g["bar"]), g)
    # Dismiss JupyterLab's notifications (a tour's prompts); removing their
    # container would stop later ones from showing.
    pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")
    shot(pg, "inspect_md_bottom")
    pg.locator(".jpm-mdhost .jpm-cellbtn-more").click(); pg.wait_for_timeout(400)
    check("bottom: ⋯ works from there", pg.locator(".jpm-sheet").count() == 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    pg.evaluate("(() => { const nb = window.jupyterapp.shell.currentWidget.content; nb.activeCellIndex = 2; })()"); pg.wait_for_timeout(300)
    back = pg.evaluate("[!!window.jupyterapp.shell.currentWidget.content.widgets[0].node.querySelector(':scope > .jpm-cellhead'), document.querySelectorAll('.jpm-mdhost .jpm-cellhead').length]")
    check("bottom: buttons go back into the cell when another is selected", back == [True, 0], back)
    check("no page errors", not errors(pg), errors(pg)[:3])
set_mobile()

print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
