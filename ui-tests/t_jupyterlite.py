"""The extension inside a JupyterLite site (see run_jupyterlite.sh)."""
import os, sys
from playwright.sync_api import sync_playwright
L = os.environ.get("LITE_BASE", "http://localhost:8766").rstrip("/")
CHROME = os.environ.get("CHROME_PATH") or None
res = []
def check(name, ok, detail=""):
    res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
    pg = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True).new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)[:150]))
    logs = []; pg.on("console", lambda m: logs.append(m.text))
    pg.goto(f"{L}/lab/index.html?path=demo.ipynb")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=60000)
    try:
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000)
    except Exception:
        pass
    pg.wait_for_timeout(3000)
    def no_kernel(page):
        btn = page.locator('.jp-Dialog button', has_text="No Kernel")
        if btn.count():
            btn.first.click(); page.wait_for_timeout(500)
    no_kernel(pg)
    pg.locator('#jpm-nav [data-target="doc"]').click(); pg.wait_for_timeout(500)
    check("JupyterLite: mobile layout active", pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    check("notebook opens with header title", pg.evaluate("document.querySelector('.jpm-title-label')?.textContent") == "demo.ipynb", pg.evaluate("document.querySelector('.jpm-title-label')?.textContent"))
    check("Run button on each code cell", pg.evaluate("[...document.querySelectorAll('.jp-CodeCell')].filter(c=>c.offsetParent).every(c=>c.querySelector('.jpm-cellbtn-run'))"))
    bar = pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn-label')].map(l=>l.textContent)")
    check("notebook bar", bar == ["Run all", "Restart & run", "Stop"], bar)
    nav = pg.evaluate("[...document.querySelectorAll('#jpm-nav .jpm-btn-label')].filter(l=>l.offsetParent).map(l=>l.textContent)")
    check("bottom bar", nav[:2] == ["Document", "Files"] and "More" in nav, nav)
    check("menu bar and status bar hidden", not pg.evaluate("!!document.querySelector('#jp-menu-panel .lm-MenuBar')?.offsetParent || !!document.querySelector('#jp-main-statusbar')?.offsetParent"))
    pass
    pg.locator('#jpm-nav [data-target="files"]').click(); pg.wait_for_timeout(800)
    check("file browser opens full screen", pg.evaluate("document.body.classList.contains('jpm-mod-panel-open')"))
    pg.locator('.jp-DirListing-item', has_text="autorun.ipynb").click(); pg.wait_for_timeout(2500)
    no_kernel(pg)
    check("one tap opens a file", pg.evaluate("document.querySelector('.jpm-title-label')?.textContent") == "autorun.ipynb", pg.evaluate("document.querySelector('.jpm-title-label')?.textContent"))
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(500)
    check("More sheet opens", pg.locator('.jpm-sheet').count() == 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    # edit a cell: keyboard bar
    # The notebook actually on screen: whatever is under the middle of it.
    pg.evaluate("window.__nb = document.elementFromPoint(200, 400).closest('.jp-NotebookPanel')")
    # The notebook on screen (another one may be open but hidden).
    pt = pg.evaluate("(r => [r.x + 30, r.y + r.height / 2])(window.__nb.querySelector('.jp-CodeCell .cm-content').getBoundingClientRect())")
    # A long press on a cell edits it (JupyterLite doesn't expose the app for a command).
    cdp = pg.context.new_cdp_session(pg)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": pt[0], "y": pt[1]}]})
    pg.wait_for_timeout(700)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    pg.wait_for_timeout(600)
    check("extra-keys bar while editing", pg.evaluate("document.body.classList.contains('jpm-mod-keyboard')"))
    pg.locator('.jpm-key', has_text="Esc").dispatch_event("pointerdown"); pg.wait_for_timeout(300)
    pg.set_viewport_size({"width": 1280, "height": 800}); pg.wait_for_timeout(1500)
    check("desktop width restores JupyterLite's desktop UI", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')") and pg.evaluate("!!document.querySelector('#jp-menu-panel .lm-MenuBar')?.offsetParent"))
    check("no page errors (lab)", not errs, errs[:3])
    ver = pg.evaluate("JSON.parse(document.getElementById('jupyter-config-data')?.textContent || '{}').appVersion")
    unsat = [l for l in logs if "Unsatisfied version" in l]
    check(f"no 'Unsatisfied version' warnings (JupyterLite {ver})", not unsat, unsat[:2])
    # The Notebook-style app (/notebooks) uses a different shell: extension stays off
    pg2 = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True).new_page()
    e2 = []; pg2.on("pageerror", lambda e: e2.append(str(e)[:150]))
    pg2.goto(f"{L}/notebooks/index.html?path=demo.ipynb"); pg2.wait_for_timeout(8000)
    check("Notebook app (/notebooks) still works, extension inactive", not pg2.evaluate("document.body.classList.contains('jp-mod-mobile')") and pg2.evaluate("!!document.querySelector('.jp-Notebook')"))
    check("no page errors (notebooks)", not e2, e2[:3])
    b.close()
print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
