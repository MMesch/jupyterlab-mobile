from harness import *
set_theme("JupyterLab Light")
with phone() as pg:
    open_doc(pg, "plots.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='plots.ipynb'", timeout=30000); pg.wait_for_timeout(1500)
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    pg.keyboard.press("Escape"); pg.locator('#jpm-cellbar button[data-action="run-all"]').click()
    try:
        pg.wait_for_function("() => [...document.querySelectorAll('.jp-InputPrompt')].filter(p=>/\\[\\d+\\]/.test(p.textContent)).length >= 8", timeout=120000)
    except Exception as e:
        shot(pg,'plots_timeout'); print('TIMEOUT', pg.evaluate("[...document.querySelectorAll('.jp-InputPrompt')].map(p=>p.textContent).join(' ')")); raise
    pg.wait_for_timeout(4000)
    info = pg.evaluate("""() => [...document.querySelectorAll('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell')].map((c,i) => {
       const o = c.querySelector('.jp-OutputArea-output:last-child'); if (!o) return i+': none';
       const vis = o.querySelector('img, svg, canvas, .js-plotly-plot, .vega-embed, .bk-Figure, .bk-root, table, .widget-vbox, .jupyter-widgets') || o.firstElementChild;
       const r = vis ? vis.getBoundingClientRect() : {};
       return `${i}: ${o.className.split(' ').filter(x=>x.startsWith('jp-Rendered')||x.startsWith('jp-OutputArea-executeResult')).join(',')} child=${vis&&vis.tagName}.${vis&&String(vis.className).slice(0,30)} w=${Math.round(r.width)} h=${Math.round(r.height)} outW=${Math.round(o.getBoundingClientRect().width)} scrollW=${o.scrollWidth}`})""")
    print("\n".join(info))
    print("overflow:", overflow(pg))
    # screenshot each output cell
    cells = pg.locator('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell')
    for i in range(cells.count()):
        pg.evaluate(f"document.querySelectorAll('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell')[{i}].scrollIntoView({{block:'start'}})"); pg.wait_for_timeout(900)
        shot(pg, f"plot_{i}")
    print("errors:", errors(pg)[:5])
