import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      exclude: ["src/mcp/index.ts", "src/mcp/types.ts", "src/mcp/**/types.ts"],
      include: [
        "src/index.ts",
        "src/better-auth.ts",
        "src/builders.ts",
        "src/identity.ts",
        "src/validators.ts",
        "src/mcp/**/*.ts",
      ],
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100,
      },
    },
    environment: "node",
    exclude: ["**/node_modules/**", "dist/**"],
    // Shared dev hosts: keep test parallelism low.
    maxWorkers: 2,
    server: {
      deps: {
        inline: ["convex-test"],
      },
    },
    typecheck: {
      tsconfig: "./tsconfig.test.json",
    },
  },
});
