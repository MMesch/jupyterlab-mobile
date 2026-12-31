/**
 * Stops outside the notebook's cells (no JupyterLab imports; tested in Node).
 *
 * A step can land in library or kernel code, e.g. xeus-python in
 * JupyterLite steps from top-level code into traitlets (issue #7). Nothing
 * in the notebook matches such a frame, so on a phone it reads as "the
 * debugger broke". By default the debugger steps out again, a few times,
 * until it is back in a cell; otherwise it says where it stopped.
 */

export interface IFrameLike {
  line: number;
  name?: string;
  source?: { path?: string; name?: string };
}

/** Index of the topmost frame that is in one of the notebook's cells, or -1. */
export function cellFrameIndex<F extends IFrameLike>(
  frames: F[],
  inCell: (path: string | undefined) => boolean,
): number {
  return frames.findIndex((f) => inCell(f.source?.path));
}

/** "traitlets.py:702" for a frame outside the notebook. */
export function placeOf(frame: IFrameLike | undefined | null): string {
  if (!frame) {
    return "unknown code";
  }
  const path = frame.source?.path ?? frame.source?.name ?? "";
  const file = path.split(/[\\/]/).pop() || frame.name || "unknown code";
  return frame.line ? `${file}:${frame.line}` : file;
}

/**
 * Whether to step out again automatically: only after a step (never at a
 * breakpoint or an exception, which the user asked for), only when no frame
 * is in a cell, and at most `limit` times in a row.
 */
export function shouldStepOut(
  reason: string,
  inNotebook: boolean,
  enabled: boolean,
  done: number,
  limit = 10,
): boolean {
  return enabled && !inNotebook && reason === "step" && done < limit;
}

/**
 * The first line of a cell that runs code (1-based): not blank, not a line
 * comment (`comment`: the marker the editor's language mode declares in its
 * `commentTokens`, none if it declares none), not an IPython magic or shell
 * escape (`ipython`: the kernel's language is Python). 0 when there is none.
 * Stepping through a cell starts paused there. No language is known here:
 * a kernel's editor mode tells it.
 */
export function firstCodeLine(
  source: string,
  comment?: string,
  ipython = false,
): number {
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || (comment && t.startsWith(comment))) {
      continue;
    }
    if (ipython && (t.startsWith("%") || t.startsWith("!"))) {
      continue;
    }
    return i + 1;
  }
  return 0;
}
