import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["server/**/*.test.ts", "lib/**/*.test.ts"],
    exclude: ["**/*.integration.test.ts"],
    environment: "node",
  },
});
