import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "**/*.tsbuildinfo",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "no-restricted-properties": [
        "error",
        {
          object: "Date",
          property: "now",
          message: "Use the injected Clock instead of Date.now() — see docs/implementation-plan.md §2.",
        },
        {
          object: "Math",
          property: "random",
          message: "Use the injected IdGenerator instead of Math.random() — see docs/implementation-plan.md §2.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date']",
          message: "Use the injected Clock instead of `new Date()` — see docs/implementation-plan.md §2.",
        },
        {
          selector:
            "CallExpression[callee.object.name='crypto'][callee.property.name=/^(randomUUID|randomBytes)$/]",
          message: "Use the injected IdGenerator instead of crypto.randomUUID/randomBytes — see docs/implementation-plan.md §2.",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "node:crypto",
              importNames: ["randomUUID", "randomBytes"],
              message: "Use the injected IdGenerator — see docs/implementation-plan.md §2.",
            },
            {
              name: "crypto",
              importNames: ["randomUUID", "randomBytes"],
              message: "Use the injected IdGenerator — see docs/implementation-plan.md §2.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    // The one designated home for Date -- everything else must go through the
    // injected Clock. See docs/implementation-plan.md §2.
    files: ["packages/sentinel-core/src/time/clock.ts"],
    rules: {
      "no-restricted-properties": "off",
      "no-restricted-syntax": "off",
    },
  },
  {
    // The one designated home for crypto randomness -- everything else must
    // go through the injected IdGenerator. See docs/implementation-plan.md §2.
    files: ["packages/sentinel-core/src/id/id-generator.ts"],
    rules: {
      "no-restricted-properties": "off",
      "no-restricted-syntax": "off",
      "no-restricted-imports": "off",
    },
  },
  {
    // Password-hash salts are a deliberate exception: unlike Clock/IdGenerator
    // output, a salt is never referenced or asserted in a test, so genuine
    // randomness here costs nothing in testability.
    files: ["apps/server/src/auth/password.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  {
    files: [
      "**/*.config.{ts,js,mjs,cjs}",
      "**/test/**/*.ts",
      "**/*.test.ts",
      "**/*.test.tsx",
      "e2e/**/*.ts",
    ],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      "no-restricted-properties": "off",
      "no-restricted-syntax": "off",
      "no-restricted-imports": "off",
    },
  },
  {
    files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
