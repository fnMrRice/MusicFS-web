import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/performance/**/*.test.ts"],
    fileParallelism: false,
    silent: false,
    reporters: ["verbose"],
    testTimeout: 60_000,
  },
});
