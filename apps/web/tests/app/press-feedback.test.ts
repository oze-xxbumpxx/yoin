// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installPressFeedback } from "../../src/press-feedback";

function pointer(element: Element, type: string, x = 0, y = 0) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(event, "isPrimary", { value: true });
  element.dispatchEvent(event);
}

describe("installPressFeedback", () => {
  let uninstall: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<button id="on"><span>押す</span></button><button id="off" disabled>無効</button><label id="label"><input type="file" disabled>写真</label>';
    uninstall = installPressFeedback(document);
  });
  afterEach(() => {
    uninstall();
    vi.useRealTimers();
  });
  const button = (id: string) => document.getElementById(id) as HTMLElement;
  const tapped = (id: string) => button(id).hasAttribute("data-tapped");

  it("一瞬のタップでも、しばらく反応を残してから外す", () => {
    const label = button("on").firstElementChild as Element;
    pointer(label, "pointerdown");
    pointer(label, "pointerup");
    expect(tapped("on")).toBe(true);
    vi.advanceTimersByTime(139);
    expect(tapped("on")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tapped("on")).toBe(false);
  });

  it("指が動いたら、画面を送ったとみなして反応を出さない", () => {
    pointer(button("on"), "pointerdown");
    pointer(button("on"), "pointermove", 0, 20);
    vi.advanceTimersByTime(500);
    pointer(button("on"), "pointerup", 0, 20);
    expect(tapped("on")).toBe(false);
  });

  it("ブラウザが指の操作を取り消したら、反応を外す", () => {
    pointer(button("on"), "pointerdown");
    vi.advanceTimersByTime(60);
    expect(tapped("on")).toBe(true);
    pointer(button("on"), "pointercancel");
    expect(tapped("on")).toBe(false);
  });

  it("押せないボタンには反応を出さない", () => {
    pointer(button("off"), "pointerdown");
    vi.advanceTimersByTime(60);
    expect(tapped("off")).toBe(false);
  });

  it("中の入力が押せない札には反応を出さない", () => {
    pointer(button("label"), "pointerdown");
    vi.advanceTimersByTime(60);
    expect(tapped("label")).toBe(false);
  });
});
