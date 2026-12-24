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
    for path in ["demo.ipynb", "plans.ipynb", "autorun.ipynb"]:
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

# ---- cell actions from other extensions (command form of IMobileCellActions)
STEP_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path class="jp-icon3" fill="#616161" d="M5 4h3v16H5zM10 4l10 8-10 8z"/></svg>'
ROW = """(() => { const w = window.jupyterapp.shell.currentWidget; const cells = w.content.widgets;
  return cells.map(c => [...(c.node.querySelector('.jpm-cellhead')?.querySelectorAll('button') || [])]
    .filter(b => getComputedStyle(b).display !== 'none').map(b => b.className.match(/jpm-cellbtn-(x-[\\w-]+|run|edit|more)/)?.[1])); })()"""


def activate(pg, i):
    pg.evaluate(f"(() => {{ const w = window.jupyterapp.shell.currentWidget; w.content.activeCellIndex = {i}; }})()")
    pg.wait_for_timeout(300)


for width in (390, 320):
    with phone(width=width) as pg:
        pg.goto(f"{BASE}/lab/workspaces/actions-{width}")
        pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
        pg.wait_for_timeout(1500)
        cmd(pg, "demo.ipynb")
        pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent === 'demo.ipynb'", timeout=20000)
        pg.wait_for_function("document.querySelector('.jpm-kernel')?.dataset.status === 'idle'", timeout=60000)
        pg.evaluate("""(() => { window.__steps = []; const c = window.jupyterapp.commands;
          for (const id of ['test:step', 'test:a', 'test:b', 'test:c']) c.addCommand(id, {label: id, execute: args => {
            const w = window.jupyterapp.shell.currentWidget; window.__steps.push([id, w.content.activeCellIndex, args]); }}); })()""")
        pg.evaluate(f"""window.jupyterapp.commands.execute('mobile-notebook:add-cell-action', {{id: 'step', label: 'Step through this cell',
            icon: {STEP_SVG!r}, command: 'test:step', args: {{from: 'test'}}, when: {{cellType: ['code'], kernel: ['python3']}}}})""")
        code_i = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets.findIndex(c => c.model.type === 'code')")
        md_i = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets.findIndex(c => c.model.type === 'markdown')")
        activate(pg, code_i)
        rows = pg.evaluate(ROW)
        check(f"{width}: active code cell row is Run, Step, Edit, ⋯", rows[code_i] == ["run", "x-step", "edit", "more"], rows[code_i])
        others = [r for i, r in enumerate(rows) if i != code_i and "run" in r]
        check(f"{width}: other code cells only show Run", all(r == ["run"] for r in others), others)
        activate(pg, md_i)
        check(f"{width}: markdown cell (when cellType code) has no Step", "x-step" not in pg.evaluate(ROW)[md_i], pg.evaluate(ROW)[md_i])
        # tapping Step on a cell that isn't active activates it, then runs the command
        last_code = pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets.map(c => c.model.type).lastIndexOf('code')")
        activate(pg, last_code)
        pg.evaluate("window.__steps = []")
        pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-x-step").click()
        pg.wait_for_timeout(300)
        steps = pg.evaluate("window.__steps")
        check(f"{width}: Step runs its command on that cell with its args", steps == [["test:step", last_code, {"from": "test"}]], steps)
        btn = pg.evaluate("(() => { const r = document.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-x-step').getBoundingClientRect(); return [r.width, r.height]; })()")
        check(f"{width}: touch size 44×40", btn == [44, 40], btn)
        # more buttons than fit: the rest go to ⋯
        for x in ("a", "b", "c"):
            pg.evaluate(f"window.jupyterapp.commands.execute('mobile-notebook:add-cell-action', {{id: '{x}', label: 'Action {x.upper()}', icon: 'ui-components:bug', command: 'test:{x}', rank: 200}})")
        pg.wait_for_timeout(300)
        row = pg.evaluate(ROW)[last_code]
        expect = ["run", "x-step", "x-a", "edit", "more"] if width >= 360 else ["run", "x-step", "edit", "more"]
        check(f"{width}: row keeps {len(expect)} buttons", row == expect, row)
        fit = pg.evaluate("""(() => { const c = document.querySelector('.jp-Cell.jp-mod-active'); const h = c.querySelector('.jpm-cellhead').getBoundingClientRect();
            const rg = document.createRange(); rg.selectNodeContents(c.querySelector('.jp-InputPrompt')); const p = rg.getBoundingClientRect(); const r = c.getBoundingClientRect();
            return [h.left >= p.right - 1, h.right <= r.right + 1, Math.round(h.left), Math.round(p.right)]; })()""")
        check(f"{width}: row fits beside the prompt", fit[0] and fit[1], fit)
        pg.evaluate("window.jupyterapp.commands.execute('mobile-notebook:add-cell-action', {id: 'menu1', label: 'Explain this cell', placement: 'menu', section: 'Qurio', command: 'test:a'})")
        pg.locator(".jp-Cell.jp-mod-active .jpm-cellbtn-more").click(); pg.wait_for_timeout(500)
        titles = pg.evaluate("[...document.querySelectorAll('.jpm-sheet .jpm-sheet-section-title, .jpm-sheet h3, .jpm-sheet [class*=title]')].map(e => e.textContent.trim())")
        items = pg.evaluate("[...document.querySelectorAll('.jpm-sheet-item')].map(e => e.textContent.trim())")
        overflow = ["Action B", "Action C"] if width >= 360 else ["Action A", "Action B", "Action C"]
        check(f"{width}: ⋯ has the buttons that didn't fit", all(any(o in i for i in items) for o in overflow), items[:12])
        check(f"{width}: ⋯ has the Qurio entry", any("Explain this cell" in i for i in items))
        pg.evaluate("window.__steps = []")
        pg.locator(".jpm-sheet-item", has_text="Explain this cell").click(); pg.wait_for_timeout(300)
        check(f"{width}: menu entry runs on the cell", pg.evaluate("window.__steps") == [["test:a", last_code, {}]], pg.evaluate("window.__steps"))
        shot(pg, f"multi_actions_{width}")
        # kernel filter, removal, show always
        for x in ("a", "b", "c", "menu1"):
            pg.evaluate(f"window.jupyterapp.commands.execute('mobile-notebook:remove-cell-action', {{id: '{x}'}})")
        pg.evaluate("window.jupyterapp.commands.execute('mobile-notebook:add-cell-action', {id: 'other', label: 'Other kernel', command: 'test:b', when: {kernel: ['ir']}})")
        pg.wait_for_timeout(300)
        row = pg.evaluate(ROW)[last_code]
        check(f"{width}: removed and kernel-filtered buttons are gone", row == ["run", "x-step", "edit", "more"], row)
        pg.evaluate("window.jupyterapp.commands.execute('mobile-notebook:add-cell-action', {id: 'step', label: 'Step through this cell', command: 'test:step', show: 'always', when: {cellType: ['code']}})")
        pg.wait_for_timeout(300)
        rows = pg.evaluate(ROW)
        check(f"{width}: show 'always' puts it on every code cell", all("x-step" in r for r in rows if "run" in r), rows)
        check(f"{width}: no page errors", not errors(pg), errors(pg)[:3])

print(f"{sum(res)}/{len(res)} passed")
import sys
sys.exit(0 if all(res) else 1)
