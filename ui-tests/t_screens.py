"""Design review of the phone screens beyond cell selection: the header
while a cell runs and when Autorun turns on, the bars while editing, the
debugger's drawer, the sheets, the file browser and the tab list.

Checks that what stays on screen doesn't move or resize when state changes
(kernel busy/idle, a badge appearing, a sheet opening), and saves a
screenshot of each screen for review.
"""
import sys

from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


HEADER = """(() => { const out = {};
  for (const sel of ['.jpm-title', '.jpm-title-label', '.jpm-kernel', '.jpm-kernel-name', '.jpm-badge-pill']) {
    const el = document.querySelector('#jpm-header ' + sel);
    if (!el || el.hidden || getComputedStyle(el).display === 'none') continue;
    const r = el.getBoundingClientRect(); if (!r.width) continue;
    out[sel] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }
  for (const b of document.querySelectorAll('#jpm-header button')) {
    const n = (b.getAttribute('aria-label') || b.title || '').slice(0, 20); const r = b.getBoundingClientRect();
    if (n && r.width && !b.closest('.jpm-title, .jpm-kernel')) out['btn:' + n] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }
  return out; })()"""

BARS = """(() => { const out = {};
  for (const b of document.querySelectorAll('#jpm-cellbar button, #jpm-nav button')) {
    const n = (b.dataset.action || b.dataset.target || b.getAttribute('aria-label') || '').slice(0, 20); const r = b.getBoundingClientRect();
    if (n && r.width) out[n] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }
  return out; })()"""


def moved(a, b, tol=1):
    return {k: (a[k], b[k]) for k in a if k in b and any(abs(x - y) > tol for x, y in zip(a[k], b[k]))}


def open_nb(pg, path, ws):
    pg.goto(f"{BASE}/lab/workspaces/{ws}")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(1500)
    pg.evaluate(f"void window.jupyterapp.commands.execute('filebrowser:open-path', {{path: {path!r}}})")
    pg.wait_for_function(f"window.jupyterapp.shell.currentWidget?.context?.path === {path!r}", timeout=30000)
    pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
    pg.wait_for_timeout(800)
    pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")


