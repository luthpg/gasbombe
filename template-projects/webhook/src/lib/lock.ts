export type LockScope = "script" | "user" | "document";

export interface WithLockOptions {
  readonly timeoutMs?: number;
  readonly scope?: LockScope;
}

export class LockTimeoutError extends Error {
  readonly scope: LockScope;
  readonly timeoutMs: number;

  constructor(scope: LockScope, timeoutMs: number) {
    super(`Failed to acquire ${scope} lock within ${timeoutMs}ms.`);
    this.name = "LockTimeoutError";
    this.scope = scope;
    this.timeoutMs = timeoutMs;
  }
}

export class LockUnavailableError extends Error {
  readonly scope: LockScope;

  constructor(scope: LockScope) {
    super(`LockService for scope "${scope}" is not available in this context.`);
    this.name = "LockUnavailableError";
    this.scope = scope;
  }
}

function getLockByScope(scope: LockScope): GoogleAppsScript.Lock.Lock {
  const lock =
    scope === "script"
      ? LockService.getScriptLock()
      : scope === "user"
        ? LockService.getUserLock()
        : LockService.getDocumentLock();

  if (lock == null) {
    throw new LockUnavailableError(scope);
  }
  return lock;
}

/**
 * LockService を用いて排他制御下で処理を実行し、完了・例外問わず必ずロックを解放する。
 */
export function withLock<T>(task: () => T, options?: WithLockOptions): T {
  const scope = options?.scope ?? "script";
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const lock = getLockByScope(scope);

  if (!lock.tryLock(timeoutMs)) {
    throw new LockTimeoutError(scope, timeoutMs);
  }

  try {
    return task();
  } finally {
    lock.releaseLock();
  }
}

/**
 * ScriptLock を用いて排他制御下で処理を実行するショートカット。
 */
export function withScriptLock<T>(task: () => T, timeoutMs = 10_000): T {
  return withLock(task, { scope: "script", timeoutMs });
}
