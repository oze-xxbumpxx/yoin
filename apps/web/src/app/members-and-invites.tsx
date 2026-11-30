import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { createRegistrationApi, RegistrationError } from "./registration";
import { detailClass, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";

const day = 86_400_000;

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
  }>();
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!api) return;
    let active = true;
    void Promise.all([api.group(groupId), api.members(groupId)]).then(([group, members]) => {
      if (active) { setLoadError(null); setScreen({ groupId, group, members }); }
    }).catch((error: unknown) => {
      if (active) setLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, groupId]);
  const current = screen?.groupId === groupId ? screen : undefined;
  return (
    <RegistrationScreen title="メンバーと招待" group back>
      <Notice message={loadError} />
      {current && <>
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full border-2 border-accent-ink bg-card font-latin text-sm font-bold">{current.members.length}</span>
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
            </li>)}
          </ul>
        </section>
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

export function InviteForm({ issue }: {
  issue: (data: { id: string; expiresAt: string; maxUses: number }) => Promise<{ url: string }>;
}) {
  const attempt = useRef<{ days: number; id: string; expiresAt: string; maxUses: number } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const action = useAction();
  return (
    <form method="post" className="space-y-4 rounded-md bg-card p-4" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const days = Number(data.get("days"));
      const maxUses = Number(data.get("maxUses"));
      void action.run(async () => {
        if (!Number.isInteger(days) || days < 1 || days > 7 ||
            !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10) {
          throw new RegistrationError(422, "invalid_input");
        }
        if (attempt.current?.days !== days || attempt.current.maxUses !== maxUses) {
          attempt.current = { days, id: newRequestId(), expiresAt: new Date(Date.now() + days * day).toISOString(), maxUses };
        }
        const { id, expiresAt } = attempt.current;
        setUrl(null);
        const result = await issue({ id, expiresAt, maxUses });
        setUrl(result.url);
        attempt.current = null;
      });
    }}>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelClass}>有効期限
          <select name="days" defaultValue="7" className={fieldClass} required>
            {Array.from({ length: 7 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}日</option>)}
          </select>
        </label>
        <label className={labelClass}>使える人数
          <select name="maxUses" defaultValue="1" className={fieldClass} required>
            {Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}人</option>)}
          </select>
        </label>
      </div>
      <Notice message={action.message} />
      <Button className="w-full" type="submit" aria-busy={action.pending} disabled={action.pending}>招待リンクを発行</Button>
      {url !== null && <>
        <label className={labelClass}>招待リンク<input className={fieldClass + " bg-secondary"} value={url} aria-describedby="invite-link-help" readOnly onFocus={(event) => event.currentTarget.select()} /></label>
        <p id="invite-link-help" className={detailClass}>このリンクを、参加してほしい人に渡してください。</p>
      </>}
    </form>
  );
}
