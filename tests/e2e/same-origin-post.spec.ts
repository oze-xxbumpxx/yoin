import { expect, test } from "@playwright/test";
import { voidServerInfo } from "../support/first-slice/void-runtime.ts";

// WebKitは Referrer-Policy が no-referrer のとき、mode が same-origin の POST に Origin: null を付ける。
// Chromiumの同じ fetch は実オリジンのままなので、この試験は WebKit だけで流す。
test("アプリの文書からの同じサイトのPOSTを、別オリジンとして拒まない", async ({ page, browserName }) => {
  expect(browserName).toBe("webkit");
  const { origin } = voidServerInfo();
  const document = await page.goto(`${origin}/login`);
  expect(document).not.toBeNull();
  const policy = document?.headers()["referrer-policy"] ?? "(none)";

  const result = await page.evaluate(async () => {
    const response = await fetch("/api/me/push-subscriptions", {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: "{}",
    });
    const body: unknown = await response.json();
    const code = body !== null && typeof body === "object" && "code" in body && typeof body.code === "string"
      ? body.code
      : "";
    return { status: response.status, code };
  });

  // オリジン判定を通ると 401 unauthenticated。Origin: null は 403 forbidden になる。
  expect(result, `Referrer-Policy=${policy}`).toEqual({ status: 401, code: "unauthenticated" });
});
