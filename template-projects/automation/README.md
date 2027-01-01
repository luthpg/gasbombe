# Automation & Batch Template (CiderJS)

> [日本語文は英語文の下部にあります](#日本語)

This template provides a TypeScript Google Apps Script foundation for scheduled reporting/notifications, Gmail organization, and form submission triggers, scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe).

## Included Building Blocks

- **Duplicate-Safe Trigger Manager** (`src/lib/trigger.ts`): `registerTrigger` for recurring (`everyMinutes` / `everyHours` / `everyDays` / `everyWeeks`), one-shot (`after` / `at`), and event-based triggers with pre-delete validation, GAS per-user trigger quota protection (`20 / user / script`), duplicate prevention (`replace` option supported), and self-cleaning operational switches (`requestTriggerReset` / `clearTriggerResetFlag`).
- **Batch Runner & Safe Job Wrapper** (`src/lib/batch.ts`): `runBatch` with ScriptLock concurrency protection, GAS 6-minute timeout safety margin (default 4 minutes), automatic one-shot continuation (`continueDailyBatch`), and `runSafeJob` for event triggers.
- **Error Notification Hooks** (`src/lib/notifier.ts`): Pluggable `ErrorNotifier` hook with built-in Stackdriver logging and Slack / Google Chat (`text`) / Discord (`content`) Webhook notification support.
- **Type-Safe `PropertiesService`** (`src/config/properties.ts`): Schema-driven `ScriptProperties` access for webhook URLs, trigger reset flags, and batch resume cursors.
- **In-Memory GAS Test Helpers** (`tests/helpers/fakeSheet.ts`, `tests/helpers/fakeGmail.ts`): Lightweight `createFakeSheet` / `createFakeSpreadsheet` and `createFakeGmailMessage` / `createFakeGmailThread` fakes ready to pair with `mockChain` in Vitest.
- **CiderJS Toolchain**:
  - [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock) for GAS API Mocking in Vitest
  - [rolldown](https://github.com/rolldown/rolldown) for bundling TypeScript server code

## Script Properties

Configure the following keys in **Project Settings > Script Properties** as needed:

| Key                    | Required | Default  | Description                                                                 |
| :--------------------- | :------- | :------- | :-------------------------------------------------------------------------- |
| `ERROR_WEBHOOK_URL`    | No       | `""`     | Incoming Webhook URL for error notifications                                |
| `ERROR_WEBHOOK_FORMAT` | No       | `"text"` | Payload field name: `"text"` (Slack / Google Chat) or `"content"` (Discord) |
| `TRIGGER_RESET_FLAG`   | No       | `false`  | Set to `"true"` to make scheduled triggers self-delete on next run          |
| `DAILY_BATCH_CURSOR`   | No       | `0`      | Resume index automatically managed when a batch pauses before timeout       |

## Safe Trigger Handover (Team Maintenance)

GAS triggers belong to the Google account that created them, so other team members cannot delete them directly. Follow this order when handing over trigger ownership:

1. Run `requestTriggerReset` from the Apps Script editor (sets `TRIGGER_RESET_FLAG=true`).
2. Wait for the previous owner's triggers to fire once and self-delete (confirm in execution logs).
3. Run `clearTriggerResetFlag` to ensure the flag is cleared before registering new triggers.
4. Have the new owner run `setupTriggers`. (**Do not** run `setupTriggers` while `TRIGGER_RESET_FLAG` is still `"true"`, or the new triggers will also self-delete.)
5. If the previous owner manually created a form submission trigger (`onFormSubmit`), recreate it in the Apps Script editor after `clearTriggerResetFlag` (`setupTriggers` only registers `runDailyBatch`; do not create it while `TRIGGER_RESET_FLAG` is `"true"`).
6. If the new owner processes a different dataset (for example, personal Gmail), delete `DAILY_BATCH_CURSOR` before starting. If you want to resume an interrupted batch on the same dataset immediately instead of waiting for the next scheduled run, run `continueDailyBatch` once manually (it exits with 0 items processed if no cursor exists).

> **Note**: If the previous owner's Google account has already been deleted, their triggers are already disabled and will never fire (so self-cleaning does not run). In that case, the new owner can run `setupTriggers` without risking duplicate execution — if `requestTriggerReset` was already executed, be sure to run `clearTriggerResetFlag` first so the new triggers do not self-clean.

## Using Clasp authentication in CI/CD workflow with `@ciderjs/clasp-auth`

1. Install dependencies with `pnpm install` and commit the generated `pnpm-lock.yaml`.
2. Run `pnpm exec clasp login` and `gh auth login`. Ensure `.clasp-dev.json` and `.clasp-prod.json` point to the intended Apps Script projects and use `dist` as `rootDir`.
3. Run `pnpm run auth:dev repoOwner/repoName` and `pnpm run auth:prod repoOwner/repoName` from the project directory to upload `CLASPRC_JSON`, `CLASP_JSON_DEV`, and `CLASP_JSON_PROD` to GitHub Actions Secrets.
4. Build and push code via `pnpm run build` and `pnpm run push:dev` (or `push:prod`), then run `setupTriggers` once from the Apps Script editor to register scheduled triggers safely without duplicates.

## Managing GAS External Libraries with `dgs` (Agent Skill)

This template supports the optional **`dgs`** Agent Skill in `.agents/skills/dgs/` (opt-in via `--with-dgs` during project generation, or install anytime with `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y`) for managing external Google Apps Script libraries in `src/appsscript.json` and wiring global TypeScript type definitions (`src/types/dgs/*.d.ts` and `globals.d.ts`) into your local `clasp` project.

- **Bundled type definitions**: Ready-to-use `.d.ts` files for popular GAS libraries (`OAuth2`, `FirestoreApp`, `Cheerio`, `ImgApp`, `BetterLog`, `Parser`, `SlackApp`, `ChatWorkClient`, `SpreadSheetsSQL`, `Day.js`) plus workflow support for generating types for unlisted or private GAS libraries.
- **Bundler-first guardrail**: For general-purpose JS utilities (e.g., `dayjs`), `dgs` recommends installing via `npm`/`pnpm` so Rolldown can bundle them directly, while using GAS libraries for GAS-native or private libraries.
- **Prerequisite**: Log in with `@google/clasp` (`pnpm exec clasp login`) before fetching library versions. Ask your AI coding agent (e.g., "Add the OAuth2 GAS library using dgs") or run `node .agents/skills/dgs/scripts/dgs-helper.mjs inspect`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)

