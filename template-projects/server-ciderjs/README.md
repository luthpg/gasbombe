# TypeScript + AppsScript (CiderJS)

This template provides a minimal setup to get TypeScript working for an Apps Script Backend with CiderJS utilities, scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe).

Currently, these plugins and tools are configured:

- [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock) for GAS API Mocking in Vitest
- [rolldown](https://github.com/rolldown/rolldown) for transpiling TypeScript files and bundling server-side files

## Using Clasp authentication in CI/CD workflow with @ciderjs/clasp-auth

Create the workflow below in the generated project's repository; pushing a Version Tag alone does not configure deployment.

1. Install dependencies with `pnpm install` and commit the generated `pnpm-lock.yaml`.
2. Run `pnpm exec clasp login` and `gh auth login`. Ensure `.clasp-dev.json` and `.clasp-prod.json` point to the intended Apps Script projects and use `dist` as `rootDir`.
3. Run `pnpm run auth:dev repoOwner/repoName` and `pnpm run auth:prod repoOwner/repoName` from the project directory, replacing `repoOwner/repoName` with your GitHub repository. This uploads the following repository Actions Secrets:
   - `CLASPRC_JSON`: Base64-encoded contents of `~/.clasprc.json` (Clasp credentials).
   - `CLASP_JSON_DEV`: Base64-encoded contents of `.clasp-dev.json` (dev project configuration).
   - `CLASP_JSON_PROD`: Base64-encoded contents of `.clasp-prod.json` (prod project configuration).
4. Add `.github/workflows/deploy.yml` using `ciderjs/setup-clasp-auth@v0.5.0` and commit it with your code:

```yaml
name: Deploy Apps Script
on:
  push:
    branches: [main]
    tags: ["v*"]
permissions:
  contents: read
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: pnpm/action-setup@v4
        with:
          version: 12
      - uses: actions/setup-node@v5
        with:
          node-version: "24"
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm run build
      - name: Restore Clasp configuration (dev)
        if: github.ref_type == 'branch'
        uses: ciderjs/setup-clasp-auth@v0.5.0
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON_DEV }}
          clasp_json_path: .clasp-dev.json
      - name: Restore Clasp configuration (prod)
        if: github.ref_type == 'tag'
        uses: ciderjs/setup-clasp-auth@v0.5.0
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON_PROD }}
          clasp_json_path: .clasp-prod.json
      - if: github.ref_type == 'branch'
        run: pnpm run push:dev && pnpm run deploy:dev
      - if: github.ref_type == 'tag'
        run: pnpm run push:prod && pnpm run deploy:prod
```

1. Push to `main` (dev) or push a matching tag such as `v0.1.0` (prod). The workflow builds the project, pushes it to Apps Script, and creates a deployment.

To update an existing deployment, replace `deploy:dev` / `deploy:prod` with `update:dev` / `update:prod` and add repository Actions Secrets named `GAS_DEPLOYMENT_ID_DEV` / `GAS_DEPLOYMENT_ID_PROD`:

```yaml
- run: pnpm run update:prod
  env:
    GAS_DEPLOYMENT_ID: ${{ secrets.GAS_DEPLOYMENT_ID_PROD }}
```

## Managing GAS External Libraries with `dgs` (Agent Skill)

This template bundles the **`dgs`** Agent Skill in `.agents/skills/dgs/` for managing external Google Apps Script libraries in `src/appsscript.json` and wiring global TypeScript type definitions (`src/types/dgs/*.d.ts` and `src/types/dgs/globals.d.ts`) into your local `clasp` project.

- **Bundled type definitions**: Ready-to-use `.d.ts` files for popular GAS libraries (`OAuth2`, `FirestoreApp`, `Cheerio`, `ImgApp`, `BetterLog`, `Parser`, `SlackApp`, `ChatWorkClient`, `SpreadSheetsSQL`, `Day.js`) plus workflow support for generating types for unlisted or private GAS libraries.
- **Bundler-first guardrail**: For general-purpose JS utilities (e.g., `dayjs`), `dgs` recommends installing via `npm`/`pnpm` so Rolldown can bundle them directly, while using GAS libraries for GAS-native or private libraries.
- **Prerequisite**: Log in with `@google/clasp` (`pnpm exec clasp login`) before fetching library versions. Ask your AI coding agent (e.g., "Add the OAuth2 GAS library using dgs") or run `node .agents/skills/dgs/scripts/dgs-helper.mjs inspect`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)
