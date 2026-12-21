import { LIMITS } from "~/server/config/sheets";
import { AppError } from "./error-boundary";

/**
 * 最小クリティカルセクションで排他制御を行う LockService ラッパー。
 * UI 待機や重い前処理は必ずコールバック外で行い、シート読み書き区間のみをロックする。
 */
export function useExclusive<T>(
  callback: () => T,
  timeoutMs: number = LIMITS.LOCK_TIMEOUT_MS,
): T {
  const lock = LockService.getDocumentLock() ?? LockService.getScriptLock();
  const acquired = lock.tryLock(timeoutMs);
  if (!acquired) {
    throw new AppError(
      "LOCK_TIMEOUT",
      "他のユーザーが書き込み処理を実行中です。少し待ってから再実行してください。",
      true,
    );
  }
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}
