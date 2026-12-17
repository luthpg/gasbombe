---
name: gas-add-automation-job
description: Automation テンプレートに新しい定期バッチまたはイベント駆動ジョブ・トリガー登録・単体テストを追加する手順
---

# 自動化ジョブ追加スキル (gas-add-automation-job)

本スキルは、`automation` テンプレートに新しい定期バッチ（集計＋通知、Gmail 整理等）やイベント駆動ジョブ（フォーム回答、シート編集等）を追加する手順書です。

---

## ワークフロー

### Step 1: 必要な設定キー・カーソルをスキーマへ追加 (`src/config/properties.ts`)

対象シート ID、検索クエリ、再開カーソル等を `APP_PROPERTIES_SCHEMA` に定義します。

```typescript
export const APP_PROPERTIES_SCHEMA = {
  ERROR_WEBHOOK_URL: {
    required: false,
    defaultValue: "",
  },
  ERROR_WEBHOOK_FORMAT: {
    required: false,
    defaultValue: "text" as WebhookPayloadFormat,
    parse: parseWebhookFormat,
  },
  TRIGGER_RESET_FLAG: {
    required: false,
    defaultValue: false,
    parse: parseBoolean,
  },
  DAILY_BATCH_CURSOR: {
    required: false,
    defaultValue: 0,
    parse: parseNonNegativeInteger,
  },
  GMAIL_QUERY: {
    required: false,
    defaultValue: "label:inbox older_than:30d",
  },
} as const satisfies PropertiesSchema;
```

### Step 2: ジョブを実装 (`src/jobs/<jobName>.ts`)

- 複数アイテムを順次処理するジョブは `runBatch()` を使用し、タイムアウト中断時はカーソルを保存します。
- 単発処理やイベントトリガーは `runSafeJob()` で包み、エラー通知フックへ確実に連携させます。

```typescript
import { appProperties } from "@/config/properties";
import { type BatchRunResult, runBatch, runSafeJob } from "@/lib/batch";

export function executeGmailCleanupJob(): BatchRunResult {
  const query = appProperties.get("GMAIL_QUERY");
  // 検索段階の例外もエラー通知フックへ届ける（runBatch と二重通知にならないよう検索のみを包む）
  const threads = runSafeJob("gmailCleanup", () =>
    GmailApp.search(query, 0, 50),
  );

  return runBatch({
    jobName: "gmailCleanup",
    items: threads,
    continueOnItemError: true,
    processItem: (thread) => {
      thread.moveToArchive();
    },
  });
}
```

### Step 3: エントリーポイント公開とトリガー登録 (`src/app.ts`)

1. 名前付きエクスポート関数を `src/app.ts` に追加し、時間駆動トリガーなら冒頭で `shouldSelfCleanTrigger()` を呼び出します。
2. `setupTriggers()` 内に `registerTrigger()` を追加します（重複防止が自動適用されます）。

```typescript
export function setupTriggers(): TriggerRegistrationResult[] {
  return [
    registerTrigger({
      type: "everyDays",
      handlerName: "runDailyBatch",
      atHour: 9,
      nearMinute: 0,
    }),
    registerTrigger({
      type: "everyHours",
      handlerName: "runGmailCleanup",
      hours: 6,
    }),
  ];
}

export function runGmailCleanup() {
  if (shouldSelfCleanTrigger("runGmailCleanup")) {
    return null;
  }
  return executeGmailCleanupJob();
}
```

### Step 4: 単体テストを追加 (`tests/`)

`@ciderjs/vitest-plugin-gas-mock` の `mockChain` を用いて対象サービス（`GmailApp`, `SpreadsheetApp`, `ScriptApp`, `PropertiesService`, `LockService`）をモックし、正常系・タイムアウト中断・エラー通知発火を検証します。
Gmail や Spreadsheet を扱う場合は、同梱の `~/tests/helpers/fakeGmail`（`createFakeGmailMessage`, `createFakeGmailThread`）や `~/tests/helpers/fakeSheet`（`createFakeSheet`, `createFakeSpreadsheet`）を利用してください。

```typescript
import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { createFakeGmailThread } from "~/tests/helpers/fakeGmail";

const handle = createFakeGmailThread([
  { id: "msg-1", subject: "Old mail", body: "body" },
]);
mockChain<"GmailApp.search", typeof GmailApp.search>("GmailApp.search", () => [
  handle.thread,
]);
// 実行後は handle.moveToArchive / handle.isInInbox() / handle.labels で状態を検証可能
```

### Step 5: 検証とビルド

```bash
pnpm run check && pnpm test && pnpm run build
```

ビルド後に `dist/app.js` へ新しいエントリーポイント関数がグローバル関数として展開されていることを確認してください。
