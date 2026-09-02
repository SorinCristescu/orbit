import js from "@eslint/js";
import tseslint from "typescript-eslint";

/** Constraint 4: these three are how `strict` gets quietly disabled one line at a time. */
const strictnessEscapeHatches = {
  "@typescript-eslint/no-explicit-any": "error",
  "@typescript-eslint/no-non-null-assertion": "error",
  "@typescript-eslint/ban-ts-comment": [
    "error",
    { "ts-ignore": true, "ts-nocheck": true, "ts-expect-error": "allow-with-description" },
  ],
};

/**
 * Constraint 1, made mechanical. A provider SDK imported anywhere outside
 * packages/backend can only mean a key is being shipped to a client, and an env var
 * named NEXT_PUBLIC_*_KEY is public by definition of the prefix.
 */
const providerSdksAreBackendOnly = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          group: ["@anthropic-ai/sdk", "@anthropic-ai/sdk/*", "elevenlabs", "elevenlabs/*"],
          message:
            "PRD 3.1: provider SDKs may only be imported inside packages/backend. Call a Convex action instead.",
        },
      ],
    },
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector:
        "MemberExpression[property.name=/^(NEXT_PUBLIC|VITE)_.*(KEY|SECRET|TOKEN|CREDENTIAL)/]",
      message:
        "PRD 3.1: NEXT_PUBLIC_/VITE_ vars are shipped to the client. Secrets live in Convex env.",
    },
    {
      selector: "Literal[value=/^(NEXT_PUBLIC|VITE)_.*(KEY|SECRET|TOKEN|CREDENTIAL)/]",
      message:
        "PRD 3.1: NEXT_PUBLIC_/VITE_ vars are shipped to the client. Secrets live in Convex env.",
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      ".remember/**",
      "*.md",
      "**/dist/**",
      "**/out/**",
      "**/.next/**",
      "**/next-env.d.ts",
      "**/public/sw.js",
      "**/_generated/**",
      "**/node_modules/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      ...strictnessEscapeHatches,
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["apps/**/*.{ts,tsx}", "packages/ui/**/*.{ts,tsx}"],
    rules: providerSdksAreBackendOnly,
  },
  {
    // Dev utilities that run under Node directly, not through a bundler.
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: { console: "readonly", process: "readonly", fetch: "readonly", URL: "readonly" },
    },
  },
  {
    // House style: packages/ui is shell-agnostic so a Tauri shell stays a contained rewrite.
    files: ["packages/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["electron", "electron/*"],
              message:
                "packages/ui must not know it is in Electron. Use the PlatformCapabilities context.",
            },
            {
              group: ["@anthropic-ai/sdk", "elevenlabs"],
              message: "PRD 3.1: provider SDKs are backend-only.",
            },
          ],
        },
      ],
    },
  },
);
