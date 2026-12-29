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

  it("押下表示を外した引きずる部品には反応を出さない", () => {
    document.body.innerHTML = '<button id="drag" data-no-press-feedback>引きずる</button>';
    pointer(button("drag"), "pointerdown");
    vi.advanceTimersByTime(60);
    expect(tapped("drag")).toBe(false);
  });

  it("主なボタンはprimary、地のあるボタンはfilled、文字だけはtextに分ける", () => {
    document.documentElement.style.setProperty("--accent", "#FFCB5A");
    document.body.innerHTML = '<button id="primary" style="background-color: rgb(255, 203, 90)">主</button><button id="filled" style="background-color: rgb(51, 55, 71)">地</button><button id="plain">文字</button>';
    for (const [id, kind] of [["primary", "primary"], ["filled", "filled"], ["plain", "text"]] as const) {
      pointer(button(id), "pointerdown");
      vi.advanceTimersByTime(60);
      expect(button(id).getAttribute("data-tapped-kind")).toBe(kind);
      pointer(button(id), "pointercancel");
    }
  });

  it("丸いアイコンはiconに分ける", () => {
    document.body.innerHTML = '<button id="round" class="grid size-11 place-items-center rounded-full">＋</button>';
    pointer(button("round"), "pointerdown");
    vi.advanceTimersByTime(60);
    expect(button("round").getAttribute("data-tapped-kind")).toBe("icon");
  });

  it("札の中の行はrowに分ける", () => {
    document.body.innerHTML = '<div id="card" style="background-color: rgb(39, 42, 55); border-radius: 16px"><button id="row" style="display: flex; background-color: transparent">行</button></div>';
    const card = button("card");
    const row = button("row");
    card.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 96, width: 300, height: 96, toJSON: () => ({}) }) as DOMRect;
    row.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 48, width: 300, height: 48, toJSON: () => ({}) }) as DOMRect;
    pointer(row, "pointerdown");
    vi.advanceTimersByTime(60);
    expect(row.getAttribute("data-tapped-kind")).toBe("row");
  });

  it("切り替えの区切りはrowに分ける", () => {
    document.body.innerHTML = '<div id="segment" style="display: grid; background-color: rgb(51, 55, 71)"><button id="choice">これから</button><button>過去</button></div>';
    const segment = button("segment");
    const choice = button("choice");
    segment.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 52, width: 300, height: 52, toJSON: () => ({}) }) as DOMRect;
    choice.getBoundingClientRect = () => ({ x: 4, y: 4, left: 4, top: 4, right: 148, bottom: 48, width: 144, height: 44, toJSON: () => ({}) }) as DOMRect;
    pointer(choice, "pointerdown");
    vi.advanceTimersByTime(60);
    expect(choice.getAttribute("data-tapped-kind")).toBe("row");
  });

  it("指定した形はclassや色より優先する", () => {
    document.body.innerHTML = '<button id="marked" data-press-kind="text" style="background-color: rgb(255, 203, 90)">文字扱い</button>';
    pointer(button("marked"), "pointerdown");
    vi.advanceTimersByTime(60);
    expect(button("marked").getAttribute("data-tapped-kind")).toBe("text");
  });
});
