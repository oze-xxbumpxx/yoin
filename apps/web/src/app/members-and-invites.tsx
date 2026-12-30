import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { BackButton } from "../components/ui/back-button";
import { Button } from "../components/ui/button";
import { InitialAvatar } from "../components/ui/initial-avatar";
import { StatusBadge } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { removeGroupMembershipCache } from "./app-cache";
import { memberColor } from "./member-color";
import { wrapGroupNotFoundApi } from "./group-unavailable";
import { LinkActions, MemberManageSheet, MemberRemoveConfirmation } from "./member-manage-sheet";
import type { RecoveryLinkState } from "./member-manage-sheet";
import type { Member } from "./registration";
import { createRegistrationApi, RegistrationError } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, LoadError, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";

function removalTitle(member: Member) {
  return `${member.displayName}を外す`;
}

function recoveryLinkKey(groupId: string, userId: string) {
  return JSON.stringify([groupId, userId]);
}

function RemovalHeader({ member, removePending, onBack }: { member: Member; removePending: boolean; onBack: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div className="flex items-center gap-4">
      <BackButton disabled={removePending} onClick={onBack} />
      <div className="min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none text-lg">{removalTitle(member)}</h1>
      </div>
    </div>
  );
}

export function MembersAndInvites() {
  const { groupId = "" } = useParams();
  const account = useAccount();
  const session = useSession();
  const queryClient = useQueryClient();
  const client = account?.api;
  const api = useMemo(() => {
    if (!client || !session || typeof window === "undefined") return null;
    return createRegistrationApi(window.location.origin, fetch, session.signal);
  }, [client, session]);
  useLayoutEffect(() => {
    if (api !== null) wrapGroupNotFoundApi(api);
  }, [api]);
  const [screen, setScreen] = useState<{
    groupId: string;
    group: Awaited<ReturnType<NonNullable<typeof api>["group"]>>;
    members: Awaited<ReturnType<NonNullable<typeof api>["members"]>>;
    heldCount: number;
  }>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [managedMember, setManagedMember] = useState<Member | null>(null);
  const [removalMember, setRemovalMember] = useState<Member | null>(null);
  const [removePending, setRemovePending] = useState(false);
  const [inviteUrls, setInviteUrls] = useState<Record<string, string>>({});
  const [recoveryLinks, setRecoveryLinks] = useState<Record<string, RecoveryLinkState>>({});
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    if (!api) return;
    const seq = ++latestLoad.current;
    try {
      const [group, members] = await Promise.all([api.group(groupId), api.members(groupId)]);
      const held = group.isOwner ? await api.heldReminders(groupId).catch(() => []) : [];
      if (seq !== latestLoad.current) return;
      setLoadError(null);
      setScreen({ groupId, group, members, heldCount: held.length });
    } catch (error) {
      if (seq !== latestLoad.current) return;
      setLoadError(registrationMessage(error));
    }
  }, [api, groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setManagedMember(null);
    setRemovalMember(null);
    setRemovePending(false);
  }, [groupId]);

  const previewMember = useCallback(async (userId: string) => {
    if (!api) throw new RegistrationError(0, "internal");
    return api.removalPreview(groupId, userId);
  }, [api, groupId]);
  const removeMember = useCallback(async (userId: string) => {
    if (!api) throw new RegistrationError(0, "internal");
    const result = await api.removeMember(groupId, userId);
    if (session !== null) removeGroupMembershipCache(queryClient, session, groupId);
    return result;
  }, [api, groupId, queryClient, session]);

  const current = screen?.groupId === groupId ? screen : undefined;
  const currentUser = account?.account?.kind === "registered" ? account.account.user : null;
  const removing = removalMember !== null && api !== null;

  function closeRemoval(member: Member) {
    setRemovalMember(null);
    const freshMember = current?.members.find((item) => item.userId === member.userId) ?? null;
    const canReopen = loadError === null && current !== undefined && current.group.kind === "shared" && current.group.isOwner &&
      currentUser !== null && freshMember !== null && freshMember.userId !== currentUser.userId;
    if (canReopen) setManagedMember(freshMember);
  }

  function finishRemoval(userId: string) {
    setRemovalMember(null);
    setInviteUrls((currentUrls) => {
      if (!(groupId in currentUrls)) return currentUrls;
      const next = { ...currentUrls };
      delete next[groupId];
      return next;
    });
    const linkKey = recoveryLinkKey(groupId, userId);
    setRecoveryLinks((currentLinks) => {
      if (!(linkKey in currentLinks)) return currentLinks;
      const next = { ...currentLinks };
      delete next[linkKey];
      return next;
    });
  }

  return (
    <RegistrationScreen
      title={removing ? removalTitle(removalMember) : "メンバーと招待"}
      group
      back={!removing}
      header={removing ? <RemovalHeader member={removalMember} removePending={removePending} onBack={() => closeRemoval(removalMember)} /> : undefined}
    >
      {removing ? (
        <MemberRemoveConfirmation
          member={removalMember}
          previewMember={previewMember}
          removeMember={removeMember}
          reloadMembers={load}
          removePending={removePending}
          onRemovePendingChange={setRemovePending}
          onCancel={() => closeRemoval(removalMember)}
          onRemoved={finishRemoval}
        />
      ) : <>
        <LoadError message={loadError} />
        {current && <>
          {current.group.isOwner && current.heldCount > 0 && (
            <Link to={`/groups/${groupId}/held-reminders`} aria-label="止めたリマインドを決める" className="flex min-h-11 items-center gap-3 rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-ring">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
              <span className="min-w-0 flex-1">停止中のリマインド <span className="font-latin font-bold">{current.heldCount}</span>件</span>
              <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
            </Link>
          )}
          <section className="space-y-3" aria-labelledby="members-heading">
            <div className="flex items-center justify-between gap-2">
              <h2 id="members-heading" className="min-w-0 text-2xl font-bold wrap-anywhere">{current.group.name}</h2>
              {current.group.kind === "shared" && (
                <Link to={`/groups/${encodeURIComponent(groupId)}/settings`} aria-label="グループの設定" className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-[14px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  設定
                  <span aria-hidden="true">›</span>
                </Link>
              )}
            </div>
            <ul className="overflow-hidden rounded-2xl bg-card">
              {current.members.map((member) => <li key={member.userId} className="flex min-w-0 flex-wrap items-center gap-3 border-t border-border px-4 py-3 first:border-t-0">
                <InitialAvatar name={member.displayName} color={memberColor(member.userId)} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold wrap-anywhere">{member.displayName}</p>
                </div>
                {member.isOwner && <StatusBadge tone="neutral" className="shrink-0">オーナー</StatusBadge>}
                {api && current.group.kind === "shared" && current.group.isOwner && currentUser !== null && member.userId !== currentUser.userId && (
                  <button
                    type="button"
                    aria-label={`${member.displayName}の管理`}
                    className="flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-[14px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => setManagedMember(member)}
                  >
                    管理
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
                  </button>
                )}
              </li>)}
            </ul>
          </section>
          {api && current.group.kind === "shared" && current.group.status === "active" && current.group.isOwner && (
            <section className="space-y-4" aria-labelledby="invite-heading">
              <h2 id="invite-heading" className="text-[15px] font-bold">招待リンク</h2>
              <InviteForm key={groupId} issue={(data) => api.issueInvite(groupId, data)} issuedUrl={inviteUrls[groupId] ?? null} onIssuedUrlChange={(nextUrl) => {
                setInviteUrls((currentUrls) => {
                  const next = { ...currentUrls };
                  if (nextUrl === null) delete next[groupId];
                  else next[groupId] = nextUrl;
                  return next;
                });
              }} />
            </section>
          )}
        </>}
      </>}
      {api && managedMember !== null && removalMember === null && (
        <MemberManageSheet
          key={managedMember.userId}
          member={managedMember}
          canIssueRecoveryLink={currentUser?.canIssueRecoveryLinks === true}
          issue={(data) => api.issueRecoveryLink(groupId, managedMember.userId, data)}
          recoveryLink={recoveryLinks[recoveryLinkKey(groupId, managedMember.userId)] ?? { url: null, attemptId: null }}
          onRecoveryLinkChange={(next) => setRecoveryLinks((currentLinks) => ({ ...currentLinks, [recoveryLinkKey(groupId, managedMember.userId)]: next }))}
          onRemove={() => {
            setRemovalMember(managedMember);
            setManagedMember(null);
          }}
          onClose={() => setManagedMember(null)}
        />
      )}
    </RegistrationScreen>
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

export function InviteForm({ issue, issuedUrl, onIssuedUrlChange }: {
  issue: (data: { id: string; expiresInDays: number; maxUses: number }) => Promise<{ url: string }>;
  issuedUrl?: string | null;
  onIssuedUrlChange?: (url: string | null) => void;
}) {
  const attempt = useRef<Parameters<typeof issue>[0] | null>(null);
  const [uncontrolledUrl, setUncontrolledUrl] = useState<string | null>(null);
  const url = issuedUrl !== undefined ? issuedUrl : uncontrolledUrl;
  const setUrl = (next: string | null) => {
    if (issuedUrl !== undefined) onIssuedUrlChange?.(next);
    else setUncontrolledUrl(next);
  };
  const action = useAction();
  return (
    <form method="post" className="space-y-4" onSubmit={(event) => {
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
        <LinkActions url={url} />
        <p id="invite-link-help" className={detailClass}>このリンクを、参加してほしい人に渡してください。</p>
      </>}
    </form>
  );
}
