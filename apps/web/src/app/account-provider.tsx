import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { clearAttendanceRecordDrafts } from "./attendance-record-draft";
import { createAccountActions, createRegistrationApi } from "./registration";
import type { Account } from "./registration";
import type { SessionStore } from "./session";

type RegistrationApi = ReturnType<typeof createRegistrationApi>;
type AccountContext = {
  api: RegistrationApi;
  account: Account | undefined;
  loading: boolean;
  loadError: unknown;
  refresh: () => Promise<Account | null>;
  signIn: () => Promise<Account | null>;
  signOut: () => Promise<void>;
  remoteSignOut: boolean;
  finishRemoteSignOut: () => void;
};
const Context = createContext<AccountContext | null>(null);
const logoutChannel = "yoin-account";
const logoutMessage = "signed-out";

function createAccountConnection(store: SessionStore, createApi: (signal: AbortSignal) => RegistrationApi) {
  function open() {
    const controller = new AbortController();
    const api = createApi(controller.signal);
    return { api, controller, actions: createAccountActions(api, store) };
  }
  let client = open();
  return {
    current: () => client,
    reset() {
      const previous = client;
      client = open();
      previous.controller.abort();
      previous.actions.clear();
    },
  };
}

export function AccountProvider({ store, children, api: supplied }: {
  store: SessionStore;
  children: ReactNode;
  api?: RegistrationApi;
}) {
  const connection = useMemo(() => {
    if (supplied) return createAccountConnection(store, () => supplied);
    if (typeof window === "undefined") return null;
    const origin = window.location.origin;
    return createAccountConnection(store, (signal) => createRegistrationApi(origin, fetch, signal));
  }, [store, supplied]);
  const [account, setAccount] = useState<Account>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [remoteSignOut, setRemoteSignOut] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (connection === null) return;
    const client = connection.current();
    let active = true;
    const isCurrent = () => active && !client.controller.signal.aborted;
    void client.actions.refresh().then((result) => {
      if (isCurrent() && result !== null) setAccount(result);
    }).catch((error: unknown) => { if (isCurrent()) setLoadError(error ?? new Error()); }).finally(() => { if (isCurrent()) setLoading(false); });
    return () => { active = false; };
  }, [connection]);

  useEffect(() => {
    if (connection === null || typeof window === "undefined" || typeof window.BroadcastChannel !== "function") return;
    const broadcast = new window.BroadcastChannel(logoutChannel);
    channel.current = broadcast;
    broadcast.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data !== logoutMessage) return;
      setRemoteSignOut(true);
      setAccount({ kind: "anonymous" });
      setLoadError(null);
      setLoading(false);
      connection.reset();
    };
    return () => {
      channel.current = null;
      broadcast.close();
    };
  }, [connection]);

  const client = connection?.current();
  if (!connection || !client) return children;
  async function publish(read: () => Promise<Account | null>) {
    const result = await read();
    if (client?.controller.signal.aborted) return null;
    if (result !== null) { setAccount(result); setLoadError(null); }
    return result;
  }
  return (
    <Context.Provider value={{
      api: client.api, account, loading, loadError,
      refresh: () => publish(client.actions.refresh),
      signIn: () => publish(client.actions.signIn),
      signOut: async () => {
        const userId = await client.actions.signOut();
        if (userId !== null) clearAttendanceRecordDrafts(userId);
        if (client.controller.signal.aborted) return;
        connection.reset();
        setLoading(false);
        setLoadError(null);
        setAccount({ kind: "anonymous" });
        channel.current?.postMessage(logoutMessage);
      },
      remoteSignOut,
      finishRemoteSignOut: () => setRemoteSignOut(false),
    }}>
      {children}
    </Context.Provider>
  );
}

export function useAccount() {
  return useContext(Context);
}
