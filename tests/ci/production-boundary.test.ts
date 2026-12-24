import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build, resolveConfig } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertProductionFiles, assertProductionInput, assertVoidProductionFiles } from "../../scripts/production-boundary.ts";
import { productionInputs } from "../../scripts/production-inputs.ts";
import config from "../../vite.config.ts";

const configFile = resolve("apps/web/vite.config.ts");
const checkProduction = resolve("scripts/check-production.ts");
let fixture: string;

beforeEach(async () => {
  await mkdir("dist", { recursive: true });
  fixture = await mkdtemp(resolve("dist/production-test-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(fixture, { force: true, recursive: true });
});

async function writeViteEntry(source: string) {
  await writeFile(join(fixture, "index.html"), '<script type="module" src="/entry.ts"></script>');
  await writeFile(join(fixture, "entry.ts"), source);
}

function buildFixture() {
  return build({ root: fixture, configFile, logLevel: "silent", build: { outDir: "out" } });
}

it("does not load environment values in Vite dev or E2E configuration", async () => {
  vi.stubEnv("VITE_FROM_PROCESS", "process-only-value");
  await writeFile(join(fixture, ".env.development"), "VITE_FROM_FILE=file-only-value\n");
  const config = await resolveConfig({ root: fixture, configFile, logLevel: "silent" }, "serve");

  expect(config.env).not.toHaveProperty("VITE_FROM_PROCESS");
  expect(config.env).not.toHaveProperty("VITE_FROM_FILE");
});

describe("production build guards", () => {
  it("builds without values from Vite environment variables or .env files", async () => {
    vi.stubEnv("VITE_FROM_PROCESS", "process-only-value");
    await writeFile(join(fixture, ".env.production"), "VITE_FROM_FILE=file-only-value\n");
    const config = await resolveConfig({ root: fixture, configFile, logLevel: "silent" }, "build", "production");
    expect(config.env).not.toHaveProperty("VITE_FROM_PROCESS");
    expect(config.env).not.toHaveProperty("VITE_FROM_FILE");
    await writeViteEntry(`document.body.textContent = JSON.stringify([
      import.meta.env.MODE, import.meta.env.DEV, import.meta.env.PROD,
      import.meta.env.BASE_URL, import.meta.env.SSR,
    ]);`);
    await buildFixture();

    const output = join(fixture, "out");
    await expect(readFile(join(output, "index.html"), "utf8")).resolves.toContain("assets/");
    await expect(assertProductionFiles(output, ["process-only-value", "file-only-value"])).resolves.toBeUndefined();
  });

  it("builds with the web config when only directories above the root are named tests", async () => {
    const root = join(fixture, "tests", "app");
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "index.html"), '<script type="module" src="/entry.ts"></script>');
    await writeFile(join(root, "entry.ts"), 'document.title = "production";');

    await expect(build({
      root,
      configFile,
      logLevel: "silent",
      build: { outDir: "out" },
    })).resolves.toBeDefined();
  });

  it.each([
    ["custom property", "document.title = import.meta.env.VITE_API_URL;"],
    ["bracket access", 'document.title = import.meta.env["VITE_API_URL"];'],
    ["bracket access to a built-in", 'document.title = import.meta.env["MODE"];'],
    ["bracket access to env", 'document.title = import.meta["env"].MODE;'],
    ["destructuring", "const { VITE_API_URL } = import.meta.env; document.title = VITE_API_URL;"],
    ["aliasing env", "const env = import.meta.env; document.title = env.MODE;"],
  ])("rejects %s before Vite substitutes import.meta.env", async (_name, source) => {
    await writeViteEntry(source);

    await expect(buildFixture()).rejects.toThrow("Only direct Vite built-ins may use import.meta.env");
  });

  it("rejects forbidden environment reads in inline HTML modules", async () => {
    await writeFile(join(fixture, "index.html"),
      '<script type="module">document.title = import.meta.env.VITE_API_URL;</script>');

    await expect(buildFixture()).rejects.toThrow("Only direct Vite built-ins may use import.meta.env");
  });

  it("rejects a Vite bundle that imports an E2E auth entrypoint", async () => {
    await mkdir(join(fixture, "tests/support"), { recursive: true });
    await writeFile(join(fixture, "tests/support/auth-entry.ts"), 'export const issuer = "test";');
    await writeViteEntry('import { issuer } from "./tests/support/auth-entry.ts"; document.title = issuer;');

    await expect(buildFixture()).rejects.toThrow("Test input is not allowed in a production bundle");
  });

  it.each([
    ["adapter.cjs", "const issuer = 'https://test-issuer.invalid';", "Test-only auth material"],
    ["adapter.cjs", "const key = 'test-jwt-key-marker';", "Test-only auth material"],
    ["signing.key", "fixture", "Forbidden file"],
  ])("rejects forbidden output in %s", async (file, contents, message) => {
    await writeFile(join(fixture, file), contents);
    await expect(assertProductionFiles(
      fixture,
      ["https://test-issuer.invalid", "test-jwt-key-marker"],
    )).rejects.toThrow(message);
  });
});

