import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Button } from "./button";

/**
 * 元に戻せない操作の前に、その場で確かめる区画。
 * 開いたときは「やめる」に焦点を置く。続けて押しても消えないようにするため。
 */
export function InlineConfirm({ message, confirmLabel, pending, pendingLabel, disabled = false, flat = false, onCancel, onConfirm }: {
  message: string;
  confirmLabel: string;
  pending: boolean;
  pendingLabel: ReactNode;
  disabled?: boolean;
  flat?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus({ preventScroll: true });
    // 画面の下の固定の帯に隠れないところまで送る。
    panel.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div ref={panel} role="group" aria-label={message} className={`w-full scroll-mb-28 space-y-3 text-left ${flat ? "mt-2 border-t border-border/20 pt-3" : "rounded-xl bg-secondary p-3"}`}>
      <p className="text-[13px]">{message}</p>
      <div className="grid grid-cols-2 gap-3">
        <Button ref={cancel} type="button" variant="outline" disabled={pending} onClick={onCancel}>やめる</Button>
        <Button type="button" className="bg-destructive text-background hover:brightness-105" aria-busy={pending} disabled={pending || disabled} onClick={onConfirm}>
          {pending ? pendingLabel : confirmLabel}
        </Button>
      </div>
    </div>
  );
}
