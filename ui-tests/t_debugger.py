"""The mobile debugger, end to end, with touch events in a phone viewport:
breakpoint by tapping a line number, run, stop, step over / in / out, the
current line, values at stops (fallback), variables in the drawer,
continue. With ipykernel and xeus-python; inlineValues with the test kernel
(during a session, and without one); and at desktop size: nothing of ours,
and widening the window ends our session but keeps the breakpoints.

Needs run_all.sh (exposed app, test kernels on JUPYTER_PATH).
"""
import sys

from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


def open_nb(pg, path, ws):
    pg.add_init_script(DEBUG_LOG)
    pg.goto(f"{BASE}/lab/workspaces/{ws}")
    pg.wait_for_selector("body.jp-mod-mobile, #jp-main-dock-panel", state="attached", timeout=40000)
    pg.wait_for_timeout(1200)
    pg.evaluate(f"void window.jupyterapp.commands.execute('filebrowser:open-path', {{path: {path!r}}})")
    pg.wait_for_function(
        f"window.jupyterapp.shell.currentWidget?.context?.path === {path!r}", timeout=30000)
    try:
        pg.wait_for_function(
            "window.jupyterapp.shell.currentWidget.sessionContext.session?.kernel?.status === 'idle'", timeout=90000)
    except Exception:
        shot(pg, f"debugger_open_failed_{ws}")
        print("   kernel:", pg.evaluate("[window.jupyterapp.shell.currentWidget?.title.label, window.jupyterapp.shell.currentWidget?.sessionContext?.session?.kernel?.status, document.querySelector('.jp-Dialog')?.innerText]"))
        raise
    pg.wait_for_timeout(1000)
    # Dismiss JupyterLab's notifications (a tour's prompts); removing their
    # container would stop later ones from showing.
    pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")


def cell_node(i):
    return f"window.jupyterapp.shell.currentWidget.content.widgets[{i}].node"


def count(pg, i):
    return pg.evaluate(f"window.jupyterapp.shell.currentWidget.content.widgets[{i}].model.executionCount")


def tap_action(pg, action):
    pg.locator(f'#jpm-cellbar button[data-action="{action}"]').tap()


def has_action(pg, action):
    return pg.locator(f'#jpm-cellbar button[data-action="{action}"]').count() > 0


STEPS = '.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell.jpm-mod-paused .jpm-dbg-steps'


def has_step(pg, action):
    """A step control: on the paused cell, or in the bar when there is no cell."""
    return pg.locator(f'{STEPS} [data-action="{action}"]').count() > 0 or has_action(pg, action)


def tap_step(pg, action):
    loc = pg.locator(f'{STEPS} [data-action="{action}"]')
    if loc.count():
        loc.first.tap()
    else:
        tap_action(pg, action)


def tap_line_number(pg, i, n):
    pt = pg.evaluate(f"""(() => {{
        const els = [...{cell_node(i)}.querySelectorAll('.jpm-dbg-gutter .cm-gutterElement')]
          .filter(e => e.textContent.trim() === '{n}' && e.style.visibility !== 'hidden' && e.getBoundingClientRect().height > 0);
        if (!els.length) return null;
        const r = els[0].getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
    }})()""")
    if pt:
        pg.touchscreen.tap(pt[0], pt[1])
    return pt


def stuck(pg, i=1):
    """Print what is stuck after a missed stop or finish (for CI logs)."""
    try:
        print("   state:", pg.evaluate(f"""(() => {{ const p = window.jupyterapp.shell.currentWidget; const k = p.sessionContext.session.kernel;
          const m = p.content.widgets[{i}].model;
          return [m.executionState, m.executionCount, k.status, p.content.activeCellIndex, p.node.className.includes('jpm-mod-can-step'),
            [...document.querySelectorAll('#jpm-cellbar button')].map(b => b.dataset.action)]; }})()"""), current(pg))
        print("   debugInfo:", pg.evaluate("""Promise.race([window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestDebug({type:'request',seq:99,command:'debugInfo',arguments:{}}).done
          .then(r => JSON.stringify([r.content.body.isStarted, r.content.body.stoppedThreads, r.content.body.breakpoints])), new Promise(r => setTimeout(() => r('no reply in 5 s'), 5000))])"""))
        print("   errors:", [l[:300] for l in pg.logs if 'PAGEERROR' in l or 'console.error' in l.lower()][-5:])
    except Exception as e:
        print("   (diagnostics failed:", str(e)[:200], ")")


def tap_next(pg):
    """Next: the paused cell's own ▶ (Step mode)."""
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell.jpm-mod-paused .jpm-cellbtn-run").first.tap()


def next_button(pg):
    """The paused cell's ▶ as Next: [shown as Next, label, cell index] or None."""
    return pg.evaluate("""(() => { const p = window.jupyterapp.shell.currentWidget; const c = p.node.querySelector('.jp-Cell.jpm-mod-paused');
      const b = c?.querySelector('.jpm-cellbtn-run'); if (!b) return null;
      const i = b.querySelector('.jpm-i-next'); return [!!i && getComputedStyle(i).display !== 'none' && getComputedStyle(b).display !== 'none', b.getAttribute('aria-label'), p.content.widgets.findIndex(w => w.node === c)]; })()""")


