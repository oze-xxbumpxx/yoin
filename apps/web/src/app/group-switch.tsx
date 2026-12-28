import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { StatusBadge } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { writeLastGroup } from "./group-storage";
import { RegistrationError } from "./registration";
import type { MyGroup } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, LoadError, Notice, RegistrationScreen, newRequestId, registrationMessage, useAction } from "./registration-screen";

const groupNameLimit = 50;

type CreateGroupRequest = { id: string; name: string };
type CreateGroup = (data: CreateGroupRequest) => Promise<{ id: string }>;
type CreateGroupRequestRef = { current: CreateGroupRequest | null };

export function GroupSwitch() {
  const { groupId = "" } = useParams();
  const navigate = useNavigate();
  const account = useAccount();
  const api = account?.api ?? null;
  const user = account?.account?.kind === "registered" ? account.account.user : null;
  const [groups, setGroups] = useState<MyGroup[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const createRequest = useRef<CreateGroupRequest | null>(null);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    void api.groups().then((items) => {
      if (active) {
        setGroups(items);
        setLoadError(null);
      }
    }).catch((error: unknown) => {
      if (active) setLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api]);

  function openGroup(id: string) {
    if (user !== null) writeLastGroup(user.userId, id);
    void navigate(`/groups/${encodeURIComponent(id)}`);
  }

  const activeGroups = (groups ?? []).filter((group) => group.status === "active");
  const sharedGroups = activeGroups.filter((group) => group.kind === "shared");
  const personalGroups = activeGroups.filter((group) => group.kind === "personal");
  const loading = loadError === null && groups === null;

  return (
    <RegistrationScreen title="グループの切り替え" group back>
      <LoadError message={loadError} />
      {loading && <p className={detailClass}>読み込んでいます。</p>}
      {groups !== null && <>
        {sharedGroups.length > 0 && <GroupSection title="仲間と使うグループ" groups={sharedGroups} currentGroupId={groupId} onOpen={openGroup} />}
        {personalGroups.length > 0 && <GroupSection title="自分用" groups={personalGroups} currentGroupId={groupId} onOpen={openGroup} />}
        <Button className="w-full" onClick={() => flushSync(() => setCreateOpen(true))}><span aria-hidden="true">＋</span>グループを作る</Button>
      </>}
      {createOpen && api !== null && user !== null && (
        <CreateGroupSheet createGroup={(data) => api.createGroup(data)} request={createRequest} onClose={() => setCreateOpen(false)} onCreated={openGroup} />
      )}
    </RegistrationScreen>
  );
}

function GroupSection({ title, groups, currentGroupId, onOpen }: {
  title: string;
  groups: MyGroup[];
  currentGroupId: string;
  onOpen: (groupId: string) => void;
}) {
  const headingId = `${title === "自分用" ? "personal" : "shared"}-groups-heading`;
  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-[15px] font-bold">{title}</h2>
      <ul className="overflow-hidden rounded-2xl bg-card">
        {groups.map((group) => <GroupRow key={group.id} group={group} selected={group.id === currentGroupId} onOpen={() => onOpen(group.id)} />)}
      </ul>
    </section>
  );
}

function GroupRow({ group, selected, onOpen }: { group: MyGroup; selected: boolean; onOpen: () => void }) {
  const detail = group.kind === "personal"
    ? "ひとりで記録"
    : typeof group.memberCount === "number" ? `${group.memberCount}人` : null;
  return (
    <li className="border-t border-border first:border-t-0">
      <button type="button" onClick={onOpen} className="flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
          {group.kind === "personal" ? <PersonIcon /> : <PeopleIcon />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold">{group.name}</span>
          {detail !== null && <span className="mt-0.5 block text-[13px] text-muted-foreground">{detail}</span>}
        </span>
        {selected && <StatusBadge tone="success" className="shrink-0 gap-1"><CheckIcon />選択中</StatusBadge>}
        <span aria-hidden="true" className="shrink-0 text-xl text-muted-foreground">›</span>
      </button>
    </li>
  );
}

function CreateGroupSheet({ createGroup, request, onClose, onCreated }: {
  createGroup: CreateGroup;
  request: CreateGroupRequestRef;
  onClose: () => void;
  onCreated: (groupId: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submitting = useRef(false);
  const [name, setName] = useState("");
  const [invalidInput, setInvalidInput] = useState(false);
  const action = useAction();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog !== null && !dialog.open) {
      try {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      } catch {
        dialog.setAttribute("open", "");
      }
    }
    inputRef.current?.focus();
  }, []);

  const trimmedName = name.trim();
  const nameLength = Array.from(trimmedName).length;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    void action.run(async () => {
      if (nameLength === 0 || nameLength > groupNameLimit) {
        setInvalidInput(true);
        throw new RegistrationError(422, "invalid_input");
      }
      if (request.current?.name !== trimmedName) request.current = { id: newRequestId(), name: trimmedName };
      const created = await createGroup({ id: request.current.id, name: trimmedName });
      request.current = null;
      onCreated(created.id);
    }).finally(() => { submitting.current = false; });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="group-create-sheet-title"
      className="fixed inset-x-0 bottom-0 top-auto z-50 mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-[0_-8px_32px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!action.pending) onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget || action.pending) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}
    >
      <form method="post" className="space-y-4" onSubmit={submit}>
        <div aria-hidden="true" className="mx-auto h-1.5 w-12 rounded-full bg-muted-foreground/30" />
        <div>
          <h2 id="group-create-sheet-title" className="text-2xl font-bold">グループを作る</h2>
          <p id="group-create-sheet-note" className="mt-1 text-[13px] text-muted-foreground">作ったあと、招待リンクでメンバーを招待できます。</p>
        </div>
        <div>
          <label className={labelClass}>グループの名前
            <input
              ref={inputRef}
              value={name}
              className={`${fieldClass} bg-background!`}
              required
              aria-invalid={invalidInput}
              aria-describedby="group-create-sheet-note group-create-name-count"
              onChange={(event) => {
                setName(event.currentTarget.value);
                setInvalidInput(false);
                action.setMessage(null);
              }}
            />
          </label>
          <p id="group-create-name-count" className={`mt-1 text-right font-latin text-[13px] ${nameLength > groupNameLimit ? "text-destructive" : "text-muted-foreground"}`}>{nameLength} / {groupNameLimit}</p>
        </div>
        <Notice message={action.message} />
        <Button className="w-full" type="submit" aria-busy={action.pending} disabled={action.pending}>{action.pending ? <ActionProgress>作っています</ActionProgress> : "作る"}</Button>
      </form>
    </dialog>
  );
}

function PeopleIcon() {
  return <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
}

function PersonIcon() {
  return <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>;
}

function CheckIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="m4 12.5 5 5L20 6.5" /></svg>;
}
