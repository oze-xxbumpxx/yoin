import "../styles/app.css";
import { useRouter } from "@void/react";
import { useEffect, useMemo, useState } from "react";
import { Router, createPath } from "react-router";
import type { Navigator } from "react-router";
import { AccountProvider } from "./account-provider";
import { AppRoutes } from "./routes";
import { createSessionStore } from "./session";
import { registerServiceWorker } from "../service-worker-registration";
import { SessionProvider } from "./session-provider";

const createHref: Navigator["createHref"] = (to) => typeof to === "string" ? to : createPath(to);

export function VoidApp() {
  const router = useRouter();
  const [store] = useState(createSessionStore);
  const navigator = useMemo<Navigator>(() => ({
    createHref,
    go: (delta) => window.history.go(delta),
    push: (to) => { void router.visit(createHref(to), { preserveState: true }); },
    replace: (to) => { void router.visit(createHref(to), { preserveState: true, replace: true }); },
  }), [router]);
  const { pathname, search, hash } = router.url;
  useEffect(registerServiceWorker, []);
  useEffect(() => {
    const theme = window.matchMedia("(prefers-color-scheme: dark)");
    const setThemeColor = () => {
      document.querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme.matches ? "#121212" : "#f7f5f1");
    };
    setThemeColor();
    theme.addEventListener("change", setThemeColor);
    return () => theme.removeEventListener("change", setThemeColor);
  }, [pathname, search]);
  return (
    <AccountProvider store={store}>
      <SessionProvider store={store}>
        <Router location={{ pathname, search, hash }} navigator={navigator} static={typeof window === "undefined"}>
          <AppRoutes />
        </Router>
      </SessionProvider>
    </AccountProvider>
  );
}
