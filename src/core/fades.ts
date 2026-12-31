/**
 * Code editors scroll sideways instead of wrapping. The scrollbar is hidden,
 * so a soft fade on the edge where text is cut off shows there is more:
 * `jpm-more-left` / `jpm-more-right` on each `.cm-scroller`.
 *
 * Kept up to date on scroll (one capture listener), on resize (a
 * ResizeObserver per scroller and its content) and for new editors (a
 * MutationObserver on the shell).
 */
export class EdgeFades {
  private _resize: ResizeObserver | null = null;
  private _mutations: MutationObserver | null = null;
  private _observed = new WeakSet<Element>();
  private _pending = new Set<HTMLElement>();
  private _raf = 0;

  start(root: HTMLElement): void {
    if (this._mutations) {
      return;
    }
    this._resize = new ResizeObserver((entries) => {
      for (const e of entries) {
        const scroller = (e.target as HTMLElement).closest(".cm-scroller");
        if (scroller) {
          this._schedule(scroller as HTMLElement);
        }
      }
    });
    this._mutations = new MutationObserver(() => this._scan(root));
    this._mutations.observe(root, { childList: true, subtree: true });
    document.addEventListener("scroll", this._onScroll, true);
    this._scan(root);
  }

  stop(): void {
    document.removeEventListener("scroll", this._onScroll, true);
    this._mutations?.disconnect();
    this._mutations = null;
    this._resize?.disconnect();
    this._resize = null;
    this._observed = new WeakSet();
    document
      .querySelectorAll(".jpm-more-left, .jpm-more-right")
      .forEach((el) => el.classList.remove("jpm-more-left", "jpm-more-right"));
  }

  private _scan(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>(".cm-scroller").forEach((s) => {
      if (!this._observed.has(s)) {
        this._observed.add(s);
        this._resize?.observe(s);
        const content = s.querySelector(".cm-content");
        if (content) {
          this._resize?.observe(content);
        }
      }
      this._schedule(s);
    });
  }

  private _onScroll = (e: Event): void => {
    const t = e.target as HTMLElement;
    if (t?.classList?.contains("cm-scroller")) {
      this._schedule(t);
    }
  };

  private _schedule(s: HTMLElement): void {
    this._pending.add(s);
    if (!this._raf) {
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        for (const el of this._pending) {
          update(el);
        }
        this._pending.clear();
      });
    }
  }
}

function update(s: HTMLElement): void {
  const max = s.scrollWidth - s.clientWidth;
  s.classList.toggle("jpm-more-left", max > 1 && s.scrollLeft > 1);
  s.classList.toggle("jpm-more-right", max > 1 && s.scrollLeft < max - 1);
}
