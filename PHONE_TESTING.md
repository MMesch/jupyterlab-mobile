# Testing on a real phone (about 15 minutes)

The automated tests run in desktop Chrome pretending to be a phone. The on-screen keyboard, iOS focus rules and real touch scrolling can't be tested that way.
This checklist covers those. Note anything that fails (a screenshot plus one line is enough).

## Setup

1. Install the extension and restart Jupyter (see README).
2. Copy `ui-tests/fixtures/` (demo.ipynb, autorun.ipynb, ...) into the folder Jupyter serves.
3. Make the server reachable from the phone. On the same Wi-Fi:
   `jupyter lab --ip 0.0.0.0 --IdentityProvider.token=<some-token>`.
   Then open `http://<computer-ip>:8888/lab?token=<some-token>` on the phone.
4. Test in Safari on iPhone and in Chrome on Android if you can. Portrait first, then landscape.

## Checklist

### Layout
- [ ] It opens in the mobile layout: header, bottom bar, no menu bar.
- [ ] Rotate to landscape: the bars get slimmer and nothing is cut off.
- [ ] The notch and home bar don't cover the header or bottom bar.

### Notebook (`demo.ipynb`)
- [ ] Tap ▶ on the second code cell without selecting it first: it runs, and the page doesn't jump.
- [ ] Tap ✎ (Edit) on a cell: the keyboard opens straight away. On iOS the page must not zoom in.
- [ ] The extra-keys bar sits right above the keyboard, not behind it and not floating mid-screen.
- [ ] Type `val`, then tap **Tab**: suggestions appear. Tap one: it's inserted and the keyboard stays up.
- [ ] Type `print(`, then tap **⇧Tab**: documentation appears. Tap elsewhere: it closes.
- [ ] Tap **↶** then **↷**: your last typing is undone and redone.
- [ ] Tap **Esc**: editing ends and the keyboard closes. The bottom bar comes back.
- [ ] Tap ⋯ on a cell: the cell menu opens. Swipe it down: it closes.

### Autorun (`autorun.ipynb`)
- [ ] Tap **Autorun**, then scroll down slowly: cells run as they reach the upper part of the screen.
- [ ] Flick quickly to the bottom: the cells in between still run, in order, and it stops at the error with a message.
- [ ] Momentum scrolling feels normal (no stutter while cells run).

### Files and panels
- [ ] Files: one tap opens a file or folder.
- [ ] Long-press a file: the context menu fits the screen.
- [ ] Outline (or Chat): the panel opens full screen, and Document brings you back.

### Plots (`plots.ipynb`, needs matplotlib)
- [ ] Run the first cell: the plot fits the width. Tap it: full screen. Pinch-zoom works there.

### Settings
- [ ] More → Text size A+ twice: code and text get bigger. Reload: still bigger.
- [ ] More → Switch to desktop layout: the desktop UI appears with a "Mobile layout" button, which brings you back.

## Reporting

For each failure: device and browser (e.g. "iPhone 15, Safari 18"), the checklist line, and what happened.
