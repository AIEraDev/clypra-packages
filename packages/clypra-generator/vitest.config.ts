import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@clypra-studio/engine": resolve(__dirname, "../clypra-engine/src/index.ts"),
    },
  },
  server: {
    fs: {
      allow: [resolve(__dirname, "../../../clypra-api")],
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
