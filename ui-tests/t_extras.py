"""Run all past raises-exception, follow-along, sideways code with edge fades,
tap to inspect, startup document (also inside an iframe).

Needs the server started with --LabApp.expose_app_in_browser=True
(run_all.sh does it).
"""
from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


NB = ("[...document.querySelectorAll('.jp-NotebookPanel')].find(p=>document.getElementById("
      "p.getAttribute('aria-labelledby')||'')?.textContent===document.querySelector('.jpm-title-label').textContent)")
IDS = ["imports", "a", "b", "c", "long", "raises", "after"]


def nb(pg, js):
    return pg.evaluate(f"(() => {{ const p={NB}; const cells=[...p.querySelectorAll('.jp-CodeCell')]; return {js}; }})()")


def counts(pg):
    return nb(pg, "cells.map(c => (c.querySelector('.jp-InputPrompt').textContent.match(/\\[(\\d+|\\*| )?\\]/)||[])[1]?.trim() ?? '')")


def output(pg, i):
    return nb(pg, f"cells[{i}].querySelector('.jp-OutputArea').textContent.trim()")


def run_button(pg, i):
    nb(pg, f"cells[{i}].querySelector('.jpm-cellbtn-run').click()")


def idle(pg, extra=600):
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.wait_for_timeout(extra)


def wait_count(pg, i, timeout=20000):
    pg.wait_for_function(
        f"(() => {{ const p={NB}; const t=[...p.querySelectorAll('.jp-CodeCell')][{i}].querySelector('.jp-InputPrompt').textContent; return /\\[\\d+\\]/.test(t); }})()",
        timeout=timeout)


def set_source(pg, i, src):
    nb(pg, f"(() => {{ const w = window.jupyterapp.shell.currentWidget; w.content.widgets.filter(c => c.model.type === 'code')[{i}].model.sharedModel.setSource({src!r}); }})()")


def command(pg, cmd, args=None):
    return pg.evaluate(f"window.jupyterapp.commands.execute({cmd!r}, {json.dumps(args or {})})")


def silent(pg, code):
    pg.evaluate(f"window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestExecute({{code: {code!r}, silent: true, store_history: false}}).done")


