import type { MerchDraft } from "./merch-api";
import { RegistrationError } from "./registration";
import type { ConcertDetail } from "./registration";

const merchNumberFormatter = new Intl.NumberFormat("ja-JP");
const merchPriceMax = 999_999;
const merchPriceError = "価格は0〜999,999円で入力してください。";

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
  return "今月は写真を表示できません";
}

export function parseMerchPrice(value: string): { price: number | null; error: string | null } {
  const trimmed = value.trim();
  if (trimmed === "") return { price: null, error: null };
  if (!/^\d+$/u.test(trimmed)) return { price: null, error: merchPriceError };
  const price = Number(trimmed);
  if (!Number.isSafeInteger(price) || price > merchPriceMax) return { price: null, error: merchPriceError };
  return { price, error: null };
}

export function merchImageLimitError(error: unknown) {
  return error instanceof RegistrationError && error.code === "limit_reached";
}

export function merchDraftMatchesConcert(draft: MerchDraft, concert: ConcertDetail) {
  if (draft.owner.kind === "concert") return draft.owner.id === concert.id;
  return concert.tour?.id === draft.owner.id;
}

export function createMerchPreviewUrl(blob: Blob) {
  try {
    return typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
}
