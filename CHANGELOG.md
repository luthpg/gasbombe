# Changelog

All notable changes to `@ciderjs/gasbombe` and `create-gasbombe` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - Unreleased

### Breaking Changes

- **CLI flags normalized to kebab-case**:
  - Replaced `--skipInstall` with `--skip-install`.
  - Replaced `-g, --git [boolean]` and `--skipGit` with `-g, --git` and `--no-git`.
- **Programmatic API (`@ciderjs/gasbombe`) narrowed and hardened**:
  - Public exports are now `generateProject`, `OperationCancelledError`, `ProjectExistsError`, and types (`ProjectOptions`, `TemplateType`, `PackageManager`, `ClaspOption`).
  - Removed internal utilities (`isWindows`, `runCommand`, `DEFAULT_CLASP_CONFIG`, `fallbackClaspJson`) from the public entrypoint.
  - `generateProject()` now throws `ProjectExistsError` / `OperationCancelledError` / validation `Error` instead of calling `process.exit()`.
- **Minimum Node.js version**: Unified `engines.node` to `^22.22.2 || ^24.15.0 || >=26.0.0` (aligned with `@inquirer/prompts` and verified on Node.js 22, 24, and 26 in CI).
- **2-environment (`dev` / `prod`) deployment workflow**:
  - Replaced generated `scripts/update-deployment.mjs` with built-in CLI subcommands (`gasbombe env`, `gasbombe deploy`, `gasbombe update`).
- **`ciderjs/dgs` Agent Skill moved to opt-in on-demand installation**:
  - Removed build-time bundling of `ciderjs/dgs`; CiderJS templates now prompt (default: `No`) or accept `--with-dgs` / `--no-dgs` at generation time with soft-skip on failure.

### Added

- Added `gasbombe env`, `gasbombe deploy`, and `gasbombe update` CLI subcommands for safe `dev` / `prod` environment setup and deployment updates.
- Added `--with-dgs` / `--no-dgs` CLI flags and `ProjectOptions.withDgs` for on-demand `ciderjs/dgs` Agent Skill installation on CiderJS templates.
- Integrated `@ciderjs/gasalarm` Biome GAS linter plugin into CiderJS templates and split GAS server `tsconfig.gas.json` across TypeScript templates.
- Added binary asset pass-through copy path in template generation (`scripts/copyTemplates.ts` and `generateProject()`).
- Added `LICENSE` to `packages/create-gasbombe`.

### Fixed

- Moved `@inquirer/prompts`, `commander`, `consola`, `ejs`, and `glob` from `peerDependencies` to `dependencies` so `pnpm dlx` / `yarn dlx` / `auto-install-peers=false` environments run reliably.
- Fixed extra double quotes passed to `git commit` and `clasp create` on macOS/Linux (`shell: false`), and restricted Windows `shell: true` to `.cmd` shim commands (`npm`, `npx`, `pnpm`, `yarn`).
- Excluded temporary build artifacts (`src/generated`, `types/appsscript/client.ts`) from template generation in `scripts/copyTemplates.ts`.
- Hardened `.github/workflows/publish.yml` to run `pnpm run ci` before publishing and default `workflow_dispatch` `dry_run` to `true`.
