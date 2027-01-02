import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useNavigationType, useParams } from "react-router";
import { AutoGrowTextarea } from "../components/ui/auto-grow-textarea";
import { Button } from "../components/ui/button";
import { InlineConfirm } from "../components/ui/inline-confirm";
import { ConcertArt } from "../components/ui/concert-art";
import { InitialAvatar } from "../components/ui/initial-avatar";
import { useAccount } from "./account-provider";
import { clearAttendanceRecordDraft, commentMaxLength, companionLimit, companionNameMaxLength, readAttendanceRecordDraft, seatMaxLength, writeAttendanceRecordDraft } from "./attendance-record-draft";
import type { AttendanceRecordDraftCompanion } from "./attendance-record-draft";
import { removeAttendanceCache } from "./app-cache";
import { concertColor, isJapanDateTodayOrBefore, pastConcertFade } from "./concert-utils";
import { memberColor } from "./member-color";
import { canReturnWithHistory, HistoryBackButton } from "./my-navigation";
import { RegistrationError } from "./registration";
import type { AttendanceCompanionInput, AttendanceRecord, ConcertDetail, Member, MyAttendance, Setlist } from "./registration";
import {
  ActionProgress, detailClass, LoadError, Notice, RegistrationScreen, registrationMessage, useAction,
} from "./registration-screen";
import { useSession } from "./session-provider";

const inputClass = "mt-3 block min-h-12 w-full min-w-0 rounded-[12px] border border-input bg-card px-4 text-base font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive";
const recordLabelClass = "block min-w-0 text-[15px] font-bold";
const japaneseWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;
type NormalAttendance = MyAttendance & { snapshot: false; concertId: string; groupId: string };
type ScreenData = {
  attendance: NormalAttendance;
  concert: ConcertDetail;
  members: Member[];
  companionNames: string[];
};
type EditableCompanion = AttendanceRecordDraftCompanion;
type ErrorField = "seat" | "comment" | "companions" | "concert";
type FieldErrors = Partial<Record<ErrorField, string>>;
type SetlistRead =
  | { status: "loading" }
  | { status: "error" }
  | { status: "loaded"; setlist: Setlist };

function useApi() {
  const account = useAccount();
  return account?.api ?? null;
}

function nullIfBlank(value: string) {
  return value.trim() === "" ? null : value;
}

