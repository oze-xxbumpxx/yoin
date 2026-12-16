import "../styles/app.css";
import { useRouter } from "@void/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Router, createPath } from "react-router";
import type { Navigator } from "react-router";
import { AccountProvider } from "./account-provider";
import { NavigationBlockerProvider, createNavigationBlockerRegistry } from "./navigation-blocker";
import { AppRoutes } from "./routes";
import { createSessionStore } from "./session";
import { registerServiceWorker } from "../service-worker-registration";
import { SessionProvider } from "./session-provider";

const createHref: Navigator["createHref"] = (to) => typeof to === "string" ? to : createPath(to);

export function VoidApp() {
  const router = useRouter();
  const [store] = useState(createSessionStore);
  const [navigationBlockers] = useState(createNavigationBlockerRegistry);
  const navigationId = useRef(0);
  const [, refreshHistoryState] = useState(0);
  const navigator = useMemo<Navigator>(() => {
    async function visit(to: Parameters<Navigator["push"]>[0], state: unknown, replace: boolean) {
      const id = ++navigationId.current;
      const href = createHref(to);
      await router.visit(href, { preserveState: true, replace });
      if (id !== navigationId.current || createPath(window.location) !== href) return;
      // Void writes its own scroll key. Keep it when adding React Router's state.
      window.history.replaceState({ ...window.history.state, yoinRouteState: state ?? null }, "");
      refreshHistoryState((revision) => revision + 1);
    }
    function navigate(navigation: () => void) {
      if (!navigationBlockers.requestNavigation(navigation)) navigation();
    }
    return {
      createHref,
      go: (delta) => {
        navigate(() => {
          navigationId.current++;
          window.history.go(delta);
        });
      },
      push: (to, state) => { navigate(() => { void visit(to, state, false); }); },
      replace: (to, state) => { navigate(() => { void visit(to, state, true); }); },
    };
  }, [router, navigationBlockers]);
  const { pathname, search, hash } = router.url;
  useEffect(registerServiceWorker, []);
  useEffect(() => {
    function onPopState() {
      navigationId.current++;
      refreshHistoryState((revision) => revision + 1);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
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
  const state = typeof window === "undefined" ? null : window.history.state?.yoinRouteState;
  return (
    <NavigationBlockerProvider registry={navigationBlockers}>
      <AccountProvider store={store}>
        <SessionProvider store={store}>
          <Router location={{ pathname, search, hash, state }} navigator={navigator} static={typeof window === "undefined"}>
            <AppRoutes />
          </Router>
        </SessionProvider>
      </AccountProvider>
    </NavigationBlockerProvider>
  );
}