write_setting("jupyterlab-mobile:plugin", {"autorun": True})
with phone() as pg:
    open_nb(pg, "chain.ipynb", "screens")

    # ---- the header while a cell runs (kernel busy, then idle)
    idle = pg.evaluate(HEADER)
    pg.evaluate("""(() => { const nb = window.jupyterapp.shell.currentWidget.content; nb.activeCellIndex = 1;
      const cell = nb.activeCell; cell.model.sharedModel.setSource('import time\\ntime.sleep(2)'); })()""")
    # Sample the header and bars every 100 ms while the cell runs.
    pg.evaluate(f"""(() => {{ window.__samples = []; const t0 = Date.now();
      const tick = () => {{ window.__samples.push([document.querySelector('.jpm-kernel')?.dataset.status, {HEADER.strip()}, {BARS.strip()}]);
        if (Date.now() - t0 < 3500) setTimeout(tick, 100); }}; tick(); }})()""")
    pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-run").tap()
    pg.wait_for_timeout(1200)
    shot(pg, "screens_busy")
    pg.wait_for_timeout(2600)
    samples = pg.evaluate("window.__samples")
    statuses = sorted({s[0] for s in samples if s[0]})
    hm = [moved(idle, s[1]) for s in samples]; hm = [m for m in hm if m]
    check("header: nothing moves while the cell runs", not hm, [statuses, hm[:2]])
    bm = [moved(samples[0][2], s[2]) for s in samples]; bm = [m for m in bm if m]
    check("bars: nothing moves while the cell runs", not bm, bm[:2])
    print("   statuses seen:", statuses)

    # ---- Autorun on: nothing in the header moves (the bar shows it's on)
    before = pg.evaluate(HEADER)
    pg.locator('#jpm-cellbar button[data-action="autorun"]').tap()
    pg.wait_for_timeout(800)
    on = pg.evaluate(HEADER)
    shot(pg, "screens_autorun_badge")
    # The title's button may narrow (a long name then shortens); its text and
    # the kernel pill stay where they are.
    m = {k: v for k, v in moved(before, on).items() if k not in ('.jpm-badge-pill', '.jpm-title')}
    check("header: nothing moves when Autorun turns on", not m, m)
    check("header: no second Autorun control there", pg.locator(".jpm-badge-pill:visible").count() == 0)
    pg.locator('#jpm-cellbar button[data-action="autorun"]').tap()
    pg.wait_for_timeout(600)

    # ---- editing: keyboard bar
    head_before = pg.evaluate(HEADER)
    set_edit(pg, True)
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").nth(0).locator(".cm-content").tap()
    pg.wait_for_timeout(800)
    shot(pg, "screens_editing")
    head_edit = pg.evaluate(HEADER)
    check("header: nothing moves when editing starts", not moved(head_before, head_edit), moved(head_before, head_edit))
    pg.locator('.jpm-key', has_text="Esc").dispatch_event("pointerdown")
    pg.wait_for_timeout(600)

    # ---- sheets
    pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-more").tap()
    pg.wait_for_timeout(600)
    shot(pg, "screens_cell_sheet")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    set_edit(pg, False)
    pg.locator('#jpm-nav [data-target="more"]').tap()
    pg.wait_for_timeout(600)
    shot(pg, "screens_more_sheet")
    # Nothing in More that is already one tap away: the notebook bar, the
    # header (title, kernel pill, save) or Tabs.
    more = pg.evaluate("[...document.querySelectorAll('.jpm-sheet-item')].map(e => (e.querySelector('.jpm-sheet-label')?.textContent || e.textContent).trim())")
    SAME = {"Run all": ["Run all cells"], "Restart & run": ["Restart kernel and run all", "Restart and run all"],
            "Stop": ["Interrupt kernel", "Interrupt"], "Autorun": ["Turn Autorun on", "Turn Autorun off"],
            "Save": ["Save"], "Kernel": ["Change kernel"], "Tabs": ["New notebook", "New terminal"],
            "Title": ["Rename", "Download"], "Debug": ["Debugger"]}
    dupes = [m for m in more for names in SAME.values() for n in names if m == n or m.startswith(n + "\n")]
    check("More repeats nothing that is one tap away elsewhere", not dupes, [dupes, more])
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    pg.locator('#jpm-header .jpm-title').tap()
    pg.wait_for_timeout(600)
    shot(pg, "screens_title_sheet")
    titles = pg.evaluate("[...document.querySelectorAll('.jpm-sheet-item')].map(e => e.textContent.trim())")
    check("title: a sheet for this document (switching is Tabs)", "Rename" in titles and not any("chain.ipynb" == t for t in titles), titles)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    pg.locator('#jpm-nav [data-target="tabs"]').tap()
    pg.wait_for_timeout(600)
    shot(pg, "screens_tabs")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    bars_before = pg.evaluate(BARS)
    pg.locator('#jpm-nav [data-target="files"]').tap()
    pg.wait_for_timeout(900)
    shot(pg, "screens_files")
    bars_files = pg.evaluate(BARS)
    nav = {k: v for k, v in moved(bars_before, bars_files).items() if k in ("files", "slot", "tabs", "more")}
    check("nav: its buttons stay put when Files opens", not nav, nav)
    pg.locator('#jpm-nav [data-target="files"]').tap()
    pg.wait_for_timeout(600)
    check("no page errors", not errors(pg), errors(pg)[:3])

write_setting("jupyterlab-mobile:plugin", {})

