/// <reference types="vitest/config" />

import { cityGasRouter } from "@ciderjs/city-gas/plugin";
import { gasnuki } from "@ciderjs/gasnuki/vite";
import { mockGas } from "@ciderjs/vitest-plugin-gas-mock";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { gas } from "vite-plugin-google-apps-script";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  build: {
    outDir: "dist",
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/vitest.setup.ts"],
    coverage: {
      include: [
        "src/**/*.ts",
        "src/**/*.tsx",
        "shared/**/*.ts",
        "server/**/*.ts",
      ],
      exclude: ["src/generated/**/*"],
    },
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    react(),
    cityGasRouter(),
    gasnuki(),
    gas(),
    mockGas(),
    viteSingleFile(),
  ],
});
