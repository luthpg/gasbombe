# Webhook Bot Template (CiderJS)

> [日本語文は英語文の下部にあります](#日本語)

This template provides a TypeScript Google Apps Script Web App foundation tailored for Webhook bots (Google Chat, LINE Messaging API, Slack, Discord, etc.), scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe).

## Included Building Blocks

- **`doGet` / `doPost` Router & Middlewares** (`src/lib/router.ts`): Route dispatch by `?action=...` or `pathInfo`, composable Hono/Express-style middlewares (`createSharedTokenMiddleware()`), and unified error catching with error notification hooks.
- **Multi-Platform Receiver & Handshakes** (`src/handlers/webhook.ts`): Built-in handling for Google Chat (`MESSAGE` / Workspace Add-on), LINE Messaging API (empty `events` verification + multi-event loop & `webhookEventId` dedup), Slack (`url_verification`, `event_callback` dedup + `bot_id` loop guard, `application/x-www-form-urlencoded` Slash Commands / Interactivity), and Discord Interactions (`type: 1` PING -> PONG, `type: 2` command dedup).
- **Proactive Bot Messenger** (`src/lib/messenger.ts`, `postBotMessage` in `src/app.ts`): Outgoing posting and reply helpers for Google Chat (Webhook / Cards v2 / threads), LINE (`reply` / `push` / `broadcast`), Slack (Incoming Webhook / `response_url` / `chat.postMessage`), and Discord (Webhook / Bot REST API).
- **Type-Safe `PropertiesService`** (`src/config/properties.ts`): Schema-driven `ScriptProperties` store with required checks, defaults, and value parsers.
- **`LockService` Helper** (`src/lib/lock.ts`): `withScriptLock` / `withLock` wrappers that guarantee `releaseLock()` inside `finally`.
- **`CacheService` Helper** (`src/lib/cache.ts`): Prefixed cache wrapper with automatic TTL clamping (`1..21600s`), JSON helpers, and `markProcessedOnce` for webhook retry deduplication.
- **Error Notification Hook** (`src/lib/notifier.ts`): Optional Slack / Google Chat (`text`) or Discord (`content`) alert delivery on unhandled route errors.
- **JSON / Form / Outgoing HTTP Helpers** (`src/lib/http.ts`): `jsonResponse`, `okJson`, `errorJson`, `parseJsonBody`, `parseFormPayload`, and `postJson`.
- **In-Memory GAS Test Helpers** (`tests/helpers/fakeSheet.ts`, `tests/helpers/fakeGmail.ts`): Lightweight `createFakeSheet` / `createFakeSpreadsheet` and `createFakeGmailMessage` / `createFakeGmailThread` fakes ready to pair with `mockChain` when testing handlers that touch Spreadsheets or Gmail.
- **CiderJS Toolchain**:
  - [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock) for GAS API Mocking in Vitest
  - [rolldown](https://github.com/rolldown/rolldown) for bundling TypeScript server code

## Script Properties

Configure the following keys in **Project Settings > Script Properties** as needed:

| Key                         | Required | Default  | Description                                                                                                                         |
| :-------------------------- | :------- | :------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `WEBHOOK_SECRET`            | No       | `""`     | Shared token checked against `?token=...` or `payload.token` when set (**leave empty only in local/dev; always set in production**) |
| `OUTGOING_WEBHOOK_URL`      | No       | `""`     | Outgoing / Incoming Webhook URL used by `postBotMessage` and platform webhook helpers                                               |
| `OUTGOING_WEBHOOK_FORMAT`   | No       | `"text"` | Default payload field for `postOutgoingWebhook`: `"text"` (Slack / Google Chat) or `"content"` (Discord)                            |
| `LINE_CHANNEL_ACCESS_TOKEN` | No       | `""`     | Channel Access Token for LINE Reply / Push / Broadcast APIs                                                                         |
| `SLACK_BOT_TOKEN`           | No       | `""`     | Bot User OAuth Token (`xoxb-...`) for Slack `chat.postMessage`                                                                      |
| `DISCORD_BOT_TOKEN`         | No       | `""`     | Bot Token for Discord Bot REST API channel posting                                                                                  |
| `ERROR_WEBHOOK_URL`         | No       | `""`     | Optional Incoming Webhook URL for unhandled route error alerts                                                                      |
| `ERROR_WEBHOOK_FORMAT`      | No       | `"text"` | Error webhook payload field: `"text"` (Slack / Google Chat) or `"content"` (Discord)                                                |
| `LOCK_TIMEOUT_MS`           | No       | `10000`  | ScriptLock acquisition timeout in milliseconds                                                                                      |

> **Tip (`curl` testing & 302 redirect)**: GAS Web Apps return `302 Found` to `script.googleusercontent.com`. When testing `doPost` with `curl`, use `curl -L -H "Content-Type: application/json" -d '{"type":"ping"}' "<WEB_APP_URL>"` and **do not** pass `-X POST` (which turns the redirected GET into a POST and fails with HTTP 405).

## Using Clasp authentication in CI/CD workflow with `@ciderjs/clasp-auth`

1. Install dependencies with `pnpm install` and commit the generated `pnpm-lock.yaml`.
2. Run `pnpm exec clasp login` and `gh auth login`. Ensure `.clasp-dev.json` and `.clasp-prod.json` point to the intended Apps Script projects and use `dist` as `rootDir`.
3. Run `pnpm run auth:dev repoOwner/repoName` and `pnpm run auth:prod repoOwner/repoName` from the project directory to upload `CLASPRC_JSON`, `CLASP_JSON_DEV`, and `CLASP_JSON_PROD` to GitHub Actions Secrets.
4. For the initial Web App deployment, run `pnpm run build`, `pnpm run push:dev` (or `push:prod`), and `pnpm run deploy:dev` (or `deploy:prod`), then store the Deployment ID as `GAS_DEPLOYMENT_ID` in `.env.dev` / `.env.prod` so future updates keep the same Webhook URL via `pnpm run update:dev` / `pnpm run update:prod`.

## Managing GAS External Libraries with `dgs` (Agent Skill)

This template supports the optional **`dgs`** Agent Skill in `.agents/skills/dgs/` (opt-in via `--with-dgs` during project generation, or install anytime with `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y`) for managing external Google Apps Script libraries in `src/appsscript.json` and wiring global TypeScript type definitions (`src/types/dgs/*.d.ts` and `globals.d.ts`) into your local `clasp` project.

- **Bundled type definitions**: Ready-to-use `.d.ts` files for popular GAS libraries (`OAuth2`, `FirestoreApp`, `Cheerio`, `ImgApp`, `BetterLog`, `Parser`, `SlackApp`, `ChatWorkClient`, `SpreadSheetsSQL`, `Day.js`) plus workflow support for generating types for unlisted or private GAS libraries.
- **Bundler-first guardrail**: For general-purpose JS utilities (e.g., `dayjs`), `dgs` recommends installing via `npm`/`pnpm` so Rolldown can bundle them directly, while using GAS libraries for GAS-native or private libraries.
- **Prerequisite**: Log in with `@google/clasp` (`pnpm exec clasp login`) before fetching library versions. Ask your AI coding agent (e.g., "Add the OAuth2 GAS library using dgs") or run `node .agents/skills/dgs/scripts/dgs-helper.mjs inspect`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)