function pluginNames(option: unknown): string[] {
  if (Array.isArray(option)) return option.flatMap(pluginNames);
  if (option !== null && typeof option === "object" && "name" in option) {
    const name = (option as { name?: unknown }).name;
    if (typeof name === "string") return [name];
  }
  return [];
}

describe("production input module guard", () => {
  it.each([
    ["test helper directory", "/product/tests/support/auth.ts"],
    ["test file", "/product/src/auth.test.ts"],
    ["test helper with a query", "/product/tests/support/auth.ts?import"],
    ["virtual test module", "\0/product/tests/support/auth.ts"],
  ])("rejects %s", (_name, path) => {
    expect(() => assertProductionInput(path)).toThrow("Test input is not allowed in a production bundle");
  });

  it.each([
    ["test helper directory", "/product/tests/support/auth.ts"],
    ["test file", "/product/src/auth.test.ts"],
    ["test helper with a query", "/product/tests/support/auth.ts?import"],
    ["virtual test module", "\0/product/tests/support/auth.ts"],
  ])("rejects %s below the root", (_name, path) => {
    expect(() => assertProductionInput(path, "/product")).toThrow("Test input is not allowed in a production bundle");
  });

  it("allows production paths that only contain similar words", () => {
    expect(() => assertProductionInput("/product/src/latest/contest-results.ts")).not.toThrow();
  });

  it("allows an input when only directories above the root contain tests", () => {
    expect(() => assertProductionInput("/Users/x/tests/yoin/src/main.ts", "/Users/x/tests/yoin")).not.toThrow();
  });

  it.each([
    ["a dependency below the root", "/Users/x/tests/yoin/node_modules/example/dist/index.js"],
    ["a dependency above the root", "/Users/x/tests/shared/node_modules/example/dist/index.js"],
    ["a path above the root", "/Users/x/tests/shared/src/index.ts"],
  ])("allows %s when its remaining path has no test marker", (_name, path) => {
    expect(() => assertProductionInput(path, "/Users/x/tests/yoin")).not.toThrow();
  });

  it.each([
    ["a test directory above the root", "/Users/x/tests/shared/tests/auth.ts"],
    ["a test directory in a dependency", "/Users/x/tests/yoin/node_modules/example/tests/auth.ts"],
    ["a relative test path", "tests/support/auth.ts"],
  ])("still rejects %s", (_name, path) => {
    expect(() => assertProductionInput(path, "/Users/x/tests/yoin")).toThrow("Test input is not allowed in a production bundle");
  });

  it("builds when only directories above the Vite root are named tests", async () => {
    const root = join(fixture, "tests", "app");
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "index.html"), '<script type="module" src="/entry.ts"></script>');
    await writeFile(join(root, "entry.ts"), 'document.title = "production";');

    await expect(build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [productionInputs()],
      build: { outDir: "out" },
    })).resolves.toBeDefined();
  });

  it("rejects test helper code in a Vite input graph", async () => {
    await mkdir(join(fixture, "tests/support"), { recursive: true });
    await writeFile(join(fixture, "tests/support/auth-entry.ts"), 'export const issuer = "test";');
    await writeViteEntry('import { issuer } from "./tests/support/auth-entry.ts"; document.title = issuer;');

    await expect(build({
      root: fixture,
      configFile: false,
      logLevel: "silent",
      plugins: [productionInputs()],
      build: { outDir: "out" },
    })).rejects.toThrow("Test input is not allowed in a production bundle");
  });

  it("builds clean production inputs", async () => {
    await writeViteEntry('document.title = "production";');

    await expect(build({
      root: fixture,
      configFile: false,
      logLevel: "silent",
      plugins: [productionInputs()],
      build: { outDir: "out" },
    })).resolves.toBeDefined();
  });

  it("is wired into the root Void build", () => {
    expect(pluginNames(config.plugins)).toContain("production-inputs");
  });
});

