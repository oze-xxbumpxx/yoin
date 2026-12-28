import { useEffect, useState } from "react";
import { useLocation } from "react-router";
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

export { canReturnWithHistory, HistoryBackButton } from "./history-back-button";