# ---- a cell running off screen: a chip at the edge says so; tap goes there
with phone() as pg:
    open_nb(pg, "autorun.ipynb", "screens-chip")
    # Run the last code cell (far below) without scrolling, as another
    # extension running a dependency would.
    pg.evaluate("""(() => { const p = window.jupyterapp.shell.currentWidget; const cells = p.content.widgets;
      const c = [...cells].reverse().find(c => c.model.type === 'code');
      c.model.sharedModel.setSource('import time; time.sleep(8); print("done")');
      window.__chipCell = cells.indexOf(c);
      void c.constructor.execute(c, p.sessionContext); })()""")
    try:
        pg.wait_for_selector(".jpm-runchip-down:not([hidden])", timeout=8000)
        chip = pg.evaluate("document.querySelector('.jpm-runchip-down').textContent")
    except Exception:
        chip = None
    shot(pg, "screens_running_chip")
    check("a cell running below the screen shows a chip at the bottom edge", chip and "Running 1 cell below" in chip, chip)
    geo = pg.evaluate("""(() => { const c = document.querySelector('.jpm-runchip-down').getBoundingClientRect();
      const bar = document.querySelector('#jpm-cellbar').getBoundingClientRect(); return [Math.round(c.bottom), Math.round(bar.top)]; })()""")
    check("…just above the bars", geo[0] <= geo[1] and geo[1] - geo[0] <= 16, geo)
    pg.locator(".jpm-runchip-down").tap()
    try:
        pg.wait_for_function("""(() => { const p = window.jupyterapp.shell.currentWidget; const c = p.content.widgets[window.__chipCell];
          const r = c.node.getBoundingClientRect(); const o = p.content.outerNode.getBoundingClientRect();
          return c.node.isConnected && r.top < o.bottom && r.bottom > o.top; })()""", timeout=5000)
        seen = True
    except Exception:
        seen = False
    pg.wait_for_timeout(400)
    check("tapping the chip scrolls to the running cell, and the chip goes", seen and pg.locator(".jpm-runchip:not([hidden])").count() == 0, seen)
    pg.wait_for_timeout(8000)
    check("no page errors (chip)", not errors(pg), errors(pg)[:3])

# ---- a field JupyterLab focused on its own (Settings search): a tap focuses
# it again, so iOS raises the keyboard (#12); typing still works
with phone() as pg:
    open_nb(pg, "demo.ipynb", "screens-settings")
    pg.evaluate("void window.jupyterapp.commands.execute('settingeditor:open')")
    try:
        pg.wait_for_selector("jp-search, .jp-FilterBox input, .jp-SettingsPanel", timeout=20000)
    except Exception:
        pass
    pg.wait_for_timeout(1500)
    host = pg.evaluate("""(() => { const h = [...document.querySelectorAll('jp-search')].find(e => e.offsetParent);
      const input = h ? (h.shadowRoot?.querySelector('input') || h.querySelector('input')) : document.querySelector('.jp-FilterBox input');
      if (!input) return null; input.focus(); input.dataset.jpmProbe = '1'; const r = (h || input).getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2]; })()""")
    if host:
        pg.evaluate("window.__blurs = 0; document.addEventListener('focusout', () => window.__blurs++, true)")
        pg.touchscreen.tap(host[0], host[1]); pg.wait_for_timeout(400)
        pg.keyboard.type("autorun"); pg.wait_for_timeout(600)
        val = pg.evaluate("""(() => { const h = [...document.querySelectorAll('jp-search')].find(e => e.offsetParent);
          const input = h ? (h.shadowRoot?.querySelector('input') || h.querySelector('input')) : document.querySelector('.jp-FilterBox input');
          return [input?.value, window.__blurs]; })()""")
        check("settings search: a tap on the already-focused field focuses it anew, and typing works", val[0] == "autorun" and val[1] >= 1, val)
        # A tap beside the inner input (the magnifier at the right end) focuses
        # the input from the tap itself (#12).
        edge = pg.evaluate("""(() => { const h = [...document.querySelectorAll('jp-search')].find(e => e.offsetParent);
          const input = h.shadowRoot.querySelector('input'); input.value = ''; input.dispatchEvent(new Event('input'));
          document.activeElement?.blur(); input.blur(); window.__inputFocus = 0; input.addEventListener('focus', () => window.__inputFocus++);
          const r = h.getBoundingClientRect(), ir = input.getBoundingClientRect();
          return [r.right - 8, r.y + r.height / 2, r.right - 8 > ir.right]; })()""")
        pg.touchscreen.tap(edge[0], edge[1]); pg.wait_for_timeout(400)
        on = pg.evaluate("""(() => { const h = [...document.querySelectorAll('jp-search')].find(e => e.offsetParent);
          return [h.shadowRoot.activeElement?.tagName, window.__inputFocus]; })()""")
        check("settings search: a tap beside the input (magnifier) focuses the input", edge[2] and on[0] == "INPUT" and on[1] >= 1, [edge, on])
        # The Android keyboard shrinks the viewport: the search keeps its
        # focus (nothing re-renders it away) and typing still works (#12).
        size = pg.viewport_size
        pg.set_viewport_size({"width": size["width"], "height": 480}); pg.wait_for_timeout(1200)
        kept = pg.evaluate("""(() => { const h = [...document.querySelectorAll('jp-search')].find(e => e.offsetParent);
          return h?.shadowRoot.activeElement?.tagName || null; })()""")
        pg.keyboard.type("auto"); pg.wait_for_timeout(500)
        typed = pg.evaluate("[...document.querySelectorAll('jp-search')].find(e => e.offsetParent)?.shadowRoot.querySelector('input').value")
        pg.set_viewport_size(size); pg.wait_for_timeout(800)
        check("settings search: keeps focus when the keyboard shrinks the screen, and typing works", kept == "INPUT" and typed == "auto", [kept, typed])
    else:
        check("settings search field found", False, host)
    shot(pg, "screens_settings_search")
    # One column at a time: the list full width, then a form with a way back.
    W = """(() => { const l = document.querySelector('.jp-PluginList'); const f = l.parentElement.querySelector(':scope > .lm-SplitPanel-child:not(.jp-PluginList)'); const vis = e => e.offsetParent ? Math.round(e.getBoundingClientRect().width) : 0;
      const b = document.querySelector('.jpm-settings-back'); return [vis(l), vis(f),
      !!b && getComputedStyle(b).display !== 'none', innerWidth]; })()"""
    pg.evaluate("(() => { const h = [...document.querySelectorAll('jp-search')].find(e => e.offsetParent); const i = h?.shadowRoot?.querySelector('input'); if (i) { i.value = ''; i.dispatchEvent(new Event('input', {bubbles: true})); } document.activeElement?.blur?.(); })()")
    pg.wait_for_timeout(500)
    w = pg.evaluate(W)
    check("settings: the list takes the whole width", w[0] >= w[3] - 2 and w[1] <= 1 and not w[2], w)
    pg.locator(".jp-PluginList-entry:visible").first.tap(); pg.wait_for_timeout(800)
    w = pg.evaluate(W)
    check("settings: choosing one shows its form full width, with a way back", w[1] >= w[3] - 2 and w[0] <= 1 and w[2], w)
    shot(pg, "screens_settings_form")
    pg.locator(".jpm-settings-back").tap(); pg.wait_for_timeout(600)
    w = pg.evaluate(W)
    check("settings: ‹ All settings goes back to the list", w[0] >= w[3] - 2 and not w[2], w)
    check("no page errors (settings)", not errors(pg), errors(pg)[:3])

