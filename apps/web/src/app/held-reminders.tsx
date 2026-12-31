import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { Button } from "../components/ui/button";
import { InlineConfirm } from "../components/ui/inline-confirm";
import { useAccount } from "./account-provider";
import type { HeldReminder } from "./registration";
import {
  ActionProgress,
  detailClass,
  LoadError, Notice,
  RegistrationScreen,
  registrationMessage,
  useAction,
} from "./registration-screen";
import { formatJapanShortDateTime } from "./ticket-utils";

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
    void api
      .heldReminders(groupId)
      .then((rows) => {
        if (active) {
          setReminders(rows);
          setLoadError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) setLoadError(registrationMessage(error));
      });
    return () => {
      active = false;
    };
  }, [api, groupId]);

  function decided(reminderId: string) {
    setReminders((rows) =>
      rows === null ? rows : rows.filter((row) => row.id !== reminderId),
    );
  }

  return (
    <RegistrationScreen title="止めたリマインド" group back>
      {reminders !== null && reminders.length > 0 && <div className="flex items-start gap-2 rounded-2xl bg-card p-4 text-[13px] text-muted-foreground">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="mt-0.5 size-5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v5m0 2v1" />
          </svg>
          <p>
            データの復元で、リマインドを止めました。1件ずつ送るかどうかを選んでください。
          </p>
        </div>}
      <LoadError message={loadError} />
      {reminders === null ? (
        <p className={detailClass}>読み込んでいます。</p>
      ) : reminders.length === 0 ? (
        <p className="rounded-2xl bg-card p-4">
          止めたリマインドはありません。
        </p>
      ) : (
        <ul className="grid gap-4">
          {reminders.map((reminder) => (
            <HeldReminderRow
              key={reminder.id}
              groupId={groupId}
              reminder={reminder}
              decided={decided}
            />
          ))}
        </ul>
      )}
    </RegistrationScreen>
  );
}

function HeldReminderRow({
  groupId,
  reminder,
  decided,
}: {
  groupId: string;
  reminder: HeldReminder;
  decided: (reminderId: string) => void;
}) {
  const account = useAccount();
  const api = account?.api ?? null;
  const action = useAction<"send" | "cancel">();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const kindLabel = kindLabels[reminder.kind] ?? reminder.kind;
  const cancelConfirmationMessage = `「${reminder.concertTitle}」の${reminder.applicantDisplayName}さんの${kindLabel}のリマインドは送られず、あとから戻せません。`;

  function decide(decision: "send" | "cancel") {
    if (api === null) return;
    void action.run(async () => {
      await api.decideHeldReminder(groupId, reminder.id, decision);
      decided(reminder.id);
    }, decision);
  }

  return (
    <li className="min-w-0 rounded-2xl bg-card p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
            <path d="M10 20a2 2 0 0 0 4 0" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-5 wrap-anywhere">
            {kindLabel}
          </p>
          <p className="mt-1 text-[13px] wrap-anywhere text-muted-foreground">
            {reminder.applicantDisplayName}・{reminder.concertTitle}
          </p>
        </div>
        <time
          dateTime={reminder.sendAt}
          className="shrink-0 whitespace-nowrap font-latin font-bold"
        >
          {formatJapanShortDateTime(reminder.sendAt)}
        </time>
      </div>
      <div className="mt-4">
        {confirmingCancel ? (
          <InlineConfirm
            message={cancelConfirmationMessage}
            confirmLabel="確定"
            pending={action.pending && action.pendingAction === "cancel"}
            pendingLabel={<ActionProgress>確定しています</ActionProgress>}
            disabled={action.pending}
            onCancel={() => setConfirmingCancel(false)}
            onConfirm={() => decide("cancel")}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={action.pending}
              aria-busy={action.pendingAction === "cancel"}
              onClick={() => setConfirmingCancel(true)}
            >
              送らない
            </Button>
            <Button
              className="w-full"
              disabled={action.pending}
              aria-busy={action.pendingAction === "send"}
              onClick={() => decide("send")}
            >
              {action.pendingAction === "send" ? (
                <ActionProgress>決めています</ActionProgress>
              ) : (
                "送る"
              )}
            </Button>
          </div>
        )}
      </div>
      <div className="mt-2">
        <Notice message={action.message} />
      </div>
    </li>
  );
}
