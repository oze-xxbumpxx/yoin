// @vitest-environment node
import { renderToString } from "react-dom/server";
import { createPath, Router } from "react-router";
import type { Navigator } from "react-router";
import { describe, expect, it } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { AppRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

const serverNavigator: Navigator = {
  createHref: (to) => typeof to === "string" ? to : createPath(to),
  go: () => undefined,
  push: () => undefined,
  replace: () => undefined,
};

describe("W01 routes in the server HTML", () => {
  it.each(["/", "/groups/shared", "/me/attendances"])("renders only the loading logo for %s", (path) => {
    const store = createSessionStore();
    const html = renderToString(
      <AccountProvider store={store}>
        <SessionProvider store={store}>
          <Router location={{ pathname: path, search: "", hash: "", state: null }} navigator={serverNavigator} static>
            <AppRoutes />
          </Router>
        </SessionProvider>
      </AccountProvider>,
    );

    expect(html).toContain("data-session-loading");
    expect(html).not.toContain("ログイン");
  });
});
