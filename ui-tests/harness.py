"""Shared helpers for the mobile-layout tests."""
import json, os, time
from contextlib import contextmanager
from playwright.sync_api import sync_playwright

# Configure with environment variables (defaults suit ui-tests/run_all.sh):
#   JUPYTER_BASE  server URL, started with no token  (http://localhost:8899)
#   CHROME_PATH   a Chrome/Chromium binary; unset = Playwright's own Chromium
#   SHOTS_DIR     where screenshots go             (ui-tests/screenshots)
HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.environ.get("JUPYTER_BASE", "http://localhost:8899").rstrip("/")
SHOTS = os.environ.get("SHOTS_DIR", os.path.join(HERE, "screenshots"))
CHROME = os.environ.get("CHROME_PATH") or None
os.makedirs(SHOTS, exist_ok=True)
SETTINGS = os.environ.get("JUPYTERLAB_SETTINGS_DIR") or os.path.expanduser("~/.jupyter/lab/user-settings")
IPHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
             "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")


def write_setting(plugin, data):
    pkg, name = plugin.split(":")
    d = os.path.join(SETTINGS, pkg)
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, name + ".jupyterlab-settings"), "w") as f:
        json.dump(data, f)


def set_theme(theme):
    write_setting("@jupyterlab/apputils-extension:themes", {"theme": theme})


def set_mobile(**kw):
    write_setting("jupyterlab-mobile:plugin", kw)


@contextmanager
def phone(width=390, height=844, ios=False, scale=2):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        kw = dict(viewport={"width": width, "height": height}, device_scale_factor=scale,
                  is_mobile=True, has_touch=True)
        if ios:
            kw["user_agent"] = IPHONE_UA
        ctx = b.new_context(**kw)
        # Record every toast message (they disappear after ~2 s).
        ctx.add_init_script(TOAST_RECORDER)
        pg = ctx.new_page()
        # JPM_SLOW=4: a CPU 4x slower, as on CI runners (races show up here too)
        if os.environ.get("JPM_SLOW"):
            ctx.new_cdp_session(pg).send("Emulation.setCPUThrottlingRate", {"rate": float(os.environ["JPM_SLOW"])})
        pg.logs = []
        # The URL for errors, so known upstream ones can be told apart.
        pg.on("console", lambda m: pg.logs.append(
            f"{m.type}: {m.text}" + (f" @ {m.location.get('url', '')}" if m.type == "error" else "")))
        pg.on("pageerror", lambda e: pg.logs.append(f"PAGEERROR {e} :: {(e.stack or '')[:600]}"))
        try:
            yield pg
        finally:
            b.close()


TOAST_RECORDER = """
window.__toasts = [];
new MutationObserver(() => {
  // JupyterLab's notifications (the extension's status messages use them too).
  for (const t of document.querySelectorAll('.Toastify__toast-body')) {
    const text = t.textContent.trim();
    if (text && !window.__toasts.includes(text)) window.__toasts.push(text);
  }
}).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
"""


def toasts(pg):
    return pg.evaluate("window.__toasts || []")


def open_doc(pg, path, wait=".jp-mod-mobile", settle=2500):
    pg.goto(f"{BASE}/lab/tree/{path}")
    pg.wait_for_selector("body.jp-mod-mobile", state="attached", timeout=40000)
    pg.wait_for_timeout(settle)


def shot(pg, name):
    pg.screenshot(path=f"{SHOTS}/{name}.png")


# JupyterLab 4.7 itself throws this when a notebook opens from a /lab/tree
# link at phone width (reproduced with this extension disabled).
KNOWN_UPSTREAM = ["Cannot read properties of null (reading 'observe')",
                  # Fonts and map tiles from the internet, blocked in sandboxed CI.
                  "Failed to load resource: net::ERR_TUNNEL_CONNECTION_FAILED",
                  # JupyterGIS's SQL wasm file is missing from its package here
                  # (404); it then falls back to another way of loading it.
                  "sql-wasm-browser.wasm",
                  "wasm streaming compile failed",
                  "falling back to ArrayBuffer instantiation",
                  "both async and sync fetching of the wasm failed"]


def errors(pg):
    return [l for l in pg.logs if ("PAGEERROR" in l or l.startswith("error"))
            and not any(k in l for k in KNOWN_UPSTREAM)]


def overflow(pg):
    """Elements wider than the viewport that are not inside a scroll container."""
    return pg.evaluate("""() => {
      const vw = innerWidth, out = [];
      for (const e of document.querySelectorAll('body *')) {
        const r = e.getBoundingClientRect();
        if (!r.width || !e.offsetParent) continue;
        if (r.right > vw + 1 || r.left < -1) {
          let p = e.parentElement, clipped = false;
          while (p) { const o = getComputedStyle(p).overflowX; if (o !== 'visible' && p.getBoundingClientRect().right <= vw + 1) { clipped = true; break; } p = p.parentElement; }
          if (!clipped) out.push(e.tagName + '.' + String(e.className).slice(0, 60) + ' right=' + Math.round(r.right));
        }
      }
      return out.slice(0, 15);
    }""")


def set_edit(pg, on):
    """Edit or read the notebook (there is no Edit button: a long press on a
    cell edits it, the cell's ✓ reads again); through the layout's command."""
    if pg.evaluate("document.body.classList.contains('jpm-mod-keyboard')"):
        # Typing: the keyboard bar covers the notebook bar; Esc closes it.
        pg.locator('.jpm-key', has_text="Esc").first.dispatch_event("pointerdown")
        pg.wait_for_timeout(500)
    if editing(pg) != on:
        pg.evaluate(f"window.jupyterapp.commands.execute('mobile-layout:edit-notebook', {{on: {str(on).lower()}}})")
        pg.wait_for_timeout(400)


def editing(pg):
    return pg.evaluate("!!window.jupyterapp.shell.currentWidget?.hasClass?.('jpm-mod-editing')")


def add_cell(pg):
    """Add a cell at the end, the editing way: Edit on, then JupyterLab's
    "Click to add a cell"."""
    set_edit(pg, True)
    pg.locator(".jp-Notebook-footer:visible").first.click()
    pg.wait_for_timeout(500)
