import { defineConfig } from "void/config";

export const worker = {
  name: "yoin",
  compatibility_date: "2026-02-24",
  d1_databases: [
    {
      binding: "DB",
      database_name: "yoin",
      preview_database_id: "yoin",
      migrations_dir: "db/migrations",
    },
    {
      binding: "SEND_LOG_DB",
      database_name: "yoin-send-log",
      preview_database_id: "yoin-send-log",
      migrations_dir: "db/migrations/send-log",
    },
  ],
};

export default defineConfig({
  target: "cloudflare",
  remote: false,
  cloudflare: worker,
});
