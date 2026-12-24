import type { ErasureLostCounts, ErasureTarget } from "../../erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { reminderDedupeKey, reminderKinds } from "./domain/reminders.ts";

export type TicketReminderErasureScope = {
  applicationIds: readonly string[];
  mode: "cancel" | "delete";
};

export type NotificationErasurePreview = Pick<ErasureLostCounts, "reminders" | "pushSubscriptions">;

export function notificationErasure({ db }: { db: GroupDatabase }) {
  /**
   * 申込に結び付く予約を片づける文を返す。冪等: 同じ文を2回流しても結果は変わらない。
   * mode が "cancel" のときは scheduled・held・sending を canceled にし、dedupe_key を history:<予約ID> へ移す。
   * mode が "delete" のとき（退会）は行ごと消す。送信結果も先に消すので外部キーの連鎖に依存しない。
   */
  function cancelTicketReminderStatements(scope: TicketReminderErasureScope): GroupStatement[] {
    if (scope.applicationIds.length === 0) return [];
    // D1は1文に結べる値が100個まで。申込の数に寄らず1個に収めるため、キーの列をJSON1個にしてjson_eachで開く
    const keys = JSON.stringify(scope.applicationIds.flatMap((applicationId) =>
      reminderKinds.map((kind) => reminderDedupeKey(applicationId, kind))));
    const keySet = "SELECT value FROM json_each(?)";
    if (scope.mode === "delete") {
      return [
        db.prepare(`DELETE FROM notification_reminder_deliveries WHERE reminder_id IN (
          SELECT id FROM notification_reminders WHERE dedupe_key IN (${keySet}))`).bind(keys),
        db.prepare(`DELETE FROM notification_reminders WHERE dedupe_key IN (${keySet})`).bind(keys),
      ];
    }
    return [
      db.prepare(`UPDATE notification_reminders
        SET status = 'canceled', claimed_at = NULL, retry_at = NULL, dedupe_key = 'history:' || id
        WHERE dedupe_key IN (${keySet}) AND status IN ('scheduled', 'held', 'sending')`).bind(keys),
    ];
  }

  /**
   * notification文脈の段の文を返す。退会だけ本人の予約・送信結果・通知先を消し、解散と外す・抜けるでは空を返す。
   * 冪等: 消す対象は「残っている行だけ」なので、2回流しても結果は同じ。
   */
  function statements(target: ErasureTarget): GroupStatement[] {
    if (target.kind !== "withdraw") return [];
    return [
      db.prepare(`DELETE FROM notification_reminder_deliveries WHERE reminder_id IN (
        SELECT id FROM notification_reminders WHERE user_id = ?)`).bind(target.userId),
      db.prepare("DELETE FROM notification_reminders WHERE user_id = ?").bind(target.userId),
      db.prepare("DELETE FROM notification_push_subscriptions WHERE user_id = ?").bind(target.userId),
    ];
  }

  /**
   * 退会で消える予約と通知先の件数を返す。条件は statements と同じ user_id の絞り込み。
   */
  async function preview(target: ErasureTarget): Promise<NotificationErasurePreview> {
    if (target.kind !== "withdraw") return { reminders: 0, pushSubscriptions: 0 };
    const reminders = await db.prepare("SELECT COUNT(*) AS count FROM notification_reminders WHERE user_id = ?")
      .bind(target.userId).first<{ count: number }>();
    const subscriptions = await db.prepare("SELECT COUNT(*) AS count FROM notification_push_subscriptions WHERE user_id = ?")
      .bind(target.userId).first<{ count: number }>();
    return { reminders: reminders?.count ?? 0, pushSubscriptions: subscriptions?.count ?? 0 };
  }

  return { cancelTicketReminderStatements, statements, preview };
}
