# 🛢 **Gasbombe**

[![README-en](https://img.shields.io/badge/English-blue?logo=ReadMe)](./README.md)
[![Docs](https://img.shields.io/badge/docs-ciderlabs.link-blue)](https://ciderlabs.link/docs/gasbombe)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/@ciderjs/gasbombe.svg)](https://www.npmjs.com/package/@ciderjs/gasbombe)
[![NPM Downloads](https://img.shields.io/npm/dw/@ciderjs/gasbombe)](https://www.npmjs.com/package/@ciderjs/gasbombe)
[![GitHub issues](https://img.shields.io/github/issues/luthpg/gasbombe.svg)](https://github.com/luthpg/gasbombe/issues)

**ランタイム依存ゼロの Google Apps Script 向け CLI & TypeScript プロジェクトジェネレーター — React 19、Vue 3、Rolldown、Vite、Biome、Vitest、そして AI コーディングエージェント向けルールを標準搭載。**

## クイックスタート

```bash
# すぐに実行（グローバルインストール不要）
npx @ciderjs/gasbombe

# pnpm / yarn を使う場合
pnpm dlx @ciderjs/gasbombe
yarn dlx @ciderjs/gasbombe

# create-gasbombe パッケージを使う場合
npm create gasbombe
```

## なぜ Gasbombe なのか？

| 機能 | `@ciderjs/gasbombe` | `@google/aside` | 静的 GitHub テンプレート |
| :--- | :--- | :--- | :--- |
| サーバーバンドラー | **Rolldown** | Rollup | Webpack / 手動 |
| Web アプリ（`HtmlService`） | **React 19 / Vue 3 / HTML（Vite singlefile）** | サーバー中心 | 単一フレームワークのみ |
| リント / フォーマット / テスト | **Biome + Vitest** | ESLint + Prettier + Jest | まちまち |
| サーバー・クライアント型ブリッジ | **標準搭載（`@ciderjs/gasnuki`）** | なし | 手動 / 型なし |
| AI エージェント対応（`.agents/`） | **Claude, Cursor, Gemini, Codex, Copilot** | なし | なし |
| ランタイム依存 | **0**（`npx` のコールドスタートが高速） | 複数 | 対象外 |

## テンプレート（すぐ使える 11 構成）

- **サーバーサイド（プレーン）:** `server-ts`（TypeScript）、`server-js`（JavaScript）、`server-ciderjs`（TS + CiderJS）
- **サーバーサイド（目的特化 / CiderJS）:** `webhook`（Google Chat / LINE / Slack / Discord 向け Bot）、`automation`（定期バッチ・Gmail 整理・フォーム回答トリガー）
- **SPA / Web アプリ:** `react`（React 19 + TS）、`react-ciderjs`、`sheet-db`（スプレッドシート DB 備品・資産管理台帳 / React + CiderJS）、`vue`（Vue 3 + TS）、`vue-ciderjs`、`html-js`（Vanilla）

`*-ciderjs`、`webhook`、`automation`、`sheet-db` テンプレートでは、CiderJS エコシステムが自動で組み込まれます。

- [`@ciderjs/gasnuki`](https://github.com/luthpg/gasnuki) — GAS サーバー関数からクライアント向け TypeScript 型定義を自動生成
- [`@ciderjs/city-gas`](https://github.com/luthpg/city-gas) — `HtmlService` 向けの型安全な SPA ルーター
- [`@ciderjs/vitest-plugin-gas-mock`](https://github.com/luthpg/vitest-plugin-gas-mock) — Vitest 向けの型安全な GAS グローバルモック
- [`@ciderjs/gasalarm`](https://github.com/luthpg/gasalarm) — GAS V8 ランタイム非互換コードを静的検出する Biome プラグイン
- [`@ciderjs/clasp-auth`](https://github.com/ciderjs/setup-clasp-auth) — `clasp` を使った GitHub Actions CI/CD デプロイ

## 標準で AI エージェント対応（`.agents/`）

AI コーディングアシスタントは、GAS 環境で Node.js / DOM API（`fetch` や `fs`）を誤って生成したり、低速なセル単位のスプレッドシートループを書いたりしがちです。Gasbombe で生成されるすべてのプロジェクトには、選択したテンプレートに合わせて階層化されたルールと実行可能なスキル（`base` + `server` / `webhook` / `automation` / `spa` / `ciderjs` / `sheet-db`）が組み込まれます。

- **総合ガイド:** `.agents/AGENTS.md`
- **ルール集（`.agents/rules/`）:** GAS サンドボックス制約、アンチパターン、Biome スタイル、テンプレート設計、`gasnuki` 型ワークフロー
- **スキル集（`.agents/skills/`）:** サーバー関数・エンドポイント・UI コンポーネントの追加、Vitest 実行、ビルド、`clasp` での push・デプロイ手順、および CiderJS テンプレート（`server-ciderjs`・`react-ciderjs`・`vue-ciderjs`・`sheet-db`・`webhook`・`automation`）向けの GAS 外部ライブラリ・TypeScript グローバル型定義管理 **`dgs`** スキル（`--with-dgs` でオンデマンド導入可能）
- **エントリーポイント:** `CLAUDE.md`、`GEMINI.md`、`CODEX.md`、`.cursor/rules/gasbombe.mdc`、`.github/copilot-instructions.md` を初期配置

## 非対話 CLI & Programmatic API

```bash
# 非対話モードでスキャフォールド（スクリプトや CI 向け）
npx @ciderjs/gasbombe --name my-gas-app --template react-ciderjs --clasp create --pkg pnpm --git --no-dgs

# dev / prod の scriptId・.env.<env>・任意の GitHub Secrets を設定
npx @ciderjs/gasbombe env prod

# 新規デプロイ作成（上書き保護ガード付きで .env.<env> へ GAS_DEPLOYMENT_ID を自動保存）
npx @ciderjs/gasbombe deploy dev

# 既存デプロイの更新（Web App URL 不変）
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

## ドキュメント & フィードバック

- **公式リファレンス:** [https://ciderlabs.link/docs/gasbombe](https://ciderlabs.link/docs/gasbombe)
- **質問・アイデア:** [GitHub Discussion](https://github.com/luthpg/gasbombe/discussions) または [Issue](https://github.com/luthpg/gasbombe/issues) からお気軽にどうぞ

## ライセンス

MIT
