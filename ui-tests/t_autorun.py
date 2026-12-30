"""Autorun (offered by a setting): cells run in order as you scroll past them,
with a little resistance; stop at the first error."""
from harness import *
res = []
def check(name, ok, detail=""):
    res.append(ok); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))
NB = "[...document.querySelectorAll('.jp-NotebookPanel')].find(p=>document.getElementById(p.getAttribute('aria-labelledby')||'')?.textContent===document.querySelector('.jpm-title-label').textContent)"
COUNTS = f"(() => {{ const p={NB}; return [...p.querySelectorAll('.jp-CodeCell .jp-InputPrompt')].map(e => {{ const m=e.textContent.match(/\\[(\\d+|\\*| )?\\]/); return m ? (m[1]||'').trim() : '?'; }}); }})()"
def scroll(pg, y):
    pg.evaluate(f"(() => {{ const p={NB}; p.querySelector('.jp-WindowedPanel-outer').scrollTop = {y}; }})()")
def kernel_log(pg):
    # read the Python-side `log` list via a temporary cell would change state; read outputs instead
    return pg.evaluate(f"(() => {{ const p={NB}; return [...p.querySelectorAll('.jp-CodeCell .jp-OutputArea')].map(o=>o.textContent.trim().slice(0,40)); }})()")
CHARGE = f"(() => {{ const p={NB}; const c = p.querySelector('.jp-Cell.jpm-mod-autorun-next'); return c ? [[...p.querySelectorAll('.jp-Cell')].indexOf(c), parseFloat(c.style.getPropertyValue('--jpm-charge') || '0')] : null; }})()"
OUTER = f"{NB}.querySelector('.jp-WindowedPanel-outer')"


