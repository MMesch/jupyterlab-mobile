import { Cell } from "@jupyterlab/cells";
import {
  LabIcon,
  refreshIcon,
  runIcon,
  stepIntoIcon,
  stepOutIcon,
} from "@jupyterlab/ui-components";
import { StepKind } from "./protocol";

export type StepAction = "continue" | StepKind;

/** What the step controls need from the controller. */
export interface IStepHost {
  /** the steps the kernel offers */
  steps: Set<StepKind>;
  /** stopped outside the notebook (a place to name), else null */
  outside: string | null;
  /** the paused cell was edited since the stop */
  edited: boolean;
  step(kind: StepAction): void;
  again(): void;
}

/**
 * The step controls on the paused cell's head, beside its ▶ (which is Next,
 * notebook-cells.ts): Again (once edited), Continue, Out, Into, as the kernel
 * offers them. Stopped outside the notebook, the calling cell shows them, Out
 * is the main one and its ▶ is hidden (class jpm-mod-outside).
 */
export class StepControls {
  readonly node = document.createElement("div");
  private _cell: Cell | null = null;

  constructor() {
    this.node.className = "jpm-dbg-steps";
  }

  /** Show the controls on `cell` (null: nowhere). Buttons are rebuilt only when they change. */
  render(cell: Cell | null, host: IStepHost): void {
    if (this._cell && this._cell !== cell) {
      this._cell.removeClass("jpm-mod-outside");
    }
    this._cell = cell;
    const head = cell?.node.querySelector<HTMLElement>(
      ":scope > .jpm-cellhead",
    );
    if (!cell || !head) {
      this.node.remove();
      return;
    }
    cell.toggleClass("jpm-mod-outside", !!host.outside);
    const items: [string, string, LabIcon, () => void, boolean][] = [];
    if (host.edited) {
      items.push([
        "dbg-again",
        "Again: run the edited cell, pausing here",
        refreshIcon,
        () => host.again(),
        false,
      ]);
    }
    items.push([
      "dbg-continue",
      "Continue: run on to the end or the next breakpoint",
      runIcon,
      () => host.step("continue"),
      false,
    ]);
    if (host.steps.has("stepOut") || host.outside) {
      items.push([
        "dbg-out",
        "Out: run to the end of this function",
        stepOutIcon,
        () => host.step("stepOut"),
        !!host.outside,
      ]);
    }
    if (host.steps.has("stepIn")) {
      items.push([
        "dbg-in",
        "Into: step into the call on this line",
        stepIntoIcon,
        () => host.step("stepIn"),
        false,
      ]);
    }
    const key = items.map((i) => i[0] + (i[4] ? "!" : "")).join(" ");
    if (this.node.dataset.key !== key) {
      this.node.dataset.key = key;
      this.node.textContent = "";
      for (const [action, label, icon, run, primary] of items) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `jpm-cellbtn jpm-dbg-step${primary ? " jpm-mod-primary" : ""}`;
        b.dataset.action = action;
        b.title = label;
        b.setAttribute("aria-label", label.split(":")[0]);
        const span = document.createElement("span");
        icon.element({ container: span });
        b.appendChild(span);
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          run();
        });
        this.node.appendChild(b);
      }
    }
    const run = head.querySelector(".jpm-cellbtn-run");
    if (
      this.node.parentElement !== head ||
      this.node.nextElementSibling !== run
    ) {
      head.insertBefore(this.node, run);
    }
  }
}
