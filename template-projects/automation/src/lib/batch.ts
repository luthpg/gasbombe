import { createDefaultErrorNotifier, type ErrorNotifier } from "@/lib/notifier";

/** GAS 6分制限に対して安全に中断するためのデフォルト上限（4分） */
export const DEFAULT_MAX_EXECUTION_MS = 240_000;

export interface SafeJobOptions {
  readonly onError?: ErrorNotifier;
  readonly metadata?: Record<string, unknown>;
}

export interface BatchRunOptions<TItem> {
  readonly jobName: string;
  readonly items: readonly TItem[];
  readonly processItem: (item: TItem, index: number) => void;
  /** 実行時間の上限（ミリ秒）。超過前にループを中断して再開位置を返す。 */
  readonly maxExecutionMs?: number;
  /** ScriptLock 取得タイムアウト（ミリ秒）。0 以下でロックを無効化。 */
  readonly lockTimeoutMs?: number;
  /** true の場合、1件失敗してもエラー通知フックを呼んで後続アイテムを継続処理する。 */
  readonly continueOnItemError?: boolean;
  /** エラー発生時に呼び出される通知フック（未指定時はデフォルト通知フックを使用）。 */
  readonly onError?: ErrorNotifier;
  /** テスト容易性のための現在時刻取得関数（ミリ秒）。 */
  readonly now?: () => number;
}

export interface BatchRunResult {
  readonly jobName: string;
  readonly totalCount: number;
  readonly processedCount: number;
  readonly failedCount: number;
  readonly interruptedByTimeout: boolean;
  readonly nextIndex: number;
  readonly durationMs: number;
}

export class BatchLockError extends Error {
  readonly jobName: string;
  readonly timeoutMs: number;

  constructor(jobName: string, timeoutMs: number) {
    super(
      `Job "${jobName}" could not acquire script lock within ${timeoutMs}ms.`,
    );
    this.name = "BatchLockError";
    this.jobName = jobName;
    this.timeoutMs = timeoutMs;
  }
}

function invokeErrorHook(
  notifier: ErrorNotifier,
  jobName: string,
  error: unknown,
  metadata?: Record<string, unknown>,
): void {
  try {
    notifier({
      jobName,
      error,
      occurredAt: new Date(),
      ...(metadata != null ? { metadata } : {}),
    });
  } catch (hookErr) {
    console.error(
      `[automation] Error notifier hook threw for job "${jobName}":`,
      hookErr,
    );
  }
}

/**
 * 単発ジョブ（フォーム回答処理・集計タスク等）をエラー通知フック付きで安全に実行する。
 */
export function runSafeJob<T>(
  jobName: string,
  task: () => T,
  options?: SafeJobOptions,
): T {
  const notifier = options?.onError ?? createDefaultErrorNotifier();

  try {
    return task();
  } catch (err) {
    invokeErrorHook(notifier, jobName, err, options?.metadata);
    throw err;
  }
}

/**
 * 排他制御・実行時間ガード・エラー通知フックを備えたバッチ処理ランナー。
 */
export function runBatch<TItem>(
  options: BatchRunOptions<TItem>,
): BatchRunResult {
  const {
    jobName,
    items,
    processItem,
    maxExecutionMs = DEFAULT_MAX_EXECUTION_MS,
    lockTimeoutMs = 10_000,
    continueOnItemError = false,
    onError = createDefaultErrorNotifier(),
    now = () => Date.now(),
  } = options;

  const startedAt = now();
  let lock: GoogleAppsScript.Lock.Lock | null = null;

  if (lockTimeoutMs > 0) {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(lockTimeoutMs)) {
      const lockError = new BatchLockError(jobName, lockTimeoutMs);
      invokeErrorHook(onError, jobName, lockError);
      throw lockError;
    }
  }

  let processedCount = 0;
  let failedCount = 0;
  let interruptedByTimeout = false;
  let nextIndex = items.length;

  try {
    for (let i = 0; i < items.length; i++) {
      if (now() - startedAt >= maxExecutionMs) {
        interruptedByTimeout = true;
        nextIndex = i;
        console.warn(
          `[automation] Job "${jobName}" paused at index ${i}/${items.length} to respect execution time limit.`,
        );
        break;
      }

      const item = items[i] as TItem;
      try {
        processItem(item, i);
        processedCount += 1;
      } catch (err) {
        failedCount += 1;
        invokeErrorHook(onError, jobName, err, { itemIndex: i });
        if (!continueOnItemError) {
          throw err;
        }
      }
    }

    return {
      jobName,
      totalCount: items.length,
      processedCount,
      failedCount,
      interruptedByTimeout,
      nextIndex,
      durationMs: now() - startedAt,
    };
  } finally {
    lock?.releaseLock();
  }
}
