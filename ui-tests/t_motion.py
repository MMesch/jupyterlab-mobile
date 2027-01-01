"""Step through on a long notebook with windowingMode "defer" (as on quiri's
site): after the panel makes its room at the tap, nothing moves; JupyterLab's
debugger sidebar never opens (it took the notebook's width for a frame, #21)."""
import sys
from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


write_setting("@jupyterlab/notebook-extension:tracker", {"windowingMode": "defer"})
out = []
moves = []
sidebar = False
with phone() as pg:
    pg.goto(f"{BASE}/lab/workspaces/motion/tree/long.ipynb")  # its own workspace: nothing left for other suites
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(2500)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.evaluate("window.jupyterapp.commands.execute('notebook:run-all-cells')")
    pg.wait_for_timeout(4000)
    target = 7
    pg.evaluate(f"window.jupyterapp.shell.currentWidget.content.widgets[{target}].node.scrollIntoView({{block: 'center'}})")
    pg.wait_for_timeout(2500)
    pg.evaluate("""window.__frames = []; window.__t0 = performance.now(); const snap = () => {
        const nb = window.jupyterapp.shell.currentWidget.content;
        const cells = nb.widgets.map(w => { const r = w.node.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), w.isVisible ? 1 : 0]; });
        const q = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; };
        window.__frames.push([Math.round(performance.now() - window.__t0), cells, q('#jp-bottom-panel'), q('.jp-DebuggerSidebar'), document.body.classList.contains('jpm-mod-panel-open'), nb.outerNode.scrollTop]);
        if (performance.now() - window.__t0 < 3000) requestAnimationFrame(snap); }; requestAnimationFrame(snap);""")
    b = pg.evaluate(f"(r => [r.left + r.width/2, r.top + r.height/2])(window.jupyterapp.shell.currentWidget.content.widgets[{target}].node.querySelector('.jpm-cellbtn-step').getBoundingClientRect())")
    pg.touchscreen.tap(*b)
    pg.wait_for_timeout(3300)
    frames = pg.evaluate("window.__frames")
    prev = None
    for f in frames:
        t, cells, bp, side, open_, st = f
        if prev:
            diffs = [f"c{i}:{p[0]}/{p[1]}->{c[0]}/{c[1]}" for i, (p, c) in enumerate(zip(prev[1], cells)) if abs(p[0]-c[0]) > 1 or abs(p[1]-c[1]) > 1]
            extra = []
            if bp != prev[2]: extra.append(f"bottom {prev[2]}->{bp}")
            if side != prev[3]: extra.append(f"sidebar {prev[3]}->{side}")
            if open_ != prev[4]: extra.append(f"panel-open {open_}")
            if st != prev[5]: extra.append(f"scroll {prev[5]}->{st}")
            if side and side[1] > 0:
                sidebar = True
            if (diffs or extra) and t > 150:
                moves.append(f"{t}ms: " + " ".join(extra + diffs[:6]))
            if diffs or extra:
                out.append(f"{t}ms: " + " ".join(extra + diffs[:10]) + (f" (+{len(diffs)-10})" if len(diffs) > 10 else ""))
        prev = f
    check("step through: the cell pauses", pg.evaluate("!!document.querySelector('.jp-Cell.jpm-mod-paused')"))
    check("step through: after the tap, nothing moves (the stop, values, variables)", not moves, moves[:4])
    check("JupyterLab's debugger sidebar never opens on the phone", not sidebar)
    check("no page errors", not errors(pg), errors(pg)[:3])
    # leave nothing paused for the suites after this one
    pg.evaluate("window.jupyterapp.serviceManager.sessions.shutdownAll()")
    pg.wait_for_timeout(1500)
write_setting("@jupyterlab/notebook-extension:tracker", {})
print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
