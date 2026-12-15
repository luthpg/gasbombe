import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  cleanupOneShotTrigger,
  deleteAllTriggers,
  deleteTriggersByHandler,
  disableTriggerResetFlag,
  enableTriggerResetFlag,
  hasTrigger,
  registerTrigger,
  shouldSelfCleanTrigger,
} from "@/lib/trigger";

function createFakeTrigger(handlerName: string) {
  return {
    getHandlerFunction: () => handlerName,
  } as unknown as GoogleAppsScript.Script.Trigger;
}

describe("trigger helpers", () => {
  let registeredTriggers: GoogleAppsScript.Script.Trigger[];
  let backingStore: Map<string, string>;
  let createSpy: ReturnType<typeof vi.fn<(handlerName: string) => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    registeredTriggers = [];
    backingStore = new Map<string, string>();
    createSpy = vi.fn<(handlerName: string) => void>();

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
          everyMinutes: vi.fn().mockImplementation(() => clockBuilder),
          everyHours: vi.fn().mockImplementation(() => clockBuilder),
          everyDays: vi.fn().mockImplementation(() => clockBuilder),
          everyWeeks: vi.fn().mockImplementation(() => clockBuilder),
          onWeekDay: vi.fn().mockImplementation(() => clockBuilder),
          atHour: vi.fn().mockImplementation(() => clockBuilder),
          nearMinute: vi.fn().mockImplementation(() => clockBuilder),
          after: vi.fn().mockImplementation(() => clockBuilder),
          at: vi.fn().mockImplementation(() => clockBuilder),
          create: () => {
            createSpy(handlerName);
            const trigger = createFakeTrigger(handlerName);
            registeredTriggers.push(trigger);
            return trigger;
          },
        };

        const eventBuilder = {
          onFormSubmit: () => ({
            create: () => {
              createSpy(handlerName);
              const trigger = createFakeTrigger(handlerName);
              registeredTriggers.push(trigger);
              return trigger;
            },
          }),
          onEdit: () => ({
            create: () => {
              createSpy(handlerName);
              const trigger = createFakeTrigger(handlerName);
              registeredTriggers.push(trigger);
              return trigger;
            },
          }),
        };

        return {
          timeBased: () => clockBuilder,
          forSpreadsheet: () => eventBuilder,
          forForm: () => eventBuilder,
        };
      },
    );
  });

  test("registerTrigger は未登録時に作成し、2回目は重複防止でスキップする", () => {
    const first = registerTrigger({
      type: "everyDays",
      handlerName: "runDailyBatch",
      atHour: 9,
      nearMinute: 0,
    });
    expect(first).toEqual({
      status: "created",
      handlerName: "runDailyBatch",
      removedCount: 0,
    });
    expect(hasTrigger("runDailyBatch")).toBe(true);

    const second = registerTrigger({
      type: "everyDays",
      handlerName: "runDailyBatch",
      atHour: 9,
    });
    expect(second).toEqual({
      status: "skipped",
      handlerName: "runDailyBatch",
      removedCount: 0,
    });
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  test("registerTrigger の replace: true は既存トリガーを削除して再登録する", () => {
    registeredTriggers.push(createFakeTrigger("runDailyBatch"));

    const result = registerTrigger(
      {
        type: "everyMinutes",
        handlerName: "runDailyBatch",
        minutes: 15,
      },
      { replace: true },
    );

    expect(result).toEqual({
      status: "replaced",
      handlerName: "runDailyBatch",
      removedCount: 1,
    });
    expect(registeredTriggers).toHaveLength(1);
  });

  test("不正な時間パラメータは RangeError を投げる", () => {
    expect(() =>
      registerTrigger({
        type: "everyDays",
        handlerName: "runDailyBatch",
        atHour: 25,
      }),
    ).toThrow(RangeError);
  });

  test("イベントトリガー（spreadsheetOnFormSubmit / formOnSubmit）を登録できる", () => {
    const sheetResult = registerTrigger({
      type: "spreadsheetOnFormSubmit",
      handlerName: "onFormSubmit",
      spreadsheetId: "sheet-123",
    });
    const formResult = registerTrigger({
      type: "formOnSubmit",
      handlerName: "onDirectFormSubmit",
      formId: "form-456",
    });

    expect(sheetResult.status).toBe("created");
    expect(formResult.status).toBe("created");
    expect(deleteTriggersByHandler("onFormSubmit")).toBe(1);
    expect(deleteAllTriggers()).toBe(1);
    expect(registeredTriggers).toHaveLength(0);
  });

  test("ワンショットトリガー（after / at）の登録・バリデーション・自己掃除が動作する", () => {
    const afterResult = registerTrigger({
      type: "after",
      handlerName: "continueDailyBatch",
      durationMs: 60_000,
    });
    expect(afterResult.status).toBe("created");
    expect(hasTrigger("continueDailyBatch")).toBe(true);
    expect(cleanupOneShotTrigger("continueDailyBatch")).toBe(1);
    expect(hasTrigger("continueDailyBatch")).toBe(false);

    const atResult = registerTrigger({
      type: "at",
      handlerName: "runExactPush",
      date: new Date("2026-12-15T09:00:00.000Z"),
    });
    expect(atResult.status).toBe("created");

    expect(() =>
      registerTrigger({
        type: "after",
        handlerName: "invalidAfter",
        durationMs: 0,
      }),
    ).toThrow(RangeError);

    expect(() =>
      registerTrigger({
        type: "at",
        handlerName: "invalidAt",
        date: new Date("invalid"),
      }),
    ).toThrow(RangeError);
  });

  test("shouldSelfCleanTrigger は TRIGGER_RESET_FLAG=true 時に自身のトリガーを削除してフラグを消す", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    registeredTriggers.push(createFakeTrigger("runDailyBatch"));

    expect(shouldSelfCleanTrigger("runDailyBatch")).toBe(false);

    enableTriggerResetFlag();
    expect(backingStore.get("TRIGGER_RESET_FLAG")).toBe("true");
    disableTriggerResetFlag();
    expect(backingStore.has("TRIGGER_RESET_FLAG")).toBe(false);

    enableTriggerResetFlag();
    expect(shouldSelfCleanTrigger("runDailyBatch")).toBe(true);
    expect(registeredTriggers).toHaveLength(0);
    expect(backingStore.has("TRIGGER_RESET_FLAG")).toBe(false);
    warnSpy.mockRestore();
  });
});
