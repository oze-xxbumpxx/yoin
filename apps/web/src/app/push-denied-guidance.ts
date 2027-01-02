function notificationTarget(userAgent: string): string {
  if (/iPhone/u.test(userAgent)) return "iPhoneの「設定」→「通知」→「yoin」で通知";
  if (/Android/u.test(userAgent)) return "端末の設定で、yoinかChromeの通知";
  return "ブラウザか端末の設定で、通知";
}

export function pushDeniedGuidance(userAgent: string, purpose: "register" | "enable"): string {
  const completion = purpose === "register" ? "してから登録してください。" : "してください。";
  return `通知が拒否されています。${notificationTarget(userAgent)}を許可${completion}`;
}
