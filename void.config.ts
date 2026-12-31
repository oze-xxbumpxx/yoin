import { defineConfig } from "void/config";

export const worker = {
  name: "yoin",
  compatibility_date: "2026-02-24",
  workers_dev: true,
  preview_urls: true,
  routes: [],
  vars: {
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    APP_ORIGIN: process.env.APP_ORIGIN ?? "https://yoin.yoin-live.workers.dev",
  },
  observability: {
    redact_query_string: true,
    logs: { enabled: true, invocation_logs: true },
  },
  d1_databases: [
    {
      binding: "DB",
      database_name: "yoin",
      // Void's local runtime uses Miniflare's <binding>-<worker> ID when no deployed ID exists.
      preview_database_id: "DB-yoin",
      migrations_dir: "db/migrations",
    },
    {
      binding: "SEND_LOG_DB",
      database_name: "yoin-send-log",
      ...(process.env.SEND_LOG_D1_ID
        ? { database_id: process.env.SEND_LOG_D1_ID }
        : {}),
      preview_database_id: "SEND_LOG_DB-yoin",
      migrations_dir: "db/migrations/send-log",
    },
  ],
  r2_buckets: [
    { binding: "STORAGE", bucket_name: "yoin-storage" },
  ],
};

export default defineConfig({
  target: "cloudflare",
  remote: false,
  cloudflare: worker,
  head: {
    title: "yoin",
    htmlAttrs: { lang: "ja" },
    meta: [
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#1A1C26" },
      { name: "apple-mobile-web-app-title", content: "yoin" },
    ],
    link: [
      { rel: "icon", type: "image/png", sizes: "192x192", href: "/icons/icon-192.png" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/icons/apple-touch-icon-180.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
    ],
  },
  routing: {
    headers: {
      "/*": ["Referrer-Policy: strict-origin"],
      "/service-worker.js": ["Cache-Control: no-cache"],
      "/login": ["Cache-Control: no-store"],
      "/login/*": ["Cache-Control: no-store"],
      "/join": ["Cache-Control: no-store"],
      "/join/*": ["Cache-Control: no-store"],
      "/recover": ["Cache-Control: no-store"],
      "/recover/*": ["Cache-Control: no-store"],
      "/setup": ["Cache-Control: no-store"],
      "/setup/*": ["Cache-Control: no-store"],
    },
  },
});
