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
          return [m.executionState, m.executionCount, k.status, p.content.activeCellIndex, p.className.includes('jpm-mod-debugging'),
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


def run_cell(pg, i):
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell").nth(i).locator(".jpm-cellbtn-run").tap()


def run_through(pg, i):
    """With Debug on, |▶ stops on the first line: continue until the cell ends."""
    run_cell(pg, i)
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
        return False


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
    """Breakpoint, run, stop, step over / in / out, variables, continue.
    full=False: breakpoint, stop, values, continue (xeus-python 0.19.0
    deadlocks on concurrent `variables` requests after a step; JupyterLab's
    own debugger sends some on every stop. Fixed in xeus-python 0.19.2)."""
    check(f"{label}: Debug button for a kernel that can debug", has_action(pg, "debug"))
    run_cell(pg, 0)
    pg.wait_for_function(f"window.jupyterapp.shell.currentWidget.content.widgets[0].model.executionCount", timeout=20000)
    tap_action(pg, "debug")
    try:
        pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter", timeout=20000)
        on = True
    except Exception:
        on = False
    settle(pg)
    check(f"{label}: Debug turns the debugger on (line numbers appear)", on)
    if not on:
        shot(pg, f"debugger_{label}_enable_failed")
        print("   sheet:", pg.evaluate("document.querySelector('.jpm-sheet')?.innerText"))
    check(f"{label}: Debug shows as on", pg.locator('#jpm-cellbar button[data-action="debug"]').get_attribute("aria-pressed") == "true")

    pt = tap_line_number(pg, 1, 2)
    pg.wait_for_timeout(500)
    bps = pg.evaluate(f"{cell_node(1)}.querySelectorAll('.jpm-dbg-bp').length")
    check(f"{label}: tapping line number 2 sets a breakpoint", pt and bps == 1, [pt, bps])
    if bps != 1:
        print("   kernel:", pg.evaluate("window.jupyterapp.shell.currentWidget.sessionContext.session.kernel.requestDebug({type:'request',seq:9,command:'debugInfo',arguments:{}}).done.then(r=>JSON.stringify([r.content.body.isStarted, r.content.body.breakpoints]))"))
        print("   gutters:", pg.evaluate(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-gutter .cm-gutterElement')].map(e => [e.textContent, Math.round(e.getBoundingClientRect().y), e.style.visibility])"))
        print("   at point:", pg.evaluate(f"(() => {{ const e = document.elementFromPoint({pt[0] if pt else 0}, {pt[1] if pt else 0}); return e ? e.className + ' / ' + e.parentElement.className : null; }})()"))
        print("   errors:", [l[:200] for l in pg.logs if 'PAGEERROR' in l][:3])
    if shots:
        shot(pg, f"debugger_{label}_breakpoint")

    run = pg.evaluate(f"""(() => {{ const b = {cell_node(1)}.querySelector('.jpm-cellbtn-run');
        return [b.getAttribute('aria-label'), getComputedStyle(b.querySelector('.jpm-i-step')).display, getComputedStyle(b.querySelector('.jpm-i-run')).display,
          getComputedStyle(b.querySelector('.jpm-i-step')).backgroundColor, getComputedStyle(b.querySelector('.jpm-i-run')).backgroundColor]; }})()""")
    check(f"{label}: with Debug on, Run shows |▶ (step through)", run[0] == "Step through this cell" and run[1] != "none" and run[2] == "none" and run[3] != run[4], run)
    if not full:
        # xeus-python 0.19.0 deadlocks on a second stop (JupyterLab's own
        # debugger sends concurrent requests; fixed in 0.19.2): take the
        # breakpoint away again and check the first-line stop alone.
        tap_line_number(pg, 1, 2)
        pg.wait_for_timeout(500)
    run_cell(pg, 1)
    first = wait_current(pg, "a = 1")
    check(f"{label}: |▶ stops on the cell's first line", first and current(pg)[0] == 1, current(pg))
    if not first:
        stuck(pg)
    bps_now = pg.evaluate(f"{cell_node(1)}.querySelectorAll('.jpm-dbg-bp').length")
    check(f"{label}: …without adding a breakpoint of yours", bps_now == (1 if full else 0), bps_now)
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
        tap_action(pg, "debug")
        pg.wait_for_timeout(800)
        check(f"{label}: no page errors", not errors(pg), errors(pg)[:3])
        return
    tap_step(pg, "dbg-continue")
    stopped = wait_current(pg, "b = a + 41")
    check(f"{label}: Continue stops at the breakpoint, current line highlighted", stopped, current(pg))
    bar = pg.evaluate("[...document.querySelectorAll('#jpm-cellbar button')].map(b => b.dataset.action)")
    on_cell = pg.evaluate(f"[...document.querySelectorAll('{STEPS} button')].map(b => b.dataset.action)")
    check(f"{label}: the step controls are on the paused cell; the notebook bar stays",
          on_cell == ["dbg-continue", "dbg-out", "dbg-in"] and "debug" in bar and not any(b.startswith("dbg-") for b in bar), [on_cell, bar])
    nb_ = next_button(pg)
    check(f"{label}: the paused cell's ▶ is Next (no Next in the bar)", bool(nb_) and nb_[0] and nb_[1] == "Next line", nb_)
    pg.wait_for_timeout(1200)
    v = values(pg, 1)
    check(f"{label}: value at the stop beside line 1 (the value alone)", "1" in v, v)
    if shots:
        shot(pg, f"debugger_{label}_stopped")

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
        tap_action(pg, "debug")
        pg.wait_for_timeout(800)
        check(f"{label}: no page errors", not errors(pg), errors(pg)[:3])
        return

    tap_next(pg)
    check(f"{label}: step over moves to line 3", wait_current(pg, "c = double(b)"), current(pg))
    pg.wait_for_timeout(1000)
    v = values(pg, 1)
    check(f"{label}: values follow the stop (b = 42)", "42" in v, v)

    tap_step(pg, "dbg-in")
    into = wait_current(pg, "y = x * 2")
    check(f"{label}: step in goes into double() in the first cell", into and current(pg)[0] == 0, current(pg))
    if shots:
        shot(pg, f"debugger_{label}_step_in")

    tap_step(pg, "dbg-out")
    pg.wait_for_timeout(1500)
    c = current(pg)
    check(f"{label}: step out returns to the second cell", c and c[0] == 1, c)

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
        pg.wait_for_function(f"window.jupyterapp.shell.currentWidget.content.widgets[1].model.executionCount", timeout=20000)
        done = True
    except Exception:
        done = False
    pg.wait_for_timeout(500)
    check(f"{label}: continue finishes the cell; step bar and highlight go", done and current(pg) is None and has_action(pg, "debug"))

    tap_action(pg, "debug")
    pg.wait_for_timeout(1000)
    check(f"{label}: Debug off removes the line numbers",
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
    label = pg.evaluate("document.querySelector('#jpm-cellbar button[data-action=debug] .jpm-btn-label')?.textContent")
    check("step: the toggle is called Step", label == "Step", label)
    # The first cell is still running when |▶ is tapped on the next one: its
    # end must not drop the next cell's first-line stop (seen on CI).
    pg.evaluate("(m => m.sharedModel.setSource('import time\\ntime.sleep(4)\\n' + m.sharedModel.getSource()))(window.jupyterapp.shell.currentWidget.content.widgets[0].model)")
    run_cell(pg, 0); pg.wait_for_timeout(300)
    tap_action(pg, "debug")
    pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter", timeout=20000)
    still = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].model.executionState")
    pos = lambda: pg.evaluate(f"[{cell_node(1)}.querySelector('.jp-InputArea').getBoundingClientRect().top, {cell_node(1)}.querySelector('.jpm-cellbtn-run').getBoundingClientRect().top]")
    before_pos = pos()
    run_cell(pg, 1)
    first = wait_current(pg, "a = 1")
    check("step: |▶ pauses on the first line (tapped while the cell above still ran)", first and still == "running", [current(pg), still])
    if not first:
        stuck(pg)
    pg.wait_for_timeout(300)
    after_pos = pos()
    check("step: pausing moves neither the cell nor its button", all(abs(a - b) < 1.5 for a, b in zip(before_pos, after_pos)), [before_pos, after_pos])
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
    shot(pg, "debugger_trace_locals")
    tap_next(pg)
    wait_current(pg, "c = double(b)")
    pg.wait_for_timeout(1500)
    changed = pg.evaluate(f"[...{cell_node(1)}.querySelectorAll('.jpm-dbg-locals-row.jpm-mod-changed .jpm-dbg-locals-name')].map(e => e.textContent)")
    check("step: the name the last step set is marked", changed == ["b"], changed)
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
        pass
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
    tap_action(pg, "debug")
    pg.wait_for_timeout(800)
    check("no page errors (step)", not errors(pg), errors(pg)[:3])

# ---- inlineValues during a session (test kernel)
with phone() as pg:
    open_nb(pg, "debug_inline.ipynb", "dbg-inline")
    run_cell(pg, 0)
    pg.wait_for_timeout(2500)
    check("inline kernel, debugger off: no values (kernel needs a session)", values(pg, 0) == [], values(pg, 0))
    tap_action(pg, "debug")
    pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter", timeout=20000)
    settle(pg)
    run_through(pg, 0)
    try:
        pg.wait_for_function(f"{cell_node(0)}.querySelectorAll('.jpm-dbg-value').length >= 3", timeout=20000)
    except Exception:
        pass
    v = values(pg, 0)
    check("after a run: values beside lines from inlineValues", len(v) == 3, v)
    check("two values on one line are joined", "a = 1 · b = 2" in v, v)
    lines = pg.evaluate(f"""[...{cell_node(0)}.querySelectorAll('.cm-line')].map((l, i) => l.querySelector('.jpm-dbg-value') ? i + 1 : 0).filter(Boolean)""")
    check("a statement spanning lines shows its value at endLine", lines == [1, 4, 5], lines)
    check("long values are shortened (maxTextLength)", any(x.endswith("…") and len(x) <= 40 for x in v), v)
    shot(pg, "debugger_inline_values")
    pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-value").last.tap()
    pg.wait_for_timeout(500)
    full = pg.evaluate("document.querySelector('.jpm-dbg-drawer:not([hidden]) .jpm-dbg-full')?.textContent")
    check("tapping a value opens it in full", full and "shortened" in full, full)
    shot(pg, "debugger_inline_value_full")
    pg.locator(".jpm-dbg-close").tap()
    pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[0].model.sharedModel.setSource('a = 1; b = 2\\nd = 3\\n')")
    pg.wait_for_timeout(500)
    check("editing the cell hides its values", values(pg, 0) == [], values(pg, 0))
    tap_action(pg, "debug")
    pg.wait_for_timeout(500)
    check("no page errors (inline)", not errors(pg), errors(pg)[:3])

# ---- a step into code outside the notebook (issue #7): helper.py next to it.
# (A stop with no frame in any cell, as with xeus-python in JupyterLite, is
# stepped out of automatically: test/debugger/stops.test.ts.)
with phone() as pg:
    open_nb(pg, "debug_outside.ipynb", "dbg-outside")
    tap_action(pg, "debug")
    pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter", timeout=20000)
    settle(pg)
    tap_line_number(pg, 0, 2)
    pg.wait_for_timeout(500)
    run_cell(pg, 0)
    check("outside: |▶ stops on the first line", wait_current(pg, "import helper"), current(pg))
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
    tap_action(pg, "debug")
    pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter", timeout=20000)
    settle(pg)
    tap_line_number(pg, 1, 3)
    pg.wait_for_timeout(500)
    pg.set_viewport_size({"width": 1280, "height": 800})
    pg.wait_for_timeout(2500)
    check("desktop: no mobile layout", not pg.evaluate("document.body.classList.contains('jp-mod-mobile')"))
    ours = pg.evaluate("""[document.querySelectorAll('[data-action="debug"]').length,
        [...document.querySelectorAll('[data-action="debug"]')].filter(e => e.offsetParent !== null).length,
        document.querySelectorAll('.jpm-dbg-gutter').length]""")
    check("desktop: no Debug button or gutter of ours", ours[1] == 0 and ours[2] == 0, ours)
    check("desktop: JupyterLab's own debugger toggle is there",
          pg.locator(".jp-NotebookPanel:not(.lm-mod-hidden) .jp-DebuggerBugButton").count() > 0)
    info = pg.evaluate("""window.jupyterapp.shell.currentWidget.sessionContext.session.kernel
        .requestDebug({type: 'request', seq: 1, command: 'debugInfo', arguments: {}}).done.then(r => r.content.body.isStarted)""")
    check("widening ended our debug session in the kernel", info is False, info)
    pg.set_viewport_size({"width": 390, "height": 844})
    pg.wait_for_timeout(2500)
    tap_action(pg, "debug")
    pg.wait_for_selector(".jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-gutter", timeout=20000)
    settle(pg)
    pg.wait_for_timeout(600)
    bp_line = pg.evaluate(f"""(() => {{ const el = {cell_node(1)}.querySelector('.jpm-dbg-bp'); return el ? el.parentElement.textContent.trim() : null; }})()""")
    check("back on the phone: the breakpoint is still there", bp_line == "3", bp_line)
    tap_action(pg, "debug")
    pg.wait_for_timeout(500)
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
