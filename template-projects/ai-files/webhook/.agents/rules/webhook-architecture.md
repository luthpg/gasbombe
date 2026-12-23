# Webhook Bot アーキテクチャ規約 (webhook-architecture)

本ドキュメントは、Google Chat / LINE Messaging API / Slack / Discord 等向けの GAS Webhook Bot テンプレートにおける設計・セキュリティ・実装規約です。

---

## 🚨 Critical Constraints (エージェント遵守事項)

```text
- NEVER read HTTP request headers from `e` in `doPost(e)` or `doGet(e)` — GAS Web Apps do NOT expose request headers (`e.headers` does not exist).
- NEVER assume custom HTTP status codes (400/401/500) can be returned from ContentService — GAS always responds with HTTP 200 (after 302 redirect).
- ALWAYS return responses via `jsonResponse()`, `okJson()`, or `errorJson()` in `src/lib/http.ts` so `ContentService.MimeType.JSON` is guaranteed.
- ALWAYS route `doGet` / `doPost` through `routeGet()` / `routePost()` in `src/lib/router.ts` (with `middlewares: [createSharedTokenMiddleware()]` on `doPost`) to prevent uncaught exceptions from leaking GAS HTML error pages and to enforce shared-token verification across all routes.
- ALWAYS register new secrets/config keys in `APP_PROPERTIES_SCHEMA` (`src/config/properties.ts`) and read them via `appProperties.get(...)`.
- ALWAYS wrap stateful writes (Spreadsheet updates, deduplication, counters) in `withScriptLock()` / `withLock()` (`src/lib/lock.ts`).
- ALWAYS use `console.log()` / `console.warn()` / `console.error()` instead of `Logger.log()` so logs integrate cleanly with Cloud Logging (Stackdriver).
- ALWAYS send proactive bot posts and replies through `src/lib/messenger.ts` (or `postJson()` in `src/lib/http.ts`) with `muteHttpExceptions: true`; for Slack Web API (`chat.postMessage`), ALWAYS check `json.ok === true` in addition to HTTP 200.
- ALWAYS ignore Slack bot self-messages (`event.bot_id != null` or `event.subtype === "bot_message"`) to prevent infinite reply loops.
- NEVER perform long-running work (>3 seconds) synchronously before replying to Slack / LINE / Google Chat webhooks; acknowledge fast or offload via one-shot time-based trigger.
- NEVER expose raw `PropertiesService` keys or values in external error responses (return generic `CONFIGURATION_ERROR` messages and log details via `console.error`).
```

---

## 1. ディレクトリ構成と責務

