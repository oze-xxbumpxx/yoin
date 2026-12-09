import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import type { HeldReminder } from "./registration";
import { ActionProgress, detailClass, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { formatJapanDateTime } from "./ticket-utils";

const kindLabels: Record<string, string> = {
  result: "結果発表",
  "payment:eve": "入金期限（前日）",
  "payment:3h": "入金期限（3時間前）",
  pickup: "受取開始",
  unknown: "期限",
};

export function HeldReminders() {
  const { groupId = "" } = useParams();
  const account = useAccount();
  const api = account?.api ?? null;
  const [reminders, setReminders] = useState<HeldReminder[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (api === null || groupId === "") return;
    let active = true;
    void api.heldReminders(groupId).then((rows) => {
      if (active) {
        setReminders(rows);
        setLoadError(null);
      }
    }).catch((error: unknown) => { if (active) setLoadError(registrationMessage(error)); });
    return () => { active = false; };
  }, [api, groupId]);

  function decided(reminderId: string) {
    setReminders((rows) => rows === null ? rows : rows.filter((row) => row.id !== reminderId));
  }

  return (
    <RegistrationScreen title="止めたリマインド" group back description="D1を戻したあと、届いたか確かめられなかったリマインドです。">
      <Notice message={loadError} />
      {reminders === null ? <p className={detailClass}>読み込んでいます。</p> : reminders.length === 0 ? (
        <p className="rounded-md bg-card p-4">止めたリマインドはありません。</p>
      ) : (
        <ul className="grid gap-px overflow-hidden rounded-md">
          {reminders.map((reminder) => <HeldReminderRow key={reminder.id} groupId={groupId} reminder={reminder} decided={decided} />)}
        </ul>
      )}
    </RegistrationScreen>
  );
}

function HeldReminderRow({ groupId, reminder, decided }: {
  groupId: string;
  reminder: HeldReminder;
  decided: (reminderId: string) => void;
}) {
  const account = useAccount();
  const api = account?.api ?? null;
  const action = useAction<"send" | "cancel">();

  function decide(decision: "send" | "cancel") {
    if (api === null) return;
    void action.run(async () => {
      await api.decideHeldReminder(groupId, reminder.id, decision);
      decided(reminder.id);
    }, decision);
  }

  return (
    <li className="bg-card px-4 py-3">
      <div className="min-w-0">
        <p className="font-bold wrap-anywhere">{reminder.concertTitle}</p>
        <p className={detailClass}>{reminder.applicantDisplayName}・{kindLabels[reminder.kind] ?? reminder.kind}</p>
        <p className={detailClass}>届ける予定だった時刻 <time dateTime={reminder.sendAt}>{formatJapanDateTime(reminder.sendAt)}</time></p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={action.pending} aria-busy={action.pendingAction === "cancel"} onClick={() => decide("cancel")}>
          {action.pendingAction === "cancel" ? <ActionProgress>決めています</ActionProgress> : "送らない"}
        </Button>
        <Button disabled={action.pending} aria-busy={action.pendingAction === "send"} onClick={() => decide("send")}>
          {action.pendingAction === "send" ? <ActionProgress>決めています</ActionProgress> : "送る"}
        </Button>
      </div>
      <div className="mt-2"><Notice message={action.message} /></div>
    </li>
  );
}
