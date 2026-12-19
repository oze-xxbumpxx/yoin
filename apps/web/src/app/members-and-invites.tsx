import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { memberRingGradient } from "./member-color";
import { createRegistrationApi, RegistrationError } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";

export function MembersAndInvites() {
  const { groupId = "" } = useParams();
  const account = useAccount();
  const session = useSession();
  const client = account?.api;
  const api = useMemo(() => {
    if (!client || !session || typeof window === "undefined") return null;
    return createRegistrationApi(window.location.origin, fetch, session.signal);
  }, [client, session]);
  const [screen, setScreen] = useState<{
    groupId: string;
    group: Awaited<ReturnType<NonNullable<typeof api>["group"]>>;
    members: Awaited<ReturnType<NonNullable<typeof api>["members"]>>;
    heldCount: number;
  }>();
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!api) return;
    let active = true;
    void Promise.all([api.group(groupId), api.members(groupId)]).then(async ([group, members]) => {
      const held = group.isOwner ? await api.heldReminders(groupId).catch(() => []) : [];
      if (active) { setLoadError(null); setScreen({ groupId, group, members, heldCount: held.length }); }
    }).catch((error: unknown) => {
      if (active) setLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, groupId]);
  const current = screen?.groupId === groupId ? screen : undefined;
  const currentUser = account?.account?.kind === "registered" ? account.account.user : null;
  return (
    <RegistrationScreen title="メンバーと招待" group back>
      <Notice message={loadError} />
      {current && <>
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full" style={{ background: memberRingGradient(current.members.map((member) => member.userId)) }}>
            <span className="grid size-9 place-items-center rounded-full bg-background font-latin font-bold text-foreground">{current.members.length}</span>
          </span>
          <div className="min-w-0">
            <p className={detailClass}>グループ</p>
            <p className="text-xl font-bold wrap-anywhere">{current.group.name}</p>
          </div>
        </div>
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xl font-bold">メンバー</h2><p className="font-latin text-[13px] tabular-nums">{current.members.length} 人</p>
          </div>
          <ul className="grid gap-px overflow-hidden rounded-md">
            {current.members.map((member) => <li key={member.userId} className="flex min-w-0 items-center gap-3 bg-card px-4 py-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary font-bold">{Array.from(member.displayName)[0]}</span>
              <div className="min-w-0 flex-1">
                <p className="font-bold wrap-anywhere">{member.displayName}</p>
                <p className={detailClass}><time className="font-latin" dateTime={member.joinedAt}>{member.joinedAt.slice(0, 10).replaceAll("-", ".")}</time> 参加</p>
              </div>
              {member.isOwner && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-1 text-[13px] font-bold text-accent-ink">オーナー</span>}
              {api && current.group.isOwner && currentUser?.canIssueRecoveryLinks === true && member.userId !== currentUser.userId && (
                <MemberRecovery issue={(data) => api.issueRecoveryLink(groupId, member.userId, data)} />
              )}
            </li>)}
          </ul>
        </section>
        {current.group.isOwner && current.heldCount > 0 && (
          <section className="rounded-md bg-accent-soft p-4">
            <h2 className="text-xl font-bold">止めたリマインド</h2>
            <p className={detailClass}>届いたか確かめられないリマインドが {current.heldCount} 件あります。</p>
            <Button asChild className="mt-3 w-full"><Link to={`/groups/${groupId}/held-reminders`}>止めたリマインドを決める</Link></Button>
          </section>
        )}
        {api && current.group.kind === "shared" && current.group.status === "active" && current.group.isOwner && (
          <section className="space-y-3">
            <h2 className="text-xl font-bold">招待リンクを発行</h2>
            <InviteForm key={groupId} issue={(data) => api.issueInvite(groupId, data)} />
          </section>
        )}
      </>}
    </RegistrationScreen>
  );
}

function MemberRecovery({ issue }: { issue: (data: { id: string }) => Promise<{ url: string }> }) {
  const attempt = useRef<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const action = useAction();
  return (
    <div className="grid shrink-0 gap-2">
      <Button variant="outline" className="min-h-9 px-3 text-[13px]" aria-busy={action.pending} disabled={action.pending} onClick={() => {
        void action.run(async () => {
          attempt.current ??= newRequestId();
          const result = await issue({ id: attempt.current });
          setUrl(result.url);
          attempt.current = null;
        });
      }}>{action.pending ? <ActionProgress>発行中</ActionProgress> : "戻すリンク"}</Button>
      {url !== null && <input aria-label="アカウントを戻すリンク" className="w-40 rounded-md border border-input bg-secondary px-2 py-1 text-[13px]" value={url} readOnly onFocus={(event) => event.currentTarget.select()} />}
      <Notice message={action.message} />
    </div>
  );
}

function InviteSelect({ label, name, initial, max, unit }: {
  label: string; name: string; initial: number; max: number; unit: string;
}) {
  return (
    <label className={labelClass}>{label}
      <span className="relative mt-2 block">
        <select name={name} defaultValue={initial} className={`${fieldClass} mt-0! appearance-none pr-10! dark:bg-secondary`} required>
          {Array.from({ length: max }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}{unit}</option>)}
        </select>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="pointer-events-none absolute right-3.5 top-1/2 size-[18px] -translate-y-1/2" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </span>
    </label>
  );
}

export function InviteForm({ issue }: {
  issue: (data: { id: string; expiresInDays: number; maxUses: number }) => Promise<{ url: string }>;
}) {
  const attempt = useRef<Parameters<typeof issue>[0] | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const action = useAction();
  return (
    <form method="post" className="space-y-4 rounded-md bg-card p-4" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const expiresInDays = Number(data.get("days"));
      const maxUses = Number(data.get("maxUses"));
      void action.run(async () => {
        if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 7 ||
            !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10) {
          throw new RegistrationError(422, "invalid_input");
        }
        if (attempt.current?.expiresInDays !== expiresInDays || attempt.current.maxUses !== maxUses) {
          attempt.current = { id: newRequestId(), expiresInDays, maxUses };
        }
        setUrl(null);
        const result = await issue(attempt.current);
        setUrl(result.url);
        attempt.current = null;
      });
    }}>
      <div className="grid grid-cols-2 gap-3">
        <InviteSelect label="有効期限" name="days" initial={7} max={7} unit="日" />
        <InviteSelect label="使える人数" name="maxUses" initial={1} max={10} unit="人" />
      </div>
      <Notice message={action.message} />
      <Button className="w-full" type="submit" aria-busy={action.pending} disabled={action.pending}>{action.pending ? <ActionProgress>発行しています</ActionProgress> : "招待リンクを発行"}</Button>
      {url !== null && <>
        <label className={labelClass}>招待リンク<input className={fieldClass + " bg-secondary"} value={url} aria-describedby="invite-link-help" readOnly onFocus={(event) => event.currentTarget.select()} /></label>
        <p id="invite-link-help" className={detailClass}>このリンクを、参加してほしい人に渡してください。</p>
      </>}
    </form>
  );
}
