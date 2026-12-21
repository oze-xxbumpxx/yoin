import { useEffect, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import type { NavigationType } from "react-router";
import { BackButton } from "../components/ui/back-button";
import { useCatalogApi } from "./concert-screen-utils";
import type { Group } from "./registration";

const sourceGroupKey = "yoinGroupTabSourceGroupId";

export type MyGroupNavigationState = { [sourceGroupKey]: string };

export function myGroupNavigationState(groupId: string): MyGroupNavigationState {
  return { [sourceGroupKey]: groupId };
}

function sourceGroupFromState(state: unknown): string | null {
  if (state === null || typeof state !== "object" || !(sourceGroupKey in state)) return null;
  const value = (state as Record<string, unknown>)[sourceGroupKey];
  return typeof value === "string" && value !== "" ? value : null;
}

export type MyGroupDestination = {
  groupId: string | null | undefined;
  navigationState: MyGroupNavigationState | null;
};

export function myGroupNavigationProps(destination: MyGroupDestination) {
  return {
    group: destination.groupId !== null && destination.groupId !== undefined,
    groupNavGroupId: destination.groupId ?? undefined,
    groupNavActive: "account" as const,
  };
}

export function useMyGroupDestination(): MyGroupDestination {
  const api = useCatalogApi();
  const { state } = useLocation();
  const sourceGroupId = sourceGroupFromState(state);
  const [groups, setGroups] = useState<Group[] | null>(null);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    setGroups(null);
    void api.groups().then((result) => {
      if (active) setGroups(result);
    }).catch(() => {
      if (active) setGroups([]);
    });
    return () => {
      active = false;
    };
  }, [api]);

  if (groups === null) {
    return {
      groupId: undefined,
      navigationState: sourceGroupId === null ? null : myGroupNavigationState(sourceGroupId),
    };
  }
  const source = sourceGroupId === null
    ? undefined
    : groups.find((group) => group.id === sourceGroupId && group.status === "active");
  const fallback = groups.find((group) => group.kind === "shared" && group.status === "active");
  const groupId = source?.id ?? fallback?.id ?? null;
  return {
    groupId,
    navigationState: groupId === null ? null : myGroupNavigationState(groupId),
  };
}

function hasVoidHistoryEntry() {
  if (typeof window === "undefined") return false;
  const state: unknown = window.history.state;
  if (state === null || typeof state !== "object" || !("yoinHistoryIndex" in state)) return false;
  return typeof state.yoinHistoryIndex === "number" && state.yoinHistoryIndex > 0;
}

export function canReturnWithHistory(navigationType: NavigationType) {
  return navigationType !== "POP" || hasVoidHistoryEntry();
}

export function HistoryBackButton({ label = "戻る", fallback, fallbackState = null, className }: {
  label?: string;
  fallback: string;
  fallbackState?: unknown;
  className?: string;
}) {
  const navigate = useNavigate();
  const navigationType = useNavigationType();

  function goBack() {
    if (canReturnWithHistory(navigationType)) void navigate(-1);
    else void navigate(fallback, { state: fallbackState });
  }

  return (
    <BackButton label={label} className={className} onClick={goBack}>
      <span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">‹</span>
    </BackButton>
  );
}
