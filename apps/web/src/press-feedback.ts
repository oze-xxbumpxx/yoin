const pressableSelector = [
  "button",
  "a[href]",
  "summary",
  '[role="button"]',
  'label:has(input[type="radio"], input[type="checkbox"], input[type="file"])',
].join(", ");

/** 指を置いてから反応を出すまで。画面を送る指では光らせないための待ち時間（ミリ秒） */
const showDelay = 60;
/** 一瞬のタップでも目に見えるように、反応を残す最短の時間（ミリ秒） */
const minVisible = 140;
/** これより指が動いたら、押したのではなく画面を送ったとみなす（px） */
const moveLimit = 10;

type Press = {
  element: Element;
  x: number;
  y: number;
  shownAt: number | null;
  showTimer: number;
};

/**
 * 押せる所に、指を置いているあいだ`data-tapped`を付ける。見た目は`styles/press-feedback.css`。
 * iPhoneは`:active`とタップの色が出ないことがあるため、指の動きから自分で付ける。
 * 返り値を呼ぶと取り外す。
 */
export function installPressFeedback(target: Document): () => void {
  let press: Press | null = null;
  const releases = new Map<Element, number>();

  function show(current: Press) {
    window.clearTimeout(releases.get(current.element));
    releases.delete(current.element);
    current.shownAt = Date.now();
    current.element.setAttribute("data-tapped", "");
  }

  function cancel() {
    if (press === null) return;
    window.clearTimeout(press.showTimer);
    press.element.removeAttribute("data-tapped");
    press = null;
  }

  function onDown(event: PointerEvent) {
    cancel();
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    const element = event.target.closest(pressableSelector);
    if (element === null || element.matches(':disabled, [aria-disabled="true"], :has(input:disabled)')) return;
    const current: Press = { element, x: event.clientX, y: event.clientY, shownAt: null, showTimer: 0 };
    current.showTimer = window.setTimeout(() => show(current), showDelay);
    press = current;
  }

  function onMove(event: PointerEvent) {
    if (press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > moveLimit) cancel();
  }

  function onUp() {
    if (press === null) return;
    const current = press;
    press = null;
    window.clearTimeout(current.showTimer);
    if (current.shownAt === null) show(current);
    const rest = Math.max(0, minVisible - (Date.now() - (current.shownAt ?? 0)));
    releases.set(current.element, window.setTimeout(() => {
      current.element.removeAttribute("data-tapped");
      releases.delete(current.element);
    }, rest));
  }

  const listeners = [
    ["pointerdown", onDown],
    ["pointermove", onMove],
    ["pointerup", onUp],
    ["pointercancel", cancel],
    ["scroll", cancel],
  ] as const;
  const options = { capture: true, passive: true };
  for (const [type, listener] of listeners) target.addEventListener(type, listener as EventListener, options);

  return () => {
    for (const [type, listener] of listeners) target.removeEventListener(type, listener as EventListener, options);
    cancel();
    for (const [element, timer] of releases) {
      window.clearTimeout(timer);
      element.removeAttribute("data-tapped");
    }
    releases.clear();
  };
}