# ---- the debugger: drawer, step bar
with phone() as pg:
    open_nb(pg, "debug.ipynb", "screens-debug")
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").first.locator(".jpm-cellbtn-run").tap()
    pg.wait_for_timeout(1500)
    bars_off = pg.evaluate(BARS)
    head_off = pg.evaluate(HEADER)
    # Step through the second cell: paused on its first line
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").nth(1).locator(".jpm-cellbtn-step").tap()
    pg.wait_for_selector(".jpm-dbg-current", timeout=20000)
    pg.wait_for_timeout(1500)
    shot(pg, "screens_debug_on")
    head_on = pg.evaluate(HEADER)
    check("header: nothing moves when stepping starts", not moved(head_off, head_on), moved(head_off, head_on))
    bars_on = pg.evaluate(BARS)
    m = {k: v for k, v in moved(bars_off, bars_on).items()}
    check("bars: the action bar doesn't change while paused", not m, m)
    pg.locator(".jpm-dbg-steps [data-action=dbg-continue]").first.tap()
    pg.wait_for_timeout(2500)
    check("no page errors (debugger)", not errors(pg), errors(pg)[:3])

# ---- room for other extensions' marks on cells (jupyterlab-reactive's stale bar and "+2", say):
# a note under the prompt shows beside "[3]:", a cell's own shadow stays while reading, and with no
# prompt column, aligning to it means aligning to the code
with phone() as pg:
    open_nb(pg, "demo.ipynb", "screens-others")
    pg.add_style_tag(content=".jp-InputPrompt[data-other]::after { content: attr(data-other); display: block; } .jp-Cell.other-mark { box-shadow: inset 4px 0 0 red; }")
    got = pg.evaluate("""(() => { const p = window.jupyterapp.shell.currentWidget; const c = p.content.widgets.find(w => w.model.type === 'code');
      const prompt = c.node.querySelector('.jp-InputPrompt'); prompt.setAttribute('data-other', 'stale +2'); c.addClass('other-mark');
      const after = getComputedStyle(prompt, '::after');
      return [after.display, after.content, Math.round(prompt.getBoundingClientRect().height), getComputedStyle(c.node).boxShadow,
        getComputedStyle(p.content.node).getPropertyValue('--jp-cell-prompt-width').trim(), p.hasClass('jpm-mod-reading')]; })()""")
    check("others: a note under the prompt shows beside it, in the same row", got[0] == "inline" and "stale +2" in got[1] and got[2] == 40, got)
    check("others: a cell's own shadow stays while reading", got[5] and "inset" in got[3], got)
    check("others: no prompt column (aligning to it lines up with the code)", got[4] == "0px", got)

