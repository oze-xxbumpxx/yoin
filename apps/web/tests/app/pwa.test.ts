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
  expect(icon).toEqual(read(`../../docs/design-assets/icon/${path.split("/").at(-1)}`));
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
        { name: "theme-color", content: "#090b13" },
      ]),
    });
    for (const link of voidConfig.head?.link ?? []) expect(link.href).toMatch(/^\/[^/]/u);
  });

  it("keeps link and login documents uncached and limits referrers to the same origin", () => {
    expect(voidConfig.routing?.headers?.["/*"]).toContain("Referrer-Policy: same-origin");
    for (const path of ["/login", "/login/*", "/join", "/join/*", "/recover", "/recover/*", "/setup", "/setup/*"] as const) {
      expect(voidConfig.routing?.headers?.[path]).toContain("Cache-Control: no-store");
    }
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

  it("defines both palettes and uses only the self-hosted Latin Figtree subset", () => {
    const css = read("src/styles/app.css").toString();
    const light = css.match(/:root\s*\{([^}]+)/u)?.[1] ?? "";
    const dark = css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]+)/u)?.[1] ?? "";
    const tokens = [
      ["bg", "f3eee6", "090b13"], ["surface", "fffaf2", "151927"], ["raised", "e9e1d4", "202638"],
      ["text", "111423", "f7f8ff"], ["text-sub", "66605a", "a7afc3"], ["accent", "f5b83d", "f5b83d"],
      ["accent-ink", "8f5a00", "f5b83d"], ["accent-soft", "fff0c7", "392810"], ["danger", "d93a4a", "f3727f"],
      ["fade-to", "e1d8ca", "1d2231"],
    ];
    for (const [name, lightValue, darkValue] of tokens) {
      expect(light).toContain(`--${name}: #${lightValue};`);
      const darkOverride = dark.match(new RegExp(`--${name}: (#\\w+);`, "u"))?.[1];
      expect(darkOverride ?? `#${lightValue}`).toBe(`#${darkValue}`);
    }
    expect(css).toContain("figtree-latin-wght-normal.woff2");
    expect(css).toContain('font-latin: "Figtree Variable"');
    expect(css).toContain('font-sans: -apple-system, BlinkMacSystemFont, "Hiragino Kaku Gothic ProN"');
    expect(css).toContain("font-variant-numeric: tabular-nums");
  });
});
