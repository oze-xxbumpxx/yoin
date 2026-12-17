import "../styles/app.css";
import { useRouter } from "@void/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Router, createPath } from "react-router";
import type { Navigator } from "react-router";
import { AccountProvider } from "./account-provider";
import { NavigationBlockerProvider, createNavigationBlockerRegistry } from "./navigation-blocker";
import { AppRoutes } from "./routes";
import { createSessionStore } from "./session";
import { registerServiceWorker } from "../service-worker-registration";
import { SessionProvider } from "./session-provider";

const createHref: Navigator["createHref"] = (to) => typeof to === "string" ? to : createPath(to);

function readHistoryIndex(): number | null {
  const value: unknown = window.history.state?.yoinHistoryIndex;
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

type PopStateInterceptor = () => boolean;
let popStateInterceptor: PopStateInterceptor | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => {
    if (popStateInterceptor?.() === true) event.stopImmediatePropagation();
  });
}

export function VoidApp() {
  const router = useRouter();
  const [store] = useState(createSessionStore);
  const [navigationBlockers] = useState(createNavigationBlockerRegistry);
  const navigationId = useRef(0);
  const historyIndex = useRef<number | null>(null);
  const [, refreshHistoryState] = useState(0);
  const ensureHistoryIndex = useCallback(() => {
    if (historyIndex.current !== null) return historyIndex.current;
    const existing = readHistoryIndex();
    if (existing !== null) {
      historyIndex.current = existing;
      return existing;
    }
    window.history.replaceState({ ...window.history.state, yoinHistoryIndex: 0 }, "");
    historyIndex.current = 0;
    return 0;
  }, []);
  const goHistory = useCallback((delta: number) => new Promise<void>((resolve) => {
    let finished = false;
    function done() {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      window.removeEventListener("popstate", onDone, true);
      resolve();
    }
    function onDone() {
      done();
    }
    const timer = window.setTimeout(done, 1000);
    window.addEventListener("popstate", onDone, true);
    navigationId.current++;
    window.history.go(delta);
  }), []);
  const navigator = useMemo<Navigator>(() => {
    async function visit(to: Parameters<Navigator["push"]>[0], state: unknown, replace: boolean) {
      const id = ++navigationId.current;
      const href = createHref(to);
      await router.visit(href, { preserveState: true, replace });
      if (id !== navigationId.current || createPath(window.location) !== href) return;
      const baseIndex = ensureHistoryIndex();
      const nextIndex = replace ? baseIndex : baseIndex + 1;
      // Void writes its own scroll key. Keep it when adding React Router's state.
      window.history.replaceState({ ...window.history.state, yoinRouteState: state ?? null, yoinHistoryIndex: nextIndex }, "");
      historyIndex.current = nextIndex;
      refreshHistoryState((revision) => revision + 1);
    }
    function navigate(navigation: () => unknown) {
      if (!navigationBlockers.requestNavigation(navigation)) navigation();
    }
    return {
      createHref,
      go: (delta) => {
        navigate(() => goHistory(delta));
      },
      push: (to, state) => { navigate(() => visit(to, state, false)); },
      replace: (to, state) => { navigate(() => visit(to, state, true)); },
    };
  }, [router, navigationBlockers, ensureHistoryIndex, goHistory]);
  const { pathname, search, hash } = router.url;
  useEffect(registerServiceWorker, []);
  useEffect(() => {
    ensureHistoryIndex();
    function onPopState() {
      navigationId.current++;
      refreshHistoryState((revision) => revision + 1);
      const targetIndex = readHistoryIndex();
      if (targetIndex === null) return false;
      const currentIndex = ensureHistoryIndex();
      const delta = targetIndex - currentIndex;
      if (delta === 0) return false;
      if (!navigationBlockers.requestNavigation(() => goHistory(delta))) {
        historyIndex.current = targetIndex;
        return false;
      }
      window.history.go(-delta);
      return true;
    }
    popStateInterceptor = onPopState;
    return () => {
      if (popStateInterceptor === onPopState) popStateInterceptor = null;
    };
  }, [ensureHistoryIndex, navigationBlockers, goHistory]);
  useEffect(() => {
    const theme = window.matchMedia("(prefers-color-scheme: dark)");
    const setThemeColor = () => {
      document.querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme.matches ? "#090b13" : "#f3eee6");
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
