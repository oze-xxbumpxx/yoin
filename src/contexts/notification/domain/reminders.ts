export const reminderKinds = ["result", "payment:eve", "payment:3h", "pickup"] as const;
export type ReminderKind = typeof reminderKinds[number];
export type TicketReminderSnapshot = {
  applicationId: string;
  groupId: string;
  applicantUserId: string;
  status: "applied" | "won" | "lost" | "paid" | "picked_up";
  concertTitle: string;
  saleName: string | null;
  resultAnnouncedAt: number | null;
  paymentDeadline: number | null;
  pickupStartsAt: number | null;
};
export type DesiredReminder = {
  kind: ReminderKind;
  dedupeKey: string;
  sendAt: number;
  recoverUntil: number;
  title: string;
  body: string;
  url: string;
};

const hour = 60 * 60_000;
const jstOffset = 9 * hour;

function jstShifted(timestamp: number) {
  return new Date(timestamp + jstOffset);
}

export function japanMonthDayTime(timestamp: number) {
  const shifted = jstShifted(timestamp);
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hourText = String(shifted.getUTCHours()).padStart(2, "0");
  const minuteText = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${month}/${day} ${hourText}:${minuteText}`;
}

export function paymentEveSendAt(paymentDeadline: number) {
  const shifted = jstShifted(paymentDeadline);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - 1, 11, 0, 0, 0);
}

export function reminderDedupeKey(applicationId: string, kind: ReminderKind) {
  return `ticket:${applicationId}:${kind}`;
}

function reminderBody(snapshot: TicketReminderSnapshot) {
  return snapshot.saleName === null || snapshot.saleName === ""
    ? snapshot.concertTitle
    : `${snapshot.concertTitle} / ${snapshot.saleName}`;
}

function desired(
  snapshot: TicketReminderSnapshot, kind: ReminderKind, sendAt: number, recoverUntil: number, title: string,
): DesiredReminder {
  return {
    kind,
    dedupeKey: reminderDedupeKey(snapshot.applicationId, kind),
    sendAt,
    recoverUntil,
    title,
    body: reminderBody(snapshot),
    url: `/groups/${encodeURIComponent(snapshot.groupId)}/ticket-applications/${encodeURIComponent(snapshot.applicationId)}`,
  };
}

function desiredTicketRemindersBeforeRecoveryFilter(snapshot: TicketReminderSnapshot): DesiredReminder[] {
  const reminders: DesiredReminder[] = [];
  if (snapshot.status === "applied" && snapshot.resultAnnouncedAt !== null) {
    const sendAt = snapshot.resultAnnouncedAt;
    reminders.push(desired(snapshot, "result", sendAt, sendAt + hour,
      `結果発表は${japanMonthDayTime(snapshot.resultAnnouncedAt)}です`));
  }
  if (snapshot.status === "won" && snapshot.paymentDeadline !== null) {
    const eve = paymentEveSendAt(snapshot.paymentDeadline);
    const threeHoursBefore = snapshot.paymentDeadline - 3 * hour;
    const title = `入金期限は${japanMonthDayTime(snapshot.paymentDeadline)}です`;
    for (const [kind, sendAt] of [["payment:eve", eve], ["payment:3h", threeHoursBefore]] as const) {
      reminders.push(desired(snapshot, kind, sendAt, Math.min(sendAt + hour, snapshot.paymentDeadline), title));
    }
  }
  if (snapshot.status === "paid" && snapshot.pickupStartsAt !== null) {
    const sendAt = snapshot.pickupStartsAt;
    reminders.push(desired(snapshot, "pickup", sendAt, sendAt + hour, "受取が始まりました"));
  }
  return reminders;
}

export function desiredTicketReminders(snapshot: TicketReminderSnapshot, now: number): DesiredReminder[] {
  return desiredTicketRemindersBeforeRecoveryFilter(snapshot).filter((reminder) => now < reminder.recoverUntil);
}

export function ticketReminderAlignmentPlan(snapshot: TicketReminderSnapshot, now: number) {
  const desired = desiredTicketRemindersBeforeRecoveryFilter(snapshot);
  return {
    desired,
    insertableDedupeKeys: new Set(desired.filter((reminder) => now < reminder.recoverUntil).map((reminder) => reminder.dedupeKey)),
  };
}
