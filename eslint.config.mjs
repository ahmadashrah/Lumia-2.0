import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Module boundary enforcement: a business module may only import another module's
// public `interface.ts` (authorized integration surface), never its internals.
const modules = ["ops", "crm", "tender", "finance", "safety"];
const boundaryRules = modules.map((m) => ({
  files: [`src/modules/${m}/**/*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: modules
          .filter((o) => o !== m)
          .map((o) => ({
            group: [`@/modules/${o}/*`, `!@/modules/${o}/interface`],
            message: `Module '${m}' may only use '@/modules/${o}/interface' (authorized integration surface).`,
          })),
      },
    ],
  },
}));

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  ...boundaryRules,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "storage/**", "backups/**", "coverage/**"]),
]);
