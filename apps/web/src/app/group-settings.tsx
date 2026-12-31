import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FormEvent, MouseEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { BackButton } from "../components/ui/back-button";
import { Button } from "../components/ui/button";
import { InitialAvatar } from "../components/ui/initial-avatar";
import { useAccount } from "./account-provider";
import { removeGroupIdentityCache, removeGroupMembershipCache } from "./app-cache";
import { FaqEntryLink, FaqScreen } from "./faq";
import { clearLastGroup, selectOpeningGroup, writeLastGroup } from "./group-storage";
import { memberColor } from "./member-color";
import { RegistrationError } from "./registration";
import type { createRegistrationApi, DisbandPreview, ErasureActiveTicket, ErasurePreview, Group, Member, MyGroup, RemovalPreview } from "./registration";
import { useSession } from "./session-provider";
import {
  ActionProgress,
  detailClass,
  LoadError,
  Notice,
  RegistrationScreen,
  registrationMessage,
} from "./registration-screen";

const renameFailureMessage = "名前を変えられませんでした。時間をおいて、もう一度お試しください。";
const nameLengthMessage = "グループ名は1〜50字で入力してください。";
const networkSubmitMessage = "送信できたか分かりません。受け付け済みなら、もう一度送ると先へ進めます。";
const ownerReloadMessage = "次のオーナーの候補が変わりました。最新の候補を確かめてください。";

type RegistrationApi = ReturnType<typeof createRegistrationApi>;
type ConfirmScreen = "leave" | "disband";

type GroupSettingsState = {
  groupId: string;
  group: Group;
  members: Member[];
};

