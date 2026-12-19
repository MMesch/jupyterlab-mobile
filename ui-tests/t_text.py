from harness import *
exec(open(os.path.join(HERE, 't_themes.py')).read().split('for theme in')[0].split('from harness import *')[1])  # CONTRAST_JS
set_theme("JupyterLab Light")
with phone() as pg:
    pg.goto(f"{BASE}/lab"); pg.wait_for_timeout(800); pg.evaluate("localStorage.removeItem('jupyterlab-mobile:text-scale')")
    open_doc(pg, "demo.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000); pg.wait_for_timeout(1500)
    wrapped = lambda: pg.evaluate("[...document.querySelectorAll('.jp-NotebookPanel .jp-CodeCell .cm-content')].filter(c=>c.offsetParent).map(c=>c.classList.contains('cm-lineWrapping'))")
    print("wrapping:", wrapped())
    print("contrast:", pg.evaluate(CONTRAST_JS))
    shot(pg, "text_100")
    fs = lambda: pg.evaluate("[getComputedStyle([...document.querySelectorAll('.jp-CodeCell .cm-content')].find(c=>c.offsetParent)).fontSize, getComputedStyle(document.querySelector('.jp-MarkdownOutput')).fontSize]")
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    pg.locator('.jpm-sheet-body').evaluate("b => b.scrollTop = b.scrollHeight"); pg.wait_for_timeout(200)
    shot(pg, "text_sheet")
    for _ in range(2): pg.locator('.jpm-stepper-btn[aria-label="Larger text"]').click(); pg.wait_for_timeout(200)
    print("value:", pg.locator('.jpm-stepper-value').text_content())
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    print("fonts @130%:", fs()); shot(pg, "text_130")
    # editing still lands where expected after rescale
    pg.locator('.jp-CodeCell .jp-InputPrompt').first.click(); pg.locator('#jpm-cellbar button', has_text="Edit").click(); pg.wait_for_timeout(400)
    pg.keyboard.press("Control+End"); pg.locator('.jpm-key', has_text="#").first.dispatch_event("pointerdown"); pg.keyboard.type(" ok")
    print("tail:", repr(pg.evaluate("[...document.querySelectorAll('.jp-CodeCell .cm-content')].find(c=>c.offsetParent).innerText.slice(-12)")))
    pg.locator('.jpm-key', has_text="Esc").dispatch_event("pointerdown")
    # reload keeps the per-device scale
    pg.reload(); pg.wait_for_selector("body.jp-mod-mobile", state="attached"); pg.wait_for_timeout(3500)
    print("after reload:", fs())
    # desktop restores wrap config
    pg.set_viewport_size({"width": 1280, "height": 800}); pg.wait_for_timeout(1500)
    print("desktop mobile:", pg.evaluate("document.body.classList.contains('jp-mod-mobile')"), "wrapping:", wrapped(), "fonts:", fs())
    pg.evaluate("localStorage.removeItem('jupyterlab-mobile:text-scale')")
    print("errors:", errors(pg)[:3])
