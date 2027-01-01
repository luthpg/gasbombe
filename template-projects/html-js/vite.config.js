import { defineConfig } from "vite";
import { gas } from "vite-plugin-google-apps-script";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  build: {
    outDir: "dist",
  },
  // Note: `gas()` is only required when using GAS scriptlets (`HtmlService.createTemplateFromFile()`).
  // If using `createHtmlOutputFromFile()`, you can remove `gas()` to skip Terser (`ascii_only` / comment stripping) and scriptlet quote replacement.
  plugins: [gas(), viteSingleFile()],
});
