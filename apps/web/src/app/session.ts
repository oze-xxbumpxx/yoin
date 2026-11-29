import { QueryClient } from "@tanstack/react-query";

export type Session = {
  readonly id: number;
  readonly queryClient: QueryClient;
  readonly signal: AbortSignal;
  readonly queryKey: (groupId: string | null, ...parts: readonly unknown[]) => readonly unknown[];
};

export function createSessionStore() {
  let nextId = 0;
  let active: { session: Session; close: () => void } | null = null;
  const listeners = new Set<() => void>();

  function publish() {
    for (const listener of listeners) listener();
  }

  function stopSession() {
    const previous = active;
    if (previous === null) return;
    active = null;
    try {
      previous.close();
    } finally {
      publish();
    }
  }

  return {
    getSnapshot: () => active?.session ?? null,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    startSession(userId: string) {
      stopSession();
      const controller = new AbortController();
      const queryClient = new QueryClient();
      const session: Session = {
        id: ++nextId,
        queryClient,
        signal: controller.signal,
        queryKey: (groupId, ...parts) => ["user", userId, "group", groupId, ...parts],
      };
      active = {
        session,
        close: () => {
          controller.abort();
          queryClient.clear();
        },
      };
      publish();
      return session;
    },
    stopSession,
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
