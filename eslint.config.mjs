import tsPlugin from "@typescript-eslint/eslint-plugin"
import tsParser from "@typescript-eslint/parser"
import prettierConfig from "eslint-config-prettier"
import reactPlugin from "eslint-plugin-react"
import reactHooks from "eslint-plugin-react-hooks"

export default [
  {
    ignores: [
      "eslint.config.mjs",
      "build/**",
      "**/build/**",
      ".plasmo/**",
      "node_modules/**",
      "docs/site/.vitepress/.temp/**",
      "docs/site/.vitepress/cache/**",
      "docs/site/.vitepress/dist/**",
      "assets/assistant-mermaid-vendor.js",
      ".claude/**",
      "CLAUDE.md",
      "output/**",
      "bench/**/dist/**",
    ],
  },
  {
    files: ["**/*.{ts,tsx,js,jsx}"],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
      react: reactPlugin,
      "react-hooks": reactHooks,
    },
    settings: {
      react: { version: "detect" },
    },
    rules: {
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-console": ["warn", { allow: ["debug", "warn", "error"] }],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/utils/portal.ts", "src/platform/userscript/react-dom-global.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react-dom",
              importNames: ["createPortal"],
              message:
                "Use createOphelPortal from ~utils/portal so host-document portals automatically receive data-ophel-portal theme variables.",
            },
          ],
        },
      ],
    },
  },
  prettierConfig,
]
