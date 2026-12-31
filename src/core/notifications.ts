import { Notification } from "@jupyterlab/apputils";
import { closeIcon } from "@jupyterlab/ui-components";
import { IMobileMenuItem, IMobileMenuSection } from "../tokens";

/**
 * JupyterLab's notifications on a phone.
 *
 * Short messages show as compact toasts under the header (style/base.css).
 * Messages that ask for an answer (a tour's "Try the Welcome Tour" with its
 * buttons, news) would sit over the first cells, so on a phone they are
 * kept behind the header's bell instead, with a quiet count. Warnings and
 * errors still show as toasts.
 * JupyterLab's notification center (in the status bar, hidden on phones)
 * holds the same list.
 */

type INotification = Notification.INotification;

/** Whether it asks for an answer: it has buttons, or stays until closed. */
function asksForAnswer(n: INotification): boolean {
  return (n.options.actions?.length ?? 0) > 0 || n.options.autoClose === false;
}

/** Notifications kept for More: those that ask for an answer, unless they
 * are a warning or an error (those still show as toasts). Like
 * JupyterLab's notification center, More lists them until dismissed, also
 * after their toast would have closed. */
export function keptNotifications(): INotification[] {
  return Notification.manager.notifications.filter(
    (n) =>
      asksForAnswer(n) &&
      n.type !== "warning" &&
      n.type !== "error" &&
      n.type !== "in-progress",
  );
}

let style: HTMLStyleElement | null = null;

/**
 * Hide the toasts of kept notifications on phones (each toast's element id
 * is its notification's id). Call when the notifications change.
 */
export function hideKeptToasts(): void {
  if (!style) {
    style = document.createElement("style");
    style.id = "jpm-kept-notifications";
    document.head.appendChild(style);
  }
  // Once kept, always hidden: a dismissed one's toast would otherwise show
  // again while it closes.
  for (const n of keptNotifications()) {
    keptIds.add(n.id);
  }
  if (keptIds.size > 200) {
    keptIds = new Set([...keptIds].slice(-100));
  }
  style.textContent = [...keptIds]
    .map(
      (id) =>
        `body.jp-mod-mobile .Toastify__toast[id="${id.replace(/["\\]/g, "\\$&")}"] { display: none !important; }`,
    )
    .join("\n");
}

let keptIds = new Set<string>();

/** Answer a notification's action as its toast would: the toast closes
 * unless the action calls preventDefault(). */
function runAction(n: INotification, action: Notification.IAction): void {
  const event = new MouseEvent("click", { cancelable: true });
  try {
    action.callback(event);
  } finally {
    if (!event.defaultPrevented) {
      Notification.dismiss(n.id);
    }
  }
}

/** The bell's list: each notification, its actions, and a way to dismiss
 * it. */
export function notificationSection(): IMobileMenuSection | null {
  const kept = keptNotifications();
  if (!kept.length) {
    return null;
  }
  const items: IMobileMenuItem[] = [];
  for (const n of kept) {
    const actions = n.options.actions ?? [];
    const dismiss = {
      icon: closeIcon,
      label: "Dismiss",
      action: () => Notification.dismiss(n.id),
    };
    if (!actions.length) {
      items.push({
        label: n.message,
        trailing: dismiss,
        action: () => Notification.dismiss(n.id),
      });
      continue;
    }
    items.push({
      label: n.message,
      detail: actions.map((a) => a.label).join(" · "),
      trailing: dismiss,
      // The first action, as the toast's first button.
      action: () => runAction(n, actions[0]),
    });
    for (const a of actions.slice(1)) {
      items.push({
        label: `↳ ${a.label}`,
        detail: a.caption,
        action: () => runAction(n, a),
      });
    }
  }
  return { title: "Notifications", items };
}
