"""The code console on a phone: its prompt stays on screen above the bars,
the key bar fits the screen's width, and a line can be run (Enter, or the
key bar's Run) without dragging anything."""
import sys

from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


GEOM = """(() => { const r = s => { const e = [...document.querySelectorAll(s)].find(e => e.getClientRects().length); if (!e) return null;
    const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
  return { vw: window.innerWidth, vh: (window.visualViewport || window).height, input: r('.jp-CodeConsole-promptCell .cm-content'),
    prompt: r('.jp-CodeConsole-promptCell'), keybar: r('.jpm-keybar'), nav: r('#jpm-nav'), cellbar: r('#jpm-cellbar'),
    sw: document.documentElement.scrollWidth, scroll: [document.scrollingElement.scrollTop, document.scrollingElement.scrollLeft] }; })()"""


def open_console(pg):
    pg.goto(f"{BASE}/lab")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(2500)
    pg.evaluate("window.jupyterapp.commands.execute('console:create', {kernelPreference: {name: 'python3'}})")
    pg.wait_for_selector(".jp-CodeConsole-promptCell .cm-content >> visible=true", timeout=30000)
    pg.wait_for_function("window.jupyterapp.shell.currentWidget?.sessionContext?.session?.kernel?.status === 'idle'", timeout=60000)
    pg.wait_for_timeout(1000)


def ran(pg, text):
    try:
        pg.wait_for_function(f"[...document.querySelectorAll('.jp-CodeConsole-content .jp-OutputArea-output')].some(e => e.textContent.includes({text!r}))", timeout=15000)
        return True
    except Exception:
        return False


for height in (844, 500):  # 500: the on-screen keyboard has taken the lower part
    with phone(height=height) as pg:
        open_console(pg)
        g = pg.evaluate(GEOM)
        bottom = min(v[1] for v in (g["keybar"], g["nav"], g["cellbar"]) if v) if any((g["keybar"], g["nav"], g["cellbar"])) else g["vh"]
        check(f"console {height}: the prompt is on screen, above the bars", g["input"] and g["input"][3] <= bottom and g["input"][1] >= 0, g)
        box = g["input"]
        pg.touchscreen.tap((box[0] + box[2]) / 2, (box[1] + box[3]) / 2) if box else None
        pg.wait_for_timeout(700)
        g = pg.evaluate(GEOM)
        shot(pg, f"console_{height}")
        check(f"console {height}: tapping the prompt focuses it", pg.evaluate("!!document.activeElement?.closest('.jp-CodeConsole-promptCell')"), pg.evaluate("document.activeElement?.className"))
        kb = g["keybar"]
        check(f"console {height}: the key bar fits the screen's width", (not kb or (kb[0] >= 0 and kb[2] <= g["vw"])) and g["sw"] <= g["vw"], g)
        if kb:
            check(f"console {height}: the prompt stays above the key bar", g["input"][3] <= kb[1], g)
        # a tap on the prompt's "[ ]:" beside the code types into it too
        pg.evaluate("document.activeElement?.blur()")
        pg.wait_for_timeout(500)
        g2 = pg.evaluate(GEOM)
        bars = [v[1] for v in (g2["nav"], g2["cellbar"]) if v]
        check(f"console {height}: with the bars back, the prompt is above them", g2["input"][3] <= min(bars or [g2["vh"]]), g2)
        icons = pg.evaluate("""[...document.querySelectorAll('#jpm-cellbar button')].filter(b => b.offsetParent).map(b => [b.textContent.trim(), b.querySelector('svg')?.innerHTML.length || 0, b.querySelector('svg')?.innerHTML.slice(0, 120) || ''])""")
        if height == 844:
            sigs = [i[2] for i in icons if i[0] and not i[0].startswith("More")]
            check("console bar: Run, Restart, Clear… each have their own icon (#19)", len(sigs) >= 2 and len(set(sigs)) == len(sigs), [(i[0], i[1]) for i in icons])
        p = g2["prompt"]
        pg.touchscreen.tap(p[0] + 8, (p[1] + p[3]) / 2)
        pg.wait_for_timeout(500)
        check(f"console {height}: a tap beside the code (on its prompt) focuses it", pg.evaluate("!!document.activeElement?.closest('.jp-CodeConsole-promptCell .cm-editor')") and pg.evaluate("document.body.classList.contains('jpm-mod-keyboard')"), pg.evaluate("document.activeElement?.className"))
        pg.keyboard.type("print(6 * 7)")
        pg.keyboard.press("Enter")
        ok = ran(pg, "42")
        if not ok:  # on phones Enter may add a line; the key bar's Run runs
            run = pg.locator(".jpm-keybar .jpm-key-run")
            if run.count() and run.first.is_visible():
                run.first.tap()
                ok = ran(pg, "42")
        check(f"console {height}: a line can be run", ok, pg.evaluate("document.querySelector('.jp-CodeConsole-promptCell .cm-content')?.textContent"))
        g = pg.evaluate(GEOM)
        check(f"console {height}: after running, the prompt is still on screen", g["input"] and g["input"][3] <= (min(v[1] for v in (g["keybar"], g["nav"], g["cellbar"]) if v) if any((g["keybar"], g["nav"], g["cellbar"])) else g["vh"]), g)
        shot(pg, f"console_{height}_ran")
        check(f"no page errors (console {height})", not errors(pg), errors(pg)[:3])

print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
