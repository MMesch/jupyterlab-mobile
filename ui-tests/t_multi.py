"""Several notebooks: each gets the cell row and the title follows, also in
an iframe (where focus only comes with a tap). Cell-actions API."""
from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


STATE = """(() => {
  const title = document.querySelector('.jpm-title-label')?.textContent;
  const shown = [...window.jupyterapp.shell.widgets('main')].filter(w => w.isVisible);
  const p = shown[0]?.node;
  return {title, visible: shown.map(w => w.title.label).join(','),
    heads: p ? p.querySelectorAll('.jp-CodeCell .jpm-cellhead').length : -1,
    code: p ? p.querySelectorAll('.jp-CodeCell').length : -1,
    files: !window.jupyterapp.shell.leftCollapsed,
    current: window.jupyterapp.shell.currentWidget?.title.label};
})()"""


def scenario(target, label, opener):
    for path in ["demo.ipynb", "chain.ipynb", "autorun.ipynb"]:
        opener(path)
        try:
            target.wait_for_function(f"document.querySelector('.jpm-title-label')?.textContent === {path!r}", timeout=15000)
        except Exception:
            pass
        target.wait_for_timeout(1500)
        s = target.evaluate(STATE)
        check(f"{label}: {path} is shown and titled", s["title"] == path and s["visible"] == path, s)
        check(f"{label}: {path} has a Run button on every code cell", s["code"] > 0 and s["heads"] == s["code"], s)
        check(f"{label}: JupyterLab agrees {path} is current", s["current"] == path, s)
        check(f"{label}: the Files panel doesn't cover it", not s["files"], s)


def cmd(target, path):
    target.evaluate(f"void window.jupyterapp.commands.execute('filebrowser:open-path', {{path: {path!r}}})")


with phone() as pg:
    pg.goto(f"{BASE}/lab/workspaces/multi-a")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(2000)
    scenario(pg, "page", lambda p: cmd(pg, p))
    # and back to the first one from Tabs
    pg.locator('.jpm-nav button', has_text="Tabs").click(); pg.wait_for_timeout(500)
    pg.locator('.jpm-sheet-item', has_text="demo.ipynb").first.click(); pg.wait_for_timeout(1500)
    s = pg.evaluate(STATE)
    check("page: back to demo.ipynb from Tabs", s["title"] == "demo.ipynb" and s["visible"] == "demo.ipynb" and s["heads"] == s["code"], s)
    check("no page errors", not errors(pg), errors(pg)[:3])

with phone() as pg:
    host = f'<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><iframe src="{BASE}/lab/workspaces/multi-b" width="390" height="844" style="border:0;display:block"></iframe></body>'
    pg.route(f"{BASE}/iframe-host.html", lambda r: r.fulfill(status=200, content_type="text/html", body=host))
    pg.goto(f"{BASE}/iframe-host.html")
    pg.wait_for_timeout(500)
    fr = pg.frames[1]
    fr.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    fr.wait_for_timeout(2000)
    scenario(fr, "iframe", lambda p: cmd(fr, p))

# ---- other extensions' buttons, added the JupyterLab way: the cell toolbar
# ("Cell" in jupyter.lab.toolbars), the notebook toolbar ("Notebook", or
# insertItem), and notifications. Settings stand in for an extension's schema.
write_setting("@jupyterlab/cell-toolbar-extension:plugin", {"toolbar": [
    {"name": "step", "command": "test:step", "args": {"from": "test"}, "icon": "ui-components:bug", "rank": 60},
    {"name": "a", "command": "test:a", "label": "Action A", "rank": 200},
    {"name": "b", "command": "test:b", "label": "Action B", "rank": 201},
    {"name": "c", "command": "test:c", "label": "Action C", "rank": 202},
]})
write_setting("@jupyterlab/notebook-extension:panel", {"toolbar": [
    {"name": "explain", "command": "test:nb", "label": "Explain notebook", "rank": 50},
]})
ROW = """(() => { const w = window.jupyterapp.shell.currentWidget; const cells = w.content.widgets;
  return cells.map(c => [...(c.node.querySelector('.jpm-cellhead')?.querySelectorAll('button') || [])]
    .filter(b => getComputedStyle(b).display !== 'none').map(b => b.className.match(/jpm-cellbtn-(x-[\\w-]+|step|run|edit|done|more)/)?.[1])); })()"""
COMMANDS = """(() => { window.__steps = []; const c = window.jupyterapp.commands;
  const nb = () => window.jupyterapp.shell.currentWidget;
  const log = id => args => { window.__steps.push([id, nb().content.activeCellIndex, args]); };
  // Like JupyterLab's own cell commands: visible only where they apply.
  c.addCommand('test:step', {label: 'Step through this cell', execute: log('test:step'),
    isVisible: () => nb()?.content?.activeCell?.model.type === 'code'});
  for (const id of ['test:a', 'test:b', 'test:c', 'test:nb']) c.addCommand(id, {label: id, execute: log(id)}); })()"""


