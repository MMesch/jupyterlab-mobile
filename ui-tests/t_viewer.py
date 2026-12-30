from harness import *
with phone() as pg:
    open_doc(pg, "plots.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='plots.ipynb'", timeout=30000); pg.wait_for_timeout(1500)
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    pg.keyboard.press("Escape"); pg.locator('#jpm-cellbar button[data-action="run-all"]').click(); pg.wait_for_timeout(15000)
    print(pg.evaluate("""() => [...document.querySelectorAll('.jp-RenderedSVG img, .jp-RenderedImage img')].filter(i=>i.offsetParent).map(i => { const o=i.closest('.jp-OutputArea-output'); return [Math.round(i.getBoundingClientRect().width), o.clientWidth, o.scrollWidth]})"""))
    img = pg.locator('.jp-RenderedSVG img, .jp-RenderedImage img').first
    pg.evaluate("[...document.querySelectorAll('.jp-RenderedSVG img, .jp-RenderedImage img')].find(i=>i.offsetParent).closest('.jp-Cell').scrollIntoView({block:'start'})"); pg.wait_for_timeout(800)
    shot(pg, "img_fit")
    pg.evaluate("[...document.querySelectorAll('.jp-RenderedSVG img, .jp-RenderedImage img')].find(i=>i.offsetParent).click()"); pg.wait_for_timeout(600)
    print("viewer open:", pg.locator('.jpm-viewer').count())
    shot(pg, "viewer_fit")
    pg.locator('.jpm-viewer-zoom').click(); pg.wait_for_timeout(500); shot(pg, "viewer_actual")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    print("viewer closed:", pg.locator('.jpm-viewer').count() == 0, "errors:", errors(pg)[:3])
