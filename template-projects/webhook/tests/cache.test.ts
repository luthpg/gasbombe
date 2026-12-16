import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  CacheUnavailableError,
  clampCacheTtl,
  createCacheStore,
  MAX_CACHE_TTL_SECONDS,
  MIN_CACHE_TTL_SECONDS,
} from "@/lib/cache";

describe("cache helpers", () => {
  let backingStore: Map<string, string>;
  let putSpy: ReturnType<
    typeof vi.fn<(key: string, value: string, ttl?: number) => void>
  >;
  let removeAllSpy: ReturnType<typeof vi.fn<(keys: string[]) => void>>;

  beforeEach(() => {
    backingStore = new Map<string, string>();
    putSpy = vi.fn((key: string, value: string) => {
      backingStore.set(key, value);
    });
    removeAllSpy = vi.fn((keys: string[]) => {
      for (const key of keys) {
        backingStore.delete(key);
      }
    });

    mockChain("CacheService.getScriptCache", () => ({
      get: (key: string) => backingStore.get(key) ?? null,
      put: putSpy,
      remove: (key: string) => {
        backingStore.delete(key);
      },
      removeAll: removeAllSpy,
    }));
  });

  test("clampCacheTtl は 1〜21600 秒の範囲にクランプする", () => {
    expect(clampCacheTtl(0)).toBe(MIN_CACHE_TTL_SECONDS);
    expect(clampCacheTtl(-10)).toBe(MIN_CACHE_TTL_SECONDS);
    expect(clampCacheTtl(Number.NaN)).toBe(MIN_CACHE_TTL_SECONDS);
    expect(clampCacheTtl(120.9)).toBe(120);
    expect(clampCacheTtl(99_999)).toBe(MAX_CACHE_TTL_SECONDS);
  });

  test("prefix・JSON 保存・removeAll が正しく動作する", () => {
    const store = createCacheStore({
      prefix: "bot:",
      defaultTtlSeconds: 300,
    });

    store.set("user1", "active");
    expect(putSpy).toHaveBeenCalledWith("bot:user1", "active", 300);
    expect(store.get("user1")).toBe("active");

    store.setJson("session", { step: 2, draft: "hello" }, 99_999);
    expect(putSpy).toHaveBeenLastCalledWith(
      "bot:session",
      '{"step":2,"draft":"hello"}',
      MAX_CACHE_TTL_SECONDS,
    );
    expect(store.getJson<{ step: number; draft: string }>("session")).toEqual({
      step: 2,
      draft: "hello",
    });

    store.removeAll(["user1", "session"]);
    expect(removeAllSpy).toHaveBeenCalledWith(["bot:user1", "bot:session"]);
    expect(store.get("user1")).toBeNull();
    expect(store.getJson("session")).toBeNull();
  });

  test("markProcessedOnce と unmarkProcessed で重複排除と失敗時の解除ができる", () => {
    const store = createCacheStore({ prefix: "webhook:" });

    expect(store.markProcessedOnce("evt-001", 600)).toBe(true);
    expect(store.markProcessedOnce("evt-001", 600)).toBe(false);
    expect(backingStore.get("webhook:dedup:evt-001")).toBe("1");

    store.unmarkProcessed("evt-001");
    expect(store.markProcessedOnce("evt-001", 600)).toBe(true);
  });

  test("壊れた JSON キャッシュは warn を出して null を返す", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = createCacheStore({ prefix: "bot:" });
    backingStore.set("bot:broken", "{invalid");

    expect(store.getJson("broken")).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  test("CacheService が取得できない場合は CacheUnavailableError を投げる", () => {
    mockChain("CacheService.getDocumentCache", () => null as never);
    const store = createCacheStore({ scope: "document" });

    expect(() => store.get("k")).toThrow(CacheUnavailableError);
  });
});
