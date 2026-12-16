import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router";

export type LeaveBlocker = {
  state: "unblocked" | "blocked" | "proceeding";
  reset: () => void;
  proceed: () => void;
};

type NavigationBlockerRegistry = ReturnType<typeof createNavigationBlockerRegistry>;
const NavigationBlockerContext = createContext<NavigationBlockerRegistry | null>(null);

type BlockedNavigation = () => unknown;

function isPromiseLike(value: unknown): value is PromiseLike<void> {
  return typeof value === "object" && value !== null && "then" in value
    && typeof (value as { then: unknown }).then === "function";
}

export function createNavigationBlockerRegistry() {
  let active = false;
  let proceeding = false;
  let pendingNavigation: BlockedNavigation | null = null;
  const listeners = new Set<() => void>();
  function publish() {
    for (const listener of listeners) listener();
  }
  function clear() {
    pendingNavigation = null;
    proceeding = false;
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    blocked() {
      return pendingNavigation !== null;
    },
    setActive(next: boolean) {
      active = next;
      if (!next) clear();
      publish();
    },
    release() {
      active = false;
      clear();
      publish();
    },
    requestNavigation(navigation: BlockedNavigation) {
      if (!active) return false;
      if (proceeding) {
        proceeding = false;
        return false;
      }
      pendingNavigation = navigation;
      publish();
      return true;
    },
    reset() {
      if (pendingNavigation === null) return;
      pendingNavigation = null;
      publish();
    },
    proceed() {
      const navigation = pendingNavigation;
      if (navigation === null) return;
      pendingNavigation = null;
      proceeding = true;
      publish();
      const completion = navigation();
      if (isPromiseLike(completion)) completion.then(() => { proceeding = false; }, () => { proceeding = false; });
    },
  };
}

export function NavigationBlockerProvider({ registry, children }: {
  registry: NavigationBlockerRegistry;
  children: ReactNode;
}) {
  return <NavigationBlockerContext.Provider value={registry}>{children}</NavigationBlockerContext.Provider>;
}

export function NavigationBlocker({ when, children }: {
  when: boolean;
  children: (blocker: LeaveBlocker) => ReactNode;
}) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  if (dataRouter !== null) return <DataNavigationBlocker when={when}>{children}</DataNavigationBlocker>;
  return <VoidNavigationBlocker when={when}>{children}</VoidNavigationBlocker>;
}

function DataNavigationBlocker({ when, children }: {
  when: boolean;
  children: (blocker: LeaveBlocker) => ReactNode;
}) {
  const blocker = useBlocker(when);
  useEffect(() => {
    if (!when && blocker.state === "blocked") blocker.reset?.();
  }, [when, blocker]);
  const leaveBlocker = useMemo<LeaveBlocker>(() => ({
    state: blocker.state,
    reset: () => blocker.reset?.(),
    proceed: () => blocker.proceed?.(),
  }), [blocker]);
  return children(leaveBlocker);
}

function VoidNavigationBlocker({ when, children }: {
  when: boolean;
  children: (blocker: LeaveBlocker) => ReactNode;
}) {
  const registry = useContext(NavigationBlockerContext);
  if (registry === null) {
    return children({ state: "unblocked", reset: () => {}, proceed: () => {} });
  }
  return <RegisteredVoidNavigationBlocker registry={registry} when={when}>{children}</RegisteredVoidNavigationBlocker>;
}

function RegisteredVoidNavigationBlocker({ registry, when, children }: {
  registry: NavigationBlockerRegistry;
  when: boolean;
  children: (blocker: LeaveBlocker) => ReactNode;
}) {
  useEffect(() => {
    registry.setActive(when);
    return () => registry.release();
  }, [registry, when]);
  const blocked = useSyncExternalStore(registry.subscribe, registry.blocked, () => false);
  const blocker = useMemo<LeaveBlocker>(() => ({
    state: blocked ? "blocked" : "unblocked",
    reset: () => registry.reset(),
    proceed: () => registry.proceed(),
  }), [blocked, registry]);
  return children(blocker);
}