| パス                       | 責務                                                                                                                    |
| :------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`               | GAS 公開エントリーポイント（`doGet`, `doPost`, 能動投稿用 `postBotMessage` を名前付きエクスポート）                     |
| `src/config/properties.ts` | 型安全な `PropertiesService` スキーマ定義とストア（`APP_PROPERTIES_SCHEMA`, `appProperties`）                           |
| `src/lib/http.ts`          | JSON 返却・安全ボディ/フォームパース（`parseJsonBody`, `parseFormPayload`）・共通 POST ヘルパー（`postJson`）           |
| `src/lib/messenger.ts`     | Bot からの能動投稿・返信クライアント（Google Chat / LINE / Slack / Discord）および同期応答ビルダー                      |
| `src/lib/lock.ts`          | `LockService` ラッパー（`withScriptLock`, `withLock`：`try/finally` で確実に解放）                                      |
| `src/lib/cache.ts`         | `CacheService` ラッパー（`createCacheStore`, `scriptCache`：TTL クランプ・JSON 保存・`markProcessedOnce` 重複排除）     |
| `src/lib/notifier.ts`      | 未捕捉例外時のチャット Webhook 通知フック（`createDefaultErrorNotifier`, `createWebhookErrorNotifier`）                 |
| `src/lib/router.ts`        | `doGet` / `doPost` の `?action=` / `pathInfo` 分岐、ミドルウェア合成（`createSharedTokenMiddleware`）、エラー捕捉・通知 |
| `src/handlers/`            | ルートごとのビジネスロジック（`health.ts`, `webhook.ts` および追加ハンドラ）                                            |
| `tests/helpers/`           | Spreadsheet / Gmail のインメモリテストフェイク（`fakeSheet.ts`, `fakeGmail.ts`）                                        |

---

## 2. GAS Web App 特有の制約と対策

### (1) HTTP リクエストヘッダーが取得できない制約

GAS の `doPost(e)` には HTTP ヘッダーが含まれません。`e.headers` や `e.postData.headers` のような存在しないプロパティを参照しないでください。

- **共有トークン認証が可能な場合**: Web App URL に `?token=<WEBHOOK_SECRET>` を付与する、またはペイロード内の検証トークン（Google Chat / Slack 旧形式等）を `verifySharedToken()` で照合します。なお、`WEBHOOK_SECRET` が空文字のデフォルト状態は **fail-open（認証スキップ）** のため、本番デプロイ時は必ずランダムなシークレットを設定してください。
- **署名ヘッダー検証が必須な場合**（LINE `X-Line-Signature`、Slack `X-Slack-Signature`、Discord `X-Signature-Ed25519` 等）: GAS 単体では署名ヘッダーを検証できないため、前段に Cloudflare Workers / Cloud Run 等の検証プロキシを配置し、検証済みリクエストを共有トークン付きで GAS へ転送する構成を採用してください。

### (2) 302 リダイレクト・CORS・フォーム送信の落とし穴

- **`curl` で `doPost` を検証するとき**: GAS Web App は応答時に `302 Found` で `script.googleusercontent.com` へリダイレクトします。`curl -X POST -L ...` と書くとリダイレクト先にも `POST` を送って HTTP 405 になるため、必ず `-X POST` を省いて `curl -L -H "Content-Type: application/json" -d '{"type":"ping"}' "<URL>"` を使用してください。
- **ブラウザ `fetch` からの呼び出し**: `Content-Type: application/json` は CORS プリフライト（`OPTIONS`）を発生させ、GAS が `OPTIONS` を処理できないため失敗します。ブラウザから直接 POST する場合は `Content-Type: text/plain` で JSON 文字列を送信し、GAS 側で `parseJsonBody(e)` によりパースしてください。
- **フォーム形式 (`application/x-www-form-urlencoded`) の受信**: Slack Slash Commands などのフォーム送信では `e.postData.contents` ではなく `e.parameter` にキー・値が展開されます（Slack Interactivity のように `e.parameter.payload` へ JSON 文字列が入るケースもあります）。

### (3) HTTP ステータスコード制約と JSON 返却

`ContentService.TextOutput` は HTTP ステータスコードを変更できません。エラー時も例外を外へ漏らさず、`errorJson(code, message)` で構造化 JSON を返してください。

```typescript
// Good: 常に JSON MIME Type で返却
import { errorJson, jsonResponse, okJson } from "@/lib/http";

// プラットフォーム固有の応答形式が必要な場合（例: Google Chat / Slack challenge）
return jsonResponse({ text: "受付しました" });

