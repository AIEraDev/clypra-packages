import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/cli.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  external: ["@clypra-studio/engine", "@napi-rs/canvas"],
  esbuildOptions(options) {
    options.target = "es2022";
  },
});
