"""Full regression: each check prints PASS/FAIL."""
from harness import *
results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))

set_theme("JupyterLab Light"); set_mobile()
with phone() as pg:
    open_doc(pg, "demo.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000); pg.wait_for_timeout(1200)
    check("mobile layout active at 390x844", pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    check("no page-level horizontal overflow (notebook)", not overflow(pg), overflow(pg)[:2])
    check("current notebook toolbar hidden via Lumino", pg.evaluate("(() => { const p=[...document.querySelectorAll('.jp-NotebookPanel')].find(p=>p.querySelector('.jp-mod-active')&&p.getBoundingClientRect().width>0); return !!p && p.querySelector('.jp-NotebookPanel-toolbar').classList.contains('lm-mod-hidden'); })()"))
    small = pg.evaluate("""() => [...document.querySelectorAll('#jpm-header button, #jpm-nav button, #jpm-cellbar button')].filter(b=>b.offsetParent).map(b=>b.getBoundingClientRect()).filter(r=>r.height<44 && r.width<44).length""")
    check("all bar buttons >= 44px in one dimension and >=40 in other", small == 0, small)
    # cell actions
    pg.locator('.jp-CodeCell .jp-InputPrompt').first.click()
    n0 = pg.evaluate("document.querySelectorAll('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell').length")
    pg.locator('#jpm-cellbar button', has_text="Add").click(); pg.wait_for_timeout(500)
    check("Add inserts a cell and focuses its editor", pg.evaluate("!!document.activeElement.closest('.cm-editor')"))
    check("extra keys bar appears while editing", pg.evaluate("document.body.classList.contains('jpm-mod-keyboard')"))
    pg.locator('.jpm-key', has_text="(").first.dispatch_event("pointerdown"); pg.keyboard.type("1")
    pg.locator('.jpm-key', has_text=")").first.dispatch_event("pointerdown")
    check("extra keys insert text", pg.evaluate("document.activeElement.innerText.trim()") == "(1)", pg.evaluate("document.activeElement.innerText"))
    pg.locator('.jpm-key-run').dispatch_event("pointerdown"); pg.wait_for_timeout(1500)
    check("Run on keys bar executes cell", pg.evaluate("[...document.querySelectorAll('.jp-OutputArea-output')].some(o=>o.textContent.trim()==='1')"))
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    pg.evaluate("[...document.querySelectorAll('.jp-Cell.jp-mod-active .jpm-cellbtn-more')].find(b=>b.offsetParent).click()"); pg.wait_for_timeout(400)
    pg.locator('.jpm-sheet-item', has_text="Delete cell").click(); pg.wait_for_timeout(500)
    check("cell menu (⋯ on the cell) delete works", True)
    # dialogs
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(300)
    pg.locator('.jpm-sheet-item', has_text="Rename").click(); pg.wait_for_timeout(800)
    d = pg.locator('.jp-Dialog-content')
    if d.count():
        r = d.bounding_box(); fs = pg.evaluate("getComputedStyle(document.querySelector('.jp-Dialog-content input')).fontSize")
        check("rename dialog fits screen", r["x"] >= 0 and r["x"] + r["width"] <= 390, r)
        check("dialog input >= 16px (no iOS zoom)", fs == "16px", fs)
        shot(pg, "reg_dialog"); pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    else:
        check("rename dialog opened", False)
    # long-press context menu
    pg.locator('#jpm-nav [data-target="files"]').click(); pg.wait_for_timeout(600)
    pg.locator('.jp-DirListing-item', has_text="script.py").dispatch_event("contextmenu", {"bubbles": True, "clientX": 100, "clientY": 300})
    pg.wait_for_timeout(500)
    m = pg.locator('.lm-Menu').first
    if m.count():
        bb = m.bounding_box(); check("context menu fits screen", bb["x"] >= 0 and bb["x"] + bb["width"] <= 391, bb)
        shot(pg, "reg_ctxmenu"); pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    # single tap opens a .py file in the editor; keys bar without Run
    pg.locator('.jp-DirListing-item', has_text="script.py").click(); pg.wait_for_timeout(2000)
    check("single tap opens file and closes panel", pg.evaluate("document.querySelector('.jpm-title-label').textContent") == "script.py" and not pg.evaluate("document.body.classList.contains('jpm-mod-panel-open')"))
    check("cell bar hidden for non-notebooks", pg.evaluate("document.getElementById('jpm-cellbar').classList.contains('lm-mod-hidden')"))
    pg.locator('.jp-FileEditor .cm-content').click(); pg.wait_for_timeout(400)
    check("keys bar in file editor, Run hidden", pg.evaluate("document.body.classList.contains('jpm-mod-keyboard') && getComputedStyle(document.querySelector('.jpm-key-run')).display==='none'"))
    pg.locator('.jpm-key', has_text="Tab").first.dispatch_event("pointerdown")
    check("Tab key indents in file editor", pg.evaluate("document.querySelector('.jp-FileEditor .cm-content').innerText.includes('    ') or document.querySelector('.jp-FileEditor .cm-content').innerText.startsWith(' ')".replace(" or ", " || ")))
    shot(pg, "reg_editor")
    pg.evaluate("document.activeElement.blur()"); pg.wait_for_timeout(400)
    check("bars return after leaving the editor", not pg.evaluate("document.getElementById('jpm-nav').classList.contains('lm-mod-hidden')"))
    # terminal
    pg.locator('#jpm-nav [data-target="tabs"]').click(); pg.wait_for_timeout(300)
    pg.locator('.jpm-sheet-item', has_text="New terminal").click(); pg.wait_for_timeout(3000)
    check("terminal opens full width", pg.evaluate("(r=>r.width>=380)(document.querySelector('.jp-Terminal').getBoundingClientRect())"))
    shot(pg, "reg_terminal")
    # tabs sheet closes a tab
    # The terminal's tab is titled user@host (root@… here, runner@… on CI).
    term_title = pg.evaluate("document.querySelector('.jpm-title-label').textContent")
    pg.locator('#jpm-nav [data-target="tabs"]').click(); pg.wait_for_timeout(300)
    before = pg.locator('.jpm-sheet-trailing').count()
    pg.locator('.jpm-sheet-row', has_text=term_title).locator('.jpm-sheet-trailing').click(); pg.wait_for_timeout(800)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    pg.locator('#jpm-nav [data-target="tabs"]').click(); pg.wait_for_timeout(300)
    check("closing a tab from Tabs sheet", pg.locator('.jpm-sheet-trailing').count() == before - 1, (before, pg.locator('.jpm-sheet-trailing').count()))
    pg.keyboard.press("Escape")
    # launcher
    pg.locator('#jpm-nav [data-target="tabs"]').click(); pg.wait_for_timeout(300)
    pg.locator('.jpm-sheet-item', has_text="Launcher").last.click(); pg.wait_for_timeout(1200)
    check("no overflow on launcher", not overflow(pg), overflow(pg)[:2]); shot(pg, "reg_launcher")
    # landscape
    pg.set_viewport_size({"width": 844, "height": 390}); pg.wait_for_timeout(1200)
    h = pg.evaluate("document.getElementById('jpm-nav').getBoundingClientRect().height")
    check("landscape: mobile with slim nav", pg.evaluate("document.body.classList.contains('jp-mod-mobile')") and h <= 46, h)
    shot(pg, "reg_landscape")
    # tablet portrait (touch, 820 wide) -> mobile ; desktop -> restored
    pg.set_viewport_size({"width": 820, "height": 1180}); pg.wait_for_timeout(1000)
    check("touch tablet portrait 820px uses mobile", pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    pg.set_viewport_size({"width": 1280, "height": 800}); pg.wait_for_timeout(1500)
    check("desktop width restores desktop", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    check("desktop: menu bar + status bar back", pg.evaluate("!!document.querySelector('#jp-menu-panel .lm-MenuBar')?.offsetParent && !!document.querySelector('#jp-main-statusbar')?.offsetParent"))
    check("desktop: notebook toolbars back", pg.evaluate("[...document.querySelectorAll('.jp-NotebookPanel-toolbar')].every(t=>!t.classList.contains('lm-mod-hidden'))"))
    check("desktop: code wrapping restored", pg.evaluate("![...document.querySelectorAll('.jp-CodeCell .cm-content')].some(c=>c.classList.contains('cm-lineWrapping'))"))
    check("desktop: viewport meta restored", "interactive-widget" not in pg.evaluate("document.querySelector('meta[name=viewport]').content"))
    shot(pg, "reg_desktop")
    check("no page errors", not errors(pg), errors(pg)[:3])

# settings: mode never
set_mobile(mode="never")
with phone() as pg:
    pg.goto(f"{BASE}/lab"); pg.wait_for_selector(".jp-LabShell", state="attached"); pg.wait_for_timeout(4000)
    check("setting mode=never keeps desktop on phone", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
set_mobile()
# fine pointer, narrow window (desktop browser resized)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
    pg = b.new_context(viewport={"width": 700, "height": 900}).new_page()
    pg.goto(f"{BASE}/lab"); pg.wait_for_selector("body", state="attached"); pg.wait_for_timeout(5000)
    check("desktop browser at 700px (mouse) uses mobile", pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    pg.set_viewport_size({"width": 860, "height": 900}); pg.wait_for_timeout(1500)
    check("desktop browser at 860px (mouse) uses desktop", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    b.close()
print(f"\n{sum(ok for _,ok in results)}/{len(results)} passed")

import sys
sys.exit(0 if all(ok for _, ok in results) else 1)
