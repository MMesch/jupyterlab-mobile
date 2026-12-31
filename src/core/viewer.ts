import { closeIcon, downloadIcon } from "@jupyterlab/ui-components";

/**
 * Full-screen viewer for image outputs (matplotlib PNG/SVG, markdown images).
 * On a phone, plots are scaled down to fit the column; tapping one opens it
 * here, where "Actual size" shows it 1:1 with panning and the browser's own
 * pinch zoom works.
 */
export class ImageViewer {
  private _el: HTMLElement | null = null;
  private _previousFocus: Element | null = null;

  get isOpen(): boolean {
    return this._el !== null;
  }

  open(img: HTMLImageElement): void {
    this.close();
    this._previousFocus = document.activeElement;
    const el = document.createElement("div");
    el.className = "jpm-viewer";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Image viewer");
    el.tabIndex = -1;

    const bar = document.createElement("div");
    bar.className = "jpm-viewer-bar";

    const close = document.createElement("button");
    close.className = "jpm-viewer-btn";
    close.setAttribute("aria-label", "Close");
    closeIcon.element({ container: close });
    close.addEventListener("click", () => this.close());

    const zoom = document.createElement("button");
    zoom.className = "jpm-viewer-btn jpm-viewer-zoom";
    zoom.textContent = "Actual size";

    const dl = document.createElement("a");
    dl.className = "jpm-viewer-btn";
    dl.setAttribute("aria-label", "Download image");
    dl.href = img.src;
    dl.download = img.src.startsWith("data:image/svg")
      ? "plot.svg"
      : "plot.png";
    downloadIcon.element({ container: dl });

    bar.append(close, zoom, dl);

    const stage = document.createElement("div");
    stage.className = "jpm-viewer-stage jpm-mod-fit";
    const copy = document.createElement("img");
    copy.src = img.src;
    copy.alt = img.alt || "Output image";
    copy.draggable = false;
    stage.appendChild(copy);

    const toggle = () => {
      const fit = stage.classList.toggle("jpm-mod-fit");
      zoom.textContent = fit ? "Actual size" : "Fit to screen";
      if (!fit) {
        // Keep the centre of the image in view when zooming in.
        requestAnimationFrame(() => {
          stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
          stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
        });
      }
    };
    zoom.addEventListener("click", toggle);
    stage.addEventListener("dblclick", toggle);

    el.append(bar, stage);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    document.body.appendChild(el);
    this._el = el;
    el.focus({ preventScroll: true });
  }

  close(): void {
    if (!this._el) {
      return;
    }
    this._el.remove();
    this._el = null;
    if (this._previousFocus instanceof HTMLElement) {
      this._previousFocus.focus({ preventScroll: true });
    }
  }
}

/** The image to open for a tap, if the tap landed on an output image. */
export function imageForTap(
  target: EventTarget | null,
): HTMLImageElement | null {
  const t = target as HTMLElement | null;
  if (!t || t.tagName !== "IMG") {
    return null;
  }
  // Output images and images in rendered markdown, not icons or widgets.
  if (
    !t.closest(
      ".jp-RenderedImage, .jp-RenderedSVG, .jp-MarkdownOutput, .jp-RenderedHTMLCommon",
    ) ||
    t.closest(".jupyter-widgets, .lm-TabBar, .jp-Toolbar, button, a")
  ) {
    return null;
  }
  return t as HTMLImageElement;
}
