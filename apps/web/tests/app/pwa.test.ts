import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import voidConfig from "../../../../void.config";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));

function expectIcon(path: string, size: number) {
  const icon = read(`public${path}`);
  expect(icon.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(icon.readUInt32BE(16)).toBe(size);
  expect(icon.readUInt32BE(20)).toBe(size);
  // BufferのtoEqualは中身の比較が遅く、CIが混むと既定の5秒を超える。バイト列の一致はequalsで見る。
  expect(icon.equals(read(`../../docs/design-assets/icon/${path.split("/").at(-1)}`))).toBe(true);
}

describe("W01 PWA", () => {
  it("points to the yoin manifest and uses the approved Apple icon", () => {
    const html = read("index.html").toString();
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"');
    const apple = html.match(/<link rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/u);
    expect(apple).not.toBeNull();
    expectIcon(apple?.[1] ?? "", 180);
  });

  it("publishes local PWA metadata and the fallback theme color in the Void document", () => {
    expect(voidConfig.head).toMatchObject({
      title: "yoin",
      htmlAttrs: { lang: "ja" },
      link: expect.arrayContaining([
        { rel: "manifest", href: "/manifest.webmanifest" },
        { rel: "icon", type: "image/png", sizes: "192x192", href: "/icons/icon-192.png" },
        { rel: "apple-touch-icon", sizes: "180x180", href: "/icons/apple-touch-icon-180.png" },
      ]),
      meta: expect.arrayContaining([
        { name: "theme-color", content: "#1A1C26" },
      ]),
    });
    for (const link of voidConfig.head?.link ?? []) expect(link.href).toMatch(/^\/[^/]/u);
  });

  it("keeps link and login documents uncached and sends only the origin as the referrer", () => {
    expect(voidConfig.routing?.headers?.["/*"]).toContain("Referrer-Policy: strict-origin");
    expect(voidConfig.routing?.headers?.["/*"]).not.toContain("Referrer-Policy: no-referrer");
    for (const path of ["/login", "/login/*", "/join", "/join/*", "/recover", "/recover/*", "/setup", "/setup/*"] as const) {
      expect(voidConfig.routing?.headers?.[path]).toContain("Cache-Control: no-store");
    }
  });

  it("enables worker logs while redacting query strings", () => {
    expect(voidConfig.cloudflare).toMatchObject({
      observability: {
        redact_query_string: true,
        logs: { enabled: true, invocation_logs: true },
      },
    });
  });

  it("keeps push subscriptions through sign-out and wires the public VAPID key only at build time", () => {
    const registration = read("src/app/registration.ts").toString();
    const signOut = registration.match(/async function signOut\(\) \{([\s\S]*?)\n  \}/u)?.[1] ?? "";
    expect(signOut).not.toContain("pushManager");
    expect(signOut).not.toContain("unsubscribe");
    expect(read("src/service-worker-registration.ts").toString()).toContain('register("/service-worker.js")');
    expect(read("../../void.config.ts").toString()).toContain('"/service-worker.js": ["Cache-Control: no-cache"]');
    expect(read("vite.config.ts").toString()).toContain("process.env.VAPID_PUBLIC_KEY");
    expect(read("../../vite.config.ts").toString()).toContain("process.env.VAPID_PUBLIC_KEY");
    expect(read("src/app/push-client.ts").toString()).toContain("applicationServerKey");
  });

  it("ships normal and maskable icons at both required sizes", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest").toString());
    expect(manifest).toMatchObject({ name: "yoin", short_name: "yoin", scope: "/", start_url: "/", display: "standalone" });
    expect(manifest.icons).toHaveLength(4);
    for (const purpose of ["any", "maskable"]) {
      for (const size of [192, 512]) {
        const icon = manifest.icons.find((item: { sizes: string; purpose: string }) =>
          item.sizes === `${size}x${size}` && item.purpose === purpose);
        expect(icon).toMatchObject({ type: "image/png" });
        expectIcon(icon.src, size);
      }
    }
  });

  it("uses one dark MVP1 theme color in the documents and client", () => {
    const html = read("index.html").toString();
    expect(html.match(/<meta name="theme-color" content="#1A1C26" \/>/gu)).toHaveLength(1);
    expect(html).not.toContain('media="(prefers-color-scheme:');
    const manifest = JSON.parse(read("public/manifest.webmanifest").toString());
    expect(manifest).toMatchObject({ background_color: "#1A1C26", theme_color: "#1A1C26" });
    const voidApp = read("src/app/void-app.tsx").toString();
    expect(voidApp).toContain('setAttribute("content", "#1A1C26")');
    expect(voidApp).not.toContain("prefers-color-scheme");
    for (const source of [html, voidApp, read("../../void.config.ts").toString()]) {
      expect(source).not.toContain("#090b13");
      expect(source).not.toContain("#f3eee6");
    }
  });

  it("defines only the dark MVP1 palette and uses the self-hosted Latin Figtree subset", () => {
    const css = read("src/styles/app.css").toString();
    const rootBlock = css.match(/:root\s*\{([^}]+)/u)?.[1] ?? "";
    expect(rootBlock).toContain("color-scheme: dark;");
    expect(css).not.toContain("@media (prefers-color-scheme:");
    const tokens = [
      ["bg", "#1A1C26"], ["surface", "#272A37"], ["raised", "#333747"], ["line", "#3D4151"], ["field-line", "#888DA3"], ["field-focus", "#3D4256"],
      ["text", "#F7F7FA"], ["text-sub", "#C0C3D1"], ["accent", "#FFCB5A"], ["on-accent", "#121212"],
      ["accent-soft", "#3A3120"], ["danger", "#FF9BAD"], ["danger-soft", "#472531"],
    ];
    for (const [name, value] of tokens) expect(rootBlock).toContain(`--${name}: ${value};`);
    const badgeTokens = [
      ["status-success", "#92DBBD"], ["status-info", "#A7BAE5"], ["status-neutral", "#C0C3D1"],
      ["status-danger", "#FF9BAD"], ["status-accent", "#FFCB5A"],
    ];
    for (const [name, value] of badgeTokens) expect(rootBlock).toContain(`--${name}: ${value};`);
    for (const tone of ["success", "info", "neutral", "danger", "accent"] as const) expect(rootBlock).toContain(`--status-${tone}-soft:`);
    expect(css).toMatch(/\.concert-ticket\s*\{[^}]*color: var\(--text\)/u);
    expect(css).toContain("color-mix(in srgb, var(--ticket-color) 80%, black)");
    expect(css).toContain("figtree-latin-wght-normal.woff2");
    expect(css).toContain('font-latin: "Figtree Variable"');
    expect(css).toContain('font-sans: -apple-system, BlinkMacSystemFont, "Hiragino Kaku Gothic ProN"');
    expect(css).toContain("font-variant-numeric: tabular-nums");
  });
});