# #12: right after a tap focuses the Settings search, JupyterLab re-focuses
# the document's content node (as it did 45 ms after the tap on a phone):
# the focus goes back to the search; a later panel focus is left alone.
with phone() as pg:
    pg.goto(f"{BASE}/lab/workspaces/steal")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(2000)
    pg.evaluate("void window.jupyterapp.commands.execute('settingeditor:open')")
    pg.wait_for_selector("jp-search[placeholder*=\"settings\" i] >> visible=true", timeout=20000)
    pg.wait_for_timeout(1500)
    find = "[...document.querySelectorAll('jp-search')].find(e => e.offsetParent && /settings/i.test(e.getAttribute('placeholder')))"
    b = pg.evaluate(f"(r => [r.x + r.width/2, r.y + r.height/2])({find}.shadowRoot.querySelector('input').getBoundingClientRect())")
    cdp = pg.context.new_cdp_session(pg)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": b[0], "y": b[1]}]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    pg.wait_for_timeout(45)
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.node.focus()")
    pg.wait_for_timeout(80)  # and again, as on the phone (81 ms later)
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.node.focus()")
    pg.wait_for_timeout(300)
    back = pg.evaluate(f"{find}.shadowRoot.activeElement?.tagName || document.activeElement.className")
    check("settings search: focus taken by its panel right after the tap comes back (#12)", back == "INPUT", back)
    pg.wait_for_timeout(800)
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.node.focus()")
    pg.wait_for_timeout(300)
    later = pg.evaluate(f"{find}.shadowRoot.activeElement?.tagName || 'panel'")
    check("...but a panel focus a second later is left alone", later == "panel", later)

# Diagnostic (#12): with "Report lost focus" on, a field losing focus right
# after getting it (no tap between) shows who took it.
with phone() as pg:
    pg.goto(f"{BASE}/lab")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(2000)
    pg.evaluate("void window.jupyterapp.commands.execute('settingeditor:open', {query: 'Report lost focus'})")
    try:
        entry = pg.locator(".jp-PluginList-entry:has-text('Mobile') >> visible=true").first
        entry.wait_for(timeout=20000)
        entry.tap()
        pg.locator("label:has-text('Report lost focus') >> visible=true").first.wait_for(timeout=20000)
        pg.locator("label:has-text('Report lost focus') >> visible=true").first.tap()
        pg.wait_for_timeout(800)
        pg.evaluate("""(() => { const i = document.createElement('input'); i.id = 'zz-field'; document.body.appendChild(i);
          const b = document.createElement('button'); b.id = 'zz-thief'; document.body.appendChild(b);
          i.focus(); setTimeout(function stealFocus() { b.focus(); }, 100); })()""")
        pg.wait_for_timeout(800)
        toast = pg.evaluate("[...document.querySelectorAll('.Toastify__toast')].map(t => t.textContent).join(' | ')")
        check("report lost focus: names the field, who took it and the script", "Lost focus" in toast and "input" in toast and "button" in toast and "stealFocus" in toast, toast[:300])
    except Exception as ex:
        check("report lost focus: the setting can be switched on", False, str(ex)[:200])
# switch the diagnostic off again (settings carry over to the next suites)
set_mobile()

print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
