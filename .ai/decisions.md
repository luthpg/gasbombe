# Architecture Decision Records (ADR Summary)

`@ciderjs/gasbombe` 本体の主要な技術選定・設計判断の要約。変更を検討する際は背景制約を踏まえて合意形成する。

## ADR-001: バンドラに `unbuild`（ESM + CJS dual output）を採用（Superseded by ADR-007）

- **決定**: 当初 `build.config.ts` で `unbuild`（`emitCJS: true`, `cjsBridge: true`, `declaration: "compatible"`）を使用し、`src/index.ts` と `src/cli.ts` をビルドする方針とした。
- **ステータス**: `unbuild` および `build.config.ts` は ADR-007 にて削除され、[`tsdown.config.ts`](../tsdown.config.ts) へ移行済み。
- **理由**: CLI バイナリ（`bin.gasbombe: "dist/cli.cjs"`）と Programmatic API の ESM/CJS 両対応、型定義ファイルの生成を最小設定で実現できるため。
- **帰結**: ランタイム依存（`consola`, `glob`, `ejs`, `commander`, `@inquirer/prompts`）はバンドルへ取り込まず外部化する（`tsdown` では `deps.neverBundle` で指定）。

## ADR-002: `pnpm-workspace.yaml` の `catalog:` + ビルド時展開

- **決定**: 全テンプレート（`@gasbombe/*`）の共通依存は [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) の `catalog:` で一元管理し、`pnpm run generate`（[`scripts/copyTemplates.ts`](../scripts/copyTemplates.ts)）実行時に `dist/templates/*/package.json.ejs` へ実バージョンを埋め込む。
- **理由**: 11 テンプレート間の依存バージョン乖離を防ぎつつ、生成された外部プロジェクトは `catalog:` に依存せず `npm`/`pnpm`/`yarn` いずれでもそのまま `install` できるようにするため。

## ADR-003: Vue 系テンプレートの TypeScript 二重構成（TS 5.x + `@typescript/v7`）

- **決定**: `template-projects/vue` および `template-projects/vue-ciderjs` では `"typescript": "^5.8.3"` を維持し、サーバー側型チェック専用に `"@typescript/v7": "npm:typescript@^7.x"` を併用する。
- **理由**: `vue-tsc` が `typescript@7` に未対応であるため。
- **帰結**: 依存更新時は必ず [`.agents/skills/update-dependencies/SKILL.md`](../.agents/skills/update-dependencies/SKILL.md) の `up:templates` / `up:all` を使い、Vue テンプレートの `typescript` を除外する。

## ADR-004: Turborepo によるテンプレート横断タスク実行と `devEngines.packageManager`

- **決定**: [`turbo.json`](../turbo.json) を導入し、`pnpm run templates:verify` 等で 11 個の `@gasbombe/*` パッケージの `generate` / `check` / `test` / `build` を並列実行する。ルート `package.json` には `"devEngines": { "packageManager": { "name": "pnpm", "version": "^12.0.0", "onFail": "ignore" } }` を設定する。
- **理由**: Turborepo v2.11 は `devEngines.packageManager` または `packageManager` を必須とし、かつ単一メジャーバージョン範囲を要求する。一方 CI（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）は `pnpm/action-setup` で `11.24.0` を利用しているため、`onFail: "ignore"` で CI とローカル `pnpm 12` の衝突を回避している。

## ADR-005: 本体 AI ナレッジ基盤とテンプレート内 `.agents/` の責務分離

- **決定**: `@ciderjs/gasbombe` 本体向けの AI ナレッジ（`AGENTS.md`, `.ai/`, `.agents/skills/`, `scripts/knowledge/`）はリポジトリルートのみに配置し、`template-projects/*` 内部へは導入しない。
- **理由**: テンプレート内にはすでにユーザー生成物向けの軽量な `.agents/` が `template-projects/ai-files/` 経由で配布されており、OSS メンテナー用の Doc-Sync 基盤や `.ai/` まで持ち込むと過剰設計になるため。またルート資産は `package.json` の `"files"` ホワイトリストにより npm 公開 tarball から完全に除外される。

## ADR-006: ナレッジ機械検証スクリプトのゼロ依存実装

- **決定**: `scripts/knowledge/check-knowledge-refs.ts` と `scripts/knowledge/check-doc-sync.ts` は Node.js 標準モジュール（`node:child_process`, `node:fs`, `node:path`）のみで記述し、既存の `tsx` で実行する。
- **理由**: `devDependencies` やランタイム依存を増やさず、メンテナンスコストとサプライチェーンリスクを最小化するため。

## ADR-007: バンドラを `unbuild` から `tsdown` にマイグレーション

- **決定**: `unbuild` と `build.config.ts` を削除し、[`tsdown.config.ts`](../tsdown.config.ts) で `tsdown`（`format: ["esm", "cjs"]`, `platform: "node"`, `fixedExtension: true`, `sourcemap: false`, `dts: { sourcemap: false }`, `shims: true`, `deps.neverBundle`）を使用し、`src/index.ts` と `src/cli.ts` をビルドする。
- **理由**: TypeScript v7.x.x に対応しているため。
- **帰結**: 出力型定義は `dist/index.{d.mts,d.cts}` / `dist/cli.{d.mts,d.cts}` となるため、`package.json` の `"types"` は `"dist/index.d.mts"` を指し、`src/`・`types/` 非同梱の tarball にリンク切れ `.map` が混入しないようソースマップ出力を無効化する。

## ADR-008: `dgs` Agent Skill の CLI オンデマンド・オプトイン化とスタンドアロン GAS 標準化

- **決定**: `dgs` スキルのビルド時同梱を廃止し、CiderJS 系 6 テンプレート（`server-ciderjs` / `webhook` / `automation` / `sheet-db` / `react-ciderjs` / `vue-ciderjs`）選択時のみ CLI 実行時にオプトイン（既定 `No`、`--with-dgs` / `--no-dgs`）で `<dlx> skills add ciderjs/dgs --skill dgs --agent codex --copy -y` をオンデマンド実行し、失敗時はソフトスキップする。`AGENTS.md` は `hasDgsSkill` で EJS 分岐する。また、Gasbombe の生成テンプレート（特に `sheet-db`）は `clasp create --type standalone` 経路に合わせ、スタンドアロン GAS + Web アプリ前提に統一する。
- **理由**: ビルド・公開パイプラインの外部ネットワーク依存と `ciderjs/dgs` 側の EJS 衝突リスクを解消しつつ、必要なユーザーのみ最新版スキルを取得できるようにするため。また、`sheet-db` を含め `Document*` スコープや `getActiveSpreadsheet()` に依存しない堅牢な構成にするため。
