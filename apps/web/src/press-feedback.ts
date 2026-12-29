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

type PressKind = "primary" | "filled" | "icon" | "row" | "text";

type Press = {
  element: Element;
  kind: PressKind;
  pointerId: number | null;
  captured: boolean;
  bounds: { left: number; right: number; top: number; bottom: number };
  x: number;
  y: number;
  shownAt: number | null;
  showTimer: number;
};

const pressKinds: readonly PressKind[] = ["primary", "filled", "icon", "row", "text"];
const scalingKinds: readonly PressKind[] = ["primary", "filled", "icon"];

function colorChannels(value: string): [number, number, number, number] | null {
  const hex = /^#([\da-f]{6})$/iu.exec(value.trim());
  if (hex !== null) {
    const number = Number.parseInt(hex[1] ?? "", 16);
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255, 1];
  }
  if (!/^rgba?\(/iu.test(value.trim())) return null;
  const channels = value.match(/\d*\.?\d+/gu)?.map(Number) ?? [];
  if (channels.length < 3) return null;
  return [channels[0] ?? 0, channels[1] ?? 0, channels[2] ?? 0, channels[3] ?? 1];
}

function transparentColor(value: string): boolean {
  if (value.trim() === "" || value.trim() === "transparent") return true;
  return colorChannels(value)?.[3] === 0;
}

function visibleBackground(style: CSSStyleDeclaration): boolean {
  return !transparentColor(style.backgroundColor) || (style.backgroundImage !== "none" && style.backgroundImage !== "");
}

function visibleBorder(style: CSSStyleDeclaration): boolean {
  const widths = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
  const colors = [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor];
  return widths.some((width, index) => Number.parseFloat(width) > 0 && !transparentColor(colors[index] ?? ""));
}

function visibleSurface(style: CSSStyleDeclaration): boolean {
  return visibleBackground(style) || visibleBorder(style);
}

function accentChannels(element: Element): [number, number, number] {
  const view = element.ownerDocument.defaultView;
  const value = view?.getComputedStyle(element.ownerDocument.documentElement).getPropertyValue("--accent") ?? "";
  const channels = colorChannels(value);
  if (channels !== null) return [channels[0], channels[1], channels[2]];
  return [255, 203, 90];
}

function sameColor(left: string, right: [number, number, number]): boolean {
  const channels = colorChannels(left);
  if (channels === null) return false;
  return Math.abs(channels[0] - right[0]) <= 2 && Math.abs(channels[1] - right[1]) <= 2 && Math.abs(channels[2] - right[2]) <= 2;
}

function roundEnough(style: CSSStyleDeclaration, width: number, height: number): boolean {
  const radius = style.borderTopLeftRadius;
  if (radius.endsWith("%")) return Number.parseFloat(radius) >= 50;
  return Number.parseFloat(radius) >= Math.min(width, height) / 2 - 1;
}

function iconShape(element: Element, style: CSSStyleDeclaration): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    const classes = element.getAttribute("class") ?? "";
    return classes.includes("rounded-full") && /\bsize-(?:8|9|10|11)\b/u.test(classes);
  }
  if (rect.width > 64 || rect.height > 64) return false;
  const ratio = rect.width / rect.height;
  return ratio >= 0.75 && ratio <= 1.33 && roundEnough(style, rect.width, rect.height);
}

function segmentedRow(element: Element, view: Window): boolean {
  const parent = element.parentElement;
  if (parent === null) return false;
  const parentStyle = view.getComputedStyle(parent);
  if (!visibleBackground(parentStyle)) return false;
  if (!parentStyle.display.includes("flex") && !parentStyle.display.includes("grid")) return false;
  const rect = element.getBoundingClientRect();
  const parentRect = parent.getBoundingClientRect();
  if (rect.width === 0 || parentRect.width === 0 || rect.height > 64 || parentRect.height > 72) return false;
  const widthRatio = rect.width / parentRect.width;
  return widthRatio >= 0.2 && widthRatio <= 0.9;
}

function groupedRow(element: Element, style: CSSStyleDeclaration, view: Window): boolean {
  if (segmentedRow(element, view)) return true;
  if (visibleBackground(style)) return false;
  if (style.display !== "flex") return false;
  const rect = element.getBoundingClientRect();
  if (rect.width < 120) return false;
  let ancestor = element.parentElement;
  for (let depth = 0; ancestor !== null && depth < 4; depth += 1, ancestor = ancestor.parentElement) {
    const ancestorStyle = view.getComputedStyle(ancestor);
    if (!visibleSurface(ancestorStyle) || Number.parseFloat(ancestorStyle.borderTopLeftRadius) === 0) continue;
    const ancestorRect = ancestor.getBoundingClientRect();
    if (ancestorRect.width === 0) continue;
    const widthRatio = rect.width / ancestorRect.width;
    if (widthRatio >= 0.75 && rect.left >= ancestorRect.left - 1 && rect.right <= ancestorRect.right + 1) return true;
  }
  return false;
}

