import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { voidReact } from "@void/react/plugin";
import { defineConfig } from "vite";
import { voidPlugin } from "void";
import { productionInputs } from "./scripts/production-inputs.ts";
import { serviceWorkerOutput } from "./scripts/service-worker-output.ts";

const webRequire = createRequire(new URL("./apps/web/package.json", import.meta.url));

export default defineConfig({
  envDir: false,
  envPrefix: [],
  publicDir: "apps/web/public",
  resolve: {
    alias: [
      { find: /^react-dom\/server$/u, replacement: webRequire.resolve("react-dom/server.edge") },
      { find: "react-dom", replacement: dirname(webRequire.resolve("react-dom/package.json")) },
      { find: "react", replacement: dirname(webRequire.resolve("react/package.json")) },
    ],
  },
  define: { __YOIN_VAPID_PUBLIC_KEY__: JSON.stringify(process.env.VAPID_PUBLIC_KEY ?? "") },
  plugins: [voidPlugin({ persistTo: process.env.YOIN_VOID_PERSIST_TO }), voidReact(), tailwindcss(), productionInputs(), serviceWorkerOutput(fileURLToPath(new URL("./apps/web/src/service-worker.ts", import.meta.url)))],
});
