const merchNumberFormatter = new Intl.NumberFormat("ja-JP");

export function formatMerchAmount(amount: number | null) {
  return amount === null ? "価格なし" : `¥${merchNumberFormatter.format(amount)}`;
}

export function formatMerchQuantity(quantity: number) {
  return `${merchNumberFormatter.format(quantity)}点`;
}

export function formatMerchItemQuantity(quantity: number) {
  return `× ${merchNumberFormatter.format(quantity)}`;
}

export function formatMerchTotalQuantity(quantity: number) {
  return `欲しい数 ${merchNumberFormatter.format(quantity)}`;
}

export function merchItemInitial(name: string) {
  return Array.from(name.trim())[0] ?? "";
}

export function merchImagesPausedMessage() {
  return "今月は画像を表示できません";
}
