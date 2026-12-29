import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: [".agents/", ".claude/", ".playwright/", ".playwright-cli/", ".venv/"],
  },
  staged: {
    "*": "vp check --fix",
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    plugins: ["typescript", "unicorn", "oxc", "react"],
    categories: { correctness: "error" },
    // ESLint の recommended（js / typescript / react-hooks / react-refresh）のうち correctness に入らないもの
    rules: {
      "no-case-declarations": "error",
      "no-fallthrough": "error",
      "no-prototype-builtins": "error",
      "no-array-constructor": "error",
      "no-empty": "error",
      "no-regex-spaces": "error",
      "no-var": "error",
      "no-unexpected-multiline": "error",
      "preserve-caught-error": "error",
      "no-useless-assignment": "error",
      "prefer-const": "error",
      "prefer-rest-params": "error",
      "prefer-spread": "error",
      "typescript/ban-ts-comment": "error",
      "typescript/no-empty-object-type": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-namespace": "error",
      "typescript/no-require-imports": "error",
      "typescript/no-unnecessary-type-constraint": "error",
      "typescript/no-unsafe-function-type": "error",
      "react/rules-of-hooks": "error",
      "react/unsupported-syntax": "warn",
      "react/only-export-components": [
        "error",
        { allowConstantExport: true, allowCompoundComponents: true },
      ],
    },
  },
});
