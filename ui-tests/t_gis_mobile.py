"""JupyterGIS through the generic profile (no JupyterGIS-specific code)."""
from harness import *
res = []
def check(name, ok, detail=""):
    res.append(ok); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))
CUR = "[...document.querySelectorAll('.jp-MainAreaWidget')].find(p => document.getElementById(p.getAttribute('aria-labelledby')||'')?.textContent === document.querySelector('.jpm-title-label').textContent)"
BAR = "[...document.querySelectorAll('#jpm-cellbar .jpm-btn')].map(b => b.querySelector('.jpm-btn-label').textContent)"
def open_map(pg):
    pg.goto(f"{BASE}/lab/tree/map.jGIS")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='map.jGIS'", timeout=40000)
    pg.wait_for_timeout(3000)
    # dismiss JupyterGIS's tour toasts so they don't cover the map
    for b in pg.locator('.Toastify__close-button').all():
        try: b.click(timeout=1000)
        except Exception: pass
    pg.wait_for_timeout(500)
set_mobile()
with phone() as pg:
    open_map(pg)
    bar = pg.evaluate(BAR)
    check("action bar built from the JupyterGIS toolbar", len(bar) == 5 and bar[-1] == "Tools", bar)
    check("JupyterGIS toolbar hidden (no duplicate)", pg.evaluate(f"{CUR}.querySelector('.jGIS-toolbar-widget').classList.contains('lm-mod-hidden')"))
    check("map fills the width", pg.evaluate(f"{CUR}.getBoundingClientRect().width") >= 389)
    shot(pg, "gis_m1")
    # Identify is a toggle command
    pg.locator('#jpm-cellbar .jpm-btn', has_text="Identify").click(); pg.wait_for_timeout(600)
    pressed = pg.evaluate("[...document.querySelectorAll('#jpm-cellbar .jpm-btn')].find(b=>b.textContent.includes('Identify'))?.getAttribute('aria-pressed')")
    check("Identify toggles (command state reflected)", pressed in ("true", "false"), pressed)
    pg.locator('#jpm-cellbar .jpm-btn', has_text="Identify").click(); pg.wait_for_timeout(300)
    # Add Layer is a plain button (no command): pressed on the user's behalf
    pg.locator('#jpm-cellbar .jpm-btn', has_text="Add Layer").click(); pg.wait_for_timeout(800)
    menu = pg.locator('.lm-Menu').first
    if menu.count():
        bb = menu.bounding_box()
        bar_top = pg.evaluate("document.getElementById('jpm-cellbar').getBoundingClientRect().top")
        check("Add Layer opens its menu above the action bar", bb["x"] >= 0 and bb["x"] + bb["width"] <= 391 and bb["y"] > 60 and bb["y"] + bb["height"] <= bar_top + 1, (bb, bar_top))
        shot(pg, "gis_m2"); pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    else:
        check("Add Layer opens its menu", False, "no .lm-Menu")
        shot(pg, "gis_m2")
    # Tools sheet holds the rest
    pg.locator('#jpm-cellbar .jpm-btn', has_text="Tools").click(); pg.wait_for_timeout(500)
    tools = pg.evaluate("[...document.querySelectorAll('.jpm-sheet-item .jpm-sheet-label')].map(l=>l.textContent)")
    check("Tools sheet lists the remaining JupyterGIS tools", len(tools) >= 5, tools)
    shot(pg, "gis_m3"); pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    # More: show the real toolbar if wanted
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    check("More offers 'Show document toolbar'", pg.locator('.jpm-sheet-item', has_text="Show document toolbar").count() == 1)
    pg.locator('.jpm-sheet-item', has_text="Show document toolbar").click(); pg.wait_for_timeout(800)
    check("showing the toolbar removes the duplicate action bar", pg.evaluate(f"!{CUR}.querySelector('.jGIS-toolbar-widget').classList.contains('lm-mod-hidden')") and pg.evaluate("document.getElementById('jpm-cellbar').classList.contains('lm-mod-hidden')"))
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    pg.locator('.jpm-sheet-item', has_text="Hide document toolbar").click(); pg.wait_for_timeout(800)
    check("hiding it again brings the action bar back", len(pg.evaluate(BAR)) == 5)
    check("no page errors", not [e for e in errors(pg) if "TUNNEL" not in e], [e for e in errors(pg) if "TUNNEL" not in e][:2])
# Pinned commands from settings
set_mobile(pinned={".jgis": ["jupytergis:identify", "jupytergis:addMarker", "jupytergis:togglePanel"]})
with phone() as pg:
    open_map(pg)
    bar = pg.evaluate(BAR)
    check("pinned setting replaces the action bar for .jgis", len(bar) == 3 and "Identify" in bar[0], bar)
    shot(pg, "gis_m4")
set_mobile()
# Desktop: toolbar restored
with phone(width=1280, height=800) as pg:
    pg.goto(f"{BASE}/lab/tree/map.jGIS"); pg.wait_for_timeout(6000)
    check("desktop: JupyterGIS toolbar visible", pg.evaluate("[...document.querySelectorAll('.jGIS-toolbar-widget')].some(t => !t.classList.contains('lm-mod-hidden') && t.getBoundingClientRect().height > 20)"))
print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
