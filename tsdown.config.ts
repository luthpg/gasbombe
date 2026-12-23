import { defineConfig } from "tsdown";

export default defineConfig({
  clean: true,
  entry: ["src/index.ts", "src/cli.ts"],
  outDir: "dist",
  format: ["esm", "cjs"],
  platform: "node",
  fixedExtension: true,
  publint: true,
  sourcemap: false,
  dts: {
    sourcemap: false,
  },
  shims: true,
  deps: {
    neverBundle: ["consola", "glob", "ejs", "commander", "@inquirer/prompts"],
  },
});
