import { defineConfig } from "vitest/config";

// Canlı Claude API testleri: .env'deki CLAUDE_API_KEY ile, varsayılan model Haiku.
export default defineConfig({
  test: {
    include: ["lib/__tests__/ai/**/*.test.ts"],
    setupFiles: ["lib/__tests__/ai/setup.ts"],
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
