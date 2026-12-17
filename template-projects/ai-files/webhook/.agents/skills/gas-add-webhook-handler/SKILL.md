---
name: gas-add-webhook-handler
description: Webhook テンプレートに新しいルートハンドラ・プロパティ定義・排他制御・単体テストを追加する手順
---

# Webhook ハンドラ追加スキル (gas-add-webhook-handler)

本スキルは、`webhook` テンプレートに新しいチャットプラットフォーム向けハンドラや GET/POST ルートを型安全に追加する手順書です。

---

## ワークフロー

### Step 1: 必要な設定キーをスキーマへ追加 (`src/config/properties.ts`)

新しい API トークンや送信先 URL が必要な場合、`APP_PROPERTIES_SCHEMA` にキーを追加します。

```typescript
export const APP_PROPERTIES_SCHEMA = {
  WEBHOOK_SECRET: {
    required: false,
    defaultValue: "",
  },
  OUTGOING_WEBHOOK_URL: {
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

### Step 2: ハンドラ・能動投稿処理を実装 (`src/handlers/<name>.ts`)

- JSON ボディは `parseJsonBody()` + `isRecord()`、Slack Slash Command / Interactivity のフォーム送信は `parseFormPayload()` で安全に検証します。
- 状態変更やリトライ重複排除は `withScriptLock()` と `scriptCache.markProcessedOnce()` を組み合わせて実装します。
- 同期応答は `jsonResponse()` / `okJson()` / `errorJson()` / `createGoogleChatReply()` / `createDiscordInteractionReply()` を使用します。
- Bot 側からの能動投稿・非同期返信には `src/lib/messenger.ts`（`postOutgoingWebhook`, `postToGoogleChat`, `replyToLine`, `pushToLine`, `broadcastToLine`, `postToSlackWebhook`, `postToSlackChannel`, `postToDiscordWebhook`, `postToDiscordChannel`）を使用します。

```typescript
import { appProperties } from "@/config/properties";
import { errorJson, isRecord, parseJsonBody } from "@/lib/http";
import { withScriptLock } from "@/lib/lock";
import { createGoogleChatReply } from "@/lib/messenger";

export function handleGoogleChat(
  e: GoogleAppsScript.Events.DoPost,
): GoogleAppsScript.Content.TextOutput {
  const parsed = parseJsonBody<unknown>(e);
  if (!parsed.ok || !isRecord(parsed.data)) {
    return errorJson("INVALID_PAYLOAD", "Expected a JSON object.");
  }

  // TypeScript の制御フロー解析はクロージャ内でプロパティの型絞り込みを引き継がないため、ローカル変数へ束縛する
  const data = parsed.data;
  const lockTimeoutMs = appProperties.get("LOCK_TIMEOUT_MS");
  const replyText = withScriptLock(() => {
    const message = isRecord(data.message) ? data.message : null;
    const text = typeof message?.text === "string" ? message.text : "";
    return `Received: ${text}`;
  }, lockTimeoutMs);

  return createGoogleChatReply({ text: replyText });
}
```

### Step 3: ルーターへ登録 (`src/app.ts`)

`src/app.ts` の `routePost`（または `routeGet`）マップへハンドラを登録します。`doPost` では `middlewares: [createSharedTokenMiddleware()]` が設定されているため、追加したルートにも `WEBHOOK_SECRET` による共有トークン検証が自動適用されます（ログ計測などのカスタムミドルウェアも同じ配列へ追加できます）。

```typescript
export function doPost(
  e: GoogleAppsScript.Events.DoPost,
): GoogleAppsScript.Content.TextOutput {
  return routePost(
    e,
    {
      webhook: handleWebhookEvent,
      chat: handleGoogleChat,
    },
    handleWebhookEvent,
    {
      middlewares: [createSharedTokenMiddleware()],
    },
  );
}
```

### Step 4: 単体テストを追加 (`tests/`)

`@ciderjs/vitest-plugin-gas-mock` の `mockChain` を用いて `PropertiesService`, `LockService`, `ContentService` をモックし、正常系・不正 JSON・トークン不一致・ロックタイムアウトをテストします。
Spreadsheet への記録や Gmail 連携を含むハンドラの場合は、同梱の `~/tests/helpers/fakeSheet`（`createFakeSheet`, `createFakeSpreadsheet`）および `~/tests/helpers/fakeGmail`（`createFakeGmailMessage`, `createFakeGmailThread`）を活用してください。

### Step 5: 検証とビルド

```bash
pnpm run check && pnpm test && pnpm run build
```

`dist/app.js` に `doGet`、`doPost`、`postBotMessage` などのエントリーポイントがトップレベル関数として出力されていることを確認してください。
