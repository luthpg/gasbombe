# 自動化・定期バッチ アーキテクチャ規約 (automation-architecture)

本ドキュメントは、定期集計＋通知、Gmail 整理、フォーム回答トリガー等向けの GAS 自動化テンプレートにおける設計・運用・実装規約です。

---

## 🚨 Critical Constraints (エージェント遵守事項)

```text
- NEVER call `ScriptApp.newTrigger(...)` directly in application code — ALWAYS register triggers via `registerTrigger()` in `src/lib/trigger.ts` to prevent duplicate triggers and respect the GAS per-user limit (20 active triggers / user / script).
- ALWAYS guard all installable trigger entrypoints (both scheduled triggers and event triggers like `onFormSubmit`) with `shouldSelfCleanTrigger("<handlerName>")` at the very start to avoid zombie triggers in team environments.
- ALWAYS wrap cursor read, `runBatch()` execution, and cursor/trigger updates inside the SAME `withScriptLock()` block (`src/lib/batch.ts`) to prevent overlapping runs from reprocessing or rewinding cursors.
- ALWAYS wrap multi-item batch jobs in `runBatch()` (`src/lib/batch.ts`) with a timeout margin (`<= 240_000ms`), persist resume cursors in `PropertiesService`, and schedule a one-shot continuation trigger (`type: "after"`) when interrupted.
- ALWAYS wrap event-driven jobs (e.g. `onFormSubmit`) in `runSafeJob()` (`src/lib/batch.ts`) so uncaught errors trigger the error notification hook before rethrowing.
- ALWAYS use `console.log()` / `console.warn()` / `console.error()` instead of `Logger.log()` so logs integrate cleanly with Cloud Logging (Stackdriver).
- NEVER call GAS services (`PropertiesService`, `SpreadsheetApp`, `CalendarApp`, etc.) at module top-level — call them inside functions so initialization does not fail or slow down unrelated triggers.
- NEVER write unbounded retry loops around `UrlFetchApp.fetch()` — always enforce an explicit max retry count and backoff.
- NEVER swallow errors silently in background jobs, and NEVER let an error notifier failure hide the original job exception.
- NEVER use simple triggers (`onEdit`, `onOpen`) when calling authorized services like `UrlFetchApp` or `GmailApp` — ALWAYS use installable triggers (`spreadsheetOnEdit`, `spreadsheetOnFormSubmit`, etc.).
- ALWAYS declare new configuration keys or batch cursors in `APP_PROPERTIES_SCHEMA` (`src/config/properties.ts`).
```

---

## 1. ディレクトリ構成と責務

| パス                       | 責務                                                                                                                                                                                            |
| :------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`               | GAS 公開エントリーポイント（`setupTriggers`, `deleteTriggers`, `requestTriggerReset`, `clearTriggerResetFlag`, `runDailyBatch`, `continueDailyBatch`, `onFormSubmit` 等を名前付きエクスポート） |
| `src/config/properties.ts` | 型安全な `PropertiesService` スキーマ定義とストア（通知先 URL、リセットフラグ、バッチカーソル等）                                                                                               |
| `src/lib/trigger.ts`       | 重複防止つきトリガー登録・削除（定期・イベント・ワンショット `after`/`at`、`cleanupOneShotTrigger`）およびセルフクリーニング判定                                                                |
| `src/lib/batch.ts`         | 実行時間ガード・ScriptLock 排他・エラー通知フック連携を備えたバッチランナー（`runBatch`, `runSafeJob`）                                                                                         |
| `src/lib/notifier.ts`      | エラー通知フック（`ErrorNotifier`, `createWebhookNotifier`, `createDefaultErrorNotifier`）                                                                                                      |
| `src/jobs/`                | 業務ジョブ実装（`dailySummary.ts`, `formSubmit.ts` および追加ジョブ）                                                                                                                           |
| `tests/helpers/`           | Spreadsheet / Gmail のインメモリテストフェイク（`fakeSheet.ts`, `fakeGmail.ts`）                                                                                                                |

---

## 2. トリガー管理規約

### (1) 重複防止と再設定

GAS のトリガー登録関数を再実行すると、同一ハンドラに対するトリガーが重複作成され、通知や更新が二重実行される事故が起きます。必ず `registerTrigger()` を使用してください。

```typescript
import { registerTrigger } from "@/lib/trigger";