def scroll_by(pg, dy, step=12, wait=40):
    for _ in range(max(1, int(abs(dy) // step))):
        pg.evaluate(f"{OUTER}.scrollTop += {step if dy > 0 else -step}")
        pg.wait_for_timeout(wait)


write_setting("jupyterlab-mobile:plugin", {"autorun": True})
with phone() as pg:
    open_doc(pg, "autorun.ipynb")
    try:
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='autorun.ipynb'", timeout=30000)
    except Exception:
        shot(pg, "autorun_fail"); print("HEADER:", pg.evaluate("document.querySelector('.jpm-title-label')?.textContent"), pg.evaluate("document.querySelector('.jp-Dialog')?.textContent"), pg.evaluate("location.pathname")); raise
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000); pg.wait_for_timeout(1000)
    print("start counts:", pg.evaluate(COUNTS))
    pg.locator('#jpm-cellbar button', has_text="Autorun").click(); pg.wait_for_timeout(500)
    check("Autorun toggle shows as on", pg.evaluate("document.querySelector('#jpm-cellbar .jpm-toggle').getAttribute('aria-pressed')") == "true")
    check("header shows Autorun badge", pg.evaluate("(b => b.style.display === '' && b.textContent === 'Autorun')(document.querySelector('.jpm-badge-pill'))"))
    pg.wait_for_timeout(2500)
    c0 = pg.evaluate(COUNTS); print("after enabling at top:", c0)
    check("cells fully on screen ran", c0[0] not in ("", "?", "*"), c0)
    check("cells further down did not run yet", all(x == "" for x in c0[4:]), c0)
    # The rule: a cell runs once all of it is on screen (above the bars), and
    # the next one waiting is marked with a ring on its Run button.
    rule = pg.evaluate("""(() => { const nb = window.jupyterapp.shell.currentWidget.content;
      const bars = document.querySelector('#jpm-cellbar').getBoundingClientRect().top;
      return nb.widgets.filter(c => c.model.type === 'code').map(c => { const r = c.node.getBoundingClientRect();
        return [c.model.executionCount ?? null, c.node.isConnected && r.bottom <= bars + 1, c.hasClass('jpm-mod-autorun-next')]; }); })()""")
    ran_ok = all(whole for count, whole, _ in rule if count is not None)
    first_waiting = next((r for r in rule if r[0] is None), None)
    check("every cell that ran was on screen in full", ran_ok, rule[:6])
    check("the first cell waiting isn't fully on screen yet, and has the ring",
          first_waiting is not None and not first_waiting[1] and first_waiting[2], rule[:6])
    check("only one cell has the ring", sum(1 for r in rule if r[2]) == 1, rule[:6])
    # Resistance: bring the next cell fully on screen; it doesn't run yet.
    target = pg.evaluate(f"""(() => {{ const p={NB}; const c = p.querySelector('.jp-Cell.jpm-mod-autorun-next');
      const bars = document.querySelector('#jpm-cellbar').getBoundingClientRect().top;
      return Math.ceil(c.getBoundingClientRect().bottom - bars) + 2; }})()""")
    scroll_by(pg, target); pg.wait_for_timeout(1200)
    ca = pg.evaluate(COUNTS); ch = pg.evaluate(CHARGE)
    check("resistance: a cell fully on screen waits", ca == c0, [ca, ch])
    scroll_by(pg, 40); pg.wait_for_timeout(150)
    ch = pg.evaluate(CHARGE)
    check("resistance: scrolling on fills its ring part way, without running it",
          ch and 0.2 <= ch[1] <= 0.7 and pg.evaluate(COUNTS) == c0, [ch, pg.evaluate(COUNTS)])
    shot(pg, "autorun_charging")
    pg.wait_for_timeout(1200)
    ch2 = pg.evaluate(CHARGE)
    check("resistance: let go and the ring empties again", ch2 and ch2[1] == 0 and ch2[0] == ch[0], ch2)
    scroll_by(pg, 110); pg.wait_for_timeout(2500)
    cb = pg.evaluate(COUNTS)
    check("resistance: scrolling on far enough runs it (and only it)",
          sum(1 for x in cb if x) == sum(1 for x in c0 if x) + 1, [c0, cb])
    c0 = cb
    shot(pg, "autorun_1")
    # scroll on further
    scroll_by(pg, 700, step=25, wait=30); pg.wait_for_timeout(4000)
    c1 = pg.evaluate(COUNTS); print("after scrolling 700px:", c1)
    ran1 = [i for i, x in enumerate(c1) if x not in ("", "*", "?")]
    check("scrolling runs more cells", len(ran1) > len([x for x in c0 if x not in ("", "*", "?")]), ran1)
    shot(pg, "autorun_2")
    # fling to the bottom (a long way past every cell), then keep pushing
    scroll(pg, 100000); pg.wait_for_timeout(300)
    for _ in range(12):
        scroll(pg, 100000); pg.evaluate(f"{OUTER}.dispatchEvent(new WheelEvent('wheel', {{deltaY: 200, bubbles: true}}))"); pg.wait_for_timeout(250)
    pg.wait_for_timeout(9000)
    c2 = pg.evaluate(COUNTS); print("after flinging to bottom:", c2)
    nums = [int(x) for x in c2[:9] if x.isdigit()]
    check("all cells up to the error ran", len(nums) == 9, c2)
    check("they ran in notebook order", nums == sorted(nums) and len(set(nums)) == len(nums), nums)
    check("cell after the error did not run", c2[9] == "", c2[9])
    check("Autorun switched itself off", pg.evaluate("document.querySelector('#jpm-cellbar .jpm-toggle').getAttribute('aria-pressed')") == "false")
    check("error toast shown", any("Autorun stopped" in t for t in toasts(pg)), toasts(pg))
    outs = kernel_log(pg)
    check("state flowed in order (cell 8 saw 1..8)", any("[1, 2, 3, 4, 5, 6, 7, 8]" in o for o in outs), [o for o in outs if 'cell 8' in o])
    shot(pg, "autorun_3")
    # scroll back up: nothing re-runs
    before = pg.evaluate(COUNTS); scroll(pg, 0); pg.wait_for_timeout(1500)
    check("scrolling up re-runs nothing", pg.evaluate(COUNTS) == before)
    # re-enable at the top: already-run cells are not repeated
    pg.locator('#jpm-cellbar button', has_text="Autorun").click(); pg.wait_for_timeout(2500)
    check("re-enabling doesn't repeat cells already run", pg.evaluate(COUNTS) == before, pg.evaluate(COUNTS))
    pg.locator('#jpm-cellbar button', has_text="Autorun").click(); pg.wait_for_timeout(300)
    # restart kernel resets: Autorun runs from the top again
    pg.locator('.jpm-kernel').click(); pg.wait_for_timeout(400)
    pg.locator('.jpm-sheet-item', has_text="Restart").first.click(); pg.wait_for_timeout(800)
    if pg.locator('.jp-Dialog .jp-mod-accept').count(): pg.locator('.jp-Dialog .jp-mod-accept').click()
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000); pg.wait_for_timeout(1000)
    pg.locator('#jpm-cellbar button', has_text="Autorun").click(); pg.wait_for_timeout(3000)
    c3 = pg.evaluate(COUNTS); print("after restart + autorun at top:", c3)
    check("after a restart Autorun runs from the top again", c3[0].isdigit() and int(c3[0]) == 1, c3[0])
    # editing pauses autorun
    pg.locator('#jpm-cellbar button', has_text="Add cell").count()
    check("no page errors", not errors(pg), errors(pg)[:2])
write_setting("jupyterlab-mobile:plugin", {})
print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
