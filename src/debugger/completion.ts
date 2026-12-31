import {
  CompletionHandler,
  ICompletionContext,
  ICompletionProvider,
} from "@jupyterlab/completer";
import { NotebookPanel } from "@jupyterlab/notebook";
import { NotebookDebugger } from "./controller";

/**
 * Tab completion while paused (stepping): the kernel can't answer completion
 * requests while it runs the paused cell, so names come from the paused
 * frame (DAP `completions`): everything that exists at that line, in any
 * cell's editor.
 */
export class PausedFrameCompletions implements ICompletionProvider {
  readonly identifier = "jupyterlab-mobile:paused-frame";
  readonly rank = 900;

  constructor(
    private _controller: (panel: NotebookPanel) => NotebookDebugger | null,
  ) {}

  async isApplicable(context: ICompletionContext): Promise<boolean> {
    const w = context.widget;
    return w instanceof NotebookPanel && !!this._controller(w)?.canComplete;
  }

  async fetch(
    request: CompletionHandler.IRequest,
    context: ICompletionContext,
  ): Promise<CompletionHandler.ICompletionItemsReply> {
    const w = context.widget as NotebookPanel;
    const c = this._controller(w);
    const before = request.text.slice(0, request.offset);
    const lineStart = before.lastIndexOf("\n") + 1;
    const line = before.slice(lineStart);
    const targets = (await c?.completionsAt(line)) ?? [];
    // The word being completed: back from the cursor over name characters.
    const word = /[\w.]*$/.exec(line)?.[0] ?? "";
    const tail = word.includes(".")
      ? word.slice(word.lastIndexOf(".") + 1)
      : word;
    const start = request.offset - tail.length;
    return {
      start,
      end: request.offset,
      items: targets.map((t) => ({
        label: t.label,
        insertText: t.text ?? t.label,
        type: t.type,
      })),
    };
  }
}
