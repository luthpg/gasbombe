import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { BatchLockError, runBatch, runSafeJob } from "@/lib/batch";

describe("batch runner helpers", () => {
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

  test("runBatch は全アイテムを処理してロックを解放する", () => {
    const handled: string[] = [];
    const result = runBatch({
      jobName: "sampleBatch",
      items: ["a", "b", "c"],
      processItem: (item) => {
        handled.push(item);
      },
      onError: vi.fn(),
    });

    expect(handled).toEqual(["a", "b", "c"]);
    expect(result.totalCount).toBe(3);
    expect(result.processedCount).toBe(3);
    expect(result.failedCount).toBe(0);
    expect(result.interruptedByTimeout).toBe(false);
    expect(result.nextIndex).toBe(3);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  test("runBatch は実行時間上限に達した時点で安全に中断し再開位置を返す", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    let fakeNow = 0;
    const processed: number[] = [];

    const result = runBatch({
      jobName: "timeLimitedBatch",
      items: [1, 2, 3, 4],
      maxExecutionMs: 100,
      now: () => fakeNow,
      processItem: (item) => {
        processed.push(item);
        fakeNow += 60;
      },
      onError: vi.fn(),
    });

    expect(processed).toEqual([1, 2]);
    expect(result.interruptedByTimeout).toBe(true);
    expect(result.nextIndex).toBe(2);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  test("runBatch は continueOnItemError=true 時にエラー通知フックを呼びつつ後続を処理する", () => {
    const onError = vi.fn();
    const handled: number[] = [];

    const result = runBatch({
      jobName: "resilientBatch",
      items: [1, 2, 3],
      continueOnItemError: true,
      onError,
      processItem: (item) => {
        if (item === 2) {
          throw new Error("item 2 failed");
        }
        handled.push(item);
      },
    });

    expect(handled).toEqual([1, 3]);
    expect(result.processedCount).toBe(2);
    expect(result.failedCount).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        jobName: "resilientBatch",
        metadata: { itemIndex: 1 },
      }),
    );
  });

  test("runBatch でロック取得失敗時はエラー通知フックを呼んで BatchLockError を投げる", () => {
    tryLock.mockReturnValue(false);
    const onError = vi.fn();

    expect(() =>
      runBatch({
        jobName: "lockedBatch",
        items: ["a"],
        processItem: () => {},
        onError,
      }),
    ).toThrow(BatchLockError);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(releaseLock).not.toHaveBeenCalled();
  });

  test("runSafeJob は例外発生時にエラー通知フックを呼び出して再スローする", () => {
    const onError = vi.fn();

    expect(() =>
      runSafeJob(
        "formSubmit",
        () => {
          throw new Error("unexpected");
        },
        { onError, metadata: { source: "form" } },
      ),
    ).toThrow("unexpected");

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        jobName: "formSubmit",
        metadata: { source: "form" },
      }),
    );
  });
});
