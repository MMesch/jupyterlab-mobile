"""Editing on a phone: completion, documentation tooltip, undo/redo, comments."""
from harness import *
res = []
def check(name, ok, detail=""):
    res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))
TEXT = "document.activeElement.closest('.cm-content') ? document.activeElement.innerText : null"
def key(pg, label):
    pg.locator('.jpm-key', has_text=label).first.dispatch_event("pointerdown"); pg.wait_for_timeout(350)
with phone() as pg:
    open_doc(pg, "demo.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000); pg.wait_for_timeout(800)
    pg.evaluate("document.querySelectorAll('.jp-CodeCell .jpm-cellbtn-run')[0].click()"); pg.wait_for_timeout(2500)
    pg.locator('#jpm-cellbar .jpm-btn', has_text="Add cell").click(); pg.wait_for_timeout(500)
    a = pg.evaluate("(e => [e.getAttribute('spellcheck'), e.getAttribute('autocorrect'), e.getAttribute('autocapitalize')])(document.activeElement)")
    check("phone keyboards won't autocorrect or capitalise code", a == ["false", "off", "off"], a)
    # Tab completion
    pg.keyboard.type("math.s"); key(pg, "Tab"); pg.wait_for_timeout(1200)
    items = pg.locator('.jp-Completer-item')
    check("Tab opens the completion list", items.count() >= 2, items.count())
    h = pg.evaluate("Math.min(...[...document.querySelectorAll('.jp-Completer-item')].map(i=>i.getBoundingClientRect().height))")
    check("completion rows are touch-sized (>= 44px)", h >= 44, h)
    bb = pg.locator('.jp-Completer').first.bounding_box()
    check("completion list fits the screen", bb["x"] >= 0 and bb["x"] + bb["width"] <= 391, bb)
    shot(pg, "edit_complete")
    pg.locator('.jp-Completer-item', has_text="sqrt").first.tap(); pg.wait_for_timeout(600)
    check("tapping a suggestion inserts it", pg.evaluate(TEXT) == "math.sqrt", pg.evaluate(TEXT))
    check("keyboard stays up after choosing", pg.evaluate("document.body.classList.contains('jpm-mod-keyboard')"))
    # Documentation tooltip
    pg.evaluate("document.execCommand('insertText', false, '(')"); key(pg, "⇧Tab"); pg.wait_for_timeout(1500)
    tip = pg.locator('.jp-Tooltip')
    check("⇧Tab shows the documentation tooltip", tip.count() == 1)
    if tip.count():
        tb = tip.first.bounding_box()
        check("tooltip is full width within the screen", tb["x"] >= 7 and tb["x"] + tb["width"] <= 383 and tb["width"] >= 370, tb)
        check("tooltip is at most half the screen tall", tb["height"] <= 844 * 0.45 + 1, tb["height"])
        shot(pg, "edit_tooltip")
        pg.mouse.click(200, 120); pg.wait_for_timeout(600)
        check("tapping elsewhere closes the tooltip", pg.locator('.jp-Tooltip').count() == 0)
    # Undo / redo
    # The new cell is the second code cell of the notebook on screen.
    pg.evaluate("[...document.querySelectorAll('.jp-NotebookPanel')].find(p=>p.getBoundingClientRect().width>=380 && document.getElementById(p.getAttribute('aria-labelledby')||'')?.textContent==='demo.ipynb').querySelectorAll('.jp-CodeCell')[1].querySelector('.cm-content').focus()"); pg.wait_for_timeout(400)
    pg.evaluate("document.execCommand('selectAll'); document.execCommand('insertText', false, 'x = 1')"); pg.wait_for_timeout(700)
    pg.evaluate("document.execCommand('insertText', false, '  # note')"); pg.wait_for_timeout(300)
    before = pg.evaluate(TEXT)
    key(pg, "↶")
    after_undo = pg.evaluate(TEXT)
    check("↶ undoes", after_undo != before and "note" not in (after_undo or ""), (before, after_undo))
    key(pg, "↷")
    check("↷ redoes", pg.evaluate(TEXT) == before, pg.evaluate(TEXT))
    # Comment toggle
    key(pg, "#⇆")
    c1 = pg.evaluate(TEXT)
    key(pg, "#⇆")
    c2 = pg.evaluate(TEXT)
    check("#⇆ comments and uncomments the line", (c1 or "").startswith("# ") and c2 == before, (c1, c2))
    # Tab at line start indents (no completion context)
    pg.evaluate("document.execCommand('selectAll'); document.execCommand('insertText', false, 'if x:\\n')"); pg.wait_for_timeout(300)
    pg.keyboard.press("Home")
    key(pg, "Tab")
    check("Tab indents where there's nothing to complete", (pg.evaluate(TEXT) or "").split("\n")[-1].startswith("    ") or "    " in (pg.evaluate(TEXT) or ""), repr(pg.evaluate(TEXT)))
    # Esc leaves edit mode
    key(pg, "Esc"); pg.wait_for_timeout(300)
    check("Esc leaves edit mode", not pg.evaluate("[...document.querySelectorAll('.jp-Notebook')].some(n=>n.classList.contains('jp-mod-editMode') && n.offsetParent)"))
    check("no page errors", not errors(pg), errors(pg)[:2])
print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