export function GroupSettings() {
  const { groupId = "" } = useParams();
  const account = useAccount();
  const api = account?.api ?? null;
  const session = useSession();
  const queryClient = useQueryClient();
  const [screen, setScreen] = useState<GroupSettingsState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameInitialName, setRenameInitialName] = useState<string | null>(null);
  const [confirmScreen, setConfirmScreen] = useState<ConfirmScreen | null>(null);

  useEffect(() => {
    if (api === null || groupId === "") return;
    let active = true;
    setLoadError(null);
    void Promise.all([api.group(groupId), api.members(groupId)]).then(([group, members]) => {
      if (active) {
        setScreen({ groupId, group, members });
        setLoadError(null);
      }
    }).catch((error: unknown) => {
      if (active) setLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, groupId, reloadCount]);

  const current = screen?.groupId === groupId ? screen : null;
  const owner = current?.members.find((member) => member.isOwner) ?? null;
  const shared = current?.group.kind === "shared";
  const user = account?.account?.kind === "registered" ? account.account.user : null;

  async function renameGroup(name: string) {
    if (api === null) throw new Error("missing api");
    await api.renameGroup(groupId, { name });
    if (session !== null) removeGroupIdentityCache(queryClient, session, groupId);
  }

  function reloadGroup() {
    setReloadCount((count) => count + 1);
  }

  function closeRename() {
    setRenameOpen(false);
    setRenameInitialName(null);
  }

  function renamed() {
    closeRename();
    reloadGroup();
  }

  function forbiddenInConfirm() {
    setConfirmScreen(null);
    reloadGroup();
  }

  if (api !== null && user !== null && current !== null && shared && confirmScreen === "leave") {
    return (
      <LeaveConfirmScreen
        api={api}
        groupId={groupId}
        userId={user.userId}
        onBack={() => setConfirmScreen(null)}
        onOpenDisband={() => setConfirmScreen("disband")}
        onForbidden={forbiddenInConfirm}
      />
    );
  }

  if (api !== null && user !== null && current !== null && shared && confirmScreen === "disband") {
    return (
      <DisbandConfirmScreen
        api={api}
        groupId={groupId}
        userId={user.userId}
        initialName={current.group.name}
        onBack={() => setConfirmScreen(null)}
        onForbidden={forbiddenInConfirm}
        onGroupRead={reloadGroup}
      />
    );
  }

  return (
    <RegistrationScreen title="グループの設定" group back>
      <LoadError message={loadError} />
      {current === null ? (
        loadError === null && <p className={detailClass}>読み込んでいます。</p>
      ) : !shared ? (
        <Notice message="自分用グループでは設定を開けません。" />
      ) : (
        <>
          <section className="space-y-3" aria-labelledby="group-settings-information">
            <h2 id="group-settings-information" className="text-[15px] font-bold">グループ情報</h2>
            <div className="overflow-hidden rounded-2xl bg-card">
              {current.group.isOwner ? (
                <button
                  type="button"
                  aria-label="グループ名を変える"
                  onClick={() => {
                    // iPhoneは押した操作の中で焦点を移さないとキーボードが開かないので、先に描画を済ませる。
                    flushSync(() => {
                      setRenameInitialName(current.group.name);
                      setRenameOpen(true);
                    });
                  }}
                  className="flex min-h-14 w-full min-w-0 items-center gap-3 border-b border-border px-4 text-left focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="shrink-0 font-bold">グループ名</span>
                  <span className="min-w-0 flex-1 truncate text-right">{current.group.name}</span>
                  <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
                </button>
              ) : (
                <div className="flex min-h-14 min-w-0 items-center gap-3 border-b border-border px-4">
                  <span className="shrink-0 font-bold">グループ名</span>
                  <span className="min-w-0 flex-1 truncate text-right">{current.group.name}</span>
                </div>
              )}
              <div className="flex min-h-14 min-w-0 items-center gap-3 px-4">
                <span className="shrink-0 font-bold">オーナー</span>
                <span className="min-w-0 flex-1 truncate text-right">{owner?.displayName ?? "—"}</span>
              </div>
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="group-settings-participation">
            <h2 id="group-settings-participation" className="text-[15px] font-bold">自分の参加</h2>
            <button
              type="button"
              disabled={user === null}
              onClick={() => setConfirmScreen("leave")}
              className="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-2xl bg-card px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
            >
              <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 20a7 7 0 0 1 14 0" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">グループを抜ける</span>
                <span className="mt-1 block text-[13px] text-muted-foreground">自分だけが抜けます</span>
              </span>
              <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
            </button>
          </section>
          {current.group.isOwner && (
            <section className="space-y-3" aria-labelledby="group-settings-owner-actions">
              <h2 id="group-settings-owner-actions" className="text-[15px] font-bold">オーナーの操作</h2>
              <div className="border-t border-border pt-2">
                <button
                  type="button"
                  disabled={user === null}
                  onClick={() => setConfirmScreen("disband")}
                  className="flex min-h-11 w-full items-center justify-center rounded-lg font-bold text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
                >
                  グループを解散する
                </button>
              </div>
            </section>
          )}
        </>
      )}
      {renameOpen && renameInitialName !== null && (
        <RenameGroupSheet
          initialName={renameInitialName}
          rename={renameGroup}
          onClose={closeRename}
          onForbidden={reloadGroup}
          onSaved={renamed}
        />
      )}
    </RegistrationScreen>
  );
}

function ConfirmHeader({
  title,
  onBack,
  pending,
}: {
  title: string;
  onBack: () => void;
  pending: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div className="flex items-center gap-4">
      <BackButton
        label="グループの設定へ戻る"
        disabled={pending}
        onClick={onBack}
      >
        <span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">
          ‹
        </span>
      </BackButton>
      <div className="min-w-0">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none"
        >
          {title}
        </h1>
      </div>
    </div>
  );
}

function LeaveConfirmScreen({
  api,
  groupId,
  userId,
  onBack,
  onOpenDisband,
  onForbidden,
}: {
  api: RegistrationApi;
  groupId: string;
  userId: string;
  onBack: () => void;
  onOpenDisband: () => void;
  onForbidden: () => void;
}) {
  const navigate = useNavigate();
  const session = useSession();
  const queryClient = useQueryClient();
  const submitting = useRef(false);
  const [preview, setPreview] = useState<RemovalPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [previewReloadCount, setPreviewReloadCount] = useState(0);
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [retrySubmit, setRetrySubmit] = useState(false);
  const [lastMember, setLastMember] = useState(false);
  const [pending, setPending] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    setPreview(null);
    setSelectedOwnerId(null);
    void api
      .removalPreview(groupId, userId)
      .then((result) => {
        if (active) {
          setPreview(result);
          setLoadError(null);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof RegistrationError && error.code === "forbidden") onForbidden();
        else setLoadError(registrationMessage(error));
      });
    return () => {
      active = false;
    };
  }, [api, groupId, userId, previewReloadCount]);

  const candidates = preview?.nextOwnerCandidates ?? null;
  const ownerLeaving = candidates !== null;
  const selectedCandidate =
    candidates?.find((candidate) => candidate.userId === selectedOwnerId) ??
    candidates?.[0] ??
    null;
  const noOwnerCandidate = ownerLeaving && candidates.length === 0;
  const loading = loadError === null && preview === null;

  async function openNextGroup(knownGroups?: MyGroup[]) {
    if (session !== null) removeGroupMembershipCache(queryClient, session, groupId);
    clearLastGroup(userId);
    try {
      const groups = knownGroups ?? await api.groups();
      const opening = selectOpeningGroup(groups, null);
      if (opening !== null) {
        writeLastGroup(userId, opening.id);
        await navigate(`/groups/${encodeURIComponent(opening.id)}`, {
          replace: true,
        });
        return;
      }
    } catch {}
    await navigate(`/groups/${encodeURIComponent(groupId)}/switch`, {
      replace: true,
    });
  }

  async function groupsWithoutCurrent() {
    try {
      const groups = await api.groups();
      return groups.some((group) => group.id === groupId) ? null : groups;
    } catch {
      return null;
    }
  }

  function submitLeave() {
    if (submitting.current || preview === null || noOwnerCandidate) return;
    if (ownerLeaving && selectedCandidate === null) return;
    submitting.current = true;
    setPending(true);
    setSubmitMessage(null);
    const request =
      ownerLeaving && selectedCandidate !== null
        ? api.removeMember(groupId, userId, {
            nextOwnerUserId: selectedCandidate.userId,
          })
        : api.removeMember(groupId, userId);
    void request
      .then(() => openNextGroup())
      .catch(async (error: unknown) => {
        if (error instanceof RegistrationError) {
          setRetrySubmit(false);
          if (error.code === "last_member") {
            setLastMember(true);
          } else if (error.code === "not_found") {
            const groups = await groupsWithoutCurrent();
            if (groups !== null) {
              await openNextGroup(groups);
              return;
            }
            setSubmitMessage(ownerReloadMessage);
            setPreviewReloadCount((count) => count + 1);
          } else if (error.code === "forbidden") {
            onForbidden();
          } else {
            setSubmitMessage(registrationMessage(error));
          }
        } else {
          setSubmitMessage(networkSubmitMessage);
          setRetrySubmit(true);
        }
      })
      .finally(() => {
        submitting.current = false;
        setPending(false);
      });
  }

  const leaveLabel =
    ownerLeaving && selectedCandidate !== null
      ? `${selectedCandidate.displayName}に引き継いで抜ける`
      : "グループを抜ける";

  if (faqOpen) return <FaqScreen onBack={() => setFaqOpen(false)} />;

  return (
    <RegistrationScreen
      title="グループを抜ける"
      group
      header={
        <ConfirmHeader
          title="グループを抜ける"
          pending={pending}
          onBack={onBack}
        />
      }
    >
      {loadError !== null && (
        <div className="space-y-3">
          <Notice message={loadError} />
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setPreviewReloadCount((count) => count + 1)}
          >
            もう一度読み込む
          </Button>
        </div>
      )}
      {loading && <p className={detailClass}>読み込んでいます。</p>}
      {preview !== null &&
        (lastMember || noOwnerCandidate ? (
          <LastMemberGuidance onOpenDisband={onOpenDisband} onBack={onBack} />
        ) : (
          <LeaveConfirmReady
            preview={preview}
            ownerLeaving={ownerLeaving}
            candidates={candidates}
            selectedCandidate={selectedCandidate}
            pending={pending}
            retrySubmit={retrySubmit}
            submitMessage={submitMessage}
            leaveLabel={leaveLabel}
            onSelectOwner={setSelectedOwnerId}
            onOpenFaq={() => setFaqOpen(true)}
            onSubmit={submitLeave}
          />
        ))}
    </RegistrationScreen>
  );
}