with phone() as pg:
    open_doc(pg, "chain.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='chain.ipynb'", timeout=30000)
    idle(pg)
    check("app exposed for tests", pg.evaluate("!!window.jupyterapp"))

    # ---- sideways code
    check("code doesn't wrap by default (nowrap class)", pg.evaluate("document.body.classList.contains('jpm-mod-nowrap')"))
    pg.wait_for_timeout(300)
    sc = lambda js: nb(pg, f"(s => {js})(cells[4].querySelector('.cm-scroller'))")
    check("long line scrolls sideways", sc("s.scrollWidth > s.clientWidth + 50 && getComputedStyle(s).overflowX === 'auto'"),
          sc("[s.scrollWidth, s.clientWidth, getComputedStyle(s).overflowX]"))
    check("fade on the right only at start", sc("s.classList.contains('jpm-more-right') && !s.classList.contains('jpm-more-left')"))
    check("mask applied", sc("getComputedStyle(s).maskImage !== 'none' || getComputedStyle(s).webkitMaskImage !== 'none'"))
    check("short cells have no fade", nb(pg, "!cells[2].querySelector('.cm-scroller').className.match(/jpm-more/)"))
    sc("s.scrollLeft = s.scrollWidth"); pg.wait_for_timeout(200)
    check("scrolled to the end: fade on the left only", sc("s.classList.contains('jpm-more-left') && !s.classList.contains('jpm-more-right')"))
    sc("s.scrollLeft = 40"); pg.wait_for_timeout(200)
    check("in the middle: both fades", sc("s.classList.contains('jpm-more-left') && s.classList.contains('jpm-more-right')"))
    shot(pg, "plans_fades")
    sc("s.scrollLeft = 0")
    # toggle wrap in More > Display
    pg.locator('.jpm-nav button', has_text="More").click(); pg.wait_for_timeout(400)
    item = pg.locator('.jpm-sheet-item', has_text="Wrap long code lines")
    check("More has a wrap toggle", item.count() == 1)
    item.click(); pg.wait_for_timeout(400)
    check("wrap on: class gone, no sideways scroll",
          not pg.evaluate("document.body.classList.contains('jpm-mod-nowrap')") and sc("s.scrollWidth <= s.clientWidth + 2"),
          sc("[s.scrollWidth, s.clientWidth]"))
    pg.locator('.jpm-nav button', has_text="More").click(); pg.wait_for_timeout(400)
    pg.locator('.jpm-sheet-item', has_text="Scroll long code lines sideways").click(); pg.wait_for_timeout(400)
    check("wrap off again", pg.evaluate("document.body.classList.contains('jpm-mod-nowrap') && localStorage.getItem('jupyterlab-mobile:wrap') === 'scroll'"))

    # ---- Run all continues past raises-exception; moves no selection, no scroll (#15)
    nb(pg, "p.querySelector('.jp-WindowedPanel-outer').scrollTop = 0")
    before = pg.evaluate("window.jupyterapp.shell.currentWidget.content.activeCellIndex")
    pg.evaluate("(() => { window.__active = []; const nb = window.jupyterapp.shell.currentWidget.content; nb.activeCellChanged.connect(() => window.__active.push(nb.activeCellIndex)); })()")
    pg.locator('#jpm-cellbar button', has_text="Run all").click()
    pg.wait_for_function(f"(() => {{ const p={NB}; return p.querySelectorAll('.jp-CodeCell')[6].querySelector('.jp-OutputArea').textContent.includes('after the error'); }})()", timeout=30000)
    idle(pg)
    check("Run all carried on past the raises-exception cell", "after the error 2" in output(pg, 6), output(pg, 6))
    check("the raising cell shows its error", "ValueError" in output(pg, 5))
    tops = pg.evaluate("window.__active")
    check("Run all didn't move the selection", tops == [] and pg.evaluate("window.jupyterapp.shell.currentWidget.content.activeCellIndex") == before, [before, tops])
    check("…nor scroll", nb(pg, "p.querySelector('.jp-WindowedPanel-outer').scrollTop") == 0)
    # Running a cell again keeps its output's height, so nothing below jumps.
    pg.evaluate("""(() => { window.__tops = []; const p = window.jupyterapp.shell.currentWidget; const cells = p.content.widgets;
      const c = cells.find(c => c.model.type === 'code' && c.model.outputs.length > 0); window.__rerun = cells.indexOf(c);
      const below = cells[window.__rerun + 1].node; const t0 = performance.now();
      const w = c.node.querySelector('.jp-Cell-outputWrapper');
      const tick = () => { window.__tops.push(Math.round(below.getBoundingClientRect().top)); window.__dbg = (window.__dbg || []); window.__dbg.push([Math.round(below.getBoundingClientRect().top), Math.round(w.getBoundingClientRect().height), w.style.minHeight, Math.round(c.node.getBoundingClientRect().height), c.model.executionState]); if (performance.now() - t0 < 2500) requestAnimationFrame(tick); };
      // every layout of the cell (a ResizeObserver catches a shrink shorter than a frame)
      const h0 = c.node.getBoundingClientRect().height; window.__minH = h0; window.__h0 = h0;
      new ResizeObserver(es => { for (const e of es) window.__minH = Math.min(window.__minH, e.target.getBoundingClientRect().height); }).observe(c.node);
      tick(); c.model.sharedModel.setSource(c.model.sharedModel.getSource());
      p.content.activeCellIndex = window.__rerun; window.jupyterapp.commands.execute('notebook:run-cell'); })()""")
    pg.wait_for_timeout(2800)
    tops = pg.evaluate("window.__tops")
    dbg = pg.evaluate("(() => { const d = window.__dbg || []; return d.filter((x, i) => i === 0 || JSON.stringify(x) !== JSON.stringify(d[i-1])); })()")
    check("running a cell again: the cell below doesn't jump while it runs", tops and max(tops) - min(tops) <= 2, dbg[:8])
    shrink = pg.evaluate("[window.__h0, window.__minH]")
    check("…not even for a moment: the cell never gets shorter (its outputs are cleared before it runs, #18)", shrink[1] >= shrink[0] - 2, shrink)

    # ---- tap a name to see its type
    pt = pg.evaluate("""(() => {
        const w = window.jupyterapp.shell.currentWidget;
        const cell = w.content.widgets[4]; const ed = cell.editor;
        const off = cell.model.sharedModel.getSource().indexOf('b + 1');
        const r = ed.getCoordinateForPosition(ed.getPositionAt(off));
        return r ? [(r.left + r.right) / 2, (r.top + r.bottom) / 2] : null; })()""")
    check("found the name in the editor", pt is not None)
    if pt:
        pg.mouse.click(pt[0], pt[1])
        try:
            pg.wait_for_selector(".jpm-inspect", state="visible", timeout=8000)
            txt = pg.locator(".jpm-inspect").text_content()
        except Exception:
            txt = None
        check("tapping b shows its type (int), not print's", txt is not None and "int" in txt and "print" not in txt, txt)
        shot(pg, "plans_inspect")
        if txt:
            r = pg.evaluate("document.querySelector('.jpm-inspect').getBoundingClientRect().toJSON()")
            check("bubble stays on screen", r["left"] >= 0 and r["right"] <= 390 and r["top"] >= 0, r)
            pg.mouse.click(4, 420); pg.wait_for_timeout(300)
            check("next tap hides it", pg.locator(".jpm-inspect:visible").count() == 0)
    check("no page errors", not errors(pg), errors(pg)[:3])

# ---- startup document (fresh workspace, nothing open)
set_mobile(startupDocument="chain.ipynb", startupKernel="python3")
with phone() as pg:
    pg.goto(f"{BASE}/lab/workspaces/startup-test")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    try:
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='chain.ipynb'", timeout=20000)
        ok = True
    except Exception:
        ok = False
    check("startup document opens with nothing else open", ok, pg.evaluate("document.querySelector('.jpm-title-label')?.textContent"))
    pg.wait_for_timeout(1200)
    check("notebook bar shown before any tap", pg.locator('#jpm-cellbar button', has_text="Run all").is_visible())
    check("no launcher left open", pg.locator('.jp-Launcher:visible').count() == 0)
    shot(pg, "plans_startup")

# ---- the same inside an iframe (focus arrives only with the first tap)
with phone() as pg:
    # A same-origin host page (the server's own pages forbid framing elsewhere).
    host = f'<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><iframe src="{BASE}/lab/workspaces/startup-iframe" width="390" height="844" style="border:0;display:block"></iframe></body>'
    pg.route(f"{BASE}/iframe-host.html", lambda r: r.fulfill(status=200, content_type="text/html", body=host))
    pg.goto(f"{BASE}/iframe-host.html")
    fr = pg.frame_locator("iframe")
    try:
        fr.locator('#jpm-cellbar button', has_text="Run all").wait_for(state="visible", timeout=40000)
        ok = True
    except Exception:
        ok = False
    check("in an iframe: notebook bar shown before the first tap", ok)
    shot(pg, "plans_iframe")
set_mobile()

print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