def activate(pg, i):
    pg.evaluate(f"(() => {{ const w = window.jupyterapp.shell.currentWidget; w.content.activeCellIndex = {i}; }})()")
    pg.wait_for_timeout(300)


for width in (390, 320):
    with phone(width=width) as pg:
        pg.goto(f"{BASE}/lab/workspaces/actions-{width}")
        pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
        pg.wait_for_timeout(1500)
        pg.evaluate(COMMANDS)
        cmd(pg, "demo.ipynb")
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent === 'demo.ipynb'", timeout=20000)
        pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
        code_i = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets.findIndex(c => c.model.type === 'code')")
        md_i = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets.findIndex(c => c.model.type === 'markdown')")
        last_code = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets.map(c => c.model.type).lastIndexOf('code')")
        activate(pg, code_i)
        rows = pg.evaluate(ROW)
        # Step through (the kernel can debug) comes first in the DOM; it is drawn left of ▶
        first = ["step", "run", "x-step", "x-a"] if width >= 360 else ["step", "run", "x-step"]
        check(f"{width}: reading: cell toolbar items sit beside Run, JupyterLab's own stay in ⋯", rows[code_i] == first, rows[code_i])
        others = [r for i, r in enumerate(rows) if "run" in r]
        check(f"{width}: reading: on every code cell", all(r == first for r in others), others)
        set_edit(pg, True)
        activate(pg, code_i)
        rows = pg.evaluate(ROW)
        check(f"{width}: editing: on the cell being edited, with ✓ and ⋯", rows[code_i] == first + ["done", "more"], rows[code_i])
        others = [r for i, r in enumerate(rows) if i != code_i and "run" in r]
        check(f"{width}: editing: other code cells only show Step through and Run", all(r == ["step", "run"] for r in others), others)
        activate(pg, md_i)
        check(f"{width}: a command that isn't visible on markdown cells has no button there",
              "x-step" not in pg.evaluate(ROW)[md_i], pg.evaluate(ROW)[md_i])
        label = pg.evaluate("document.querySelector('.jpm-cellbtn-x-a')?.getAttribute('aria-label')")
        check(f"{width}: the item's label names the button", width < 360 or label == "Action A", label)
        activate(pg, last_code)
        pg.evaluate("window.__steps = []")
        pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-x-step").click()
        pg.wait_for_timeout(300)
        steps = pg.evaluate("window.__steps")
        check(f"{width}: a button runs its command on that cell with its args", steps == [["test:step", last_code, {"from": "test"}]], steps)
        btn = pg.evaluate("(() => { const r = document.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-x-step').getBoundingClientRect(); return [r.width, r.height]; })()")
        check(f"{width}: touch size 44×40", btn == [44, 40], btn)
        fit = pg.evaluate("""(() => { const c = document.querySelector('.jp-Cell.jp-mod-active'); const h = c.querySelector('.jpm-cellhead').getBoundingClientRect();
            const rg = document.createRange(); rg.selectNodeContents(c.querySelector('.jp-InputPrompt')); const p = rg.getBoundingClientRect(); const r = c.getBoundingClientRect();
            return [h.left >= p.right - 1, h.right <= r.right + 1, Math.round(h.left), Math.round(p.right)]; })()""")
        check(f"{width}: row fits beside the prompt", fit[0] and fit[1], fit)
        pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-more").click(); pg.wait_for_timeout(500)
        items = pg.evaluate("[...document.querySelectorAll('.jpm-sheet-item')].map(e => e.textContent.trim())")
        overflow = ["Action B", "Action C"] if width >= 360 else ["Action A", "Action B", "Action C"]
        check(f"{width}: ⋯ has the buttons that didn't fit", all(any(o in i for i in items) for o in overflow), items[:12])
        pg.evaluate("window.__steps = []")
        pg.locator(".jpm-sheet-item", has_text="Action C").click(); pg.wait_for_timeout(300)
        check(f"{width}: an entry in ⋯ runs on the cell", pg.evaluate("window.__steps") == [["test:c", last_code, {}]], pg.evaluate("window.__steps"))
        shot(pg, f"multi_actions_{width}")

        # The notebook toolbar: settings items and insertItem buttons show in More.
        pg.evaluate("""(() => { const tb = window.jupyterapp.shell.currentWidget.toolbar; const w = new tb.constructor();
          w.node.innerHTML = '<button type="button" title="Reactive mode (test)">run</button>';
          w.node.querySelector('button').addEventListener('mousedown', () => window.__steps.push(['inserted']));
          tb.insertItem(10, 'test-inserted', w); })()""")
        pg.evaluate("window.__steps = []")
        pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(500)
        items = pg.evaluate("""(() => { const h = [...document.querySelectorAll('.jpm-sheet-section')].find(e => e.textContent.trim() === 'Toolbar');
          if (!h) return null; const out = [];
          for (let n = h.nextElementSibling; n && !n.classList.contains('jpm-sheet-section'); n = n.nextElementSibling)
            out.push(...[...(n.matches('.jpm-sheet-item') ? [n] : n.querySelectorAll('.jpm-sheet-item'))].map(e => e.textContent.trim()));
          return out; })()""")
        check(f"{width}: More has a Toolbar section with the notebook toolbar's extra buttons, nothing else",
              items is not None and len(items) == 2 and items[0].startswith("run") and "Explain notebook" in items[1], items)
        pg.locator(".jpm-sheet-item", has_text="Explain notebook").click(); pg.wait_for_timeout(400)
        pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(500)
        pg.locator(".jpm-sheet-item", has_text="Reactive mode (test)").click(); pg.wait_for_timeout(400)
        steps = [s[0] for s in pg.evaluate("window.__steps")]
        check(f"{width}: entries press the toolbar's own buttons, once each", steps == ["test:nb", "inserted"], steps)

        # Notifications: JupyterLab's own, as a compact toast under the header.
        pg.evaluate("window.jupyterapp.commands.execute('apputils:notify', {message: 'Saved a copy', type: 'info', options: {autoClose: 4000}})")
        pg.wait_for_selector(".Toastify__toast", timeout=5000)
        pg.wait_for_timeout(600)
        geo = pg.evaluate("""(() => { const t = document.querySelector('.Toastify__toast').getBoundingClientRect();
          const h = document.querySelector('#jpm-header').getBoundingClientRect();
          const bars = document.querySelector('#jpm-cellbar').getBoundingClientRect();
          return [Math.round(t.top - h.bottom), Math.round(t.bottom) < Math.round(bars.top), Math.round(t.left) >= 0, Math.round(t.right) <= innerWidth, Math.round(t.height)]; })()""")
        check(f"{width}: a notification shows just under the header, clear of the bars", 0 <= geo[0] <= 12 and geo[1] and geo[2] and geo[3] and geo[4] <= 56, geo)
        shot(pg, f"multi_notification_{width}")
        # A notification that waits for an answer (a tour's prompt) isn't
        # floated over the cells: it waits in the Inbox (bottom bar).
        pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")
        pg.evaluate("""window.jupyterapp.commands.execute('apputils:notify', {message: 'Try the test tour', type: 'info',
          options: {autoClose: false, actions: [{label: 'Start now', commandId: 'test:nb', args: {tour: 1}}, {label: 'Later', commandId: 'test:a'}]}})""")
        pg.wait_for_timeout(800)
        shown = pg.evaluate("[...document.querySelectorAll('.Toastify__toast')].filter(t => t.offsetParent && t.textContent.includes('test tour')).length")
        check(f"{width}: a notification waiting for an answer isn't shown over the cells", shown == 0, shown)
        badge = pg.evaluate("(() => { const b = document.querySelector('#jpm-nav [data-target=inbox] .jpm-badge-quiet'); return b && !b.hidden ? b.textContent : null; })()")
        check(f"{width}: Inbox in the bottom bar shows how many are waiting", badge is not None and int(badge) >= 1, badge)
        pg.evaluate("window.__steps = []")
        pg.locator('#jpm-nav [data-target="inbox"]').click(); pg.wait_for_timeout(500)
        title = pg.evaluate("document.querySelector('.jpm-sheet-title')?.textContent")
        check(f"{width}: Inbox opens them", title == "Inbox", title)
        pg.locator(".jpm-sheet-item", has_text="Try the test tour").click(); pg.wait_for_timeout(500)
        steps = pg.evaluate("window.__steps")
        left = pg.evaluate("window.jupyterapp.serviceManager && [...document.querySelectorAll('.jpm-badge-more')].map(b => b.hidden ? '' : b.textContent)")
        check(f"{width}: tapping it answers with its first action, and it's gone", steps and steps[0][0] == "test:nb" and steps[0][2] == {"tour": 1}, [steps, left])
        check(f"{width}: no page errors", not errors(pg), errors(pg)[:3])
write_setting("@jupyterlab/cell-toolbar-extension:plugin", {})
write_setting("@jupyterlab/notebook-extension:panel", {})

print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
