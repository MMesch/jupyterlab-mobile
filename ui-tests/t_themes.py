from harness import *
CONTRAST_JS = """() => {
  const parse = c => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(x=>parseFloat(x)); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
  const lum = ({r,g,b}) => { const f = v => { v/=255; return v<=0.03928? v/12.92 : Math.pow((v+0.055)/1.055,2.4); }; return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b); };
  const bgOf = e => { let n=e; while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.5) return c; n = n.parentElement; } return {r:255,g:255,b:255,a:1}; };
  const sels = ['.jpm-title-label','.jpm-kernel-name','.jpm-btn-label','.jpm-nav .jpm-mod-active .jpm-btn-label','.jpm-sheet-title','.jpm-sheet-label','.jpm-sheet-detail','.jpm-sheet-section','.jpm-key','.jp-InputPrompt','.jp-DirListing-itemText'];
  const out = {};
  for (const s of sels) {
    const e = [...document.querySelectorAll(s)].find(x => x.offsetParent || getComputedStyle(x).position==='fixed'); if (!e) continue;
    const cs = getComputedStyle(e); const fg = parse(cs.color); if (!fg) continue; const bg = bgOf(e);
    const bl = {r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a)}; const op = parseFloat(cs.opacity); const fin = {r: bl.r*op + bg.r*(1-op), g: bl.g*op + bg.g*(1-op), b: bl.b*op + bg.b*(1-op)}; const L1 = lum(fin), L2 = lum(bg); const ratio = (Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
    out[s] = ratio.toFixed(2) + ' @' + cs.fontSize;
  }
  return out;
}"""
for theme in ["JupyterLab Light", "JupyterLab Dark", "JupyterLab Dark High Contrast"]:
    set_theme(theme)
    tag = theme.split()[-1].lower() if theme != "JupyterLab Dark High Contrast" else "hc"
    with phone() as pg:
        open_doc(pg, "demo.ipynb")
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000); pg.wait_for_timeout(1500)
        print("==", theme, pg.evaluate("document.body.dataset.jpThemeName"))
        shot(pg, f"theme_{tag}_nb")
        res = {}
        pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(500)
        shot(pg, f"theme_{tag}_more"); res.update(pg.evaluate(CONTRAST_JS)); pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
        pg.locator('.jp-CodeCell .jp-InputPrompt').first.click(); pg.locator('#jpm-cellbar button', has_text="Edit").click(); pg.wait_for_timeout(500)
        shot(pg, f"theme_{tag}_edit"); res.update({k:v for k,v in pg.evaluate(CONTRAST_JS).items() if k=='.jpm-key'})
        pg.locator('.jpm-key', has_text="Esc").dispatch_event("pointerdown"); pg.wait_for_timeout(300)
        pg.locator('#jpm-nav [data-target="files"]').click(); pg.wait_for_timeout(600)
        shot(pg, f"theme_{tag}_files"); res.update({k:v for k,v in pg.evaluate(CONTRAST_JS).items() if k not in res})
        for k,v in res.items(): print(f"   {k:45s} {v}")
        print("   errors:", errors(pg)[:3])
set_theme("JupyterLab Light")
