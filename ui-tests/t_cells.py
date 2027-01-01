"""Reading and editing, per-cell actions and the notebook bar."""
from harness import *
res = []
def check(name, ok, detail=""):
    res.append(ok); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))
NB = "[...document.querySelectorAll('.jp-NotebookPanel')].find(p=>document.getElementById(p.getAttribute('aria-labelledby')||'')?.textContent===document.querySelector('.jpm-title-label').textContent)"
with phone() as pg:
    open_doc(pg, "demo.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000); pg.wait_for_timeout(1500)
    nb = lambda js: pg.evaluate(f"(() => {{ const p={NB}; return {js}; }})()")
    check("Run button on every code cell", nb("p.querySelectorAll('.jp-CodeCell .jpm-cellbtn-run').length === p.querySelectorAll('.jp-CodeCell').length"), nb("p.querySelectorAll('.jp-CodeCell').length"))
    check("bottom bar is notebook-wide actions (no Autorun unless the setting offers it)", pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn-label')].map(l=>l.textContent).join('|')") == "Run all|Restart & run|Stop",
          pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn-label')].map(l=>l.textContent).join('|')"))
    shot(pg, "cells_1")
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(500)
    check("Autorun can be turned on from More (#11)", pg.locator('.jpm-sheet-item', has_text="Turn Autorun on").count() == 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
    # Reading (the default): a tap on a cell selects nothing and opens no keyboard.
    check("a notebook opens for reading", nb("p.classList.contains('jpm-mod-reading')"))
    pt = nb("(r => [r.x + 40, r.y + r.height / 2])(p.querySelectorAll('.jp-CodeCell')[2].querySelector('.cm-content').getBoundingClientRect())")
    pg.touchscreen.tap(pt[0], pt[1]); pg.wait_for_timeout(600)
    check("reading: tapping code doesn't select the cell", not nb("p.querySelectorAll('.jp-CodeCell')[2].classList.contains('jp-mod-active')"))
    check("reading: …and opens no keyboard", pg.evaluate("!document.activeElement.closest('.cm-editor') && !document.body.classList.contains('jpm-mod-keyboard')"))
    bar = pg.evaluate(f"(() => {{ const p={NB}; const c = p.querySelector('.jp-Cell.jp-mod-active .jp-Collapser'); return c ? getComputedStyle(c).backgroundColor : null; }})()")
    check("reading: no selection drawn (no blue bar)", bar in (None, "rgba(0, 0, 0, 0)", "transparent"), bar)
    check("reading: no ⋯ and no Edit on the cells", nb("[...p.querySelectorAll('.jpm-cellbtn-more, .jpm-cellbtn-edit')].filter(b => b.offsetParent).length") == 0)
    # Run the 2nd code cell directly, without selecting it first
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-WindowedPanel-outer').scrollTop = 120; }})()"); pg.wait_for_timeout(300)
    top0 = nb("p.querySelector('.jp-WindowedPanel-outer').scrollTop")
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelectorAll('.jp-CodeCell')[1].querySelector('.jpm-cellbtn-run').click(); }})()")
    pg.wait_for_timeout(2500)
    check("one tap runs a non-selected cell", nb("p.querySelectorAll('.jp-CodeCell')[1].querySelector('.jp-InputPrompt').textContent.match(/\\[\\d+\\]/) !== null"),
          nb("p.querySelectorAll('.jp-CodeCell')[1].querySelector('.jp-InputPrompt').textContent"))
    check("running a cell keeps the scroll position", abs(nb("p.querySelector('.jp-WindowedPanel-outer').scrollTop") - top0) <= 2, (top0, nb("p.querySelector('.jp-WindowedPanel-outer').scrollTop")))
    check("running it doesn't move the selection to it (#15)", not nb("p.querySelectorAll('.jp-CodeCell')[1].classList.contains('jp-mod-active')"))
    # Editing (a long press, or the layout's command); a tap opens a cell for typing.
    set_edit(pg, True)
    check("Edit shows as on", editing(pg))
    pt = nb("(r => [r.x + 40, r.y + r.height / 2])(p.querySelectorAll('.jp-CodeCell')[2].querySelector('.cm-content').getBoundingClientRect())")
    pg.touchscreen.tap(pt[0], pt[1]); pg.wait_for_timeout(600)
    check("editing: a tap opens the cell for typing", pg.evaluate("!!document.activeElement.closest('.jp-CodeCell .cm-editor')") and nb("p.querySelectorAll('.jp-CodeCell')[2].classList.contains('jp-mod-active')"))
    check("editing: ⋯ only on the cell being edited", nb("[...p.querySelectorAll('.jpm-cellbtn-more')].filter(b=>b.offsetParent).length") == 1)
    shot(pg, "cells_2")
    # Stop button while running: add a slow cell
    add_cell(pg)
    pg.keyboard.type("import time; time.sleep(5); print('slept')")
    pg.locator('.jpm-key', has_text="Esc").dispatch_event("pointerdown"); pg.wait_for_timeout(400)
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-run').click(); }})()")
    pg.wait_for_timeout(1200)
    check("running cell shows a Stop button", nb("p.querySelector('.jp-Cell.jp-mod-active .jpm-cellhead').classList.contains('jpm-mod-running')"))
    shot(pg, "cells_running")
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-run').click(); }})()")
    pg.wait_for_timeout(2500)
    check("tapping Stop interrupts the cell", nb("!p.querySelector('.jp-Cell.jp-mod-active .jpm-cellhead').classList.contains('jpm-mod-running') && /KeyboardInterrupt/.test(p.querySelector('.jp-Cell.jp-mod-active').textContent)"))
    # delete the slow cell via the cell menu
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-more').click(); }})()"); pg.wait_for_timeout(500)
    check("cell menu has Move up/down", pg.locator('.jpm-sheet-item', has_text="Move up").count() == 1)
    shot(pg, "cells_sheet")
    pg.locator('.jpm-sheet-item', has_text="Delete cell").click(); pg.wait_for_timeout(500)
    # Markdown, while editing: a tap opens its source.
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-MarkdownCell').scrollIntoView(); }})()"); pg.wait_for_timeout(300)
    md_box = pg.evaluate(f"(() => {{ const p={NB}; const r = p.querySelector('.jp-MarkdownCell .jp-MarkdownOutput').getBoundingClientRect(); return [r.x + r.width / 2, r.y + Math.min(r.height / 2, 20)]; }})()")
    pg.mouse.click(md_box[0], md_box[1]); pg.wait_for_timeout(600)
    check("editing: a tap on markdown opens its source with the keyboard", pg.evaluate("!!document.activeElement.closest('.jp-MarkdownCell .cm-editor') && document.body.classList.contains('jpm-mod-keyboard')"),
          pg.evaluate(f"(p => [document.activeElement.className, document.body.classList.contains('jpm-mod-keyboard'), p.querySelector('.jp-MarkdownCell').classList.contains('jp-mod-rendered'), p.classList.contains('jpm-mod-editing')])({NB})"))
    shot(pg, "cells_md_edit")
    set_edit(pg, False)
    check("Edit off: back to reading, keyboard closed", nb("p.classList.contains('jpm-mod-reading') && !p.querySelector('.jp-Notebook').classList.contains('jp-mod-editMode')") and not pg.evaluate("document.body.classList.contains('jpm-mod-keyboard')"))
    check("Edit off: the markdown is rendered again", nb("!p.querySelector('.jp-MarkdownCell .jp-MarkdownOutput').closest('.lm-mod-hidden') && getComputedStyle(p.querySelector('.jp-MarkdownCell .jp-MarkdownOutput')).display !== 'none'"))
    check("action row buttons >= 40px", nb("[...p.querySelectorAll('.jpm-cellbtn')].filter(b=>b.offsetParent).every(b=>b.getBoundingClientRect().height>=40 && b.getBoundingClientRect().width>=44)"))
    check("action row does not cover code", nb("[...p.querySelectorAll('.jp-CodeCell')].every(c => { const h=c.querySelector('.jpm-cellhead').getBoundingClientRect(); const e=c.querySelector('.jp-InputArea-editor').getBoundingClientRect(); return h.bottom <= e.top + 1; })"))
    check("no page errors", not errors(pg), errors(pg)[:2])
print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
