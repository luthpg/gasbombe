# React + TypeScript + Vite + AppsScript

This template provides a minimal setup to get React working in Vite with HMR and an Apps Script Backend, scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe).

Currently, these plugins and tools are configured:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) for Fast Refresh
- [vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) for bundling frontend assets into a single HTML file
- [vite-plugin-google-apps-script](https://github.com/luthpg/vite-plugin-google-apps-script) for sanitizing bundled output when using GAS scriptlets (`HtmlService.createTemplateFromFile()`)
- [rolldown](https://github.com/rolldown/rolldown) for transpiling TypeScript files and bundling server-side files

## Notes on `vite-plugin-google-apps-script` (`gas()`)

By default, `vite.config.ts` includes `gas()` from `vite-plugin-google-apps-script` to prevent syntax errors when evaluating GAS scriptlets (`<?= ... ?>` / `<?!= ... ?>`) via `HtmlService.createTemplateFromFile()`.

- **When you do NOT use scriptlets**: If you use `HtmlService.createHtmlOutputFromFile("index")` instead of `createTemplateFromFile()`, **you do not need `gas()`**. You can remove `gas()` from `vite.config.ts` to skip Terser minification and scriptlet sanitization.
- **Behavior when keeping `gas()` enabled**:
  1. **Terser defaults (`format.ascii_only: true`, `format.comments: false`)**: Escapes non-ASCII / special Unicode characters (such as `U+2028`) and strips comments safely for `HtmlTemplate.evaluate()`. You can merge custom options via `gas({ minify: { terserOptions: { ... } } })`.
  2. **Scriptlet quote replacement**: Replaces double quotes wrapping GAS scriptlets (`"<?!= ... ?>"` → `'<?!= ... ?>'`). If a scriptlet body contains quotes or backslashes, replacement is skipped with a warning. Customize or disable via `gas({ replace: { useDefault: false, replaceRules: [...] } })`.
  3. **Plugin order**: Always place `gas()` **before** `viteSingleFile()` in `vite.config.ts`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)
