export const ticketStatuses = ["applied", "won", "lost", "paid", "picked_up"] as const;
export type TicketStatus = typeof ticketStatuses[number];
export type TicketDisplayStatus = TicketStatus | "expired";

export function isTicketStatus(value: unknown): value is TicketStatus {
  return typeof value === "string" && (ticketStatuses as readonly string[]).includes(value);
}

export function displayTicketStatus(status: TicketStatus, paymentDeadline: number | null, now: number): TicketDisplayStatus {
  return status === "won" && paymentDeadline !== null && now >= paymentDeadline ? "expired" : status;
}

export function pickupAvailable(pickupStartsAt: number | null, now: number) {
  return pickupStartsAt !== null && now >= pickupStartsAt;
}

export function canTransitionTicketStatus(current: TicketStatus, target: TicketStatus) {
  if (current === target) return true;
  if (current === "applied") return target === "won" || target === "lost";
  if (current === "won") return target === "paid";
  if (current === "paid") return target === "picked_up";
  return false;
}
