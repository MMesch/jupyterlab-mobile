from harness import *
with phone() as pg:
    open_doc(pg, "plots.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='plots.ipynb'", timeout=30000); pg.wait_for_timeout(1500)
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    pg.keyboard.press("Escape"); pg.locator('#jpm-cellbar button[data-action="run-all"]').click()
    pg.wait_for_timeout(20000)
    for name, sel in [("widgets", ".jupyter-widgets"), ("vega", ".vega-embed")]:
        n = pg.evaluate(f"(() => {{ const e=[...document.querySelectorAll('{sel}')].find(x=>x.offsetParent); if(!e) return null; e.closest('.jp-Cell').scrollIntoView({{block:'start'}}); const r=e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), e.closest('.jp-OutputArea-output').scrollWidth]; }})()")
        pg.wait_for_timeout(1200); print(name, n); shot(pg, "plot_" + name)
    print("errors:", errors(pg)[:5])