// 汎用的な成功・失敗レスポンス
return okJson({ eventId: "evt_123" });
return errorJson("INVALID_PAYLOAD", "event field is required");
```

### (4) 応答タイムアウト・ロック競合への運用レベル別ガイド

Slack（3秒以内）や LINE / Google Chat などの Webhook は応答遅延時にリトライを発生させます。また GAS の `doPost` は HTTP ステータスコードを非 2xx へ変更できないため、**利用者の運用規模やスキルレベルに応じて** 以下の段階から適切な方式を選択してください。

- **ライト運用（個人利用・小規模チーム向け）**:
  - 現行テンプレートのまま、`withScriptLock()` 内の処理を短く保ち、`LOCK_TIMEOUT_MS` を調整して運用します。
  - ロック競合時は `LOCK_TIMEOUT` JSON を返しつつ `console.error`（Cloud Logging）へ記録され、**`ERROR_WEBHOOK_URL` を事前設定して疎通確認している場合**はチャットへ異常検知アラートが送信されます（`ERROR_WEBHOOK_URL` は既定では空文字です）。
  - なお、秘匿情報漏洩防止のためエラー通知にはイベント本体やイベント ID は含まれません。ライト運用では「異常発生の検知」として送信元チャネルや実行ログを確認する前提とし、個別イベント単位での確実な復旧が必要になった段階で中規模運用へ移行してください。
- **中規模運用（GAS 単体で応答速度・取りこぼし耐性を高めたい場合）**:
  - `doPost` では重い処理や外部 API 呼び出しを行わず、受信ペイロードをスプレッドシート等へ軽量追記して即座に 200 JSON を返し、実処理は時間駆動トリガーで非同期実行する構成へ分離します。
- **高トラフィック・欠損不可（本格本番運用向け）**:
  - GAS Web App 単体の制約（HTTP 非 2xx 応答不可・リクエストヘッダー非公開・同時実行上限）を超える要件では、前段にプロキシ／メッセージキュー（Cloudflare Workers / Cloud Run / Cloud Tasks 等）を配置して署名検証・リトライ制御を担う構成へステップアップします。

---

## 3. プラットフォーム別の実装ポイント（受信・応答・能動投稿）

| プラットフォーム       | 受信形式 (`doPost`)                                                                    | 応答の要点                                                                      | 能動投稿 / 返信 (`src/lib/messenger.ts`)                                                           | 備考                                                                                                                                      |
| :--------------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| **Google Chat**        | JSON (`type`, `message`, `space` または Workspace Add-on `chat`)                       | `createGoogleChatReply({ text })` / `cardsV2` を同期返却                        | `postToGoogleChat()`（スレッド返信・Cards v2 対応）                                                | `appsscript.json` の `webapp` 設定および Chat API のエンドポイント設定を確認                                                              |
| **LINE Messaging API** | JSON (`events[]`, `webhookEventId`, `replyToken`)                                      | 即座に `okJson()` を返し、返信は Reply API を呼ぶ                               | `replyToLine()` / `pushToLine()` / `broadcastToLine()`（1〜5 件制限対応）                          | `events: []` の空検証リクエストを安全にスキップし、配列全体をループしつつ `webhookEventId` で重複排除。`LINE_CHANNEL_ACCESS_TOKEN` を設定 |
| **Slack**              | JSON (`url_verification`, `event_callback`) / Form (`Slash Commands`, `Interactivity`) | `url_verification` は `{ challenge }` 即返却、フォームは `parseFormPayload()`   | `postToSlackWebhook()`（Incoming / `response_url`） / `postToSlackChannel()`（`chat.postMessage`） | `event_id` 重複排除 + `bot_id` 無限ループ防止。Web API は HTTP 200 でも `ok: false` を検証。`SLACK_BOT_TOKEN` を設定                      |
| **Discord**            | JSON（前段プロキシ経由 Interactions `type: 1` PING / `type: 2` Command）               | `type: 1` は `{ type: 1 }` 即返却、コマンドは `createDiscordInteractionReply()` | `postToDiscordWebhook()`（HTTP 204・`threadId` 対応） / `postToDiscordChannel()`（Bot REST API）   | Interactions Endpoint 直接受信は Ed25519 ヘッダー署名検証必須のため前段プロキシ + 共有トークン構成を利用。`DISCORD_BOT_TOKEN` を設定      |

---

## 4. `PropertiesService` スキーマの拡張ルール

新しいシークレットや設定値を追加する場合は、直接 `PropertiesService.getScriptProperties().getProperty(...)` を散在させず、必ず `src/config/properties.ts` の `APP_PROPERTIES_SCHEMA` に定義を追加してください。

```typescript
export const APP_PROPERTIES_SCHEMA = {
  WEBHOOK_SECRET: {
    required: false,
    defaultValue: "",
  },
  LINE_CHANNEL_ACCESS_TOKEN: {
    required: true,
  },
  LOCK_TIMEOUT_MS: {
    required: false,
    defaultValue: 10_000,
    parse: parsePositiveInteger,
  },
} as const satisfies PropertiesSchema;
```

---

## 5. テスト時のモック指針 (`ContentService` / 同梱フェイクヘルパー)

`@ciderjs/vitest-plugin-gas-mock` の `mockChain` は `PropertiesService` や `LockService` を自動補完します。`ContentService` のようにデフォルトの `GasRegistry` に含まれないサービスをモックする場合は、第 2 型引数へ `typeof ContentService.createTextOutput` を明示すると `any` を使わずに型安全にモックできます。

```typescript
mockChain<
  "ContentService.createTextOutput",
  typeof ContentService.createTextOutput
>("ContentService.createTextOutput", (content?: string) => {
  const body = content ?? "";
  const output = {
    setMimeType: vi.fn().mockImplementation(() => output),
    getContent: () => body,
  };
  return output;
});
```

Webhook 受信データを Spreadsheet へ記録する、あるいは Gmail を操作するハンドラをテストする場合は、同梱の `~/tests/helpers/fakeSheet`（`createFakeSheet`, `createFakeSpreadsheet`）および `~/tests/helpers/fakeGmail`（`createFakeGmailMessage`, `createFakeGmailThread`）を `mockChain` と組み合わせて使用してください。

---

## 6. デプロイ URL 維持の注意

Webhook URL をチャットサービス側へ登録した後、再デプロイ時に `pnpm run deploy`（`clasp create-deployment`）を実行すると **新しい URL が発行されてしまいます**。
既存 Webhook URL を維持してコードを更新する場合は、必ず `GAS_DEPLOYMENT_ID` を設定したうえで `pnpm run update` を使用してください。
