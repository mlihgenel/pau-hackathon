import { defineConfig } from "vitest/config";

// Varsayılan testler: hızlı, ağsız. Canlı Claude API testleri ayrı config'te (npm run test:ai).
export default defineConfig({
  test: {
    include: ["lib/__tests__/**/*.test.ts"],
    exclude: ["lib/__tests__/ai/**", "node_modules/**"],
    environment: "node",
  },
});