def step_button(pg, i):
    """Cell i's Step through button: [shown, label] or None."""
    return pg.evaluate(f"""(() => {{ const b = {cell_node(i)}.querySelector('.jpm-cellbtn-step'); if (!b) return null;
      return [getComputedStyle(b).display !== 'none', b.getAttribute('aria-label')]; }})()""")


def step_cell(pg, i):
    """Step through cell i (the button beside its ▶)."""
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").nth(i).locator(".jpm-cellbtn-step").tap()


def run_cell(pg, i):
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").nth(i).locator(".jpm-cellbtn-run").tap()


def run_through(pg, i):
    """Step through cell i (stops on its first line), then continue until it ends."""
    step_cell(pg, i)
    for _ in range(5):
        try:
            pg.wait_for_selector(f'{STEPS} [data-action="dbg-continue"], #jpm-cellbar button[data-action="dbg-continue"]', timeout=8000)
        except Exception:
            return
        tap_step(pg, "dbg-continue")
        pg.wait_for_timeout(800)


def current(pg):
    return pg.evaluate("""(() => {
        const el = document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current');
        if (!el) return null;
        const cells = [...window.jupyterapp.shell.currentWidget.content.widgets];
        const i = cells.findIndex(c => c.node.contains(el));
        return [i, el.textContent.trim()];
    })()""")


def wait_current(pg, text, timeout=20000):
    try:
        pg.wait_for_function(
            f"document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim().startsWith({text!r})",
            timeout=timeout)
        return True
    except Exception:
        diagnose(pg, f"no stop at {text!r}")
        return False


# Every debug request the page sends, from the start (for a missed stop on CI)
DEBUG_LOG = """(() => { if (window.__dbgLog) return; window.__dbgLog = []; const t0 = performance.now();
  const wrap = k => { if (!k || k.__logged) return; k.__logged = true; const orig = k.requestDebug.bind(k);
    k.requestDebug = (c, ...rest) => { const who = (new Error().stack.split('\\n')[2] || '').trim().split(' ')[1] || '?';
      window.__dbgLog.push([Math.round(performance.now() - t0), c.command, JSON.stringify(c.arguments?.breakpoints ?? ''), (c.arguments?.source?.path || '').slice(-14), who]);
      const f = orig(c, ...rest); f.done?.then?.(r => { if (r?.content && r.content.success === false) window.__dbgLog.push([Math.round(performance.now() - t0), 'FAILED ' + c.command, r.content.message || '']); }, () => {}); return f; }; };
  setInterval(() => wrap(window.jupyterapp?.shell.currentWidget?.sessionContext?.session?.kernel), 100); })()"""


def diagnose(pg, what):
    """What the kernel's debugger and the page say, when a stop didn't come."""
    try:
        info = pg.evaluate("""window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestDebug({type: 'request', seq: 1, command: 'debugInfo', arguments: {}}).done
            .then(r => { const b = r.content.body; return [b.isStarted, b.breakpoints.map(x => [x.source.slice(-14), x.breakpoints.map(p => p.line)]), b.stoppedThreads]; })""")
    except Exception as ex:
        info = f"debugInfo failed: {ex}"[:200]
    print(f"   DIAG {what}: debugInfo {info}")
    states = pg.evaluate("[...window.jupyterapp.shell.currentWidget.content.widgets].map(c => c.model.executionState + ':' + c.model.executionCount)")
    print(f"   DIAG states: {states}")
    for row in (pg.evaluate("window.__dbgLog || []") or [])[-25:]:
        print(f"   DIAG req {row}")
    for line in [l for l in pg.logs if "rror" in l or "warn" in l.lower()][-8:]:
        print(f"   DIAG log {line[:240]}")


def values(pg, i):
    return pg.evaluate(f"[...{cell_node(i)}.querySelectorAll('.jpm-dbg-value')].map(e => e.textContent)")


def settle(pg):
    """Wait until no side panel covers the notebook for a moment (JupyterLab's
    own debugger may open its sidebar when the kernel's debugger starts; the
    extension closes it)."""
    for _ in range(20):
        pg.wait_for_timeout(250)
        if not pg.evaluate("document.body.classList.contains('jpm-mod-panel-open')"):
            pg.wait_for_timeout(300)
            if not pg.evaluate("document.body.classList.contains('jpm-mod-panel-open')"):
                return


