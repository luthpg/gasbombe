import { appProperties } from "@/config/properties";

export type AllowedTriggerMinutes = 1 | 5 | 10 | 15 | 30;

export type TriggerSpec =
  | {
      readonly type: "everyMinutes";
      readonly handlerName: string;
      readonly minutes: AllowedTriggerMinutes;
    }
  | {
      readonly type: "everyHours";
      readonly handlerName: string;
      readonly hours: number;
    }
  | {
      readonly type: "everyDays";
      readonly handlerName: string;
      readonly atHour: number;
      readonly nearMinute?: number;
    }
  | {
      readonly type: "everyWeeks";
      readonly handlerName: string;
      readonly weekDay: GoogleAppsScript.Base.Weekday;
      readonly atHour: number;
      readonly nearMinute?: number;
    }
  | {
      readonly type: "after";
      readonly handlerName: string;
      /** 実行までの待機時間（ミリ秒、正の整数） */
      readonly durationMs: number;
    }
  | {
      readonly type: "at";
      readonly handlerName: string;
      /** 1回限り実行する日時 */
      readonly date: Date;
    }
  | {
      readonly type: "spreadsheetOnFormSubmit";
      readonly handlerName: string;
      readonly spreadsheetId?: string;
    }
  | {
      readonly type: "spreadsheetOnEdit";
      readonly handlerName: string;
      readonly spreadsheetId?: string;
    }
  | {
      readonly type: "formOnSubmit";
      readonly handlerName: string;
      readonly formId: string;
    };

export interface RegisterTriggerOptions {
  /**
   * true の場合は同名ハンドラの既存トリガーを削除して再登録する。
   * false（デフォルト）の場合は既存トリガーがあれば重複登録をスキップする。
   */
  readonly replace?: boolean;
}

export interface TriggerRegistrationResult {
  readonly status: "created" | "replaced" | "skipped";
  readonly handlerName: string;
  readonly removedCount: number;
}

const VALID_TRIGGER_MINUTES: ReadonlySet<number> = new Set([1, 5, 10, 15, 30]);

function assertValidHour(atHour: number): void {
  if (!Number.isInteger(atHour) || atHour < 0 || atHour > 23) {
    throw new RangeError(
      `atHour must be an integer between 0 and 23, received ${atHour}.`,
    );
  }
}

function assertValidNearMinute(nearMinute: number | undefined): void {
  if (nearMinute === undefined) {
    return;
  }
  if (!Number.isInteger(nearMinute) || nearMinute < 0 || nearMinute > 59) {
    throw new RangeError(
      `nearMinute must be an integer between 0 and 59, received ${nearMinute}.`,
    );
  }
}

function createTriggerFromSpec(spec: TriggerSpec): void {
  const builder = ScriptApp.newTrigger(spec.handlerName);

  switch (spec.type) {
    case "everyMinutes": {
      if (!VALID_TRIGGER_MINUTES.has(spec.minutes)) {
        throw new RangeError(
          `minutes must be one of 1, 5, 10, 15, 30; received ${spec.minutes}.`,
        );
      }
      builder.timeBased().everyMinutes(spec.minutes).create();
      return;
    }
    case "everyHours": {
      if (!Number.isInteger(spec.hours) || spec.hours <= 0) {
        throw new RangeError(
          `hours must be a positive integer, received ${spec.hours}.`,
        );
      }
      builder.timeBased().everyHours(spec.hours).create();
      return;
    }
    case "everyDays": {
      assertValidHour(spec.atHour);
      assertValidNearMinute(spec.nearMinute);
      let clock = builder.timeBased().everyDays(1).atHour(spec.atHour);
      if (spec.nearMinute !== undefined) {
        clock = clock.nearMinute(spec.nearMinute);
      }
      clock.create();
      return;
    }
    case "everyWeeks": {
      assertValidHour(spec.atHour);
      assertValidNearMinute(spec.nearMinute);
      let clock = builder
        .timeBased()
        .everyWeeks(1)
        .onWeekDay(spec.weekDay)
        .atHour(spec.atHour);
      if (spec.nearMinute !== undefined) {
        clock = clock.nearMinute(spec.nearMinute);
      }
      clock.create();
      return;
    }
    case "after": {
      if (!Number.isInteger(spec.durationMs) || spec.durationMs <= 0) {
        throw new RangeError(
          `durationMs must be a positive integer, received ${spec.durationMs}.`,
        );
      }
      builder.timeBased().after(spec.durationMs).create();
      return;
    }
    case "at": {
      if (!(spec.date instanceof Date) || Number.isNaN(spec.date.getTime())) {
        throw new RangeError("date must be a valid Date instance.");
      }
      builder.timeBased().at(spec.date).create();
      return;
    }
    case "spreadsheetOnFormSubmit": {
      const spreadsheetBuilder =
        spec.spreadsheetId != null && spec.spreadsheetId !== ""
          ? builder.forSpreadsheet(spec.spreadsheetId)
          : builder.forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet());
      spreadsheetBuilder.onFormSubmit().create();
      return;
    }
    case "spreadsheetOnEdit": {
      const spreadsheetBuilder =
        spec.spreadsheetId != null && spec.spreadsheetId !== ""
          ? builder.forSpreadsheet(spec.spreadsheetId)
          : builder.forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet());
      spreadsheetBuilder.onEdit().create();
      return;
    }
    case "formOnSubmit": {
      if (spec.formId === "") {
        throw new RangeError("formId must not be empty.");
      }
      builder.forForm(spec.formId).onFormSubmit().create();
      return;
    }
  }
}