---

## 日本語

本テンプレートは、Google Chat / LINE Messaging API / Slack / Discord などの Webhook Bot 向けに設計された TypeScript 製 Google Apps Script Web アプリ基盤です（[Gasbombe](https://ciderlabs.link/docs/gasbombe) により生成）。

### 同梱コンポーネント

- **`doGet` / `doPost` ルーター＆ミドルウェア** (`src/lib/router.ts`): `?action=...` または `pathInfo` によるルート分岐、Hono / Express ライクな合成可能ミドルウェア（`createSharedTokenMiddleware()`）、エラー通知フック連携つきの共通例外捕捉を提供します。
- **マルチプラットフォーム受信＆ハンドシェイク** (`src/handlers/webhook.ts`): Google Chat（`MESSAGE` / Workspace Add-on）、LINE Messaging API（空 `events` 検証・複数イベント処理・`webhookEventId` 重複排除）、Slack（`url_verification`、`event_callback` 重複排除＋`bot_id` ループ防止、`application/x-www-form-urlencoded` 形式の Slash Commands / Interactivity）、Discord Interactions（`type: 1` PING → PONG、`type: 2` コマンド重複排除）を標準サポートします。
- **Bot 能動投稿メッセンジャー** (`src/lib/messenger.ts`, `src/app.ts` の `postBotMessage`): Google Chat（Webhook / Cards v2 / スレッド返信）、LINE（`reply` / `push` / `broadcast`）、Slack（Incoming Webhook / `response_url` / `chat.postMessage`）、Discord（Webhook / Bot REST API）向けの投稿・返信ヘルパーを備えています。
- **型安全な `PropertiesService`** (`src/config/properties.ts`): 必須チェック・既定値・値パーサを備えたスキーマ駆動の `ScriptProperties` ストアです。
- **`LockService` ヘルパー** (`src/lib/lock.ts`): `finally` 内で確実に `releaseLock()` を呼ぶ `withScriptLock` / `withLock` ラッパーです。
- **`CacheService` ヘルパー** (`src/lib/cache.ts`): プレフィックス付与・TTL 自動クランプ（`1..21600` 秒）・JSON ヘルパー・Webhook 再送重複排除用の `markProcessedOnce` を備えたキャッシュラッパーです。
- **エラー通知フック** (`src/lib/notifier.ts`): ルート内の未捕捉エラー発生時に Slack / Google Chat（`text`）または Discord（`content`）へ任意でアラート送信します。
- **JSON / フォーム / 外部 POST ヘルパー** (`src/lib/http.ts`): `jsonResponse`, `okJson`, `errorJson`, `parseJsonBody`, `parseFormPayload`, `postJson` を提供します。
- **インメモリ GAS テストヘルパー** (`tests/helpers/fakeSheet.ts`, `tests/helpers/fakeGmail.ts`): Spreadsheet や Gmail と連携するハンドラのテスト時に `mockChain` と組み合わせて使える軽量フェイク（`createFakeSheet` / `createFakeSpreadsheet`、`createFakeGmailMessage` / `createFakeGmailThread`）を同梱しています。
- **CiderJS ツールチェーン**:
  - [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock)（Vitest での GAS API モック）
  - [rolldown](https://github.com/rolldown/rolldown)（TypeScript サーバーコードのバンドル）

### スクリプトプロパティ

必要に応じて **プロジェクトの設定 > スクリプト プロパティ** に以下のキーを設定してください。

| キー                        | 必須   | 既定値   | 説明                                                                                                                                                |
| :-------------------------- | :----- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEBHOOK_SECRET`            | いいえ | `""`     | 設定時に `?token=...` または `payload.token` と照合する共有トークン（**空のままにするのはローカル／開発時のみとし、本番では必ず設定してください**） |
| `OUTGOING_WEBHOOK_URL`      | いいえ | `""`     | `postBotMessage` や各プラットフォームの Webhook ヘルパーが使用する送信先 URL                                                                        |
| `OUTGOING_WEBHOOK_FORMAT`   | いいえ | `"text"` | `postOutgoingWebhook` の既定ペイロード形式: `"text"`（Slack / Google Chat）または `"content"`（Discord）                                            |
| `LINE_CHANNEL_ACCESS_TOKEN` | いいえ | `""`     | LINE Reply / Push / Broadcast API 用のチャネルアクセストークン                                                                                      |
| `SLACK_BOT_TOKEN`           | いいえ | `""`     | Slack `chat.postMessage` 用の Bot User OAuth Token（`xoxb-...`）                                                                                    |
| `DISCORD_BOT_TOKEN`         | いいえ | `""`     | Discord Bot REST API によるチャンネル投稿用の Bot Token                                                                                             |
| `ERROR_WEBHOOK_URL`         | いいえ | `""`     | ルート内の未捕捉エラーを通知する任意の Incoming Webhook URL                                                                                         |
| `ERROR_WEBHOOK_FORMAT`      | いいえ | `"text"` | エラー通知 Webhook のペイロード形式: `"text"`（Slack / Google Chat）または `"content"`（Discord）                                                   |
| `LOCK_TIMEOUT_MS`           | いいえ | `10000`  | ScriptLock 取得のタイムアウト時間（ミリ秒）                                                                                                         |

> **ヒント（`curl` による検証と 302 リダイレクト）**: GAS Web アプリは応答時に `script.googleusercontent.com` へ `302 Found` を返します。`curl` で `doPost` を検証する際は `curl -L -H "Content-Type: application/json" -d '{"type":"ping"}' "<WEB_APP_URL>"` のように実行し、**`-X POST` は付けないでください**（リダイレクト先にも `POST` が送られて HTTP 405 で失敗します）。

### `@ciderjs/clasp-auth` を使った CI/CD ワークフローでの Clasp 認証

1. `pnpm install` で依存関係をインストールし、生成された `pnpm-lock.yaml` をコミットします。
2. `pnpm exec clasp login` と `gh auth login` を実行します。`.clasp-dev.json` / `.clasp-prod.json` が対象の Apps Script プロジェクトを指しており、`rootDir` が `dist` になっていることを確認してください。
3. プロジェクトディレクトリで `pnpm run auth:dev repoOwner/repoName` および `pnpm run auth:prod repoOwner/repoName` を実行し、`CLASPRC_JSON`・`CLASP_JSON_DEV`・`CLASP_JSON_PROD` を GitHub Actions Secrets へアップロードします。
4. 初回の Web アプリ公開時は `pnpm run build`、`pnpm run push:dev`（本番は `push:prod`）、`pnpm run deploy:dev`（本番は `deploy:prod`）を順に実行し、発行された Deployment ID を `.env.dev` / `.env.prod` の `GAS_DEPLOYMENT_ID` として保存してください。以降は `pnpm run update:dev` / `pnpm run update:prod` を使うことで同じ Webhook URL を維持したまま更新できます。

### GAS 外部ライブラリ管理（`dgs` Agent Skill）

このテンプレートは **`dgs`** スキル（`.agents/skills/dgs/`）をオプトイン導入できます（プロジェクト生成時に `--with-dgs` を指定するか、後から `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y` を実行）。`src/appsscript.json` への GAS 外部ライブラリ追加と、TypeScript グローバル型定義（`src/types/dgs/*.d.ts` および `globals.d.ts`）の配置・同期を自動化できます。

- **同梱型定義**: `OAuth2`、`FirestoreApp`、`Cheerio`、`ImgApp`、`BetterLog`、`Parser`、`SlackApp`、`ChatWorkClient`、`SpreadSheetsSQL`、`Day.js` などの `.d.ts` を同梱。未掲載・プライベート GAS ライブラリの型生成手順にも対応しています。
- **バンドラー優先ガードレール**: 汎用 JS ライブラリ（`dayjs` など）は Rolldown でのバンドル（`pnpm add`）を優先案内し、GAS ネイティブ／プライベートライブラリに GAS ライブラリ機能を使います。
- **前提**: バージョン一覧取得には `@google/clasp` でのログイン（`pnpm exec clasp login`）が必要です。AI エージェントに「`dgs` で OAuth2 ライブラリを追加して」と依頼するか、`node .agents/skills/dgs/scripts/dgs-helper.mjs inspect` を実行してください。

### ドキュメント

- [Gasbombe 公式リファレンス](https://ciderlabs.link/docs/gasbombe)
