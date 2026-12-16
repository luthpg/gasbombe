export type CacheScope = "script" | "user" | "document";

/** GAS CacheService の最小 TTL（1秒） */
export const MIN_CACHE_TTL_SECONDS = 1;

/** GAS CacheService の最大 TTL（6時間 = 21600秒） */
export const MAX_CACHE_TTL_SECONDS = 21_600;

export interface CacheStoreOptions {
  readonly scope?: CacheScope;
  /** キー衝突防止用のプレフィックス（例: "webhook:"） */
  readonly prefix?: string;
  /** TTL 省略時のデフォルト有効期限（秒）。1〜21600 秒の範囲にクランプされる。 */
  readonly defaultTtlSeconds?: number;
}

export class CacheUnavailableError extends Error {
  readonly scope: CacheScope;

  constructor(scope: CacheScope) {
    super(
      `CacheService for scope "${scope}" is not available in this context.`,
    );
    this.name = "CacheUnavailableError";
    this.scope = scope;
  }
}

export interface TypedCacheStore {
  get(key: string): string | null;
  set(key: string, value: string, ttlSeconds?: number): void;
  getJson<T>(key: string): T | null;
  setJson<T>(key: string, value: T, ttlSeconds?: number): void;
  remove(key: string): void;
  removeAll(keys: readonly string[]): void;
  /**
   * イベント ID の重複排除ヘルパー。
   * 未処理であればキャッシュに記録して `true` を返し、処理済みであれば `false` を返す。
   */
  markProcessedOnce(eventId: string, ttlSeconds?: number): boolean;
  /**
   * 処理失敗時のリトライ受け入れ用に、指定イベント ID の重複排除マークを解除する。
   */
  unmarkProcessed(eventId: string): void;
}

/**
 * TTL（秒）を GAS CacheService の仕様範囲（1〜21600秒）に丸める。
 */
export function clampCacheTtl(ttlSeconds: number): number {
  if (!Number.isFinite(ttlSeconds)) {
    return MIN_CACHE_TTL_SECONDS;
  }
  const rounded = Math.floor(ttlSeconds);
  return Math.min(
    MAX_CACHE_TTL_SECONDS,
    Math.max(MIN_CACHE_TTL_SECONDS, rounded),
  );
}

function getCacheByScope(scope: CacheScope): GoogleAppsScript.Cache.Cache {
  const cache =
    scope === "script"
      ? CacheService.getScriptCache()
      : scope === "user"
        ? CacheService.getUserCache()
        : CacheService.getDocumentCache();

  if (cache == null) {
    throw new CacheUnavailableError(scope);
  }
  return cache;
}

/**
 * プレフィックス・TTL クランプ・JSON シリアライズを備えた CacheService ラッパーを生成する。
 * Webhook のリトライ重複排除（event_id）や短期会話セッション管理に利用します。
 */
export function createCacheStore(options?: CacheStoreOptions): TypedCacheStore {
  const scope = options?.scope ?? "script";
  const prefix = options?.prefix ?? "";
  const defaultTtlSeconds = clampCacheTtl(options?.defaultTtlSeconds ?? 600);

  const buildKey = (key: string): string => `${prefix}${key}`;

  function get(key: string): string | null {
    const cache = getCacheByScope(scope);
    return cache.get(buildKey(key));
  }

  function set(key: string, value: string, ttlSeconds?: number): void {
    const cache = getCacheByScope(scope);
    const ttl = clampCacheTtl(ttlSeconds ?? defaultTtlSeconds);
    cache.put(buildKey(key), value, ttl);
  }

  function getJson<T>(key: string): T | null {
    const raw = get(key);
    if (raw == null) {
      return null;
    }
    try {
      return JSON.parse(raw) as T;
    } catch (err) {
      console.warn(
        `[webhook] Failed to parse cached JSON for key "${buildKey(key)}":`,
        err,
      );
      return null;
    }
  }

  function setJson<T>(key: string, value: T, ttlSeconds?: number): void {
    set(key, JSON.stringify(value), ttlSeconds);
  }

  function remove(key: string): void {
    const cache = getCacheByScope(scope);
    cache.remove(buildKey(key));
  }

  function removeAll(keys: readonly string[]): void {
    if (keys.length === 0) {
      return;
    }
    const cache = getCacheByScope(scope);
    cache.removeAll(keys.map(buildKey));
  }

  function markProcessedOnce(eventId: string, ttlSeconds?: number): boolean {
    const dedupKey = `dedup:${eventId}`;
    const existing = get(dedupKey);
    if (existing != null && existing !== "") {
      return false;
    }
    set(dedupKey, "1", ttlSeconds);
    return true;
  }

  function unmarkProcessed(eventId: string): void {
    remove(`dedup:${eventId}`);
  }

  return {
    get,
    set,
    getJson,
    setJson,
    remove,
    removeAll,
    markProcessedOnce,
    unmarkProcessed,
  };
}

export const scriptCache = createCacheStore({
  scope: "script",
  prefix: "webhook:",
});
