"""Touch details from the R4TIO handoff: long press selects text (JupyterLab's
context menu stays for mouse and outside text), no jump on the first tap,
Vega charts with width "container" fill the output, r4tio legacy formats."""
from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


NB = ("[...document.querySelectorAll('.jp-NotebookPanel')].find(p=>document.getElementById("
      "p.getAttribute('aria-labelledby')||'')?.textContent===document.querySelector('.jpm-title-label').textContent)")

CTX = """(([sel, touch]) => {
  const t = %s.querySelector(sel);
  const Ev = touch ? PointerEvent : MouseEvent;
  const r = t.getBoundingClientRect();
  const e = new Ev('contextmenu', {bubbles: true, cancelable: true, clientX: r.x + 10, clientY: r.y + 5, pointerType: touch ? 'touch' : 'mouse'});
  t.dispatchEvent(e);
  return e.defaultPrevented;
})""" % NB

with phone() as pg:
    open_doc(pg, "touch.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='touch.ipynb'", timeout=30000)
    pg.wait_for_timeout(2500)

    # ---- first tap doesn't move the notebook
    top = lambda: pg.evaluate(f"{NB}.querySelector('.jp-WindowedPanel-outer').getBoundingClientRect().top")
    toolbar_h = pg.evaluate(f"{NB}.querySelector('.jp-NotebookPanel-toolbar').getBoundingClientRect().height")
    check("notebook toolbar takes no space", toolbar_h == 0, toolbar_h)
    t0 = top()
    box = pg.evaluate(f"(() => {{ const r = {NB}.querySelectorAll('.jp-CodeCell')[0].querySelector('.jp-OutputArea').getBoundingClientRect(); return [r.x + 40, r.y + 8]; }})()")
    pg.touchscreen.tap(box[0], box[1]); pg.wait_for_timeout(600)
    check("first tap doesn't shift the notebook", abs(top() - t0) < 1, (t0, top()))

    # ---- long press in text: no JupyterLab menu, selection allowed
    prevented = pg.evaluate(CTX, [".jp-OutputArea-output", True])
    pg.wait_for_timeout(300)
    check("long press on output isn't cancelled (text can be selected)", prevented is False)
    check("no JupyterLab menu on long press in text", pg.locator(".lm-Menu:visible").count() == 0)
    prevented = pg.evaluate(CTX, [".jp-MarkdownOutput", True]); pg.wait_for_timeout(300)
    check("same in markdown", prevented is False and pg.locator(".lm-Menu:visible").count() == 0)
    pg.wait_for_timeout(2200)  # leave the touch window
    prevented = pg.evaluate(CTX, [".jp-OutputArea-output", False]); pg.wait_for_timeout(400)
    check("mouse right-click still opens JupyterLab's menu", prevented is True and pg.locator(".lm-Menu:visible").count() >= 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)

    # ---- Vega container width
    pg.evaluate(f"{NB}.querySelectorAll('.jp-CodeCell')[1].querySelector('.jpm-cellbtn-run').click()")
    pg.wait_for_function(f"!!{NB}.querySelectorAll('.jp-CodeCell')[1].querySelector('.jp-OutputArea-output canvas, .jp-OutputArea-output svg.marks')", timeout=40000)
    pg.evaluate(f"{NB}.querySelectorAll('.jp-CodeCell')[1].scrollIntoView()"); pg.wait_for_timeout(800)
    w = pg.evaluate(f"""(() => {{ const o = {NB}.querySelectorAll('.jp-CodeCell')[1].querySelector('.jp-OutputArea-output');
        const v = o.querySelector('canvas, svg.marks'); return v ? [v.getBoundingClientRect().width, o.getBoundingClientRect().width] : null; }})()""")
    check("chart rendered", w is not None, w)
    if w:
        check("container-width chart fills the output", w[0] > w[1] * 0.85 and w[0] <= w[1] + 1, w)
    check("⋯ menu reserves no column", pg.evaluate(f"(() => {{ const e = {NB}.querySelector('.vega-embed'); return e ? getComputedStyle(e).paddingRight : 'none'; }})()") in ("0px", "none"))
    shot(pg, "touch_vega")
    check("no page errors", not errors(pg), errors(pg)[:3])

print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
