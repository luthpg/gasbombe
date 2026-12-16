import { appProperties } from "@/config/properties";
import { executeDailySummaryJob } from "@/jobs/dailySummary";
import { executeFormSubmitJob } from "@/jobs/formSubmit";
import { BatchLockError } from "@/lib/batch";
import {
  cleanupOneShotTrigger,
  deleteAllTriggers,
  disableTriggerResetFlag,
  enableTriggerResetFlag,
  registerTrigger,
  shouldSelfCleanTrigger,
  type TriggerRegistrationResult,
} from "@/lib/trigger";

/**
 * プロジェクトで使用する時間駆動 / イベント駆動トリガーを重複防止つきで登録する。
 * GAS スクリプトエディタから手動実行、またはデプロイ後の初期セットアップとして実行します。
 */
export function setupTriggers(): TriggerRegistrationResult[] {
  return [
    registerTrigger({
      type: "everyDays",
      handlerName: "runDailyBatch",
      atHour: 9,
      nearMinute: 0,
    }),
  ];
}

/**
 * プロジェクト内の全トリガーを削除するメンテナンス関数。
 */
export function deleteTriggers(): number {
  const removed = deleteAllTriggers();
  console.log(`[automation] Removed ${removed} project trigger(s).`);
  return removed;
}

/**
 * セルフクリーニング停止命令（TRIGGER_RESET_FLAG=true）をセットする運用スイッチ。
 * 担当者引き継ぎ時など、他アカウント所有のゾンビトリガーを安全に停止したいときに実行します。
 */
export function requestTriggerReset(): void {
  enableTriggerResetFlag();
  console.log(
    "[automation] TRIGGER_RESET_FLAG enabled. Triggers will self-clean on next execution.",
  );
}

/**
 * セルフクリーニング停止命令（TRIGGER_RESET_FLAG）を解除する運用スイッチ。
 * 旧トリガーの消滅を確認した後に実行し、そのうえで setupTriggers() を呼び出してください。
 */
export function clearTriggerResetFlag(): void {
  disableTriggerResetFlag();
  console.log("[automation] TRIGGER_RESET_FLAG cleared.");
}

/**
 * 定期バッチのエントリーポイント（時間駆動トリガーから呼び出される）。
 * 冒頭でセルフクリーニングフラグを確認し、停止命令が出ていれば自身のトリガーを削除して終了します。
 */
export function runDailyBatch() {
  if (shouldSelfCleanTrigger("runDailyBatch")) {
    return null;
  }
  return executeDailySummaryJob();
}

/**
 * タイムアウト中断時に自動予約される継続実行用エントリーポイント（ワンショットトリガー）。
 * 自身のワンショットトリガーを掃除してから、保存済みカーソル位置よりバッチを再開します。
 * 他ジョブが ScriptLock を保持していて `BatchLockError` で開始できなかった場合は、
 * カーソルを維持したまま継続用トリガーを 1 件だけ再予約（`replace: true`）して再試行に備えます。
 */
export function continueDailyBatch() {
  if (shouldSelfCleanTrigger("continueDailyBatch")) {
    return null;
  }
  cleanupOneShotTrigger("continueDailyBatch");
  try {
    return executeDailySummaryJob(undefined, { onlyIfCursorExists: true });
  } catch (err) {
    if (
      err instanceof BatchLockError &&
      appProperties.getOrNull("DAILY_BATCH_CURSOR") != null
    ) {
      registerTrigger(
        {
          type: "after",
          handlerName: "continueDailyBatch",
          durationMs: 60_000,
        },
        { replace: true },
      );
    }
    throw err;
  }
}

/**
 * フォーム回答イベントのエントリーポイント（インストーラブルトリガーから呼び出される）。
 * インストーラブルトリガーも作成者アカウントに紐づくため、セルフクリーニング判定を通します。
 */
export function onFormSubmit(e: GoogleAppsScript.Events.SheetsOnFormSubmit) {
  if (shouldSelfCleanTrigger("onFormSubmit")) {
    return null;
  }
  return executeFormSubmitJob(e);
}
