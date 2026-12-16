import { appProperties } from "@/config/properties";
import { type BatchRunResult, runBatch, withScriptLock } from "@/lib/batch";
import { deleteTriggersByHandler, registerTrigger } from "@/lib/trigger";

export interface DailyBatchItem {
  readonly id: string;
  readonly label: string;
}

export interface ExecuteDailySummaryOptions {
  /** タイムアウト中断時に継続実行するハンドラ名（デフォルト: "continueDailyBatch"） */
  readonly continuationHandlerName?: string;
  /** 中断後の再実行待機時間（ミリ秒、デフォルト: 60000ms = 1分後） */
  readonly continuationDelayMs?: number;
  /** 実行時間の上限（ミリ秒）。テストやジョブ調整用に上書き可能。 */
  readonly maxExecutionMs?: number;
  /** ScriptLock 取得タイムアウト（ミリ秒、デフォルト: 10000ms）。 */
  readonly lockTimeoutMs?: number;
  /** true の場合、保存済みカーソルが存在しない（他実行が完走済み）ときは処理せず 0 件で終了する。 */
  readonly onlyIfCursorExists?: boolean;
  /** テスト容易性のための現在時刻取得関数（ミリ秒）。 */
  readonly now?: () => number;
}

/**
 * 処理対象アイテムを取得する雛形関数。
 * 実運用では SpreadsheetApp の getValues() 一括取得や GmailApp.search() 結果などに置き換えてください。
 */
export function fetchDailyItems(): DailyBatchItem[] {
  return [{ id: "sample-1", label: "Daily summary item" }];
}

/**
 * 1件分の処理ロジック雛形。
 */
export function processDailyItem(item: DailyBatchItem): void {
  console.log(`[automation] Processed item: ${item.id} (${item.label})`);
}

/**
 * カーソル保存・ワンショット継続トリガー予約に対応した日次バッチ処理の雛形。
 * カーソル読み取り・バッチ処理・カーソル更新／継続トリガー予約までを
 * 単一の ScriptLock 内で一貫保護し、定時実行と継続実行が重なっても
 * カーソルの競合や二重処理が発生しないようにしています。
 * 実運用で日次データ件数が動的に増減する場合は、数値インデックスの代わりに
 * 処理済みフラグ列や最終処理 ID でフィルタする方式へ置き換えてください。
 */
export function executeDailySummaryJob(
  items: readonly DailyBatchItem[] = fetchDailyItems(),
  options?: ExecuteDailySummaryOptions,
): BatchRunResult {
  const continuationHandlerName =
    options?.continuationHandlerName ?? "continueDailyBatch";
  const continuationDelayMs = options?.continuationDelayMs ?? 60_000;
  const lockTimeoutMs = options?.lockTimeoutMs ?? 10_000;

  return withScriptLock(
    "dailySummary",
    () => {
      const savedCursor = appProperties.getOrNull("DAILY_BATCH_CURSOR");
      if (options?.onlyIfCursorExists === true && savedCursor == null) {
        return {
          jobName: "dailySummary",
          totalCount: 0,
          processedCount: 0,
          failedCount: 0,
          interruptedByTimeout: false,
          nextIndex: 0,
          durationMs: 0,
        };
      }
      const startCursor = savedCursor ?? 0;
      const remainingItems = items.slice(startCursor);

      const result = runBatch({
        jobName: "dailySummary",
        items: remainingItems,
        processItem: (item) => {
          processDailyItem(item);
        },
        // 既に外側で同一 ScriptLock を保持しているため内部ロックは無効化
        lockTimeoutMs: 0,
        continueOnItemError: true,
        ...(options?.maxExecutionMs !== undefined
          ? { maxExecutionMs: options.maxExecutionMs }
          : {}),
        ...(options?.now !== undefined ? { now: options.now } : {}),
      });

      if (result.interruptedByTimeout) {
        appProperties.set("DAILY_BATCH_CURSOR", startCursor + result.nextIndex);
        registerTrigger(
          {
            type: "after",
            handlerName: continuationHandlerName,
            durationMs: continuationDelayMs,
          },
          { replace: true },
        );
      } else {
        appProperties.remove("DAILY_BATCH_CURSOR");
        deleteTriggersByHandler(continuationHandlerName);
      }

      return result;
    },
    { timeoutMs: lockTimeoutMs },
  );
}