// 既存トリガーがあればスキップ（冪等なセットアップ）
registerTrigger({
  type: "everyDays",
  handlerName: "runDailyBatch",
  atHour: 9,
  nearMinute: 0,
});

// スケジュール変更時は replace: true で既存トリガーを置換
registerTrigger(
  {
    type: "everyMinutes",
    handlerName: "syncGmailThreads",
    minutes: 15, // GAS 仕様上 1 | 5 | 10 | 15 | 30 のみ許可
  },
  { replace: true },
);
```

### (2) セルフクリーニング設計と引き継ぎ手順

時間駆動トリガーだけでなく、`onFormSubmit` のようなインストーラブルトリガーも含め、すべてのトリガーエントリーポイント関数の冒頭で `shouldSelfCleanTrigger()` を呼び出してください。
`requestTriggerReset()` で `TRIGGER_RESET_FLAG=true` を立てるだけで、作成者以外のメンバーでも次回実行時に安全にトリガーを停止できます。

```typescript
export function runDailyBatch() {
  if (shouldSelfCleanTrigger("runDailyBatch")) {
    return null;
  }
  return executeDailySummaryJob();
}
```

**引き継ぎ時の正しい順序（重要）**:

1. `requestTriggerReset()` を実行して `TRIGGER_RESET_FLAG=true` をセットする。
2. 旧担当者のトリガーが次回発火で自己削除されたことを実行ログで確認する。
3. `clearTriggerResetFlag()` で共有フラグを明示解除する（`ScriptApp.getProjectTriggers()` は実行者所有分しか返さないため、複数トリガー／複数所有者環境での取りこぼしを防ぐ目的で既定では自動解除されません。単一トリガー・単一所有者運用で即解除したい場合のみ `shouldSelfCleanTrigger(name, { autoClearFlag: true })` を指定してください）。
4. 新担当者が `setupTriggers()` を実行する（`TRIGGER_RESET_FLAG=true` のまま `setupTriggers()` を実行すると新トリガーも自爆するため注意）。新担当者が別のデータ集合を処理する場合（前任者の個人 Gmail 等を対象とするジョブを含む）は、開始前に `DAILY_BATCH_CURSOR` を削除してください。同じデータ集合の中断処理を再開する場合は、カーソルを保持してください。

> **補足（前任者アカウントが既に完全削除済みの場合）**: 削除済みアカウントのトリガーは無効化されており起動自体しないため、セルフクリーニングは発火しません。管理画面上に無効設定が残るだけで二重稼働は起きないため、新担当者が `setupTriggers()` を実行して移行できます（すでに手順 1 の `requestTriggerReset()` を実行していた場合は、必ず先に `clearTriggerResetFlag()` でフラグを解除してから `setupTriggers()` を実行してください）。

### (3) ワンショットトリガー (`after` / `at`) と 20 個上限の配慮

- GAS の同時アクティブトリガー上限は **20 個 / ユーザー / スクリプト**（`MAX_TRIGGERS_PER_USER_PER_SCRIPT`）です。
- `registerTrigger()` は既存削除前に仕様を検証したうえで、`replace: true` 時は先に削除して枠を空け、上限到達時は `TriggerLimitError` を送出します（18 件以上で警告ログを出力）。
- 「1 分後にバッチを再開する」「毎朝の親トリガーから当日指定時刻の子トリガーを予約する」用途には `type: "after"` / `type: "at"` を使用し、子ハンドラの冒頭で必ず `cleanupOneShotTrigger("<handlerName>")` を呼んで残骸トリガーによる上限圧迫を防いでください。

---

## 3. バッチ処理と 6 分制限対策

GAS の 1 回の実行上限は **6 分** です。大量の行データや Gmail スレッドを処理する場合は、以下のパターンを徹底してください。

1. `withScriptLock()` で **カーソル読み取り → `runBatch({ ..., lockTimeoutMs: 0 })` → カーソル保存／削除・継続トリガー予約／削除** を同一ロック内で実行する。
2. 開始時は保存済み `startCursor` を読み、元の配列全体ではなく **`items.slice(startCursor)`** を `runBatch()` へ渡す（`result.nextIndex` は渡した配列内の相対インデックスのため）。
3. `runBatch()` のデフォルト上限 `240_000ms`（4 分）を活用し、中断時（`result.interruptedByTimeout === true`）は `appProperties.set("DAILY_BATCH_CURSOR", startCursor + result.nextIndex)` と `registerTrigger({ type: "after", handlerName: "continueDailyBatch", durationMs: 60_000 }, { replace: true })` で継続予約する（日次データ件数が変動する実案件では数値インデックスの代わりに処理済みフラグや最終処理 ID の利用を推奨）。
4. 完走時は `appProperties.remove("DAILY_BATCH_CURSOR")` と `deleteTriggersByHandler("continueDailyBatch")` でカーソル・継続トリガーをクリアする。
5. スプレッドシートの読み書きはループ内でセル単位アクセスせず、`getValues()` / `setValues()` で一括入出力する。
6. Gmail 整理（`GmailApp.search(query, start, max)`）では 1 回あたりの取得件数を上限付き（例: 50〜100 スレッド）にし、ラベル付与やアーカイブをチャンク処理する。

---

## 4. エラー通知フックの運用と拡張

バックグラウンド実行の失敗を見逃さないため、すべてのジョブは `runBatch()` または `runSafeJob()` を経由してください。

- **デフォルト動作 (`createDefaultErrorNotifier`)**:
  1. 必ず `console.error`（Cloud Logging / Stackdriver）へジョブ名・発生時刻・スタックトレース・メタデータを記録します。
  2. `ScriptProperties` の `ERROR_WEBHOOK_URL` が設定されている場合、Slack / Google Chat（`ERROR_WEBHOOK_FORMAT=text`）または Discord（`ERROR_WEBHOOK_FORMAT=content`）へ Webhook 送信します。
- **カスタム通知フックの差し込み**:
  メール通知（`MailApp.sendEmail`）や独自フォーマットが必要な場合は、`ErrorNotifier` 型の関数を作成して `runBatch({ ..., onError })` や `runSafeJob("job", task, { onError })` に渡してください。
- **通知処理の失敗耐性**:
  通知フック内部での通信エラーが元のジョブエラーを上書きしないよう、通知呼び出しは常に保護されています。

---

## 5. テスト時のモック指針 (`ScriptApp` / 同梱フェイクヘルパー)

`@ciderjs/vitest-plugin-gas-mock` の `mockChain` で `ScriptApp` のようにデフォルトの `GasRegistry` に含まれないサービスをモックする場合は、第 2 型引数へメソッドの型を明示して型安全に記述してください。

```typescript
mockChain<"ScriptApp.getProjectTriggers", typeof ScriptApp.getProjectTriggers>(
  "ScriptApp.getProjectTriggers",
  () => [...registeredTriggers],
);
```

Spreadsheet や Gmail を扱うジョブのテストでは、手作業でモックを組み立てず同梱のヘルパー（`~/tests/helpers/fakeSheet`, `~/tests/helpers/fakeGmail`）を `mockChain` と組み合わせて使用してください。

```typescript
import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { createFakeGmailThread } from "~/tests/helpers/fakeGmail";
import { createFakeSpreadsheet } from "~/tests/helpers/fakeSheet";

const fakeSs = createFakeSpreadsheet({
  Logs: [["id", "status"]],
});
mockChain("SpreadsheetApp.openById", () => fakeSs.spreadsheet);

const fakeThread = createFakeGmailThread([
  { id: "m1", subject: "Notice", body: "Hello" },
]);
mockChain<"GmailApp.search", typeof GmailApp.search>("GmailApp.search", () => [
  fakeThread.thread,
]);
```