/**
 * 指定ハンドラ関数名に対するトリガーが既に登録されているか確認する。
 */
export function hasTrigger(handlerName: string): boolean {
  return ScriptApp.getProjectTriggers().some(
    (trigger) => trigger.getHandlerFunction() === handlerName,
  );
}

/**
 * 指定ハンドラ関数名に紐づく既存トリガーをすべて削除する。
 */
export function deleteTriggersByHandler(handlerName: string): number {
  const triggers = ScriptApp.getProjectTriggers();
  let removedCount = 0;

  for (const trigger of triggers) {
    if (trigger.getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(trigger);
      removedCount += 1;
    }
  }

  return removedCount;
}

/**
 * プロジェクト内のすべてのトリガーを削除する。
 */
export function deleteAllTriggers(): number {
  const triggers = ScriptApp.getProjectTriggers();
  for (const trigger of triggers) {
    ScriptApp.deleteTrigger(trigger);
  }
  return triggers.length;
}

/**
 * 重複防止つきで時間駆動 / イベント駆動トリガーを登録する。
 */
export function registerTrigger(
  spec: TriggerSpec,
  options?: RegisterTriggerOptions,
): TriggerRegistrationResult {
  const replace = options?.replace ?? false;
  const exists = hasTrigger(spec.handlerName);

  if (exists && !replace) {
    return {
      status: "skipped",
      handlerName: spec.handlerName,
      removedCount: 0,
    };
  }

  const removedCount = replace ? deleteTriggersByHandler(spec.handlerName) : 0;
  createTriggerFromSpec(spec);

  return {
    status: removedCount > 0 ? "replaced" : "created",
    handlerName: spec.handlerName,
    removedCount,
  };
}

/**
 * ワンショットトリガー実行後に自身のトリガーを掃除するヘルパー。
 */
export function cleanupOneShotTrigger(handlerName: string): number {
  return deleteTriggersByHandler(handlerName);
}

/**
 * チーム運用向けセルフクリーニング停止命令（TRIGGER_RESET_FLAG=true）をセットする。
 * 次回トリガー発火時に各ハンドラが自身のトリガーを自動削除します。
 */
export function enableTriggerResetFlag(): void {
  appProperties.set("TRIGGER_RESET_FLAG", true);
}

/**
 * セルフクリーニング停止命令（TRIGGER_RESET_FLAG）を解除する。
 */
export function disableTriggerResetFlag(): void {
  appProperties.remove("TRIGGER_RESET_FLAG");
}

/**
 * チーム運用向けセルフクリーニングトリガー判定。
 * ScriptProperties の `TRIGGER_RESET_FLAG` が `"true"` の場合、自身のトリガーを削除して `true` を返します。
 */
export function shouldSelfCleanTrigger(handlerName: string): boolean {
  if (!appProperties.get("TRIGGER_RESET_FLAG")) {
    return false;
  }

  console.warn(
    `[automation] TRIGGER_RESET_FLAG detected. Removing triggers for "${handlerName}".`,
  );
  deleteTriggersByHandler(handlerName);

  if (ScriptApp.getProjectTriggers().length === 0) {
    appProperties.remove("TRIGGER_RESET_FLAG");
  }
  return true;
}
