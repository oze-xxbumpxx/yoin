import { useLayoutEffect, useRef } from "react";
import type { ComponentProps } from "react";

/** 書いた量に合わせて高さが伸びる入力欄。長い文を途中で隠さないために使う。 */
export function AutoGrowTextarea(props: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    element.style.height = "auto";
    // scrollHeightは枠線を含まないので足す。
    const border = element.offsetHeight - element.clientHeight;
    if (element.scrollHeight > 0) element.style.height = `${element.scrollHeight + border}px`;
  }, [props.value]);
  return <textarea ref={ref} {...props} />;
}
