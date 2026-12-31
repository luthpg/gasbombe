/// <reference types="vitest/config" />

import path from "node:path";
import { cityGasRouter } from "@ciderjs/city-gas/plugin";
import { gasnuki } from "@ciderjs/gasnuki/vite";
import { mockGas } from "@ciderjs/vitest-plugin-gas-mock";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { gas } from "vite-plugin-google-apps-script";
import { viteSingleFile } from "vite-plugin-singlefile";

// https://vite.dev/config/
export default defineConfig({
  build: {
    outDir: "dist",
  },
  test: {
    environment: "jsdom",
    coverage: {
      include: ["src/**/*.ts", "src/**/*.vue", "server/**/*.ts"],
      exclude: ["src/generated/**/*"],
    },
  },
  resolve: {
    tsconfigPaths: true,
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "~": path.resolve(import.meta.dirname, "./"),
    },
  },
  plugins: [
    vue(),
    cityGasRouter(),
    gasnuki({
      srcDir: "server",
      outDir: "types/appsscript",
      outputFile: "client.ts",
    }),
    // Note: `gas()` is only required when using GAS scriptlets (`HtmlService.createTemplateFromFile()`).
    // If using `createHtmlOutputFromFile()`, you can remove `gas()` to skip Terser (`ascii_only` / comment stripping) and scriptlet quote replacement.
    gas(),
    mockGas(),
    viteSingleFile(),
  ],
});