function LastMemberGuidance({
  onOpenDisband,
  onBack,
}: {
  onOpenDisband: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex min-h-[68dvh] flex-col items-center justify-center gap-8 text-center">
      <span
        aria-hidden="true"
        className="grid size-20 place-items-center rounded-full bg-secondary text-muted-foreground"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </svg>
      </span>
      <div className="space-y-3">
        <h2 className="text-xl font-bold">あなたが最後のメンバーです</h2>
        <p className="text-muted-foreground">
          引き継ぐ人がいないので、抜けるかわりにグループを解散します。何が消えるかは、次の画面で確かめられます。
        </p>
      </div>
      <div className="mx-auto w-full max-w-68 space-y-3">
        <Button className="w-full" onClick={onOpenDisband}>
          解散の内容を確かめる
        </Button>
        <Button variant="outline" className="w-full" onClick={onBack}>
          やめる
        </Button>
      </div>
    </div>
  );
}

function LeaveConfirmReady({
  preview,
  ownerLeaving,
  candidates,
  selectedCandidate,
  pending,
  retrySubmit,
  submitMessage,
  leaveLabel,
  onSelectOwner,
  onOpenFaq,
  onSubmit,
}: {
  preview: RemovalPreview;
  ownerLeaving: boolean;
  candidates: RemovalPreview["nextOwnerCandidates"];
  selectedCandidate: { userId: string; displayName: string } | null;
  pending: boolean;
  retrySubmit: boolean;
  submitMessage: string | null;
  leaveLabel: string;
  onSelectOwner: (userId: string) => void;
  onOpenFaq: () => void;
  onSubmit: () => void;
}) {
  return (
    <>
      {preview.activeTickets.length > 0 && (
        <ActiveTickets tickets={preview.activeTickets} />
      )}
      {ownerLeaving && candidates !== null && (
        <LeaveNextOwnerPicker
          candidates={candidates}
          selectedCandidate={selectedCandidate}
          pending={pending}
          onSelect={onSelectOwner}
        />
      )}
      <section className="space-y-3" aria-labelledby="leave-impact">
        <h2 id="leave-impact" className="text-[15px] font-bold">
          抜けるとどうなるか
        </h2>
        <ErasureImpact preview={preview} kind="leave" />
      </section>
      <Notice message={submitMessage} />
      <FaqEntryLink disabled={pending} onOpen={onOpenFaq} />
      <Button
        className="w-full bg-destructive text-background hover:brightness-105"
        aria-busy={pending}
        disabled={pending || (ownerLeaving && selectedCandidate === null)}
        onClick={onSubmit}
      >
        {pending ? (
          <ActionProgress>送っています</ActionProgress>
        ) : retrySubmit ? (
          "もう一度送る"
        ) : (
          leaveLabel
        )}
      </Button>
    </>
  );
}