function pressKindFor(element: Element): PressKind {
  const explicit = element.getAttribute("data-press-kind");
  if (pressKinds.includes(explicit as PressKind)) return explicit as PressKind;
  const view = element.ownerDocument.defaultView;
  if (view === null) return "text";
  const style = view.getComputedStyle(element);
  if (groupedRow(element, style, view)) return "row";
  if (sameColor(style.backgroundColor, accentChannels(element))) return "primary";
  if (iconShape(element, style)) return "icon";
  if (visibleSurface(style)) return "filled";
  return "text";
}

/** 縮むと指の位置が要素の外に出る。pointer captureで離す動きを要素に残し、端のクリックを届ける。 */
function capturePointer(press: Press) {
  if (press.pointerId === null || !scalingKinds.includes(press.kind)) return;
  try {
    press.element.setPointerCapture(press.pointerId);
    press.captured = true;
  } catch {
    // 指がすでに離れたあとは取れない。見た目の反応は変えない。
  }
}

function releasePointer(press: Press) {
  if (!press.captured || press.pointerId === null) return;
  press.captured = false;
  try {
    press.element.releasePointerCapture(press.pointerId);
  } catch {
    // ブラウザがすでに解放していることがある。
  }
}

function outsideOriginalBounds(event: PointerEvent, current: Press): boolean {
  return event.clientX < current.bounds.left || event.clientX > current.bounds.right || event.clientY < current.bounds.top || event.clientY > current.bounds.bottom;
}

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
    current.element.setAttribute("data-tapped-kind", current.kind);
  }

  function hide(element: Element) {
    element.removeAttribute("data-tapped");
    element.removeAttribute("data-tapped-kind");
  }

  function cancel() {
    if (press === null) return;
    window.clearTimeout(press.showTimer);
    hide(press.element);
    releasePointer(press);
    press = null;
  }

  function onDown(event: PointerEvent) {
    cancel();
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    const element = event.target.closest(pressableSelector);
    if (element === null || element.matches('[data-no-press-feedback], :disabled, [aria-disabled="true"], :has(input:disabled)')) return;
    const pointerId = typeof event.pointerId === "number" ? event.pointerId : null;
    const rect = element.getBoundingClientRect();
    const bounds = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    const current: Press = { element, kind: pressKindFor(element), pointerId, captured: false, bounds, x: event.clientX, y: event.clientY, shownAt: null, showTimer: 0 };
    capturePointer(current);
    current.showTimer = window.setTimeout(() => show(current), showDelay);
    press = current;
  }

  function samePointer(event: PointerEvent, current: Press): boolean {
    return current.pointerId === null || event.pointerId === current.pointerId;
  }

  function onMove(event: PointerEvent) {
    if (press === null || !samePointer(event, press)) return;
    if (outsideOriginalBounds(event, press) || Math.hypot(event.clientX - press.x, event.clientY - press.y) > moveLimit) cancel();
  }

  function onCancel(event: PointerEvent) {
    if (press !== null && samePointer(event, press)) cancel();
  }

  function onUp(event: PointerEvent) {
    if (press === null || !samePointer(event, press)) return;
    const current = press;
    press = null;
    window.clearTimeout(current.showTimer);
    if (current.shownAt === null) show(current);
    const rest = Math.max(0, minVisible - (Date.now() - (current.shownAt ?? 0)));
    releases.set(current.element, window.setTimeout(() => {
      hide(current.element);
      releases.delete(current.element);
    }, rest));
  }

  const listeners = [
    ["pointerdown", onDown],
    ["pointermove", onMove],
    ["pointerup", onUp],
    ["pointercancel", onCancel],
    ["scroll", cancel],
  ] as const;
  const options = { capture: true, passive: true };
  for (const [type, listener] of listeners) target.addEventListener(type, listener as EventListener, options);

  return () => {
    for (const [type, listener] of listeners) target.removeEventListener(type, listener as EventListener, options);
    cancel();
    for (const [element, timer] of releases) {
      window.clearTimeout(timer);
      hide(element);
    }
    releases.clear();
  };
}
