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

describe("automation app entrypoints", () => {
  let backingStore: Map<string, string>;
  let registeredTriggers: GoogleAppsScript.Script.Trigger[];

  beforeEach(() => {
    vi.clearAllMocks();
    backingStore = new Map<string, string>();
    registeredTriggers = [];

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
      tryLock: vi.fn().mockReturnValue(true),
      releaseLock: vi.fn(),
    }));

    mockChain<
      "ScriptApp.getProjectTriggers",
      typeof ScriptApp.getProjectTriggers
    >("ScriptApp.getProjectTriggers", () => [...registeredTriggers]);
    mockChain<"ScriptApp.deleteTrigger", typeof ScriptApp.deleteTrigger>(
      "ScriptApp.deleteTrigger",
      (target: GoogleAppsScript.Script.Trigger) => {
        registeredTriggers = registeredTriggers.filter((t) => t !== target);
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
            const trigger = {
              getHandlerFunction: () => handlerName,
            } as unknown as GoogleAppsScript.Script.Trigger;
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

  test("タイムアウト中断時はカーソル保存と継続用ワンショットトリガーを予約し、continueDailyBatch で再開・完走できる", () => {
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
    expect(backingStore.get("DAILY_BATCH_CURSOR")).toBe("1");
    expect(
      registeredTriggers.some(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toBe(true);

    // continueDailyBatch は自身のワンショットトリガーを掃除して再実行する
    const resumed = continueDailyBatch();
    expect(resumed).not.toBeNull();
    expect(
      registeredTriggers.some(
        (t) => t.getHandlerFunction() === "continueDailyBatch",
      ),
    ).toBe(false);
    expect(backingStore.has("DAILY_BATCH_CURSOR")).toBe(false);

    warnSpy.mockRestore();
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
