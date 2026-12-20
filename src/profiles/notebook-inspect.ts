import { NotebookPanel } from '@jupyterlab/notebook';

/**
 * Tap a name in code to see what it is: an inspect request (detail level 0)
 * for the word under the cursor, answered in a small bubble near it until
 * the next tap. Works with any kernel that answers inspect requests.
 */
export class TapInspector {
  private _panel: NotebookPanel | null = null;
  private _bubble: HTMLElement | null = null;
  private _token = 0;

  constructor(private _enabled: () => boolean) {}

  attach(panel: NotebookPanel): void {
    if (this._panel === panel) {
      return;
    }
    this.detach();
    this._panel = panel;
    panel.node.addEventListener('pointerup', this._onTap);
    document.addEventListener('pointerdown', this._onAnyDown, true);
    document.addEventListener('keydown', this._hide, true);
  }

  detach(): void {
    this._panel?.node.removeEventListener('pointerup', this._onTap);
    document.removeEventListener('pointerdown', this._onAnyDown, true);
    document.removeEventListener('keydown', this._hide, true);
    this._panel = null;
    this._hide();
  }

  private _onAnyDown = (e: PointerEvent): void => {
    if (!(e.target as HTMLElement)?.closest?.('.jpm-inspect')) {
      this._hide();
    }
  };

  private _hide = (): void => {
    this._token++;
    this._bubble?.remove();
    this._bubble = null;
  };

  private _onTap = (e: PointerEvent): void => {
    if (!this._enabled() || !(e.target as HTMLElement)?.closest?.('.jp-CodeCell .cm-content')) {
      return;
    }
    // Let the editor place the cursor first.
    window.setTimeout(() => void this._inspect(), 60);
  };

  private async _inspect(): Promise<void> {
    const panel = this._panel;
    const cell = panel?.content.activeCell;
    const editor = cell?.editor;
    const kernel = panel?.sessionContext.session?.kernel;
    if (!panel || !cell || cell.model.type !== 'code' || !editor || !kernel) {
      return;
    }
    const code = cell.model.sharedModel.getSource();
    const pos = editor.getCursorPosition();
    let offset = editor.getOffsetAt(pos);
    const word = /[\w.]/;
    // Only on a name: a character of one just before or after the cursor.
    if (!word.test(code[offset - 1] ?? '') && !word.test(code[offset] ?? '')) {
      return;
    }
    // Inspect just the tapped name (with its dotted prefix, e.g. `df.shape`),
    // not the code around it: inside a call's parentheses kernels would
    // describe the function being called instead.
    let start = offset;
    while (start > 0 && word.test(code[start - 1])) {
      start--;
    }
    while (offset < code.length && /\w/.test(code[offset])) {
      offset++;
    }
    const name = code.slice(start, offset).replace(/^\.+|\.+$/g, '');
    if (!/^[A-Za-z_]/.test(name)) {
      return;
    }
    const token = ++this._token;
    let reply;
    try {
      reply = await kernel.requestInspect({ code: name, cursor_pos: name.length, detail_level: 0 });
    } catch {
      return;
    }
    const content = reply.content as any;
    if (token !== this._token || content.status !== 'ok' || !content.found) {
      return;
    }
    const text = summarize(String(content.data?.['text/plain'] ?? ''));
    if (!text) {
      return;
    }
    const coords = editor.getCoordinateForPosition(editor.getPositionAt(offset)!);
    if (!coords) {
      return;
    }
    this._show(text, coords.left, coords.top, coords.bottom);
  }

  private _show(text: string, x: number, top: number, bottom: number): void {
    this._bubble?.remove();
    const el = document.createElement('div');
    el.className = 'jpm-inspect';
    el.setAttribute('role', 'tooltip');
    el.textContent = text;
    document.body.appendChild(el);
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x - 16, window.innerWidth - r.width - 8));
    // Below the line if there is room, else above it.
    const below = bottom + 6 + r.height < window.innerHeight - 120;
    el.style.left = `${left}px`;
    el.style.top = `${below ? bottom + 6 : Math.max(8, top - r.height - 6)}px`;
    this._bubble = el;
  }
}

/** The essentials of an inspect answer: type and signature, not the docs. */
export function summarize(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (!text) {
    return '';
  }
  const lines = text.split('\n').map(l => l.trimEnd());
  if (lines.length <= 3 && text.length <= 200) {
    return text;
  }
  const keep = lines.filter(l =>
    /^(Type|Signature|Init signature|String form|Length|File):/.test(l)
  );
  const picked = (keep.length ? keep : lines.slice(0, 2))
    .slice(0, 3)
    .map(l => l.replace(/\s{2,}/g, ' '));
  const out = picked.join('\n');
  return out.length > 240 ? out.slice(0, 239) + '…' : out;
}
