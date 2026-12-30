"""Per-cell actions and the notebook bar."""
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
    check("bottom bar is notebook-wide actions (no Autorun unless the setting offers it)", pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn-label')].map(l=>l.textContent).join('|')") in ("Run all|Restart & run|Stop|Add cell", "Run all|Restart & run|Stop|Add cell|Debug"),
          pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn-label')].map(l=>l.textContent).join('|')"))
    shot(pg, "cells_1")
    # Run the 2nd code cell directly, without selecting it first
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-WindowedPanel-outer').scrollTop = 120; }})()"); pg.wait_for_timeout(300)
    top0 = nb("p.querySelector('.jp-WindowedPanel-outer').scrollTop")
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelectorAll('.jp-CodeCell')[1].querySelector('.jpm-cellbtn-run').click(); }})()")
    pg.wait_for_timeout(2500)
    check("one tap runs a non-selected cell", nb("p.querySelectorAll('.jp-CodeCell')[1].querySelector('.jp-InputPrompt').textContent.match(/\\[\\d+\\]/) !== null"),
          nb("p.querySelectorAll('.jp-CodeCell')[1].querySelector('.jp-InputPrompt').textContent"))
    check("running a cell keeps the scroll position", abs(nb("p.querySelector('.jp-WindowedPanel-outer').scrollTop") - top0) <= 2, (top0, nb("p.querySelector('.jp-WindowedPanel-outer').scrollTop")))
    check("that cell becomes active", nb("p.querySelectorAll('.jp-CodeCell')[1].classList.contains('jp-mod-active')"))
    check("Edit and ⋯ shown only on the active cell", nb("[...p.querySelectorAll('.jpm-cellbtn-edit')].filter(b=>b.offsetParent).length") == 1)
    shot(pg, "cells_2")
    # Stop button while running: add a slow cell
    pg.locator('#jpm-cellbar button', has_text="Add cell").click(); pg.wait_for_timeout(400)
    pg.keyboard.type("import time; time.sleep(5); print('slept')")
    pg.locator('.jpm-key', has_text="Esc").dispatch_event("pointerdown"); pg.wait_for_timeout(400)
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-run').click(); }})()")
    pg.wait_for_timeout(1200)
    check("running cell shows a Stop button", nb("p.querySelector('.jp-Cell.jp-mod-active .jpm-cellhead').classList.contains('jpm-mod-running')"))
    shot(pg, "cells_running")
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-run').click(); }})()")
    pg.wait_for_timeout(2500)
    check("tapping Stop interrupts the cell", nb("!p.querySelector('.jp-Cell.jp-mod-active .jpm-cellhead').classList.contains('jpm-mod-running') && /KeyboardInterrupt/.test(p.querySelector('.jp-Cell.jp-mod-active').textContent)"))
    pg.locator('#jpm-cellbar button', has_text="Add cell").count()  # noop
    # delete the slow cell via the cell menu
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-more').click(); }})()"); pg.wait_for_timeout(500)
    check("cell menu has Move up/down", pg.locator('.jpm-sheet-item', has_text="Move up").count() == 1)
    shot(pg, "cells_sheet")
    pg.locator('.jpm-sheet-item', has_text="Delete cell").click(); pg.wait_for_timeout(500)
    # Markdown: select, then Edit from the cell row
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-Cell.jp-MarkdownCell').scrollIntoView(); }})()"); pg.wait_for_timeout(300)
    md_box = pg.evaluate(f"(() => {{ const p={NB}; const r = p.querySelector('.jp-MarkdownCell .jp-MarkdownOutput').getBoundingClientRect(); return [r.x + r.width / 2, r.y + Math.min(r.height / 2, 20), p.querySelectorAll('.jp-MarkdownCell').length]; }})()")
    print("markdown box", md_box)
    md_top = nb("p.querySelector('.jp-MarkdownCell .jp-MarkdownOutput').getBoundingClientRect().top")
    pg.mouse.click(md_box[0], md_box[1]); pg.wait_for_timeout(400)
    check("selecting a markdown cell doesn't move it", abs(nb("p.querySelector('.jp-MarkdownCell .jp-MarkdownOutput').getBoundingClientRect().top") - md_top) < 1)
    check("active markdown cell shows its row", nb("!!p.querySelector('.jp-MarkdownCell.jp-mod-active .jpm-cellbtn-edit')?.offsetParent"))
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-MarkdownCell.jp-mod-active .jpm-cellbtn-edit').click(); }})()"); pg.wait_for_timeout(500)
    check("Edit opens the markdown source with keyboard", pg.evaluate("!!document.activeElement.closest('.jp-MarkdownCell .cm-editor') && document.body.classList.contains('jpm-mod-keyboard')"))
    shot(pg, "cells_md_edit")
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-MarkdownCell.jp-mod-active .jpm-cellbtn-edit').click(); }})()"); pg.wait_for_timeout(500)
    check("Done leaves edit mode", nb("!p.querySelector('.jp-Notebook').classList.contains('jp-mod-editMode')"))
    check("action row buttons >= 40px", nb("[...p.querySelectorAll('.jpm-cellbtn')].filter(b=>b.offsetParent).every(b=>b.getBoundingClientRect().height>=40 && b.getBoundingClientRect().width>=44)"))
    check("action row does not cover code", nb("[...p.querySelectorAll('.jp-CodeCell')].every(c => { const h=c.querySelector('.jpm-cellhead').getBoundingClientRect(); const e=c.querySelector('.jp-InputArea-editor').getBoundingClientRect(); return h.bottom <= e.top + 1; })"))
    check("no page errors", not errors(pg), errors(pg)[:2])
print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