function LeaveNextOwnerPicker({
  candidates,
  selectedCandidate,
  pending,
  onSelect,
}: {
  candidates: NonNullable<RemovalPreview["nextOwnerCandidates"]>;
  selectedCandidate: { userId: string; displayName: string } | null;
  pending: boolean;
  onSelect: (userId: string) => void;
}) {
  return (
    <section className="space-y-3" aria-labelledby="leave-next-owner">
      <h2 id="leave-next-owner" className="text-[15px] font-bold">
        次のオーナー
      </h2>
      <div
        role="radiogroup"
        aria-labelledby="leave-next-owner"
        className="overflow-hidden rounded-2xl bg-card"
      >
        {candidates.map((candidate, index) => {
          const checked = selectedCandidate?.userId === candidate.userId;
          return (
            <label
              key={candidate.userId}
              data-press-kind="row"
              className="flex cursor-pointer items-center gap-3 border-t border-border px-4 py-3 first:border-t-0"
            >
              <InitialAvatar
                name={candidate.displayName}
                color={memberColor(candidate.userId)}
              />
              <span className="min-w-0 flex-1 truncate font-bold">
                {candidate.displayName}
              </span>
              {index === 0 && (
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  一番前から参加
                </span>
              )}
              <input
                type="radio"
                name="leave-next-owner-candidate"
                className="peer sr-only"
                checked={checked}
                disabled={pending}
                onChange={() => onSelect(candidate.userId)}
              />
              <span
                aria-hidden="true"
                className={`grid size-6 shrink-0 place-items-center rounded-full border-2 peer-focus-visible:outline-2 peer-focus-visible:outline-ring ${checked ? "border-accent" : "border-muted-foreground"}`}
              >
                {checked && <span className="size-2.5 rounded-full bg-accent" />}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}

function DisbandConfirmScreen({
  api,
  groupId,
  userId,
  initialName,
  onBack,
  onForbidden,
  onGroupRead,
}: {
  api: RegistrationApi;
  groupId: string;
  userId: string;
  initialName: string;
  onBack: () => void;
  onForbidden: () => void;
  onGroupRead: () => void;
}) {
  const navigate = useNavigate();
  const session = useSession();
  const queryClient = useQueryClient();
  const submitting = useRef(false);
  const [preview, setPreview] = useState<DisbandPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [previewReloadCount, setPreviewReloadCount] = useState(0);
  const [expectedName, setExpectedName] = useState(initialName);
  const [name, setName] = useState("");
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [retrySubmit, setRetrySubmit] = useState(false);
  const [pending, setPending] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);
  const [reloadingName, setReloadingName] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    setPreview(null);
    void api
      .disbandPreview(groupId)
      .then((result) => {
        if (active) {
          setPreview(result);
          setLoadError(null);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof RegistrationError && error.code === "forbidden") onForbidden();
        else setLoadError(registrationMessage(error));
      });
    return () => {
      active = false;
    };
  }, [api, groupId, previewReloadCount]);

  const trimmedName = name.trim();
  const nameMatches = trimmedName === expectedName;
  const loading = loadError === null && preview === null;

  async function openSwitch() {
    if (session !== null) removeGroupMembershipCache(queryClient, session, groupId);
    clearLastGroup(userId);
    await navigate(`/groups/${encodeURIComponent(groupId)}/switch`, {
      replace: true,
    });
  }

  async function currentGroupIsMissing() {
    try {
      const groups = await api.groups();
      return !groups.some((group) => group.id === groupId);
    } catch {
      return false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || preview === null || !nameMatches) return;
    submitting.current = true;
    setPending(true);
    setSubmitMessage(null);
    void api
      .disbandGroup(groupId, { name: trimmedName })
      .then(() => openSwitch())
      .catch(async (error: unknown) => {
        if (error instanceof RegistrationError) {
          setRetrySubmit(false);
          if (error.code === "stale_version") {
            setName("");
            setReloadingName(true);
            setPreview(null);
            setPreviewReloadCount((count) => count + 1);
            void api
              .group(groupId)
              .then((group) => {
                setExpectedName(group.name);
                onGroupRead();
                setSubmitMessage(registrationMessage(error));
              })
              .catch((readError: unknown) => {
                setSubmitMessage(registrationMessage(readError));
              })
              .finally(() => {
                setReloadingName(false);
              });
          } else if (error.code === "not_found") {
            if (await currentGroupIsMissing()) {
              await openSwitch();
              return;
            }
            setSubmitMessage(registrationMessage(error));
          } else if (error.code === "forbidden") {
            onForbidden();
          } else {
            setSubmitMessage(registrationMessage(error));
          }
        } else {
          setSubmitMessage(networkSubmitMessage);
          setRetrySubmit(true);
        }
      })
      .finally(() => {
        submitting.current = false;
        setPending(false);
      });
  }

  const canSubmit =
    preview !== null && nameMatches && !pending && !reloadingName;

  if (faqOpen) return <FaqScreen onBack={() => setFaqOpen(false)} />;

  return (
    <RegistrationScreen
      title="グループを解散する"
      group
      header={
        <ConfirmHeader
          title="グループを解散する"
          pending={pending}
          onBack={onBack}
        />
      }
    >
      {loadError !== null && (
        <div className="space-y-3">
          <Notice message={loadError} />
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setPreviewReloadCount((count) => count + 1)}
          >
            もう一度読み込む
          </Button>
        </div>
      )}
      {loading && <p className={detailClass}>読み込んでいます。</p>}
      {preview !== null && (
        <DisbandConfirmForm
          preview={preview}
          expectedName={expectedName}
          name={name}
          pending={pending}
          reloadingName={reloadingName}
          submitMessage={submitMessage}
          retrySubmit={retrySubmit}
          canSubmit={canSubmit}
          onNameChange={(value) => {
            setName(value);
            setSubmitMessage(null);
          }}
          onOpenFaq={() => setFaqOpen(true)}
          onSubmit={submit}
        />
      )}
    </RegistrationScreen>
  );
}

function DisbandConfirmForm({
  preview,
  expectedName,
  name,
  pending,
  reloadingName,
  submitMessage,
  retrySubmit,
  canSubmit,
  onNameChange,
  onOpenFaq,
  onSubmit,
}: {
  preview: DisbandPreview;
  expectedName: string;
  name: string;
  pending: boolean;
  reloadingName: boolean;
  submitMessage: string | null;
  retrySubmit: boolean;
  canSubmit: boolean;
  onNameChange: (value: string) => void;
  onOpenFaq: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="space-y-6" onSubmit={onSubmit}>
      <p className="text-[15px]">
        <strong className="font-bold">{expectedName}</strong>を、全員が使えなくなります。元には戻せません。
      </p>
      {preview.activeTickets.length > 0 && (
        <ActiveTickets tickets={preview.activeTickets} />
      )}
      <ErasureImpact preview={preview} kind="disband" />
      <div className="space-y-3">
        <p className="text-[15px]">
          確かめのため、グループ名「{expectedName}」を入力してください。
        </p>
        <label htmlFor="disband-group-name" className="sr-only">
          グループ名
        </label>
        <input
          id="disband-group-name"
          value={name}
          placeholder="グループ名"
          disabled={pending || reloadingName}
          onChange={(event) => onNameChange(event.currentTarget.value)}
          className="block min-h-12 w-full min-w-0 rounded-2xl border border-input bg-secondary px-4 text-base font-normal shadow-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
        />
      </div>
      <Notice message={submitMessage} />
      <FaqEntryLink disabled={pending} onOpen={onOpenFaq} />
      <Button
        type="submit"
        className={`w-full ${canSubmit ? "bg-destructive text-background hover:brightness-105" : "bg-secondary text-muted-foreground"}`}
        aria-busy={pending}
        disabled={!canSubmit}
      >
        {pending ? (
          <ActionProgress>送っています</ActionProgress>
        ) : retrySubmit ? (
          "もう一度送る"
        ) : (
          "解散する"
        )}
      </Button>
    </form>
  );
}

function ActiveTickets({ tickets }: { tickets: ErasureActiveTicket[] }) {
  return (
    <section
      aria-labelledby="active-tickets-heading"
      className="rounded-2xl bg-danger-soft p-4"
    >
      <h2 id="active-tickets-heading" className="font-bold text-destructive">
        これからの当選チケットがあります
      </h2>
      <ul className="mt-1 space-y-1 text-[15px]">
        {tickets.map((ticket, index) => (
          <li
            key={`${ticket.date}-${ticket.concertName}-${ticket.quantity}-${ticket.recipientDisplayName}-${index}`}
          >
            <time dateTime={ticket.date}>{shortTicketDate(ticket.date)}</time>{" "}
            {ticket.concertName}のチケット{ticket.quantity}枚の記録が消えます。
            {ticket.recipientDisplayName !== "" && `${ticket.recipientDisplayName}に渡す分を含みます。`}
          </li>
        ))}
      </ul>
    </section>
  );
}

function shortTicketDate(date: string) {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return Number.isInteger(month) && Number.isInteger(day)
    ? `${month}/${day}`
    : date;
}

type ImpactCountRow = { label: string; count: number; unit?: string; hideCount?: boolean };

function impactLostRows(
  preview: ErasurePreview,
  kind: "leave" | "disband",
): ImpactCountRow[] {
  const { lost } = preview;
  const requestedAndDrafts =
    lost.merchRequests + lost.merchDrafts;
  if (kind === "leave") {
    return [
      { label: "あなたのチケットの申込", count: lost.ticketApplications },
      { label: "あなたに渡す予定のチケット", count: lost.ticketDistributions },
      { label: "これからの参戦", count: lost.attendances },
      { label: "同行者として入っている記録", count: lost.companions },
      { label: "頼んだグッズと下書き", count: requestedAndDrafts },
      { label: "購入担当のグッズ", count: lost.merchBuyerAssignments },
      { label: "公演やセトリの下書き", count: lost.catalogDrafts },
    ].filter((row) => row.count > 0);
  }
  return [
    { label: "公演とセトリ", count: lost.concerts },
    { label: "チケットの申込", count: lost.ticketApplications },
    { label: "チケットの分配", count: lost.ticketDistributions },
    { label: "グッズと写真", count: lost.merchItems, unit: "品目" },
    { label: "頼んだグッズと下書き", count: requestedAndDrafts },
    { label: "購入担当のグッズ", count: lost.merchBuyerAssignments },
    { label: "これからの参戦", count: lost.attendances },
    { label: "同行者として入っている記録", count: lost.companions },
    { label: "公演やセトリの下書き", count: lost.catalogDrafts },
    { label: "メンバーと招待リンク", count: lost.members, hideCount: true },
  ].filter((row) => row.count > 0);
}

function ErasureImpact({
  preview,
  kind,
}: {
  preview: ErasurePreview;
  kind: "leave" | "disband";
}) {
  const lostRows = impactLostRows(preview, kind);
  const keptAttendances = preview.kept.attendances;
  const keptLabel =
    kind === "leave"
      ? "行った公演の参戦（自分だけが見られます）"
      : "行った公演の参戦";
  const keptNote =
    kind === "leave"
      ? "公演、セトリ、確定したグッズ"
      : "それぞれ本人だけが見られます";
  const showKept = kind === "leave" || keptAttendances > 0;
  return (
    <section
      className="overflow-hidden rounded-2xl bg-card"
      aria-label="消えるものと残るもの"
    >
      <div className={showKept ? "border-b border-border p-4" : "p-4"}>
        <h2 className="font-bold text-destructive">消えるもの</h2>
        <ul className="mt-1">
          {lostRows.map((row) => (
            <li key={row.label} className="flex items-start gap-3 py-0.5">
              <span
                aria-hidden="true"
                className="mt-0.5 w-4 shrink-0 text-destructive"
              >
                −
              </span>
              <span className="min-w-0 flex-1">{row.label}</span>
              {row.hideCount !== true && (
                <span className="shrink-0 pl-3 text-right font-latin text-muted-foreground">
                  {row.count}
                  {row.unit ?? "件"}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      {showKept && (
        <div className="p-4">
          <h2 className="font-bold text-status-success">残るもの</h2>
          <ul className="mt-1">
            {keptAttendances > 0 && (
              <li className="flex items-start gap-3 py-0.5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 w-4 shrink-0 text-status-success"
                >
                  ✓
                </span>
                <span className="min-w-0 flex-1">{keptLabel}</span>
                <span className="shrink-0 pl-3 text-right font-latin text-muted-foreground">
                  {keptAttendances}件
                </span>
              </li>
            )}
            <li className="flex items-start gap-3 py-0.5">
              <span
                aria-hidden="true"
                className="mt-0.5 w-4 shrink-0 text-status-success"
              >
                ✓
              </span>
              <span className="min-w-0 flex-1">{keptNote}</span>
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}

function RenameGroupSheet({ initialName, rename, onClose, onForbidden, onSaved }: {
  initialName: string;
  rename: (name: string) => Promise<void>;
  onClose: () => void;
  onForbidden: () => void;
  onSaved: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [name, setName] = useState(initialName);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => {
      const restoreFocus = restoreFocusRef.current;
      restoreFocusRef.current = null;
      // この後始末はdialogがDOMから外れる前に動く。モーダルを閉じないと外の要素に焦点を移せない。
      if (dialog.open) {
        if (typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      }
      if (restoreFocus?.isConnected) restoreFocus.focus();
    };
  }, []);

  function close() {
    if (!pending) onClose();
  }

  function clickBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) close();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const nextName = name.trim();
    if (nextName === initialName) {
      onClose();
      return;
    }
    const length = [...nextName].length;
    if (length < 1 || length > 50) {
      setMessage(nameLengthMessage);
      return;
    }
    setPending(true);
    setMessage(null);
    void rename(nextName).then(() => {
      onSaved();
    }).catch((error: unknown) => {
      setMessage(renameFailureMessage);
      if (error instanceof RegistrationError && error.code === "forbidden") onForbidden();
    }).finally(() => {
      setPending(false);
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="group-rename-sheet-title"
      className="fixed inset-x-0 bottom-0 top-auto z-50 mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-[0_-8px_32px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={clickBackdrop}
    >
      <form method="dialog" className="space-y-4" onSubmit={submit}>
        <div aria-hidden="true" className="mx-auto h-1.5 w-12 rounded-full bg-muted-foreground/30" />
        <div className="space-y-1">
          <h2 id="group-rename-sheet-title" className="text-2xl font-bold">グループ名を変える</h2>
          <p className="text-[13px] text-muted-foreground">メンバー全員の画面で変わります。</p>
        </div>
        <Notice message={message} />
        <div>
          <label htmlFor="group-rename-name" className="sr-only">グループ名</label>
          <input
            ref={inputRef}
            id="group-rename-name"
            value={name}
            disabled={pending}
            onChange={(event) => {
              setName(event.currentTarget.value);
              setMessage(null);
            }}
            className="block min-h-12 w-full min-w-0 rounded-2xl border border-input bg-background px-4 text-base font-normal shadow-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
          />
          <p aria-live="polite" className="mt-1 text-right font-latin text-[13px] text-muted-foreground">{[...name].length} / 50</p>
        </div>
        <Button type="submit" className="w-full" aria-busy={pending} disabled={pending}>
          {pending ? <ActionProgress>保存しています</ActionProgress> : "保存"}
        </Button>
      </form>
    </dialog>
  );
}