function formatRecordDate(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday = japaneseWeekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${month}月${day}日（${weekday}）`;
}

function companionKey(companion: EditableCompanion) {
  return companion.kind === "member" ? `member:${companion.userId}` : `name:${companion.name}`;
}

function initialCompanions(record: AttendanceRecord | null): EditableCompanion[] {
  const companions: EditableCompanion[] = [];
  const seen = new Set<string>();
  for (const companion of record?.companions ?? []) {
    const editable: EditableCompanion = "userId" in companion
      ? { kind: "member", userId: companion.userId, label: companion.displayName }
      : { kind: "name", name: companion.name, label: companion.name };
    const key = companionKey(editable);
    if (seen.has(key)) continue;
    seen.add(key);
    companions.push(editable);
  }
  return companions;
}

function companionInput(companions: readonly EditableCompanion[]): AttendanceCompanionInput[] {
  return companions.map((companion) => companion.kind === "member" ? { userId: companion.userId } : { name: companion.name });
}

function sameCompanions(left: readonly EditableCompanion[], right: readonly EditableCompanion[]) {
  return left.length === right.length && left.every((companion, index) => companionKey(companion) === companionKey(right[index]));
}

function companionsForSave(companions: readonly EditableCompanion[], companionName: string): { companions: readonly EditableCompanion[]; limitExceeded: boolean } {
  const name = companionName.trim();
  if (name === "" || companions.some((companion) => companionKey(companion) === `name:${name}`)) {
    return { companions, limitExceeded: false };
  }
  if (companions.length >= companionLimit) return { companions, limitExceeded: true };
  return { companions: [...companions, { kind: "name", name, label: name }], limitExceeded: false };
}

function addError(errors: Partial<Record<ErrorField, string[]>>, field: ErrorField, message: string) {
  errors[field] = [...(errors[field] ?? []), message];
}

function invalidInputFields(error: RegistrationError): FieldErrors {
  const grouped: Partial<Record<ErrorField, string[]>> = {};
  for (const entry of error.errors) {
    if (entry.path === "concert" && entry.code === "not_started") {
      addError(grouped, "concert", "公演日の前なので、まだ記録を保存できません。");
    } else if (entry.path === "seat") {
      addError(grouped, "seat", entry.code === "too_big" ? `座席は${seatMaxLength}字までです。` : "座席を確かめてください。");
    } else if (entry.path === "comment") {
      addError(grouped, "comment", entry.code === "too_big" ? `ひとことは${commentMaxLength}字までです。` : "ひとことを確かめてください。");
    } else if (entry.path === "companions" || entry.path.startsWith("companions.")) {
      if (entry.path === "companions" && entry.code === "too_big") {
        addError(grouped, "companions", `同行者は${companionLimit}人までです。`);
      } else if (entry.path.endsWith(".name") && entry.code === "too_big") {
        addError(grouped, "companions", `同行者の名前は${companionNameMaxLength}字までです。`);
      } else if (entry.path.endsWith(".name") && entry.code === "required") {
        addError(grouped, "companions", "同行者の名前を書いてください。");
      } else {
        addError(grouped, "companions", "同行者を確かめてください。");
      }
    }
  }
  const fields: FieldErrors = {};
  for (const field of ["seat", "comment", "companions", "concert"] as const) {
    const messages = grouped[field];
    if (messages !== undefined && messages.length > 0) fields[field] = Array.from(new Set(messages)).join(" ");
  }
  return fields;
}

function editableAttendance(attendance: MyAttendance): NormalAttendance | null {
  if (attendance.snapshot) return null;
  if (attendance.concertId === null || attendance.groupId === null) throw new RegistrationError(404, "not_found");
  return attendance as NormalAttendance;
}

function AttendanceRecordHeader({ title, fallback }: { title: string; fallback: string }) {
  return (
    <div className="flex items-center gap-4">
      <HistoryBackButton fallback={fallback} />
      <div className="min-w-0">
        <h1 tabIndex={-1} className="text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">{title}</h1>
      </div>
    </div>
  );
}

function MissingAttendance() {
  const navigate = useNavigate();
  useEffect(() => {
    const timer = window.setTimeout(() => void navigate("/me/attendances", { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [navigate]);
  return (
    <RegistrationScreen title="参戦記録" group groupNavActive="concerts" header={<AttendanceRecordHeader title="参戦記録" fallback="/me/attendances" />}>
      <Notice message="参戦または公演が見つかりません。すでに削除されている可能性があります。自分の参戦へ戻ります。" />
      <Button asChild className="w-full"><Link to="/me/attendances">自分の参戦へ戻る</Link></Button>
    </RegistrationScreen>
  );
}

export function AttendanceRecordScreen() {
  const { groupId = "", attendanceId = "" } = useParams();
  const api = useApi();
  const account = useAccount();
  const [data, setData] = useState<ScreenData | null>(null);
  const [snapshot, setSnapshot] = useState<MyAttendance | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    setData(null);
    setSnapshot(null);
    setLoadError(null);
    setNotFound(false);
    void api.myAttendance(attendanceId).then(async (attendance) => {
      const editable = editableAttendance(attendance);
      if (editable === null) return { attendance, editable: null, concert: null, members: null, companionNames: null };
      if (editable.groupId !== groupId) throw new RegistrationError(404, "not_found");
      const [concert, members, companionNames] = await Promise.all([
        api.concert(groupId, editable.concertId),
        api.members(groupId),
        api.companionNames(),
      ]);
      return { attendance, editable, concert, members, companionNames };
    }).then((result) => {
      if (!active) return;
      if (result.editable === null || result.concert === null || result.members === null || result.companionNames === null) {
        setSnapshot(result.attendance);
      } else {
        setData({ attendance: result.editable, concert: result.concert, members: result.members, companionNames: result.companionNames });
      }
    }).catch((error: unknown) => {
      if (!active) return;
      const missing = error instanceof RegistrationError && error.code === "not_found";
      setNotFound(missing);
      setLoadError(missing ? null : registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, groupId, attendanceId]);

  const concertListPath = `/groups/${groupId}/concerts`;
  const loading = (
    <RegistrationScreen title="参戦記録" group groupNavActive="concerts" header={<AttendanceRecordHeader title="参戦記録" fallback={concertListPath} />}>
      <p className={detailClass}>読み込んでいます。</p>
    </RegistrationScreen>
  );
  if (notFound) return <MissingAttendance />;
  if (loadError !== null) {
    return (
      <RegistrationScreen title="参戦記録" group groupNavActive="concerts" header={<AttendanceRecordHeader title="参戦記録" fallback="/me/attendances" />}>
        <LoadError message={loadError} />
      </RegistrationScreen>
    );
  }
  if (snapshot !== null) {
    return (
      <RegistrationScreen title={`${snapshot.title}の記録`} group groupNavActive="concerts" header={<AttendanceRecordHeader title={`${snapshot.title}の記録`} fallback="/me/attendances" />}>
        <section className="rounded-md bg-card p-4">
          <p>グループを離れたあとの参戦なので、この画面では記録を書き換えられません。</p>
        </section>
      </RegistrationScreen>
    );
  }
  const currentUserId = account?.account?.kind === "registered" ? account.account.user.userId : null;
  if (api === null || account?.loading !== false || currentUserId === null || data === null) return loading;
  if (!isJapanDateTodayOrBefore(data.concert.date)) {
    return (
      <RegistrationScreen title={`${data.attendance.title}の記録`} group groupNavActive="concerts" header={<AttendanceRecordHeader title={`${data.attendance.title}の記録`} fallback={`/groups/${groupId}/concerts/${data.concert.id}`} />}>
        <section className="rounded-md bg-card p-4">
          <p>公演日の前なので、記録はまだ書けません。公演日に開いてください。</p>
          <p className={`${detailClass} mt-2`}><time dateTime={data.concert.date}>{formatRecordDate(data.concert.date)}</time>・{data.concert.venue.name}</p>
          <Button asChild variant="outline" className="mt-4"><Link to={`/groups/${groupId}/concerts/${data.concert.id}`}>公演の画面へ戻る</Link></Button>
        </section>
      </RegistrationScreen>
    );
  }
  return (
    <AttendanceRecordForm
      key={attendanceId}
      groupId={groupId}
      attendance={data.attendance}
      concert={data.concert}
      members={data.members}
      companionNames={data.companionNames}
      currentUserId={currentUserId}
    />
  );
}

function AttendanceRecordSetlist({ groupId, concertId, read }: {
  groupId: string;
  concertId: string;
  read: SetlistRead;
}) {
  const [expanded, setExpanded] = useState(false);
  const setlistPath = `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/setlist`;

  if (read.status === "loading") {
    return (
      <section aria-label="セトリ" className="rounded-md bg-card p-4">
        <p className={detailClass}>セトリを読み込んでいます。</p>
      </section>
    );
  }
  if (read.status === "error") {
    return (
      <section aria-label="セトリ" className="rounded-md bg-card p-4">
        <Notice message="セトリを読み込めませんでした。記録の入力と保存は使えます。" />
      </section>
    );
  }

  const items = [...read.setlist.items].sort((left, right) => left.position - right.position);
  if (items.length === 0) {
    return (
      <section aria-label="セトリ" className="space-y-3 rounded-md bg-card p-4">
        <p>セトリはまだありません。</p>
        <Button asChild variant="outline" className="w-full"><Link to={setlistPath}>セトリを残す</Link></Button>
      </section>
    );
  }

  const visibleItems = expanded ? items : items.slice(0, 5);
  return (
    <section aria-labelledby="attendance-record-setlist" className="rounded-md bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="attendance-record-setlist" className="text-xl font-bold">セトリ</h2>
        <Link to={setlistPath} className="inline-flex min-h-11 shrink-0 items-center px-2 text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring">直す</Link>
      </div>
      <ol className="mt-2">
        {visibleItems.map((item, index) => (
          <li key={item.id} className="flex min-h-8 items-baseline gap-4 py-0.5">
            <span aria-hidden="true" className="w-7 shrink-0 font-latin text-[15px] font-bold text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
            <span className="min-w-0 flex-1 font-medium wrap-anywhere">{item.title}</span>
          </li>
        ))}
      </ol>
      {items.length > 5 && (
        <button type="button" aria-expanded={expanded} className="min-h-11 w-full rounded-xl text-[13px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setExpanded((current) => !current)}>
          {expanded ? "畳む" : `残り${items.length - 5}曲を開く`}
        </button>
      )}
    </section>
  );
}

function AttendanceRecordForm({ groupId, attendance, concert, members, companionNames, currentUserId }: {
  groupId: string;
  attendance: NormalAttendance;
  concert: ConcertDetail;
  members: Member[];
  companionNames: string[];
  currentUserId: string;
}) {
  const api = useApi();
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const action = useAction<"save" | "delete">();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [restoredDraft] = useState(() => readAttendanceRecordDraft(currentUserId, attendance.attendanceId));
  const savedSeat = attendance.record?.seat ?? "";
  const savedComment = attendance.record?.comment ?? "";
  const savedCompanions = useMemo(() => initialCompanions(attendance.record), [attendance.record]);
  const [seat, setSeat] = useState(restoredDraft?.seat ?? savedSeat);
  const [comment, setComment] = useState(restoredDraft?.comment ?? savedComment);
  const [companions, setCompanions] = useState<EditableCompanion[]>(() => restoredDraft?.companions ?? savedCompanions);
  const [companionName, setCompanionName] = useState(restoredDraft?.companionName ?? "");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [draftDismissed, setDraftDismissed] = useState(false);
  const [setlistRead, setSetlistRead] = useState<SetlistRead>({ status: "loading" });
  const companionKeys = new Set(companions.map(companionKey));
  const candidates = companionNames.slice(0, companionLimit).filter((name) => !companionKeys.has(`name:${name}`));
  const selectableMembers = members.filter((member) => member.userId !== currentUserId);
  const limitReached = companions.length >= companionLimit;
  const companionsMatchSaved = sameCompanions(companions, savedCompanions);
  const inputsMatchSaved = seat === savedSeat && comment === savedComment && companionName === "" && companionsMatchSaved;
  const showRestoredDraft = restoredDraft !== null && !draftDismissed && !inputsMatchSaved;

  useEffect(() => {
    if (inputsMatchSaved) {
      clearAttendanceRecordDraft(currentUserId, attendance.attendanceId);
      return;
    }
    writeAttendanceRecordDraft(currentUserId, attendance.attendanceId, {
      seat: seat === savedSeat ? null : seat,
      comment: comment === savedComment ? null : comment,
      companions: companionsMatchSaved ? null : companions,
      companionName: companionName === "" ? null : companionName,
    });
  }, [attendance.attendanceId, currentUserId, seat, comment, companions, companionName, inputsMatchSaved, companionsMatchSaved, savedSeat, savedComment, savedCompanions]);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    setSetlistRead({ status: "loading" });
    void api.setlist(groupId, concert.id).then((setlist) => {
      if (active) setSetlistRead({ status: "loaded", setlist });
    }).catch(() => {
      if (active) setSetlistRead({ status: "error" });
    });
    return () => { active = false; };
  }, [api, groupId, concert.id]);

  function saveError(error: unknown) {
    if (error instanceof RegistrationError && error.code === "invalid_input") {
      const fields = invalidInputFields(error);
      setFieldErrors(fields);
      if (Object.keys(fields).length > 0) return "入力内容を確かめてください。";
    } else {
      setFieldErrors({});
    }
    return registrationMessage(error);
  }

  async function returnToPreviousScreen() {
    if (canReturnWithHistory(navigationType)) await navigate(-1);
    else await navigate(`/groups/${groupId}/concerts/${concert.id}`, { replace: true });
  }

  async function save() {
    if (api === null) return;
    const companionsToSave = companionsForSave(companions, companionName);
    if (companionsToSave.limitExceeded) {
      setFieldErrors({ companions: `同行者は${companionLimit}人までです。` });
      return;
    }
    await api.saveAttendanceRecord(groupId, attendance.attendanceId, {
      seat: nullIfBlank(seat),
      comment: nullIfBlank(comment),
      companions: companionInput(companionsToSave.companions),
    });
    clearAttendanceRecordDraft(currentUserId, attendance.attendanceId);
    if (session !== null) removeAttendanceCache(queryClient, session, groupId, concert.id);
    await returnToPreviousScreen();
  }

  async function removeRecord() {
    if (api === null) return;
    await api.deleteAttendanceRecord(groupId, attendance.attendanceId);
    clearAttendanceRecordDraft(currentUserId, attendance.attendanceId);
    if (session !== null) removeAttendanceCache(queryClient, session, groupId, concert.id);
    await returnToPreviousScreen();
  }

  function toggleMember(member: Member) {
    setCompanions((current) => {
      const key = `member:${member.userId}`;
      if (current.some((companion) => companionKey(companion) === key)) {
        return current.filter((companion) => companionKey(companion) !== key);
      }
      if (current.length >= companionLimit) return current;
      return [...current, { kind: "member", userId: member.userId, label: member.displayName }];
    });
  }

  function removeCompanion(key: string) {
    setCompanions((current) => current.filter((companion) => companionKey(companion) !== key));
  }

  function addNamedCompanion(value = companionName) {
    const name = value.trim();
    if (name === "") return;
    setCompanions((current) => {
      if (current.length >= companionLimit || current.some((companion) => companionKey(companion) === `name:${name}`)) return current;
      return [...current, { kind: "name", name, label: name }];
    });
    if (name === companionName.trim()) setCompanionName("");
  }

  function restoreSavedRecord() {
    clearAttendanceRecordDraft(currentUserId, attendance.attendanceId);
    setSeat(savedSeat);
    setComment(savedComment);
    setCompanions(savedCompanions);
    setCompanionName("");
    setFieldErrors({});
    setDraftDismissed(true);
  }

  return (
    <RegistrationScreen title="参戦記録" group groupNavActive="concerts" header={<AttendanceRecordHeader title="参戦記録" fallback={`/groups/${groupId}/concerts/${concert.id}`} />}>
      <section aria-label="公演" className="flex items-center gap-4">
        <ConcertArt shape="thumbnail" artistColor={concertColor(concert)} fade={pastConcertFade(concert.date)} className="size-20 shrink-0 rounded-2xl" />
        <div className="min-w-0">
          <h2 className="font-latin text-2xl font-extrabold leading-tight text-balance wrap-anywhere">{concert.title}</h2>
          <p className="mt-1 text-[15px] text-muted-foreground"><time dateTime={concert.date}>{formatRecordDate(concert.date)}</time>・<span className="wrap-anywhere">{concert.venue.name}</span></p>
        </div>
      </section>
      <AttendanceRecordSetlist groupId={groupId} concertId={concert.id} read={setlistRead} />
      {showRestoredDraft && <section aria-label="書きかけ" className="space-y-3 rounded-2xl bg-accent-soft p-4 text-accent-ink">
        <p>保存していない書きかけを出しています。</p>
        <Button variant="outline" className="w-full bg-card" disabled={action.pending} onClick={restoreSavedRecord}>保存した内容に戻す</Button>
      </section>}
      <form method="post" className="space-y-8" onSubmit={(event) => {
        event.preventDefault();
        setFieldErrors({});
        void action.run(save, "save", saveError);
      }}>
        <div>
          <label className={recordLabelClass}>ひとこと
            <AutoGrowTextarea
              className={`${inputClass} py-3`}
              rows={4}
              value={comment}
              disabled={action.pending}
              aria-invalid={fieldErrors.comment !== undefined}
              aria-describedby={fieldErrors.comment === undefined ? "comment-help" : "comment-help comment-error"}
              onChange={(event) => setComment(event.currentTarget.value)}
            />
          </label>
          <p id="comment-help" className="sr-only">{commentMaxLength}字まで入力できます。</p>
          {fieldErrors.comment !== undefined && <p id="comment-error" role="alert" className="mt-2 text-[13px] text-destructive">{fieldErrors.comment}</p>}
        </div>

        <div>
          <label className={recordLabelClass}>座席
            <input
              className={inputClass}
              value={seat}
              disabled={action.pending}
              aria-invalid={fieldErrors.seat !== undefined}
              aria-describedby={fieldErrors.seat === undefined ? "seat-help" : "seat-help seat-error"}
              onChange={(event) => setSeat(event.currentTarget.value)}
            />
          </label>
          <p id="seat-help" className="sr-only">{seatMaxLength}字まで入力できます。</p>
          {fieldErrors.seat !== undefined && <p id="seat-error" role="alert" className="mt-2 text-[13px] text-destructive">{fieldErrors.seat}</p>}
        </div>

        <section aria-labelledby="companions-heading" className="space-y-4">
          <div>
            <h2 id="companions-heading" className="text-[15px] font-bold">同行者</h2>
            <p className="sr-only">メンバーから選ぶか、名前を書いて追加できます。{companionLimit}人までです。</p>
          </div>
          {companions.length > 0 && <ul className="grid gap-2">
            {companions.map((companion) => {
              const key = companionKey(companion);
              return (
                <li key={key} aria-label={companion.label} className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-4 py-2">
                  <InitialAvatar
                    name={companion.label}
                    color={memberColor(companion.kind === "member" ? companion.userId : `name:${companion.name}`)}
                  />
                  <span className="min-w-0 flex-1 font-bold wrap-anywhere">{companion.label}</span>
                  <button
                    type="button"
                    aria-label={`${companion.label}を外す`}
                    disabled={action.pending}
                    className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-xl text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => removeCompanion(key)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>}
          {selectableMembers.some((member) => !companionKeys.has(`member:${member.userId}`)) && <div className="space-y-2">
            <p className="text-[13px] font-bold text-muted-foreground">メンバーから選ぶ</p>
            <div className="flex flex-wrap gap-2">
              {selectableMembers.filter((member) => !companionKeys.has(`member:${member.userId}`)).map((member) => {
                const key = `member:${member.userId}`;
                const selected = companionKeys.has(key);
                return (
                  <button
                    key={member.userId}
                    type="button"
                    aria-pressed={selected}
                    disabled={action.pending || (!selected && limitReached)}
                    className={`flex min-h-11 items-center gap-2 rounded-full px-3 py-2 text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 ${selected ? "bg-accent-soft outline-2 outline-accent" : "bg-secondary"}`}
                    onClick={() => toggleMember(member)}
                  >
                    <InitialAvatar name={member.displayName} color={memberColor(member.userId)} className="size-5 text-[11.5px]" />
                    {member.displayName}
                    {selected && <span aria-hidden="true" className="text-accent-ink">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>}
          <div className="grid gap-3 pt-1">
            <div className="flex items-end gap-2">
              <label className={`${recordLabelClass} min-w-0 flex-1`}>同行者の名前
                <input
                  className={inputClass}
                  value={companionName}
                  disabled={action.pending || limitReached}
                  aria-invalid={fieldErrors.companions !== undefined}
                  aria-describedby={fieldErrors.companions === undefined ? "companions-help" : "companions-help companions-error"}
                  onChange={(event) => setCompanionName(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                    event.preventDefault();
                    addNamedCompanion();
                  }}
                />
              </label>
              <Button variant="outline" aria-label="名前を追加" className="min-h-12 shrink-0 px-4" disabled={action.pending || limitReached || companionName.trim() === ""} onClick={() => addNamedCompanion()}>追加</Button>
            </div>
            {candidates.length > 0 && <div role="group" aria-label="名前の候補" className="flex flex-wrap gap-2">
              {candidates.map((name) => (
                <button key={name} type="button" disabled={action.pending || limitReached} className="min-h-11 max-w-full rounded-full border border-input px-3 text-[13px] font-bold wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50" onClick={() => addNamedCompanion(name)}>
                  <span aria-hidden="true">+ </span>{name}
                </button>
              ))}
            </div>}
          </div>
          <p id="companions-help" className="sr-only">名前は{companionNameMaxLength}字までです。</p>
          {limitReached && <p className="rounded-xl bg-secondary px-3 py-2 text-[13px]">同行者は{companionLimit}人までです。</p>}
          {fieldErrors.companions !== undefined && <p id="companions-error" role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{fieldErrors.companions}</p>}
        </section>

        {fieldErrors.concert !== undefined && <p role="alert" className="rounded-md bg-secondary px-3 py-2 text-[13px] text-destructive">{fieldErrors.concert}</p>}
        {action.message !== null && action.message !== "" && <Notice message={action.message} />}
        <Button type="submit" className="min-h-12 w-full text-[15px]" aria-busy={action.pending && action.pendingAction === "save"} disabled={action.pending || api === null}>
          {action.pending && action.pendingAction === "save" ? <ActionProgress>保存しています</ActionProgress> : "保存"}
        </Button>
      </form>
      {attendance.record !== null && <section aria-labelledby="delete-record-heading" className="border-t border-border pt-5">
        <h2 id="delete-record-heading" className="sr-only">記録を削除</h2>
        <p className={`${detailClass} mb-2 text-center`}>記録だけが消えます。参戦は残ります。</p>
        {confirmingDelete ? (
          <InlineConfirm
            message="座席、同行者、ひとことが消えます。元には戻せません。"
            confirmLabel="削除する"
            pending={action.pending && action.pendingAction === "delete"}
            pendingLabel={<ActionProgress>削除しています</ActionProgress>}
            disabled={action.pending || api === null}
            onCancel={() => setConfirmingDelete(false)}
            onConfirm={() => void action.run(removeRecord, "delete", registrationMessage)}
          />
        ) : (
          <Button variant="danger" className="w-full" disabled={action.pending || api === null} onClick={() => setConfirmingDelete(true)}>記録を削除</Button>
        )}
      </section>}
    </RegistrationScreen>
  );
}
