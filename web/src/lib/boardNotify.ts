let sessionNotificationAsked = false;

export function tabUnfocused(): boolean {
  if (typeof document === "undefined") return false;
  return document.hidden || !document.hasFocus();
}

export function prepareBoardReplyNotification(): void {
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "default" || sessionNotificationAsked) return;
  sessionNotificationAsked = true;
  void Notification.requestPermission();
}

export function notifyBoardReply(taskTitle: string): void {
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  if (!tabUnfocused()) return;
  const title = taskTitle.trim() || "タスク";
  try {
    new Notification(title, { body: "返答が届いた" });
  } catch {
    /* ignore */
  }
}