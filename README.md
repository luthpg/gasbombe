# 🛢 **Gasbombe**

[![README-ja](https://img.shields.io/badge/日本語-blue?logo=ReadMe)](./README.ja.md)
[![Docs](https://img.shields.io/badge/docs-ciderlabs.link-blue)](https://ciderlabs.link/docs/gasbombe)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/@ciderjs/gasbombe.svg)](https://www.npmjs.com/package/@ciderjs/gasbombe)
[![NPM Downloads](https://img.shields.io/npm/dw/@ciderjs/gasbombe)](https://www.npmjs.com/package/@ciderjs/gasbombe)
[![GitHub issues](https://img.shields.io/github/issues/luthpg/gasbombe.svg)](https://github.com/luthpg/gasbombe/issues)

**Lightweight CLI & TypeScript project generator for Google Apps Script — with React 19, Vue 3, Rolldown, Vite, Biome, Vitest, and AI coding agent rules built in.**

## Quick Start

```bash
# Run immediately (no global install needed)
npx @ciderjs/gasbombe

# Or with pnpm / yarn
pnpm dlx @ciderjs/gasbombe
yarn dlx @ciderjs/gasbombe

# Or with create-gasbombe package
npm create gasbombe
```

## Why Gasbombe?

| Feature | `@ciderjs/gasbombe` | `@google/aside` | Static GitHub templates |
| :--- | :--- | :--- | :--- |
| Server bundler | **Rolldown** | Rollup | Webpack / manual |
| Web App (`HtmlService`) | **React 19 / Vue 3 / HTML (Vite singlefile)** | Server-focused | Single framework only |
| Lint / Format / Test | **Biome + Vitest** | ESLint + Prettier + Jest | Varies |
| Server-Client type bridge | **Built-in (`@ciderjs/gasnuki`)** | None | Manual / untyped |
| AI Agent-Ready (`.agents/`) | **Claude, Cursor, Gemini, Codex, Copilot** | None | None |
| Runtime dependencies | **Minimal (5)** (fast `npx` cold start) | Multiple | N/A |

## Templates (11 Ready-to-Use Stacks)

- **Server-side (Plain):** `server-ts` (TypeScript), `server-js` (JavaScript), `server-ciderjs` (TS + CiderJS)
- **Server-side (Purpose-Built / CiderJS):** `webhook` (Google Chat / LINE / Slack / Discord Bot), `automation` (Scheduled Batch, Gmail & Form Triggers)
- **SPA / Web App:** `react` (React 19 + TS), `react-ciderjs`, `sheet-db` (Spreadsheet-as-DB Asset Management Ledger / React + CiderJS), `vue` (Vue 3 + TS), `vue-ciderjs`, `html-js` (Vanilla)

The `*-ciderjs`, `webhook`, `automation`, and `sheet-db` templates wire up the CiderJS ecosystem automatically:

- [`@ciderjs/gasnuki`](https://github.com/luthpg/gasnuki) — Generates client-side TypeScript types directly from GAS server functions
- [`@ciderjs/city-gas`](https://github.com/luthpg/city-gas) — Type-safe SPA router for `HtmlService`
- [`@ciderjs/vitest-plugin-gas-mock`](https://github.com/luthpg/vitest-plugin-gas-mock) — Type-safe GAS global mocks for Vitest
- [`@ciderjs/gasalarm`](https://github.com/luthpg/gasalarm) — Biome linter plugin for statically catching GAS V8 runtime incompatibilities
- [`@ciderjs/clasp-auth`](https://github.com/ciderjs/setup-clasp-auth) — GitHub Actions CI/CD deployment with `clasp`

## AI Agent-Ready by Default (`.agents/`)

AI coding assistants frequently hallucinate Node.js/DOM APIs (`fetch`, `fs`) or generate slow cell-by-cell spreadsheet loops in GAS. Every scaffolded project composes layered rules and executable skills tailored to the selected template (`base` + `server` / `webhook` / `automation` / `spa` / `ciderjs` / `sheet-db`):

- **Master guide:** `.agents/AGENTS.md`
- **Rules (`.agents/rules/`):** GAS sandbox constraints, anti-patterns, Biome style, template architecture, `gasnuki` type workflow
- **Skills (`.agents/skills/`):** Step-by-step workflows for adding server functions/endpoints/UI components, running Vitest, building, pushing with `clasp`, deploying, and optional on-demand **`dgs`** installation (`--with-dgs`) for managing GAS external libraries & TypeScript global `.d.ts` definitions on CiderJS templates (`server-ciderjs`, `react-ciderjs`, `vue-ciderjs`, `sheet-db`, `webhook`, and `automation`)
- **Entrypoints:** Pre-wired `CLAUDE.md`, `GEMINI.md`, `CODEX.md`, `.cursor/rules/gasbombe.mdc`, and `.github/copilot-instructions.md`

## Non-Interactive CLI & Programmatic API

```bash
# Scaffold non-interactively (useful for scripts & CI)
npx @ciderjs/gasbombe --name my-gas-app --template react-ciderjs --clasp create --pkg pnpm --git --no-dgs

# Configure dev/prod scriptId, .env.<env>, and optional GitHub Secrets
npx @ciderjs/gasbombe env prod

# Create a new deployment (saves GAS_DEPLOYMENT_ID to .env.<env> with overwrite guard)
npx @ciderjs/gasbombe deploy dev

# Update an existing deployment without changing the Web App URL
npx @ciderjs/gasbombe update dev
```

```ts
import { generateProject, type ProjectOptions } from "@ciderjs/gasbombe";

const options: ProjectOptions = {
  projectName: "my-gas-app",
  packageManager: "pnpm",
  templateType: "react-ciderjs",
  clasp: "skip",
  install: true,
  git: true,
};

await generateProject(options);
```

## Documentation & Feedback

- **Full Reference:** [https://ciderlabs.link/docs/gasbombe](https://ciderlabs.link/docs/gasbombe)
- **Questions / Ideas:** Open a [GitHub Discussion](https://github.com/luthpg/gasbombe/discussions) or [Issue](https://github.com/luthpg/gasbombe/issues)

## License

MIT
