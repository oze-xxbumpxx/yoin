import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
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
};
const Context = createContext<AccountContext | null>(null);

export function AccountProvider({ store, children, api: supplied }: {
  store: SessionStore;
  children: ReactNode;
  api?: RegistrationApi;
}) {
  const client = useMemo(() => {
    const api = supplied ?? (typeof window === "undefined" ? null : createRegistrationApi(window.location.origin));
    return api === null ? null : { api, actions: createAccountActions(api, store) };
  }, [store, supplied]);
  const [account, setAccount] = useState<Account>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  useEffect(() => {
    if (client === null) return;
    let active = true;
    void client.actions.refresh().then((result) => {
      if (active && result !== null) setAccount(result);
    }).catch((error: unknown) => { if (active) setLoadError(error ?? new Error()); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [client]);
  if (client === null) return children;
  async function publish(read: () => Promise<Account | null>) {
    const result = await read();
    if (result !== null) { setAccount(result); setLoadError(null); }
    return result;
  }
  return (
    <Context.Provider value={{
      api: client.api, account, loading, loadError,
      refresh: () => publish(client.actions.refresh),
      signIn: () => publish(client.actions.signIn),
      signOut: async () => {
        await client.actions.signOut();
        setAccount({ kind: "anonymous" });
      },
    }}>
      {children}
    </Context.Provider>
  );
}

export function useAccount() {
  return useContext(Context);
}
