import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/**
 * 開いたらdialogをshowModalし、閉じたら、まだつながっている直前の要素へ焦点を戻す。
 * 開いているあいだは、渡した最初のボタンへ焦点を置く。
 */
export function useModalDialog(
  open: boolean,
  initialFocusRef: RefObject<HTMLElement | null>,
) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open) {
      if (!dialog.open) {
        const active = document.activeElement;
        restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      initialFocusRef.current?.focus();
      return;
    }
    if (!dialog.open) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    const restoreFocus = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (restoreFocus?.isConnected) restoreFocus.focus();
  }, [open, initialFocusRef]);

  return dialogRef;
}
