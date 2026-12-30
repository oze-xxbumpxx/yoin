import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { Session, SessionStore } from "./session";

const SessionContext = createContext<{ session: Session | null; store: SessionStore } | null>(null);
const getServerSnapshot = () => null;

function useSessionIsolationEpoch(session: Session | null) {
  const [isolation, setIsolation] = useState({ session, epoch: 0 });
  if (isolation.session !== session) {
    setIsolation({
      session,
      epoch: isolation.session !== null && session !== null ? isolation.epoch + 1 : isolation.epoch,
    });
  }
  return isolation.epoch;
}

export function SessionProvider({ store, children }: { store: SessionStore; children: ReactNode }) {
  const session = useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot);
  const isolationEpoch = useSessionIsolationEpoch(session);
  const [signedOutQueryClient] = useState(() => new QueryClient());
  return (
    <SessionContext.Provider value={{ session, store }}>
      <QueryClientProvider key={isolationEpoch} client={session?.queryClient ?? signedOutQueryClient}>
        {children}
      </QueryClientProvider>
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useSessionContext().session;
}

function useSessionContext() {
  const context = useContext(SessionContext);
  if (context === null) throw new Error("Missing session provider");
  return context;
}
