import sys, json
from harness import *
AUDIT = """() => {
  const sizes = {}; const small = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode; if (!t.textContent.trim()) continue;
    const e = t.parentElement; if (!e) continue;
    const r = e.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    let n = e, hidden = false; while (n) { if (getComputedStyle(n).display === 'none' || n.classList?.contains('lm-mod-hidden')) { hidden = true; break; } n = n.parentElement; } if (hidden) continue;
    const fs = parseFloat(cs.fontSize); sizes[fs] = (sizes[fs]||0) + 1;
    if (fs < 12) small.push(fs + 'px ' + (e.className && typeof e.className==='string' ? e.className.split(' ')[0] : e.tagName) + ' "' + t.textContent.trim().slice(0,20) + '"');
  }
  // chars that fit per code line
  const line = [...document.querySelectorAll('.jp-CodeCell .cm-content')].find(c=>c.offsetParent);
  let cpl = null;
  if (line) { const cs = getComputedStyle(line); const c = document.createElement('canvas').getContext('2d'); c.font = cs.fontSize + ' ' + cs.fontFamily; cpl = Math.floor(line.clientWidth / c.measureText('x').width); }
  const vp = document.querySelector('meta[name=viewport]').content;
  return {sizes, small: [...new Set(small)].slice(0,25), charsPerCodeLine: cpl, viewport: vp};
}"""
ios = len(sys.argv) > 1
with phone(ios=ios) as pg:
    open_doc(pg, "demo.ipynb")
    pg.wait_for_function("document.querySelector('.jpm-title-label')?.textContent==='demo.ipynb'", timeout=30000); pg.wait_for_timeout(1000)
    r = pg.evaluate(AUDIT); print("NOTEBOOK", json.dumps(r, indent=1))
    pg.locator('#jpm-nav [data-target="files"]').click(); pg.wait_for_timeout(600)
    r = pg.evaluate(AUDIT); print("FILES sizes", r["sizes"], "small", r["small"])
