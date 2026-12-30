"""Visual stability: selecting a cell, selecting another, entering and
leaving edit mode, running a cell. Nothing that was on screen should move,
change size or swap places; things may only appear or disappear in place.

Measures every cell's box, prompt, editor, output, rendered markdown and
buttons before and after each step, relative to the notebook's content (so
scrolling isn't counted), and reports anything that moved by more than 1px.
"""
import sys

from harness import *

res = []


def check(name, ok, detail=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail != "" else ""))


MEASURE = """(() => {
  const w = window.jupyterapp.shell.currentWidget;
  const nb = w.content;
  const origin = nb.node.querySelector('.jp-WindowedPanel-viewport').getBoundingClientRect();
  const out = {};
  const box = (key, el) => {
    if (!el || !el.isConnected) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    out[key] = [Math.round(r.left - origin.left), Math.round(r.top - origin.top), Math.round(r.width), Math.round(r.height)];
  };
  nb.widgets.forEach((c, i) => {
    const n = c.node;
    box(`${i}:cell`, n);
    box(`${i}:prompt`, n.querySelector('.jp-InputPrompt'));
    box(`${i}:editor`, n.querySelector('.jp-InputArea-editor'));
    box(`${i}:markdown`, n.querySelector('.jp-MarkdownOutput'));
    box(`${i}:output`, n.querySelector('.jp-OutputArea'));
    for (const b of n.querySelectorAll('.jpm-cellhead button')) {
      const kind = (b.className.match(/jpm-cellbtn-(run|edit|more|x-[\\w-]+)/) || [])[1];
      if (kind) box(`${i}:btn-${kind}`, b);
    }
  });
  // The bars: a button that stays (same label) must stay where it was.
  for (const bar of document.querySelectorAll('.jpm-bar, .jpm-cellbar, .jpm-header')) {
    for (const b of bar.querySelectorAll('button')) {
      const name = (b.getAttribute('aria-label') || b.title || b.textContent || '').trim().slice(0, 24);
      if (name) { const r = b.getBoundingClientRect(); if (r.width) out[`bar:${name}`] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }
    }
  }
  return out;
})()"""


def moved(before, after, ignore=()):
    """Elements present in both whose box changed (more than 1px)."""
    out = {}
    for k, a in before.items():
        if k in after and not any(k.startswith(p) for p in ignore):
            b = after[k]
            if any(abs(x - y) > 1 for x, y in zip(a, b)):
                out[k] = (a, b)
    return out


def step(pg, label, action, ignore=()):
    before = pg.evaluate(MEASURE)
    action()
    pg.wait_for_timeout(700)
    after = pg.evaluate(MEASURE)
    m = moved(before, after, ignore)
    check(f"{label}: nothing moves", not m, m)
    return before, after


def tap_cell(pg, i, where="prompt"):
    sel = {".prompt": ".jp-InputPrompt", "prompt": ".jp-InputPrompt", "md": ".jp-MarkdownOutput"}[where]
    pt = pg.evaluate(f"""(() => {{ const n = window.jupyterapp.shell.currentWidget.content.widgets[{i}].node;
        const el = n.querySelector('{sel}') || n; const r = el.getBoundingClientRect();
        return [r.left + Math.min(20, r.width / 2), r.top + Math.min(12, r.height / 2)]; }})()""")
    pg.touchscreen.tap(pt[0], pt[1])


