import { defineConfig } from "tsdown";

export default defineConfig({
  clean: true,
  dts: true,
  entry: ["src/index.ts", "src/cli.ts"],
  outDir: "dist",
  format: ["esm", "cjs"],
  shims: true,
  deps: {
    neverBundle: ["consola", "glob", "ejs", "commander", "@inquirer/prompts"],
  },
});
