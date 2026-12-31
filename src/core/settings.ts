import { SplitPanel, Widget } from "@lumino/widgets";

/**
 * JupyterLab's Settings editor on a phone: one column at a time. It opens
 * on the list of settings; choosing one shows its form full width, with
 * "‹ All settings" to go back. On desktop it's the usual side-by-side split
 * again (sizes restored).
 */
export class SettingsEditorAdapter {
  private _adapted = new Map<
    SplitPanel,
    { sizes: number[]; back: HTMLElement; onTap: (e: Event) => void }
  >();

  /** The Settings editor's split panel inside a document, if it is one. */
  static editorOf(w: Widget | null): SplitPanel | null {
    const content = (w as any)?.content;
    if (
      content instanceof SplitPanel &&
      content.widgets.length >= 2 &&
      content.widgets[0].hasClass("jp-PluginList")
    ) {
      return content;
    }
    return null;
  }

  attach(w: Widget | null): void {
    const split = SettingsEditorAdapter.editorOf(w);
    if (!split || this._adapted.has(split)) {
      return;
    }
    const back = document.createElement("button");
    back.type = "button";
    back.className = "jpm-settings-back";
    back.textContent = "‹ All settings";
    back.addEventListener("click", () => this._show(split, "list"));
    split.node.appendChild(back);
    const onTap = (e: Event) => {
      if ((e.target as HTMLElement).closest?.(".jp-PluginList-entry")) {
        // After JupyterLab has switched the form to the chosen settings.
        window.setTimeout(() => this._show(split, "form"), 0);
      }
    };
    split.widgets[0].node.addEventListener("click", onTap);
    this._adapted.set(split, { sizes: split.relativeSizes(), back, onTap });
    split.disposed.connect(() => this._adapted.delete(split));
    this._show(split, "list");
  }

  private _show(split: SplitPanel, view: "list" | "form"): void {
    split.toggleClass("jpm-settings-list", view === "list");
    split.toggleClass("jpm-settings-form", view === "form");
    // Hidden children take no room in a Lumino split panel.
    const [list, form] = split.widgets;
    list.setHidden(view !== "list");
    form.setHidden(view !== "form");
    split.fit();
    split.update();
    if (view === "form") {
      split.widgets[1].node.scrollTop = 0;
    }
  }

  /** The mobile layout ended: put every editor back as it was. */
  detachAll(): void {
    for (const [split, s] of this._adapted) {
      if (split.isDisposed) {
        continue;
      }
      s.back.remove();
      split.widgets[0]?.node.removeEventListener("click", s.onTap);
      split.removeClass("jpm-settings-list");
      split.removeClass("jpm-settings-form");
      split.widgets.forEach((c) => c.show());
      split.setRelativeSizes(s.sizes);
    }
    this._adapted.clear();
  }
}
