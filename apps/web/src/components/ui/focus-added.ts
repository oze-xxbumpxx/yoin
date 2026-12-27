import { flushSync } from "react-dom";

/**
 * 欄を足して、その最初の入力欄に焦点を置く。足した場所は`data-added-key`に`key`を付ける。
 * iPhoneは押した操作の中で焦点を移さないとキーボードが開かないので、先に描画を済ませる。
 */
export function addAndFocus(key: string, add: () => void) {
  flushSync(add);
  const added = document.querySelector<HTMLElement>(`[data-added-key="${key}"]`);
  added?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
  // 画面の下の固定の帯とキーボードに隠れにくいよう、中ほどへ寄せる。
  added?.scrollIntoView?.({ block: "center" });
}
