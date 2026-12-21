import { defineConfig } from "@ciderjs/gasnuki";

export default defineConfig({
  srcDir: "server/api",
  outDir: "types/appsscript",
  outputFile: "client.ts",
});
