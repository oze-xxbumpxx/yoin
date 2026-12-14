import tsParser from "@typescript-eslint/parser";
import boundaries from "eslint-plugin-boundaries";

export const MAX_SOURCE_LINES = 400;

// 上限を超えている既存ファイル。短くしたら、そのファイルの行を消す。増やさない。
export const grandfatheredLongFiles = [
  "apps/web/src/app/concert-draft.tsx",
  "apps/web/src/app/concert-edit.tsx",
  "routes/api/_group.ts",
  "src/contexts/catalog/drafts.ts",
  "src/contexts/catalog/venues-artists.ts",
  "src/contexts/group/recovery-maintenance.ts",
  "src/contexts/ticket/ticket-applications.ts",
];

const sourceFiles = [
  "src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "apps/**/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "routes/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "pages/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "crons/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "db/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "auth.ts",
  "env.ts",
  "auth-registration-capture.ts",
];

const notCountedAsSource = [
  "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "**/__tests__/**",
  "**/fixtures/**",
  "**/__fixtures__/**",
  "**/generated/**",
  "**/*.{generated,gen}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "db/migrations/**",
];

export function eslintConfig(listed = grandfatheredLongFiles) {
  const configs = [
  { ignores: [".claude/**", ".agents/**", "**/dist/**", "playwright-report/**", "test-results/**", ".cloudflare/output/**"] },
  {
    files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    languageOptions: { parser: tsParser },
    plugins: { boundaries },
    settings: {
      "import/resolver": { typescript: true },
      "boundaries/elements": [
        {
          type: "context-entry",
          mode: "full",
          pattern: "src/contexts/*/index.ts",
          capture: ["context"],
        },
        {
          type: "domain",
          mode: "full",
          pattern: "src/contexts/*/domain/**",
          capture: ["context"],
        },
        {
          type: "infrastructure",
          mode: "full",
          pattern: "src/contexts/*/infrastructure/**",
          capture: ["context"],
        },
        {
          type: "context-internal",
          mode: "full",
          pattern: "src/contexts/*/**",
          capture: ["context"],
        },
        {
          type: "context-test",
          mode: "full",
          pattern: "tests/contexts/*/**",
          capture: ["context"],
        },
        { type: "other", mode: "full", pattern: "**/*" },
      ],
    },
    rules: {
      "no-debugger": "error",
      "no-unreachable": "error",
      "boundaries/element-types": ["error", {
        default: "allow",
        rules: [
          {
            from: ["*"],
            disallow: ["domain", "infrastructure", "context-internal"],
          },
          {
            from: ["context-entry", "domain", "infrastructure", "context-internal", "context-test"],
            allow: ["domain", "infrastructure", "context-internal"]
              .map((type) => [type, { context: "${from.context}" }]),
          },
          {
            from: ["domain"],
            disallow: ["infrastructure"],
          },
        ],
      }],
      "boundaries/external": ["error", {
        default: "allow",
        rules: [{ from: ["domain"], disallow: ["*"] }],
      }],
    },
  },
  {
    files: sourceFiles,
    ignores: notCountedAsSource,
    rules: {
      "max-lines": [
        "error",
        {
          max: MAX_SOURCE_LINES,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },
  ];
  if (listed.length > 0) {
    configs.push({
      files: listed,
      rules: {
        "max-lines": "off",
      },
    });
  }
  return configs;
}

export default eslintConfig();
