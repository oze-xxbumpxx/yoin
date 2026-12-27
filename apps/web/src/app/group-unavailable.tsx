import { useCallback } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { writeLastGroup } from "./group-storage";
import type { MyGroup } from "./registration";
import { RegistrationScreen } from "./registration-screen";
import { RegistrationError } from "./registration";

type GroupNotFoundHandler = (groupId: string) => void;

const wrappedGroupApis = new WeakSet<object>();
const reportedGroupNotFoundErrors = new WeakSet<object>();
let groupNotFoundHandler: GroupNotFoundHandler | null = null;

export function isGroupNotFound(error: unknown): error is RegistrationError {
  return error instanceof RegistrationError && error.status === 404 && error.code === "not_found";
}

export function notifyGroupNotFound(error: unknown, groupId: string) {
  if (!isGroupNotFound(error) || reportedGroupNotFoundErrors.has(error)) return;
  reportedGroupNotFoundErrors.add(error);
  groupNotFoundHandler?.(groupId);
}

export function listenGroupNotFound(handler: GroupNotFoundHandler) {
  groupNotFoundHandler = handler;
  return () => {
    if (groupNotFoundHandler === handler) groupNotFoundHandler = null;
  };
}

export function wrapGroupNotFoundApi(api: object) {
  if (wrappedGroupApis.has(api)) return;
  const mutable = api as Record<string, unknown>;
  for (const [key, value] of Object.entries(mutable)) {
    if (typeof value !== "function") continue;
    const original = value as (...args: unknown[]) => unknown;
    mutable[key] = async (...args: unknown[]) => {
      try {
        return await original(...args);
      } catch (error) {
        if (typeof args[0] === "string") notifyGroupNotFound(error, args[0]);
        throw error;
      }
    };
  }
  wrappedGroupApis.add(api);
}

export function GroupUnavailable({ groups }: { groups: MyGroup[] }) {
  const { groupId = "" } = useParams();
  const account = useAccount();
  const user = account?.account?.kind === "registered" ? account.account.user : null;
  const personalGroupId = groups.find((group) => group.kind === "personal" && group.status === "active")?.id ?? user?.personalGroupId ?? null;
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => {
    heading?.focus();
  }, []);

  function rememberPersonalGroup() {
    if (user !== null && personalGroupId !== null) writeLastGroup(user.userId, personalGroupId);
  }

  return (
    <RegistrationScreen title="このグループは表示できません" group={personalGroupId !== null} groupNavGroupId={personalGroupId ?? undefined} header={<></>}>
      <div className="my-auto flex w-full flex-col items-center gap-8 py-10 text-center">
        <span aria-hidden="true" className="grid size-24 place-items-center rounded-full bg-secondary text-muted-foreground">
          <svg viewBox="0 0 24 24" className="size-11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="m5.7 5.7 12.6 12.6" />
          </svg>
        </span>
        <div className="space-y-3">
          <h1 ref={focusHeading} tabIndex={-1} className="text-2xl font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">このグループは表示できません</h1>
          <p className="text-[15px] leading-relaxed text-muted-foreground">解散したか、メンバーから外れています。行った公演の記録は「自分」に残っています。</p>
        </div>
        <div className="flex w-full flex-col gap-3">
          {personalGroupId !== null && (
            <Button asChild className="min-h-14 w-full text-base">
              <Link to={`/groups/${encodeURIComponent(personalGroupId)}`} onClick={rememberPersonalGroup}>自分用グループを開く</Link>
            </Button>
          )}
          <Button asChild variant="secondary" className="min-h-14 w-full text-base">
            <Link to={`/groups/${encodeURIComponent(groupId)}/switch`}>グループを切り替える</Link>
          </Button>
        </div>
      </div>
    </RegistrationScreen>
  );
}
