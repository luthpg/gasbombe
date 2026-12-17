import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  LockTimeoutError,
  LockUnavailableError,
  withLock,
  withScriptLock,
} from "@/lib/lock";

describe("lock helpers", () => {
  let tryLock: ReturnType<typeof vi.fn<(timeoutInMillis: number) => boolean>>;
  let releaseLock: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    tryLock = vi
      .fn<(timeoutInMillis: number) => boolean>()
      .mockReturnValue(true);
    releaseLock = vi.fn<() => void>();
    mockChain("LockService.getScriptLock", () => ({
      tryLock,
      releaseLock,
    }));
  });

  test("ロック取得に成功した場合、タスク実行後に必ず releaseLock が呼ばれる", () => {
    const result = withScriptLock(() => "done", 3_000);

    expect(result).toBe("done");
    expect(tryLock).toHaveBeenCalledWith(3_000);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  test("タスク内で例外が発生しても releaseLock が必ず呼ばれる", () => {
    expect(() =>
      withScriptLock(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");

    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  test("ロック取得がタイムアウトした場合は LockTimeoutError を投げ、releaseLock は呼ばない", () => {
    tryLock.mockReturnValue(false);

    expect(() => withScriptLock(() => "never", 1_500)).toThrow(
      LockTimeoutError,
    );
    expect(releaseLock).not.toHaveBeenCalled();
  });

  test("ロックオブジェクトが取得できない場合は LockUnavailableError を投げる", () => {
    mockChain("LockService.getDocumentLock", () => null as never);

    expect(() => withLock(() => "never", { scope: "document" })).toThrow(
      LockUnavailableError,
    );
  });
});