for width in (390, 1280):
    with phone(width=width, height=844 if width == 390 else 800) as pg:
        label = "phone" if width == 390 else "desktop"
        pg.goto(f"{BASE}/lab/workspaces/stability-{width}")
        pg.wait_for_selector("#jp-main-dock-panel", state="attached", timeout=40000)
        pg.wait_for_timeout(1500)
        pg.evaluate("void window.jupyterapp.commands.execute('filebrowser:open-path', {path: 'demo.ipynb'})")
        pg.wait_for_function("window.jupyterapp.shell.currentWidget?.context?.path === 'demo.ipynb'", timeout=30000)
        pg.wait_for_function("window.jupyterapp.shell.currentWidget.sessionContext.session?.kernel?.status === 'idle'", timeout=60000)
        pg.wait_for_timeout(1200)
        # Dismiss JupyterLab's notifications (a tour's prompts); removing their
        # container would stop later ones from showing.
        pg.evaluate("window.jupyterapp.commands.execute('apputils:dismiss-notification', {})")
        # Start with the first code cell selected in command mode, as after opening.
        # Start from no outputs (other suites may have run this notebook).
        pg.evaluate("window.jupyterapp.commands.execute('notebook:clear-all-cell-outputs')")
        pg.wait_for_timeout(300)
        pg.evaluate("(() => { const nb = window.jupyterapp.shell.currentWidget.content; nb.activeCellIndex = 0; nb.mode = 'command'; })()")
        pg.wait_for_timeout(400)

        mobile = width == 390
        if mobile:
            # Reading (the default): a tap selects nothing, so nothing changes.
            step(pg, f"{label}: reading: tap a code cell", lambda: tap_cell(pg, 2))
            check(f"{label}: reading: the tap selected nothing",
                  not pg.evaluate("window.jupyterapp.shell.currentWidget.content.widgets[2].hasClass('jp-mod-active')"))
            step(pg, f"{label}: reading: tap a markdown cell", lambda: tap_cell(pg, 3, "md"))
            # Edit on: the cells don't move.
        if mobile:
            step(pg, f"{label}: Edit on", lambda: set_edit(pg, True))
        select = lambda i: pg.evaluate(f"window.jupyterapp.shell.currentWidget.content.activeCellIndex = {i}")
        step(pg, f"{label}: editing: select a code cell", lambda: tap_cell(pg, 2))
        step(pg, f"{label}: editing: select another code cell", lambda: tap_cell(pg, 4))
        step(pg, f"{label}: editing: select a markdown cell", lambda: select(3))
        if width == 390:
            # The selected markdown cell's ⋯ must not cover its text.
            select(0); pg.wait_for_timeout(500)
            overlap = pg.evaluate("""(() => {
              const n = window.jupyterapp.shell.currentWidget.content.widgets[0].node;
              const head = n.querySelector('.jpm-cellhead'); if (!head || getComputedStyle(head).display === 'none') return 'no buttons';
              const h = head.getBoundingClientRect(); const hits = [];
              const walker = document.createTreeWalker(n.querySelector('.jp-MarkdownOutput'), NodeFilter.SHOW_TEXT);
              let t; while ((t = walker.nextNode())) { if (!t.textContent.trim()) continue;
                const r = document.createRange(); r.selectNodeContents(t);
                for (const b of r.getClientRects()) if (b.right > h.left && b.left < h.right && b.bottom > h.top && b.top < h.bottom) hits.push(t.textContent.trim().slice(0, 20)); }
              return hits; })()""")
            check(f"{label}: a selected markdown cell's ⋯ covers none of its text", overlap == [], overlap)
            shot(pg, "stability_markdown_selected")
        step(pg, f"{label}: editing: select a code cell after markdown", lambda: tap_cell(pg, 1))
        if mobile:
            step(pg, f"{label}: Edit off", lambda: set_edit(pg, False))
        select(1)
        # Running a cell: its output may appear below; nothing above may move.
        before = pg.evaluate(MEASURE)
        pg.evaluate("window.jupyterapp.commands.execute('notebook:run-cell')")
        pg.wait_for_timeout(1500)
        after = pg.evaluate(MEASURE)
        above = {k: v for k, v in moved(before, after).items() if int(k.split(':')[0]) <= 1 and not k.endswith(':cell')}
        check(f"{label}: running a cell moves nothing in it or above it", not above, above)
        shot(pg, f"stability_{label}")
        check(f"{label}: no page errors", not errors(pg), errors(pg)[:3])

print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
