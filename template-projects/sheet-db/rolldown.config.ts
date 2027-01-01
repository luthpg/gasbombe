import { defineConfig } from "rolldown";
import { removeExportPlugin } from "rolldown-plugin-remove-export";

export default defineConfig({
  input: "server/app.ts",
  output: {
    format: "esm",
    file: "dist/app.js",
  },
  plugins: [removeExportPlugin()],
});
