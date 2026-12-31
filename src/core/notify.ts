import { Notification } from "@jupyterlab/apputils";

let last: string | null = null;

/**
 * A short status message ("Running 3 cells above first…") through
 * JupyterLab's own notifications: on a phone it shows as a compact toast
 * under the header (style/base.css), on desktop as JupyterLab shows it.
 * Each one replaces the previous one and leaves the notification list once
 * it has closed, so status messages don't pile up there.
 */
export function notify(
  text: string,
  options: { duration?: number } = {},
): void {
  const duration = options.duration ?? 2000;
  if (last) {
    Notification.dismiss(last);
  }
  const id = Notification.emit(text, "default", { autoClose: duration });
  last = id;
  window.setTimeout(() => {
    Notification.dismiss(id);
    if (last === id) {
      last = null;
    }
  }, duration + 1000);
}
