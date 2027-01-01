# Vue 3 + TypeScript + Vite + AppsScript (CiderJS)

This template should help get you started developing with Vue 3 and TypeScript in Vite with an Apps Script Backend, scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe). The template uses Vue 3 `<script setup>` SFCs, check out the [script setup docs](https://v3.vuejs.org/api/sfc-script-setup.html#sfc-script-setup) to learn more.

Learn more about the recommended Project Setup and IDE Support in the [Vue Docs TypeScript Guide](https://vuejs.org/guide/typescript/overview.html#project-setup).

Currently, these plugins and tools are configured:

- [@vitejs/plugin-vue](https://github.com/vitejs/vite-plugin-vue) for Vue 3 SFC support
- [vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) for bundling frontend assets into a single HTML file
- [vite-plugin-google-apps-script](https://github.com/luthpg/vite-plugin-google-apps-script) for sanitizing bundled output when using GAS scriptlets (`HtmlService.createTemplateFromFile()`)
- [@ciderjs/gasnuki](https://github.com/luthpg/gasnuki) for Type Definition Bridge
- [@ciderjs/city-gas](https://github.com/luthpg/city-gas) for Router
- [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock) for GAS API Mocking in Vitest
- [rolldown](https://github.com/rolldown/rolldown) for transpiling TypeScript files and bundling server-side files

## Notes on `vite-plugin-google-apps-script` (`gas()`)

By default, `vite.config.ts` includes `gas()` from `vite-plugin-google-apps-script` to prevent syntax errors when evaluating GAS scriptlets (`<?= ... ?>` / `<?!= ... ?>`) via `HtmlService.createTemplateFromFile()`.

- **When you do NOT use scriptlets**: If you use `HtmlService.createHtmlOutputFromFile("index")` instead of `createTemplateFromFile()`, **you do not need `gas()`**. You can remove `gas()` from `vite.config.ts` to skip Terser minification and scriptlet sanitization.
- **Behavior when keeping `gas()` enabled**:
  1. **Terser defaults (`format.ascii_only: true`, `format.comments: false`)**: Escapes non-ASCII / special Unicode characters (such as `U+2028`) and strips comments safely for `HtmlTemplate.evaluate()`. You can merge custom options via `gas({ minify: { terserOptions: { ... } } })`.
  2. **Scriptlet quote replacement**: Replaces double quotes wrapping GAS scriptlets (`"<?!= ... ?>"` → `'<?!= ... ?>'`). If a scriptlet body contains quotes or backslashes, replacement is skipped with a warning. Customize or disable via `gas({ replace: { useDefault: false, replaceRules: [...] } })`.
  3. **Plugin order**: Always place `gas()` **before** `viteSingleFile()` in `vite.config.ts`.

## Using Clasp authentication in CI/CD workflow with @ciderjs/clasp-auth

You can upload your Clasp authentication json file to your GitHub repository, and use it in CI/CD cycle.

0. Log in with `@google/clasp` and GitHub CLI, and set the target Apps Script project `scriptId` in `.clasp-dev.json` and `.clasp-prod.json` (using existing or newly created projects)
1. `pnpm run auth:dev repoOwner/repoName` and `pnpm run auth:prod repoOwner/repoName` (* replace with repository name; uploads `CLASPRC_JSON`, `CLASP_JSON_DEV`, and `CLASP_JSON_PROD`)
2. Push to `main` (deploys to `dev`) or push a `v*` tag (deploys to `prod`)
3. ...and your codes are pushed to Apps Script!

## Managing GAS External Libraries with `dgs` (Agent Skill)

This template supports the optional **`dgs`** Agent Skill in `.agents/skills/dgs/` (opt-in via `--with-dgs` during project generation, or install anytime with `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y`) for managing external Google Apps Script libraries in `server/appsscript.json` and wiring global TypeScript type definitions (`server/types/dgs/*.d.ts` and `server/types/dgs/globals.d.ts`) into your `tsconfig.gas.json` scope.

- **Bundled type definitions**: Ready-to-use `.d.ts` files for popular GAS libraries (`OAuth2`, `FirestoreApp`, `Cheerio`, `ImgApp`, `BetterLog`, `Parser`, `SlackApp`, `ChatWorkClient`, `SpreadSheetsSQL`, `Day.js`) plus workflow support for generating types for unlisted or private GAS libraries.
- **Bundler-first guardrail**: For general-purpose JS utilities (e.g., `dayjs`), `dgs` recommends installing via `npm`/`pnpm` so Rolldown can bundle them directly, while using GAS libraries for GAS-native or private libraries.
- **Prerequisite**: Log in with `@google/clasp` (`pnpm exec clasp login`) before fetching library versions. Ask your AI coding agent (e.g., "Add the OAuth2 GAS library using dgs") or run `node .agents/skills/dgs/scripts/dgs-helper.mjs inspect`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)
