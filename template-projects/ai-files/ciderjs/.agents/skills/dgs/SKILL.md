---

name: dgs
description: Manage Google Apps Script (GAS) external libraries and TypeScript global namespace type definitions (.d.ts) in clasp projects. Use when adding or updating GAS libraries in appsscript.json, fixing "Cannot find name '<Library>'" TypeScript errors for GAS libraries (such as OAuth2, FirestoreApp, Cheerio, ImgApp, BetterLog, Parser, SlackApp, ChatWorkClient, SpreadSheetsSQL), or generating .d.ts files for public or private GAS libraries.
compatibility: Requires login to `@google/clasp`
license: MIT
allowed-tools: "Read, Write, Edit, Bash"
metadata:
  author: ciderjs/luth
  version: 0.2.0
---

# dgs — GAS Library & TypeScript Global Namespace Manager

Manage external Google Apps Script (GAS) libraries in `appsscript.json` and wire accurate global namespace `.d.ts` definitions into local TypeScript (`clasp`) projects without triple-slash directives.

## Core Principles

1. **Never guess a `scriptId` or version number**: Always look up verified IDs in `references/known-libraries.json` or ask the user for private/unlisted `scriptId`s. Fetch versions with `scripts/dgs-helper.mjs versions`.
2. **Bundler-first guardrail**: Before adding a general-purpose JS utility (`dayjs`, `lodash`, `Underscore`) as a GAS library, check if the project uses a bundler (Vite, esbuild, Rollup, Rolldown). If `preferNpmWhenBundled: true` and a bundler is present, recommend installing via `npm` instead (newer versions, official types, tree-shaking, no GAS library startup overhead). Proceed with GAS library setup if the user still wants it or if the library is GAS-native / private.
3. **2-layer global namespace separation**:
   - **Layer 1 (`types/dgs/<id>.d.ts`)**: Pure ambient definition under `declare namespace GoogleAppsScript.Libraries.<CanonicalName>`. **Zero** top-level `import` or `export` statements.
   - **Layer 2 (`types/dgs/globals.d.ts`)**: Auto-generated from `appsscript.json` `dependencies.libraries` via `scripts/dgs-helper.mjs sync-globals`, binding each configured `userSymbol` to its `GoogleAppsScript.Libraries.<CanonicalName>`.
4. **Always verify with TypeScript**: End every installation or generation by running `npx tsc --noEmit` (or the project's typecheck script) to confirm zero errors.

## Workflow

### Step 1: Inspect the Project

Run the bundled helper script from the user's project root:

```bash
node <skill_dir>/scripts/dgs-helper.mjs inspect
```

This reports:

- `.clasp.json` and resolved `rootDir` (defaults to `.` if omitted)
- `appsscript.json` path and existing `dependencies.libraries`
- `tsconfig.json` / `tsconfig.*.json` paths and `include` / `types` settings
- Detected bundlers (`vite`, `rolldown`, `rollup`, `esbuild`)
- `.claspignore` presence

Consult `references/tsconfig-patterns.md` to pick the right target directory for `.d.ts` files (always inside the **server-side GAS** TypeScript scope—never inside a browser-only frontend `tsconfig`).

### Step 2: Check Bundler Guardrail & Resolve Library Metadata

1. Look up the requested library in `references/known-libraries.json`.
2. If `preferNpmWhenBundled: true` and Step 1 detected a bundler, briefly advise the user that `npm install <pkg>` is usually better in a bundled setup, and confirm whether they still want the GAS library.
3. Determine `libraryId`, `userSymbol`, and `version`:
   - For known libraries: use `libraryId` and default `userSymbol` from `known-libraries.json` (respecting any custom `userSymbol` the user specifies).
   - For unlisted or private libraries: ask the user for the `scriptId` (and optional GitHub repo URL if public).
   - Fetch available versions:

     ```bash
     node <skill_dir>/scripts/dgs-helper.mjs versions <scriptId>
     ```

   - If `clasp versions` fails (e.g., not logged in or no read permission on the library), ask the user for the version number instead of guessing.

### Step 3: Install or Generate Layer 1 `.d.ts`

Create the server-side types directory (default: `<serverRoot>/types/dgs/`, e.g. `src/types/dgs/` or `server/types/dgs/`).

- **Case A — Bundled type exists (`bundledTypes` in `known-libraries.json`)**:
  Copy `<skill_dir>/<bundledTypes>` directly into `<typesDir>/<id>.d.ts`.
- **Case B — Unbundled public or private library**:
  1. Read `references/dts-conventions.md` carefully before writing a single line of `.d.ts`.
  2. Obtain the library source:
     - Public OSS library: inspect its `sourceRepo` on GitHub (or user-provided URL).
     - Private GAS library the user has access to: temporarily `clasp clone <scriptId>` into a scratch directory outside the repo (and remove it immediately after reading).
  3. Generate `<typesDir>/<id>.d.ts` following `references/dts-conventions.md`:
     - Exclude all functions ending with `_` (private in GAS).
     - Map GAS JSDoc types (`SpreadsheetApp.Sheet`, `DriveApp.File`, `PropertiesService.Properties`, `UrlFetchApp.HTTPResponse`, `HtmlService.HtmlOutput`, etc.) to `@types/google-apps-script` namespaces (`GoogleAppsScript.Spreadsheet.Sheet`, `GoogleAppsScript.Drive.File`, etc.).
     - Model factory return values as `interface`, not `new`-able `class`, unless the library explicitly exposes a constructible class.
     - Keep the file strictly ambient (no top-level `import` or `export`).

### Step 4: Update `appsscript.json` & Sync Global Namespaces

1. Upsert the library entry into `appsscript.json`:

   ```bash
   node <skill_dir>/scripts/dgs-helper.mjs upsert-manifest \
     --appsscript <path/to/appsscript.json> \
     --symbol <userSymbol> \
     --id <libraryId> \
     --version <version>
   ```

2. Regenerate `globals.d.ts` so every `userSymbol` in `appsscript.json` is registered as a global namespace:

   ```bash
   node <skill_dir>/scripts/dgs-helper.mjs sync-globals \
     --appsscript <path/to/appsscript.json> \
     --types-dir <path/to/types/dgs>
   ```

### Step 5: Verify `tsconfig.json` & `.claspignore`

1. Ensure the server-side `tsconfig.json` `include` covers `<typesDir>/**/*.d.ts` (note: `"types": ["google-apps-script"]` does NOT block `include`d `.d.ts` files).
2. Confirm `@types/google-apps-script` is installed in `devDependencies`.
3. If `<typesDir>` is inside `.clasp.json`'s `rootDir`, ensure `.claspignore` excludes `**/*.d.ts` so declaration files are not uploaded to GAS.

### Step 6: Typecheck Verification

Run the project's typecheck command (e.g., `npx tsc --noEmit` or `npx tsc -p tsconfig.gas.json --noEmit`).

- If any `Cannot find namespace 'GoogleAppsScript.DriveApp'` or similar namespace mismatch appears, fix it using the mapping table in `references/dts-conventions.md` and re-run `tsc --noEmit` until clean.
- Report the updated `appsscript.json` entry, placed `.d.ts` files, and the global symbol now available in code.