---

## 日本語

本テンプレートは、定期集計・通知、Gmail 整理、フォーム回答トリガーなどの用途に向けた TypeScript 製 Google Apps Script 基盤です（[Gasbombe](https://ciderlabs.link/docs/gasbombe) により生成）。

### 同梱コンポーネント

- **重複防止つきトリガー管理** (`src/lib/trigger.ts`): 定期（`everyMinutes` / `everyHours` / `everyDays` / `everyWeeks`）・ワンショット（`after` / `at`）・イベント駆動トリガーを登録する `registerTrigger` を提供します。削除前バリデーション、GAS のトリガー上限保護（1 ユーザー・1 スクリプトあたり 20 件）、重複防止（`replace` オプション対応）、セルフクリーニング用スイッチ（`requestTriggerReset` / `clearTriggerResetFlag`）を備えています。
- **バッチランナー＆安全ジョブラッパー** (`src/lib/batch.ts`): ScriptLock による排他制御、GAS の 6 分実行制限に対する安全マージン（既定 4 分）、自動ワンショット継続（`continueDailyBatch`）を備えた `runBatch` と、イベントトリガー向けの `runSafeJob` を提供します。
- **エラー通知フック** (`src/lib/notifier.ts`): Stackdriver（Cloud Logging）へのログ記録と、Slack / Google Chat（`text`）・Discord（`content`）への Webhook 通知に対応した差し替え可能な `ErrorNotifier` フックです。
- **型安全な `PropertiesService`** (`src/config/properties.ts`): Webhook URL、トリガーリセットフラグ、バッチ再開カーソルをスキーマ定義ベースで安全に扱う `ScriptProperties` ストアです。
- **インメモリ GAS テストヘルパー** (`tests/helpers/fakeSheet.ts`, `tests/helpers/fakeGmail.ts`): Vitest の `mockChain` と組み合わせて使える軽量フェイク（`createFakeSheet` / `createFakeSpreadsheet`、`createFakeGmailMessage` / `createFakeGmailThread`）を同梱しています。
- **CiderJS ツールチェーン**:
  - [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock)（Vitest での GAS API モック）
  - [rolldown](https://github.com/rolldown/rolldown)（TypeScript サーバーコードのバンドル）

### スクリプトプロパティ

必要に応じて **プロジェクトの設定 > スクリプト プロパティ** に以下のキーを設定してください。

| キー                   | 必須   | 既定値   | 説明                                                                                   |
| :--------------------- | :----- | :------- | :------------------------------------------------------------------------------------- |
| `ERROR_WEBHOOK_URL`    | いいえ | `""`     | エラー通知用の Incoming Webhook URL                                                    |
| `ERROR_WEBHOOK_FORMAT` | いいえ | `"text"` | ペイロードのフィールド名: `"text"`（Slack / Google Chat）または `"content"`（Discord） |
| `TRIGGER_RESET_FLAG`   | いいえ | `false`  | `"true"` を設定すると、次回発火時に各トリガーが自身を自動削除する                      |
| `DAILY_BATCH_CURSOR`   | いいえ | `0`      | タイムアウト前にバッチを中断した際、自動で保存・管理される再開位置インデックス         |

### 安全なトリガー引き継ぎ手順（チーム運用）

GAS のトリガーは作成した Google アカウントに紐づくため、他メンバーから直接削除できません。トリガー所有者を交代する際は、以下の順序で作業してください。

1. Apps Script エディタから `requestTriggerReset` を実行する（`TRIGGER_RESET_FLAG=true` が設定されます）。
2. 旧担当者のトリガーが次回発火で自己削除されたことを実行ログで確認する。
3. 新規トリガー登録前に `clearTriggerResetFlag` を実行し、フラグが解除されていることを確認する。
4. 新担当者が `setupTriggers` を実行する（`TRIGGER_RESET_FLAG` が `"true"` のまま `setupTriggers` を実行すると、新しいトリガーも自己削除されるため**実行しないでください**）。
5. 旧担当者がフォーム回答トリガー（`onFormSubmit`）を手動で作成していた場合は、`clearTriggerResetFlag` の実行後に Apps Script エディタから手動で再作成する（`setupTriggers` は `runDailyBatch` のみを登録します。`TRIGGER_RESET_FLAG` が `"true"` の間は作成しないでください）。
6. 新担当者が別のデータ集合（例: 個人 Gmail）を処理する場合は、開始前に `DAILY_BATCH_CURSOR` を削除する。同じデータ集合の中断済みバッチを次回定時実行まで待たずにすぐ再開したい場合は、`continueDailyBatch` を手動で 1 回実行する（カーソルが存在しない場合は 0 件で終了します）。

> **補足**: 前任者の Google アカウントがすでに完全削除されている場合、旧トリガーは無効化されており起動しないため、セルフクリーニングは動作しません。この場合、二重稼働の心配なく新担当者が `setupTriggers` を実行できます。ただし、すでに `requestTriggerReset` を実行していた場合は、新トリガーが自己削除されないよう先に `clearTriggerResetFlag` を実行してください。

### `@ciderjs/clasp-auth` を使った CI/CD ワークフローでの Clasp 認証

1. `pnpm install` で依存関係をインストールし、生成された `pnpm-lock.yaml` をコミットします。
2. `pnpm exec clasp login` と `gh auth login` を実行します。`.clasp-dev.json` / `.clasp-prod.json` が対象の Apps Script プロジェクトを指しており、`rootDir` が `dist` になっていることを確認してください。
3. プロジェクトディレクトリで `pnpm run auth:dev repoOwner/repoName` および `pnpm run auth:prod repoOwner/repoName` を実行し、`CLASPRC_JSON`・`CLASP_JSON_DEV`・`CLASP_JSON_PROD` を GitHub Actions Secrets へアップロードします。
4. `pnpm run build` と `pnpm run push:dev`（本番は `push:prod`）でビルド・反映したあと、Apps Script エディタから `setupTriggers` を 1 回実行して定期トリガーを重複なく登録します。

### GAS 外部ライブラリ管理（`dgs` Agent Skill）

このテンプレートは **`dgs`** スキル（`.agents/skills/dgs/`）をオプトイン導入できます（プロジェクト生成時に `--with-dgs` を指定するか、後から `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y` を実行）。`src/appsscript.json` への GAS 外部ライブラリ追加と、TypeScript グローバル型定義（`src/types/dgs/*.d.ts` および `globals.d.ts`）の配置・同期を自動化できます。

- **同梱型定義**: `OAuth2`、`FirestoreApp`、`Cheerio`、`ImgApp`、`BetterLog`、`Parser`、`SlackApp`、`ChatWorkClient`、`SpreadSheetsSQL`、`Day.js` などの `.d.ts` を同梱。未掲載・プライベート GAS ライブラリの型生成手順にも対応しています。
- **バンドラー優先ガードレール**: 汎用 JS ライブラリ（`dayjs` など）は Rolldown でのバンドル（`pnpm add`）を優先案内し、GAS ネイティブ／プライベートライブラリに GAS ライブラリ機能を使います。
- **前提**: バージョン一覧取得には `@google/clasp` でのログイン（`pnpm exec clasp login`）が必要です。AI エージェントに「`dgs` で OAuth2 ライブラリを追加して」と依頼するか、`node .agents/skills/dgs/scripts/dgs-helper.mjs inspect` を実行してください。

### ドキュメント

- [Gasbombe 公式リファレンス](https://ciderlabs.link/docs/gasbombe)
