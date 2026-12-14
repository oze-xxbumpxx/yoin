import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  timeout: 120_000,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: "**/same-origin-post.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // 全スイートは流さない。WebKitだけが、no-referrer の same-origin POST で Origin: null を再現する。
      name: "webkit",
      testMatch: "**/same-origin-post.spec.ts",
      use: { ...devices["Desktop Safari"] },
    },
  ],
  webServer: {
    command: "node tests/support/first-slice/void-server.ts",
    wait: { stdout: /YOIN_E2E_LISTENING_ON_PORT=(?<yoin_e2e_port>\d+)/u },
    timeout: 120_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