def debugger_scenario(pg, label, shots, full=True):
    """Step through a cell: paused on its first line, a breakpoint set there, Continue to it, Next / Into /
    Out, variables, Continue to the end; the kernel's debugger is let go once nothing needs it.
    full=False: step, the first-line stop, Continue (xeus-python 0.19.0 deadlocks on concurrent
    `variables` requests after a step; JupyterLab's own debugger sends some on every stop. Fixed in
    xeus-python 0.19.2)."""
    run_cell(pg, 0)
    pg.wait_for_function("(m => m.executionCount && m.executionState === 'idle')(window.jupyterapp.shell.currentWidget.content.widgets[0].model)", timeout=20000)
    pg.wait_for_timeout(500)
    sb = step_button(pg, 1)
    check(f"{label}: Step through beside ▶ for a kernel that can debug; no Step mode in the bar",
          sb and sb[0] and sb[1] == "Step through this cell" and not has_action(pg, "debug"), sb)
    run_label = pg.evaluate(f"{cell_node(1)}.querySelector('.jpm-cellbtn-run').getAttribute('aria-label')")
    check(f"{label}: ▶ stays Run", run_label == "Run this cell", run_label)
    check(f"{label}: no debugger attached before the first step (no line numbers)",
          pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter").count() == 0)
    step_cell(pg, 1)
    first = wait_current(pg, "a = 1")
    check(f"{label}: Step through stops on the cell's first line", first and current(pg)[0] == 1, current(pg))
    if not first:
        stuck(pg)
    check(f"{label}: line numbers while stepping", pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter").count() > 0)
    bps_now = pg.evaluate(f"{cell_node(1)}.querySelectorAll('.jpm-dbg-bp').length")
    check(f"{label}: …without adding a breakpoint of yours", bps_now == 0, bps_now)
    if not full:
        tap_step(pg, "dbg-continue")
        try:
            # finished: idle (the count appears when the cell starts, while still paused)
            pg.wait_for_function("(m => m.executionCount && m.executionState === 'idle')(window.jupyterapp.shell.currentWidget.content.widgets[1].model)", timeout=20000)
            done = True
        except Exception:
            done = False
        try:
            pg.wait_for_function("!document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')", timeout=3000)
        except Exception:
            pass
        check(f"{label}: continue finishes the cell", done and current(pg) is None, current(pg))
        if not (done and current(pg) is None):
            stuck(pg)
        pg.wait_for_timeout(2500)
        check(f"{label}: afterwards the debugger is let go (no line numbers)",
              pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter").count() == 0)
        check(f"{label}: no page errors", not errors(pg), errors(pg)[:3])
        return
    pt = tap_line_number(pg, 1, 2)
    pg.wait_for_timeout(500)
    bps = pg.evaluate(f"{cell_node(1)}.querySelectorAll('.jpm-dbg-bp').length")
    check(f"{label}: tapping line number 2 while paused sets a breakpoint", pt and bps == 1, [pt, bps])
    if shots:
        shot(pg, f"debugger_{label}_breakpoint")
    tap_step(pg, "dbg-continue")
    stopped = wait_current(pg, "b = a + 41")
    check(f"{label}: Continue stops at the breakpoint, current line highlighted", stopped, current(pg))
    bar = pg.evaluate("[...document.querySelectorAll('#jpm-cellbar button')].map(b => b.dataset.action)")
    on_cell = pg.evaluate(f"[...document.querySelectorAll('{STEPS} button')].map(b => b.dataset.action)")
    check(f"{label}: the step controls are on the paused cell; the notebook bar stays",
          on_cell == ["dbg-continue", "dbg-out", "dbg-in"] and not any(b.startswith("dbg-") or b == "debug" for b in bar), [on_cell, bar])
    nb_ = next_button(pg)
    check(f"{label}: the paused cell's ▶ is Next (no Next in the bar)", bool(nb_) and nb_[0] and nb_[1] == "Next line", nb_)
    pg.wait_for_timeout(1200)
    v = values(pg, 1)
    check(f"{label}: value at the stop beside line 1 (the value alone)", "1" in v, v)
    if shots:
        shot(pg, f"debugger_{label}_stopped")

    tap_next(pg)
    check(f"{label}: step over moves to line 3", wait_current(pg, "c = double(b)"), current(pg))
    pg.wait_for_timeout(1000)
    v = values(pg, 1)
    check(f"{label}: values follow the stop (b = 42)", "42" in v, v)

    panel_at = lambda: pg.evaluate("""(() => { const p = document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-locals');
        if (!p) return null; const cells = [...window.jupyterapp.shell.currentWidget.content.widgets];
        const o = cells[1].node.querySelector('.jp-Cell-outputWrapper');
        return [cells.findIndex(c => c.node.contains(p)), Math.round(p.getBoundingClientRect().height), o ? Math.round(o.getBoundingClientRect().top) : null]; })()""")
    before_in = panel_at()
    tap_step(pg, "dbg-in")
    into = wait_current(pg, "y = x * 2")
    check(f"{label}: step in goes into double() in the first cell", into and current(pg)[0] == 0, current(pg))
    pg.wait_for_timeout(1200)
    caller = pg.evaluate(f"{cell_node(1)}.querySelector('.jpm-dbg-caller')?.textContent.trim() || ''")
    check(f"{label}: inside double(), the calling line stays marked, dimmed (#20)", caller.startswith("c = double(b)"), caller)
    v = values(pg, 1)
    check(f"{label}: inside double(), the calling cell keeps its values so far (#20)", any("42" in x for x in v), v)
    after_in = panel_at()
    check(f"{label}: the variables panel stays in the calling cell; below it, nothing moves while its height holds (#20)",
          before_in and after_in and after_in[0] == 1 == before_in[0] and (after_in[1] != before_in[1] or after_in[2] == before_in[2]), [before_in, after_in])
    if shots:
        shot(pg, f"debugger_{label}_step_in")

    tap_step(pg, "dbg-out")
    pg.wait_for_timeout(1500)
    c = current(pg)
    check(f"{label}: step out returns to the second cell", c and c[0] == 1, c)
    left = pg.evaluate("document.querySelectorAll('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-caller').length")
    check(f"{label}: back in the cell, no caller mark is left", left == 0, left)

    # All variables: in the panel below the paused cell
    allv = pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-locals-all")
    check(f"{label}: All variables is in the panel below the cell", allv.count() == 1)
    allv.first.tap() if allv.count() else tap_action(pg, "dbg-vars")
    try:
        pg.wait_for_selector(".jpm-dbg-drawer:not([hidden]) .jpm-dbg-row", timeout=15000)
    except Exception:
        pass
    rows = pg.evaluate("[...document.querySelectorAll('.jpm-dbg-drawer:not([hidden]) .jpm-dbg-row')].map(r => [r.querySelector('.jpm-dbg-name').textContent, r.querySelector('.jpm-dbg-val').textContent])")
    names = {n: v for n, v in rows}
    check(f"{label}: Variables lists a = 1 and b = 42", names.get("a") == "1" and names.get("b") == "42", rows[:8])
    geo = pg.evaluate("""(() => { const d = document.querySelector('.jpm-dbg-drawer').getBoundingClientRect();
        const bar = document.querySelector('#jpm-cellbar').getBoundingClientRect();
        const cur = document.querySelector('.jpm-dbg-current')?.getBoundingClientRect();
        return {drawerBottom: d.bottom, barTop: bar.top, drawerTop: d.top, current: cur ? [cur.top, cur.bottom] : null}; })()""")
    check(f"{label}: drawer sits above the step bar", abs(geo["drawerBottom"] - geo["barTop"]) < 2, geo)
    check(f"{label}: current line stays visible above the drawer",
          geo["current"] and geo["current"][1] <= geo["drawerTop"] + 1 and geo["current"][0] >= 0, geo)
    if shots:
        shot(pg, f"debugger_{label}_variables")
    pt = pg.evaluate("""(() => { const r = [...document.querySelectorAll('.jpm-dbg-drawer:not([hidden]) .jpm-dbg-row')]
        .find(r => r.querySelector('.jpm-dbg-name').textContent === 'b').getBoundingClientRect(); return [r.x + 40, r.y + r.height / 2]; })()""")
    pg.touchscreen.tap(pt[0], pt[1])
    pg.wait_for_timeout(500)
    check(f"{label}: tapping a variable shows it in full", pg.evaluate(
        "document.querySelector('.jpm-dbg-drawer .jpm-dbg-tab.jpm-mod-active')?.dataset.tab") == "value")
    pg.locator(".jpm-dbg-close").tap()

    tap_step(pg, "dbg-continue")
    try:
        # finished: idle (the count appears when the cell starts, while still paused)
        pg.wait_for_function("(m => m.executionCount && m.executionState === 'idle')(window.jupyterapp.shell.currentWidget.content.widgets[1].model)", timeout=20000)
        done = True
    except Exception:
        done = False
    try:
        pg.wait_for_function("!document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')", timeout=3000)
    except Exception:
        pass
    check(f"{label}: continue finishes the cell", done and current(pg) is None, current(pg))
    if not (done and current(pg) is None):
        stuck(pg)
    pg.wait_for_timeout(2500)
    check(f"{label}: a breakpoint keeps the debugger attached (line numbers stay)",
          pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter").count() > 0)
    tap_line_number(pg, 1, 2)
    pg.wait_for_timeout(3000)
    check(f"{label}: removing the last breakpoint lets the debugger go (no line numbers)",
          pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter").count() == 0)
    check(f"{label}: no page errors", not errors(pg), errors(pg)[:3])


# ---- ipykernel, phone
with phone() as pg:
    open_nb(pg, "debug.ipynb", "dbg-ipykernel")
    debugger_scenario(pg, "ipykernel", True)

# ---- xeus-python, phone
from jupyter_client.kernelspec import find_kernel_specs
if "xpython" in find_kernel_specs():
    with phone() as pg:
        open_nb(pg, "debug_xeus.ipynb", "dbg-xeus")
        debugger_scenario(pg, "xeus-python-0.19", False, full=False)
else:
    print("SKIP xeus-python not installed")

# ---- xeus-python 1.0 (swatter), phone: run_all.sh with XEUS_PREFIX=<env>
if "xpython1" in find_kernel_specs():
    with phone() as pg:
        open_nb(pg, "debug_xeus1.ipynb", "dbg-xeus1")
        debugger_scenario(pg, "xeus-python-1.0", False)
else:
    print("SKIP xeus-python 1.0 (set XEUS_PREFIX)")

# ---- Step mode for learning: variables below the cell, edit and go Again
with phone() as pg:
    open_nb(pg, "debug.ipynb", "dbg-trace")
    # The first cell is still running when Step through is tapped on the next
    # one: its end must not drop the next cell's first-line stop (seen on CI).
    # It also prints when it ends, growing above the stepped cell: that must not push it down (#17).
    pg.evaluate("(m => m.sharedModel.setSource('import time\\ntime.sleep(4)\\n' + m.sharedModel.getSource() + '\\nprint(\\'\\\\n\\'.join(map(str, range(8))))'))(window.jupyterapp.shell.currentWidget.content.widgets[0].model)")
    run_cell(pg, 0); pg.wait_for_timeout(1000)
    still = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].model.executionState")
    pos = lambda: pg.evaluate(f"[{cell_node(1)}.querySelector('.jp-InputArea').getBoundingClientRect().top, {cell_node(1)}.querySelector('.jpm-cellbtn-run').getBoundingClientRect().top]")
    before_pos = pos()
    # anything that hides the bars while stepping starts (a panel opening for a moment, #18)
    pg.evaluate("""(() => { window.__bars = []; const t0 = performance.now(); const bar = document.querySelector('#jpm-cellbar');
      new MutationObserver(() => window.__bars.push([Math.round(performance.now() - t0), document.body.classList.contains('jpm-mod-panel-open'), bar?.classList.contains('lm-mod-hidden')]))
        .observe(document.body, {attributes: true, attributeFilter: ['class'], subtree: false});
      if (bar) new MutationObserver(() => window.__bars.push([Math.round(performance.now() - t0), 'bar', bar.classList.contains('lm-mod-hidden')])).observe(bar, {attributes: true, attributeFilter: ['class']}); })()""")
    step_cell(pg, 1)
    pg.wait_for_timeout(400)
    waiting = pg.evaluate(f"{cell_node(1)}.querySelector('.jpm-dbg-locals')?.textContent || ''")
    check("step: the variables panel takes its room at the tap, before the first stop (#18)", "Waiting" in waiting, waiting)
    below = lambda: pg.evaluate(f"Math.round({cell_node(1)}.querySelector('.jp-Cell-outputWrapper').getBoundingClientRect().top)")
    below_tap = below()
    first = wait_current(pg, "a = 1")
    check("step: Step through pauses on the first line (tapped while the cell above still ran)", first and still == "running", [current(pg), still])
    if not first:
        stuck(pg)
    pg.wait_for_timeout(300)
    after_pos = pos()
    below_stop = below()
    out0 = pg.evaluate(f"{cell_node(0)}.querySelector('.jp-OutputArea')?.textContent.trim().split('\\n').length || 0")
    gutters = pg.evaluate("[...window.jupyterapp.shell.currentWidget.content.widgets].map(c => !!c.node.querySelector('.jpm-dbg-gutter'))")
    check("step: line numbers only in the stepped cell (other editors don't move)", gutters[1] and not any(g for i, g in enumerate(gutters) if i != 1), gutters)
    hidden = [b for b in pg.evaluate("window.__bars") if b[-1] is True or b[1] is True]
    check("step: the bars never hide while stepping starts (no panel blinks, #18)", not hidden, hidden[:4])
    check("step: neither pausing nor output growing above moves the cell or its button", out0 >= 8 and all(abs(a - b) < 1.5 for a, b in zip(before_pos, after_pos)), [before_pos, after_pos, out0])
    nb_ = next_button(pg)
    check("step: the paused cell's ▶ is Next", bool(nb_) and nb_[0] and nb_[2] == 1, nb_)
    sticky = pg.evaluate("getComputedStyle(document.querySelector('.jp-Cell.jpm-mod-paused .jpm-cellhead')).position")
    check("step: the paused cell's head stays at the top while its lines scroll", sticky == "sticky", sticky)
    tap_next(pg)
    wait_current(pg, "b = a + 41")
    try:
        pg.wait_for_function(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-locals-row')].length >= 1", timeout=15000)
    except Exception:
        pass
    rows = pg.evaluate(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-locals-row')].map(r => [r.querySelector('.jpm-dbg-locals-name').textContent, r.querySelector('.jpm-dbg-locals-value').textContent])")
    check("step: below the cell, the variables so far (a = 1)", rows == [["a", "1"]], rows)
    h = pg.evaluate(f"(l => [Math.round(l.getBoundingClientRect().height), l.scrollHeight])({cell_node(1)}.querySelector('.jpm-dbg-locals-list'))")
    check("step: the panel is sized to the names the cell binds (a, b, c, total: four rows), not half the screen (#20)", 150 <= h[0] <= 200 and h[1] <= h[0] + 2, h)
    shot(pg, "debugger_trace_locals")
    tap_next(pg)
    wait_current(pg, "c = double(b)")
    pg.wait_for_timeout(1500)
    changed = pg.evaluate(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-locals-row.jpm-mod-changed .jpm-dbg-locals-name')].map(e => e.textContent)")
    check("step: the name the last step set is marked", changed == ["b"], changed)
    below_steps = below()
    fits = pg.evaluate(f"(l => [l.scrollHeight, l.clientHeight, l.querySelectorAll('.jpm-dbg-locals-row').length])({cell_node(1)}.querySelector('.jpm-dbg-locals-list'))")
    check("step: every variable so far is in view, the panel never scrolls inside (#23)", fits[0] <= fits[1] + 2 and fits[2] >= 2, fits)
    check("step: what is below the panel doesn't move from the tap through the stop and steps (#18)", below_tap == below_stop == below_steps, [below_tap, below_stop, below_steps])
    # Edit the paused cell: Again runs it anew and pauses at the same line.
    check("step: no Again before an edit", not has_step(pg, "dbg-again"))
    # A small edit, as typing makes: "a = 1" becomes "a = 10".
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[1].model.sharedModel.updateSource(5, 5, '0')")
    pg.wait_for_timeout(600)
    check("step: editing the paused cell offers Again", has_step(pg, "dbg-again"))
    check("step: the paused line stays marked through the edit", current(pg) == [1, "c = double(b)"], current(pg))
    shot(pg, "debugger_trace_edited")
    tap_step(pg, "dbg-again")
    try:
        pg.wait_for_function(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-locals-row')].some(r => r.textContent.includes('51'))", timeout=30000)
    except Exception:
        diagnose(pg, "Again: no stop with the edited code")
    rows = pg.evaluate(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-locals-row')].map(r => [r.querySelector('.jpm-dbg-locals-name').textContent, r.querySelector('.jpm-dbg-locals-value').textContent])")
    check("step: Again pauses at the same line with the edited code (a = 10, b = 51)", current(pg) == [1, "c = double(b)"] and rows == [["a", "10"], ["b", "51"]], [current(pg), rows])
    # Tab completion while paused: names that exist at the paused line. The
    # paused cell can be edited without turning Edit on.
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[2]?.model.sharedModel.setSource('')")
    end = pg.evaluate(f"(r => [r.right - 4, r.top + r.height / 2])([...{cell_node(1)}.querySelectorAll('.cm-line')].pop().getBoundingClientRect())")
    pg.mouse.click(end[0], end[1]); pg.wait_for_timeout(500)
    pg.keyboard.press("End"); pg.keyboard.type(" + dou")
    pg.locator('.jpm-key', has_text="Tab").first.dispatch_event("pointerdown")
    try:
        pg.wait_for_selector(".jp-Completer-item", timeout=6000)
    except Exception:
        pass
    items = pg.evaluate("[...document.querySelectorAll('.jp-Completer-item .jp-Completer-match')].map(i => i.textContent.trim()).slice(0, 8)")
    check("step: Tab completes from the paused frame (double)", any(i.startswith("double") for i in items), items)
    shot(pg, "debugger_trace_completion")
    pg.keyboard.press("Escape")
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[1].model.sharedModel.setSource('a = 10\\nb = a + 41\\nc = double(b)\\ntotal = a + b + c')")
    pg.locator('.jpm-key', has_text="Esc").first.dispatch_event("pointerdown"); pg.wait_for_timeout(400)
    tap_step(pg, "dbg-continue")
    try:
        pg.wait_for_function("window.jupyterapp.shell.currentWidget.content.widgets[1].model.executionCount && window.jupyterapp.shell.currentWidget.content.widgets[1].model.executionState === 'idle'", timeout=20000)
        done = True
    except Exception:
        done = False
    check("step: Continue finishes; the variables panel goes", done and pg.evaluate(f"!{cell_node(1)}.querySelector('.jpm-dbg-locals')"))
    pg.wait_for_timeout(3500)
    started = pg.evaluate("""window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestDebug({type: 'request', seq: 1, command: 'debugInfo', arguments: {}}).done.then(r => r.content.body.isStarted)""")
    check("step: after an Again run ends, the kernel's debugger is let go", started is False and pg.locator(".jpm-dbg-gutter").count() == 0, started)
    check("no page errors (step)", not errors(pg), errors(pg)[:3])

# ---- inlineValues during a session (test kernel)
with phone() as pg:
    open_nb(pg, "debug_inline.ipynb", "dbg-inline")
    run_cell(pg, 0)
    pg.wait_for_timeout(2500)
    check("inline kernel, no debugger: no values (the kernel needs a session)", values(pg, 0) == [], values(pg, 0))
    # inlineValues come after a run while a session is open: step through the
    # cell and continue; read them before the debugger is let go (1.5 s)
    step_cell(pg, 0)
    wait_current(pg, "a = 1")
    tap_step(pg, "dbg-continue")
    got = None
    try:
        got = pg.wait_for_function(f"""(() => {{ const node = {cell_node(0)};
          const v = [...node.querySelectorAll('.jpm-dbg-value')].map(e => e.textContent.trim());
          if (v.length < 3) return null;
          const lines = [...node.querySelectorAll('.cm-line')].map((l, i) => l.querySelector('.jpm-dbg-value') ? i + 1 : 0).filter(Boolean);
          node.querySelectorAll('.jpm-dbg-value')[v.length - 1].click();
          return [v, lines]; }})()""", timeout=20000).json_value()
    except Exception:
        pass
    v, lines = got or ([], [])
    check("after a stepped run: values beside lines from inlineValues", len(v) == 3, v)
    check("two values on one line are joined", "a = 1 · b = 2" in v, v)
    check("a statement spanning lines shows its value at endLine", lines == [1, 4, 5], lines)
    check("long values are shortened (maxTextLength)", any(x.endswith("…") and len(x) <= 40 for x in v), v)
    pg.wait_for_timeout(300)
    full = pg.evaluate("document.querySelector('.jpm-dbg-drawer:not([hidden]) .jpm-dbg-full')?.textContent")
    check("tapping a value opens it in full", full and "shortened" in full, full)
    shot(pg, "debugger_inline_value_full")
    pg.locator(".jpm-dbg-close").tap()
    pg.wait_for_timeout(3500)
    check("after the run the debugger is let go: no line numbers, no values (the kernel needs a session)",
          pg.locator(".jpm-dbg-gutter").count() == 0 and values(pg, 0) == [], values(pg, 0))
    check("no page errors (inline)", not errors(pg), errors(pg)[:3])

# ---- a step into code outside the notebook (issue #7): helper.py next to it.
# (A stop with no frame in any cell, as with xeus-python in JupyterLite, is
# stepped out of automatically: test/debugger/stops.test.ts.)
with phone() as pg:
    open_nb(pg, "debug_outside.ipynb", "dbg-outside")
    step_cell(pg, 0)
    ok = wait_current(pg, "import helper")
    check("outside: Step through stops on the first line", ok, current(pg))
    if not ok:
        stuck(pg, 0)
    tap_line_number(pg, 0, 2)
    pg.wait_for_timeout(500)
    tap_step(pg, "dbg-continue")
    stopped = wait_current(pg, "x = helper")
    check("outside: stops at the breakpoint", stopped, current(pg))
    tap_step(pg, "dbg-in")
    try:
        pg.wait_for_function("(window.__toasts || []).some(t => t.includes('helper.py'))", timeout=30000)
    except Exception:
        pass
    toast = " | ".join(toasts(pg))
    check("outside: Step into helper.double says where it stopped", "helper.py:5" in toast and "Out goes back" in toast, toast)
    check("outside: the calling line stays marked in the cell", current(pg) == [0, "x = helper.double(21)"], current(pg))
    btn = lambda a: pg.evaluate(f"document.querySelector('{STEPS} button[data-action={a}]')?.className || ''")
    check("outside: Out becomes the main action", "jpm-mod-primary" in btn("dbg-out") and "jpm-mod-primary" not in btn("dbg-continue") and not next_button(pg)[0],
          [btn("dbg-out"), btn("dbg-continue"), next_button(pg)])
    shot(pg, "debugger_outside")
    tap_step(pg, "dbg-out")
    try:
        pg.wait_for_function("!!document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell.jpm-mod-paused:not(.jpm-mod-outside)')", timeout=20000)
        back = True
    except Exception:
        back = False
    check("outside: Out comes back to the cell, its ▶ is Next again", back and current(pg) and current(pg)[0] == 0, current(pg))
    tap_step(pg, "dbg-continue")
    try:
        pg.wait_for_function(f"{cell_node(0)}.querySelector('.jp-OutputArea-output')?.textContent.includes('43')", timeout=20000)
        done = True
    except Exception:
        done = False
    check("outside: Continue finishes the cell", done)
    check("no page errors (outside)", not errors(pg), errors(pg)[:3])

# ---- inlineValues without a session (issue #2)
with phone() as pg:
    open_nb(pg, "debug_inline_always.ipynb", "dbg-inline-always")
    run_cell(pg, 0)
    try:
        pg.wait_for_function(f"{cell_node(0)}.querySelectorAll('.jpm-dbg-value').length >= 3", timeout=20000)
    except Exception:
        pass
    v = values(pg, 0)
    check("kernel with values without a session: values with the debugger off", len(v) == 3, v)
    check("…and no line numbers (debugger is off)", pg.locator(".jpm-dbg-gutter").count() == 0)
    check("no page errors (always)", not errors(pg), errors(pg)[:3])

# ---- desktop: JupyterLab's own debugger, nothing of ours; widening ends ours
with phone() as pg:
    open_nb(pg, "debug.ipynb", "dbg-resize")
    run_cell(pg, 0)
    pg.wait_for_timeout(1500)
    step_cell(pg, 1)
    wait_current(pg, "a = 1")
    tap_line_number(pg, 1, 3)
    pg.wait_for_timeout(500)
    tap_step(pg, "dbg-continue")
    wait_current(pg, "c = double(b)")
    tap_step(pg, "dbg-continue")
    pg.wait_for_timeout(1500)
    pg.set_viewport_size({"width": 1280, "height": 800})
    pg.wait_for_timeout(2500)
    check("desktop: no mobile layout", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    ours = pg.evaluate("""[[...document.querySelectorAll('.jpm-cellbtn-step')].filter(e => e.offsetParent !== null).length,
        document.querySelectorAll('.jpm-dbg-gutter').length]""")
    check("desktop: no Step through button or gutter of ours", ours[0] == 0 and ours[1] == 0, ours)
    try:
        pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-DebuggerBugButton", state="attached", timeout=8000)
    except Exception:
        pass
    check("desktop: JupyterLab's own debugger toggle is there",
          pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-DebuggerBugButton").count() > 0)
    # Ours ends; JupyterLab's own debugger may carry on with the kernel's session and its
    # breakpoints (it takes over a started one), which is a fine handover.
    ended = pg.evaluate("""(() => { const p = window.jupyterapp.shell.currentWidget;
      return !p.node.classList.contains('jpm-mod-can-step') && !document.querySelector('.jpm-dbg-steps, .jpm-dbg-locals, .jpm-dbg-current'); })()""")
    check("widening ends ours: no Step through, step controls or paused line of ours", ended, ended)
    pg.set_viewport_size({"width": 390, "height": 844})
    pg.wait_for_timeout(2500)
    step_cell(pg, 1)
    wait_current(pg, "a = 1")
    pg.wait_for_timeout(600)
    bp_line = pg.evaluate(f"""(() => {{ const el = {cell_node(1)}.querySelector('.jpm-dbg-bp'); return el ? el.parentElement.textContent.trim() : null; }})()""")
    check("back on the phone, stepping again: the breakpoint is still there", bp_line == "3", bp_line)
    tap_line_number(pg, 1, 3)
    pg.wait_for_timeout(400)
    run_through_rest = [tap_step(pg, "dbg-continue")]
    pg.wait_for_timeout(1500)
    check("no page errors (resize)", not errors(pg), errors(pg)[:3])

# ---- desktop: values beside lines without a debug session (issue #3)
def desktop_values(pg, path, ws):
    open_nb(pg, path, ws)
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").first.click()
    pg.keyboard.press("Shift+Enter")
    pg.wait_for_function("window.jupyterapp.shell.currentWidget.content.widgets[0].model.executionCount", timeout=20000)
    pg.wait_for_timeout(2500)
    return values(pg, 0)


with phone(width=1280, height=800) as pg:
    v = desktop_values(pg, "debug_inline_always.ipynb", "dbg-desktop-values")
    check("desktop: no mobile layout here", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    check("desktop: values beside lines for a kernel that offers them without a session", len(v) == 3, v)
    check("desktop: the notebook says values are shown (jpm-mod-values, issue #6)",
          pg.evaluate("window.jupyterapp.shell.currentWidget.hasClass('jpm-mod-values')"))
    check("desktop: no gutter, no Debug button of ours",
          pg.locator(".jpm-dbg-gutter").count() == 0
          and pg.evaluate("[...document.querySelectorAll('[data-action=\"debug\"]')].filter(e => e.offsetParent).length") == 0)
    info = pg.evaluate("""window.jupyterapp.shell.currentWidget.sessionContext.session.kernel
        .requestDebug({type: 'request', seq: 1, command: 'debugInfo', arguments: {}}).done.then(r => r.content.body.isStarted)""")
    check("desktop: the kernel's debugger was never started (JupyterLab's own is untouched)", info is False, info)
    check("desktop: JupyterLab's debugger sidebar stays closed",
          pg.evaluate("![...window.jupyterapp.shell.widgets('right')].some(w => w.id === 'jp-debugger-sidebar' && w.isVisible)"))
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-value").last.click()
    pg.wait_for_timeout(500)
    full = pg.evaluate("document.querySelector('.jpm-dbg-drawer:not([hidden]) .jpm-dbg-full')?.textContent")
    check("desktop: clicking a value shows it in full", full and "shortened" in full, full)
    shot(pg, "debugger_desktop_values")
    check("no page errors (desktop values)", not errors(pg), errors(pg)[:3])

with phone(width=1280, height=800) as pg:
    v = desktop_values(pg, "debug_inline.ipynb", "dbg-desktop-session-only")
    check("desktop: a kernel with values only during a session shows none", v == [], v)
    check("…and the notebook says so (no jpm-mod-values)",
          not pg.evaluate("window.jupyterapp.shell.currentWidget.hasClass('jpm-mod-values')"))

write_setting("jupyterlab-mobile:debugger", {"valueLanguages": ["purescript"]})
with phone(width=1280, height=800) as pg:
    v = desktop_values(pg, "debug_inline_always.ipynb", "dbg-desktop-languages")
    check("valueLanguages: a Python kernel shows none when only purescript is listed", v == [], v)
write_setting("jupyterlab-mobile:debugger", {"desktopValues": False})
with phone(width=1280, height=800) as pg:
    v = desktop_values(pg, "debug_inline_always.ipynb", "dbg-desktop-off")
    check("desktopValues off: none on desktop", v == [], v)
    check("desktopValues off: no jpm-mod-values",
          not pg.evaluate("window.jupyterapp.shell.currentWidget.hasClass('jpm-mod-values')"))
write_setting("jupyterlab-mobile:debugger", {})

print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
