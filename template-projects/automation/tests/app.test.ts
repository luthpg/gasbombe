import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  clearTriggerResetFlag,
  continueDailyBatch,
  deleteTriggers,
  onFormSubmit,
  requestTriggerReset,
  runDailyBatch,
  setupTriggers,
} from "@/app";
import { executeDailySummaryJob } from "@/jobs/dailySummary";
import { BatchLockError } from "@/lib/batch";

let nextTriggerId = 1;

function createFakeTrigger(handlerName: string) {
  const id = `trigger-${nextTriggerId++}`;
  return {
    getHandlerFunction: () => handlerName,
    getUniqueId: () => id,
  } as unknown as GoogleAppsScript.Script.Trigger;
}

describe("automation app entrypoints", () => {
  let backingStore: Map<string, string>;
  let registeredTriggers: GoogleAppsScript.Script.Trigger[];
  let tryLock: ReturnType<typeof vi.fn<(timeoutInMillis: number) => boolean>>;
  let releaseLock: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    backingStore = new Map<string, string>();
    registeredTriggers = [];
    tryLock = vi
      .fn<(timeoutInMillis: number) => boolean>()
      .mockReturnValue(true);
    releaseLock = vi.fn<() => void>();

    mockChain("PropertiesService.getScriptProperties", () => ({
      getProperty: (key: string) => backingStore.get(key) ?? null,
      setProperty: (key: string, value: string) => {
        backingStore.set(key, value);
        return {} as GoogleAppsScript.Properties.Properties;
      },
      deleteProperty: (key: string) => {
        backingStore.delete(key);
        return {} as GoogleAppsScript.Properties.Properties;
      },
    }));

    mockChain("LockService.getScriptLock", () => ({
      tryLock,
      releaseLock,
    }));

    mockChain<
      "ScriptApp.getProjectTriggers",
      typeof ScriptApp.getProjectTriggers
    >("ScriptApp.getProjectTriggers", () => [...registeredTriggers]);
    mockChain<"ScriptApp.deleteTrigger", typeof ScriptApp.deleteTrigger>(
      "ScriptApp.deleteTrigger",
      (target: GoogleAppsScript.Script.Trigger) => {
        registeredTriggers = registeredTriggers.filter(
          (t) => t.getUniqueId() !== target.getUniqueId(),
        );
      },
    );
    mockChain<"ScriptApp.newTrigger", typeof ScriptApp.newTrigger>(
      "ScriptApp.newTrigger",
      (handlerName: string) => {
        const clockBuilder = {
          everyDays: vi.fn().mockImplementation(() => clockBuilder),
          atHour: vi.fn().mockImplementation(() => clockBuilder),
          nearMinute: vi.fn().mockImplementation(() => clockBuilder),
          after: vi.fn().mockImplementation(() => clockBuilder),
          at: vi.fn().mockImplementation(() => clockBuilder),
          create: () => {
            const trigger = createFakeTrigger(handlerName);
            registeredTriggers.push(trigger);
            return trigger;
          },
        };
        return {
          timeBased: () => clockBuilder,
        };
      },
    );
  });

  test("setupTriggers と deleteTriggers が重複防止つきで動作する", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const first = setupTriggers();
    expect(first[0]?.status).toBe("created");

    const second = setupTriggers();
    expect(second[0]?.status).toBe("skipped");

    expect(deleteTriggers()).toBe(1);
    expect(registeredTriggers).toHaveLength(0);
    logSpy.mockRestore();
  });

  test("requestTriggerReset と clearTriggerResetFlag でフラグを操作できる", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    requestTriggerReset();
    expect(backingStore.get("TRIGGER_RESET_FLAG")).toBe("true");

    clearTriggerResetFlag();
    expect(backingStore.has("TRIGGER_RESET_FLAG")).toBe(false);
    logSpy.mockRestore();
  });

  test("runDailyBatch は日次バッチを実行し、セルフクリーニング時はスキップする", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = runDailyBatch();
    expect(result?.processedCount).toBe(1);
    expect(logSpy).toHaveBeenCalledWith(
      "[automation] Processed item: sample-1 (Daily summary item)",
    );

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    backingStore.set("TRIGGER_RESET_FLAG", "true");
    expect(runDailyBatch()).toBeNull();
    warnSpy.mockRestore();
    logSpy.mockRestore();
  });

  test("タイムアウト中断時はカーソル保存と継続用ワンショットトリガーを予約し、同じデータで残件2件を再開・完走できる", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    let fakeNow = 0;
    const items = [
      { id: "1", label: "one" },
      { id: "2", label: "two" },
      { id: "3", label: "three" },
    ];

    const interrupted = executeDailySummaryJob(items, {
      maxExecutionMs: 100,
      now: () => {
        const current = fakeNow;
        fakeNow += 60;
        return current;
      },
    });

    expect(interrupted.interruptedByTimeout).toBe(true);
    expect(interrupted.processedCount).toBe(1);
    expect(backingStore.get("DAILY_BATCH_CURSOR")).toBe("1");
    expect(
      registeredTriggers.some(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toBe(true);
    expect(tryLock).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);

    // 同じ items に対して再開し、カーソル 1 以降の残件 2 件 (id: "2", "3") が処理されて完走すること
    logSpy.mockClear();
    const resumed = executeDailySummaryJob(items, {
      maxExecutionMs: 10_000,
    });
    expect(resumed.interruptedByTimeout).toBe(false);
    expect(resumed.processedCount).toBe(2);
    expect(logSpy).toHaveBeenCalledWith("[automation] Processed item: 2 (two)");
    expect(logSpy).toHaveBeenCalledWith(
      "[automation] Processed item: 3 (three)",
    );
    expect(backingStore.has("DAILY_BATCH_CURSOR")).toBe(false);
    expect(
      registeredTriggers.some(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toBe(false);

    warnSpy.mockRestore();
    logSpy.mockRestore();
  });

  test("continueDailyBatch はカーソル存在時のみ継続実行し、完走済み（カーソルなし）は再実行しない", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // カーソルがない（他実行がすでに完走済み）場合はワンショットトリガー掃除のみで 0 件終了する
    registeredTriggers.push(createFakeTrigger("continueDailyBatch"));
    const skipped = continueDailyBatch();
    expect(skipped?.processedCount).toBe(0);
    expect(
      registeredTriggers.some(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toBe(false);

    // カーソルが残っている正常継続時はワンショットトリガーを掃除して残件を実行完了する
    backingStore.set("DAILY_BATCH_CURSOR", "0");
    registeredTriggers.push(createFakeTrigger("continueDailyBatch"));
    const normal = continueDailyBatch();
    expect(normal?.processedCount).toBe(1);
    expect(backingStore.has("DAILY_BATCH_CURSOR")).toBe(false);
    expect(
      registeredTriggers.some(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toBe(false);

    // ロック取得失敗時にカーソルが残っていれば継続用トリガーを 1 件だけ再予約して再スローする
    backingStore.set("DAILY_BATCH_CURSOR", "2");
    registeredTriggers.push(createFakeTrigger("continueDailyBatch"));
    tryLock.mockReturnValueOnce(false);

    expect(() => continueDailyBatch()).toThrow(BatchLockError);
    expect(backingStore.get("DAILY_BATCH_CURSOR")).toBe("2");
    expect(
      registeredTriggers.filter(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toHaveLength(1);

    // ロック取得失敗時点でカーソルが既に消えている（別実行が完走済み）場合は再予約しない
    backingStore.delete("DAILY_BATCH_CURSOR");
    registeredTriggers = [];
    tryLock.mockReturnValueOnce(false);

    expect(() => continueDailyBatch()).toThrow(BatchLockError);
    expect(
      registeredTriggers.filter(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toHaveLength(0);

    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  test("onFormSubmit はフォーム回答イベントを整形して返し、セルフクリーニング時はスキップする", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const event = {
      namedValues: {
        名前: ["山田太郎"],
        要望: ["機能A", "機能B"],
      },
    } as unknown as GoogleAppsScript.Events.SheetsOnFormSubmit;

    const summary = onFormSubmit(event);
    expect(summary).toEqual({
      fields: {
        名前: "山田太郎",
        要望: "機能A, 機能B",
      },
      fieldCount: 2,
    });

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    backingStore.set("TRIGGER_RESET_FLAG", "true");
    expect(onFormSubmit(event)).toBeNull();
    warnSpy.mockRestore();
    logSpy.mockRestore();
  });
});
