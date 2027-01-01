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
4. _(Optional — Web App / API deployments only)_ Once you configure `webapp` or `executionApi` in `src/appsscript.json` (with an entry point such as `doGet`/`doPost`), run `pnpm run build && pnpm run push:dev && pnpm run deploy:dev` (and `:prod` for production) once locally, then register the issued Deployment IDs as repository Actions Secrets (`GAS_DEPLOYMENT_ID_DEV` and `GAS_DEPLOYMENT_ID_PROD`) so CI updates the existing deployments without changing URLs (for trigger-only scripts, skip this step and omit `&& pnpm run update:*` below):
   - `gh secret set GAS_DEPLOYMENT_ID_DEV --repo repoOwner/repoName`
   - `gh secret set GAS_DEPLOYMENT_ID_PROD --repo repoOwner/repoName`
5. Add `.github/workflows/deploy.yml` using `ciderjs/setup-clasp-auth@v1` and commit it with your code:

```yaml
name: Deploy Apps Script
on:
  push:
    branches: [main]
    tags: ["v*"]
permissions:
  contents: read
concurrency:
  group: deploy-${{ github.ref_type == 'tag' && 'prod' || 'dev' }}
  cancel-in-progress: false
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
      - run: pnpm run check && pnpm run test
      - run: pnpm run build
      - name: Restore Clasp configuration (dev)
        if: github.ref_type == 'branch'
        uses: ciderjs/setup-clasp-auth@v1
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON_DEV }}
          clasp_json_path: .clasp-dev.json
      - name: Restore Clasp configuration (prod)
        if: github.ref_type == 'tag'
        uses: ciderjs/setup-clasp-auth@v1
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON_PROD }}
          clasp_json_path: .clasp-prod.json
      - name: Push & Update (dev)
        if: github.ref_type == 'branch'
        env:
          GAS_DEPLOYMENT_ID: ${{ secrets.GAS_DEPLOYMENT_ID_DEV }}
        run: pnpm run push:dev && pnpm run update:dev
      - name: Push & Update (prod)
        if: github.ref_type == 'tag'
        env:
          GAS_DEPLOYMENT_ID: ${{ secrets.GAS_DEPLOYMENT_ID_PROD }}
        run: pnpm run push:prod && pnpm run update:prod
```

1. Push to `main` (dev) or push a matching tag such as `v0.1.0` (prod). The workflow builds the project, pushes it to Apps Script, and updates the existing deployment while keeping the same URL.

> If your script does not use a versioned deployment (for example, time-driven triggers only), you can omit `&& pnpm run update:*` and run `pnpm run push:dev` / `pnpm run push:prod` only.

## Managing GAS External Libraries with `dgs` (Agent Skill)

This template supports the optional **`dgs`** Agent Skill in `.agents/skills/dgs/` (opt-in via `--with-dgs` during project generation, or install anytime with `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y`) for managing external Google Apps Script libraries in `src/appsscript.json` and wiring global TypeScript type definitions (`src/types/dgs/*.d.ts` and `src/types/dgs/globals.d.ts`) into your local `clasp` project.

- **Bundled type definitions**: Ready-to-use `.d.ts` files for popular GAS libraries (`OAuth2`, `FirestoreApp`, `Cheerio`, `ImgApp`, `BetterLog`, `Parser`, `SlackApp`, `ChatWorkClient`, `SpreadSheetsSQL`, `Day.js`) plus workflow support for generating types for unlisted or private GAS libraries.
- **Bundler-first guardrail**: For general-purpose JS utilities (e.g., `dayjs`), `dgs` recommends installing via `npm`/`pnpm` so Rolldown can bundle them directly, while using GAS libraries for GAS-native or private libraries.
- **Prerequisite**: Log in with `@google/clasp` (`pnpm exec clasp login`) before fetching library versions. Ask your AI coding agent (e.g., "Add the OAuth2 GAS library using dgs") or run `node .agents/skills/dgs/scripts/dgs-helper.mjs inspect`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)