describe("Void CI build", () => {
  it("builds the Void Worker and assets before scanning production outputs", async () => {
    const workflow = await readFile(resolve(".github/workflows/ci.yml"), "utf8");
    const step = workflow.indexOf("- name: Build the Void Worker and static assets");
    const build = workflow.indexOf("run: pnpm build:void");
    const scan = workflow.indexOf("node scripts/check-production.ts");
    expect(step).toBeGreaterThanOrEqual(0);
    expect(build).toBeGreaterThanOrEqual(0);
    expect(scan).toBeGreaterThanOrEqual(0);
    expect(build).toBeLessThan(scan);
    expect(workflow).toContain("detect void test -f void.config.ts");
    const voidStep = workflow.slice(step, scan);
    for (const variable of [
      "CF_SEND_TELEMETRY",
      "WRANGLER_SEND_METRICS",
      "WRANGLER_SEND_ERROR_REPORTS",
      "CLOUDFLARE_CF_FETCH_ENABLED",
      "VOID_REMOTE",
    ]) {
      expect(voidStep).toContain(variable);
    }

    const packageJson: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
    expect(packageJson).toMatchObject({ scripts: { "build:void": "vite build" } });
  });
});

describe("optional Void production outputs", () => {
  const marker = "test-auth-fixture";
  const outputs = [
    ".cloudflare/output/v1/workers/default/bundle",
    ".cloudflare/output/v1/workers/another/assets",
    "dist/ssr",
    "dist/client",
  ];

  it("allows a checkout without Void outputs", async () => {
    await mkdir(join(fixture, "dist/pwa"), { recursive: true });
    await expect(assertVoidProductionFiles(fixture, [marker])).resolves.toBeUndefined();
    await mkdir(join(fixture, ".cloudflare/output/v1/workers"), { recursive: true });
    await expect(assertVoidProductionFiles(fixture, [marker])).resolves.toBeUndefined();
  });

  it("allows clean output from multiple Workers, SSR, and the client", async () => {
    for (const output of outputs) {
      await mkdir(join(fixture, output), { recursive: true });
      await writeFile(join(fixture, output, "index.js"), "export const name = 'production';");
    }
    await expect(assertVoidProductionFiles(fixture, [marker])).resolves.toBeUndefined();
  });

  it.each(outputs)("rejects test-only values in %s even when the other outputs are absent", async (output) => {
    await mkdir(join(fixture, output), { recursive: true });
    await writeFile(join(fixture, output, "index.js"), marker);

    await expect(assertVoidProductionFiles(fixture, [marker])).rejects.toThrow("Test-only auth material");
  });

  it("rejects a bundled test input identified by its source map", async () => {
    const output = join(fixture, "dist/ssr");
    await mkdir(output, { recursive: true });
    await writeFile(join(output, "index.js.map"), JSON.stringify({ sources: ["../../tests/support/auth.ts"] }));
    await expect(assertVoidProductionFiles(fixture, [marker])).rejects.toThrow("Test input is not allowed");
  });

  it("rejects a present but empty output", async () => {
    await mkdir(join(fixture, "dist/client"), { recursive: true });
    await expect(assertVoidProductionFiles(fixture, [marker])).rejects.toThrow("Missing production output");
  });
});

describe("production checker CLI without a PWA", () => {
  const marker = "test-auth-fixture";

  function runCheck() {
    return spawnSync(process.execPath, [checkProduction, "--skip-pwa"], { cwd: fixture, encoding: "utf8" });
  }

  async function writeMarkers(markers: string[]) {
    const directory = join(fixture, "tests/support");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "production-markers.json"), JSON.stringify(markers));
  }

  async function writeWorker(value: string) {
    const directory = join(fixture, ".cloudflare/output/v1/workers/default/bundle");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "index.js"), `export default ${JSON.stringify(value)};`);
  }

  it("exits nonzero for a test-only value in an available Void output", async () => {
    await writeMarkers([marker]);
    await writeWorker(marker);

    const result = runCheck();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Test-only auth material found in production output");
  });

  it("exits zero for a clean Void output", async () => {
    await writeMarkers([marker]);
    await writeWorker("production");

    expect(runCheck().status).toBe(0);
  });

  it("exits zero when no outputs exist but the marker list is present", async () => {
    await writeMarkers([marker]);

    expect(runCheck().status).toBe(0);
  });

  it("exits nonzero when the marker list is missing", async () => {
    await writeWorker(marker);

    const result = runCheck();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ENOENT");
    expect(result.stderr).toContain("tests/support/production-markers.json");
  });

  it("exits nonzero when the marker list is empty", async () => {
    await writeMarkers([]);
    await writeWorker(marker);

    const result = runCheck();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Expected a non-empty list of test-only auth markers");
  });
});
