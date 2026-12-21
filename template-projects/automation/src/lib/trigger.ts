import { appProperties } from "@/config/properties";

/** GAS 公式クォータ: 1 ユーザー・1 スクリプトあたりの同時アクティブトリガー上限 */
export const MAX_TRIGGERS_PER_USER_PER_SCRIPT = 20;

/** トリガー上限逼迫を警告ログへ出力するしきい値 */
export const TRIGGER_WARNING_THRESHOLD = 18;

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

export interface SelfCleanTriggerOptions {
  /**
   * true の場合は自身のトリガー削除直後に共有フラグ `TRIGGER_RESET_FLAG` も自動解除する
   * （単一トリガー・単一所有者運用向け）。
   * デフォルト false では、複数トリガー／複数所有者の取りこぼしを防ぐためフラグを保持し、
   * `clearTriggerResetFlag()` による明示解除を待ちます。
   */
  readonly autoClearFlag?: boolean;
}

export interface TriggerRegistrationResult {
  readonly status: "created" | "replaced" | "skipped";
  readonly handlerName: string;
  readonly removedCount: number;
}

export class TriggerLimitError extends Error {
  readonly handlerName: string;
  readonly currentCount: number;
  readonly maxTriggers: number;

  constructor(
    handlerName: string,
    currentCount: number,
    maxTriggers = MAX_TRIGGERS_PER_USER_PER_SCRIPT,
  ) {
    super(
      `Cannot register trigger "${handlerName}": active trigger count (${currentCount}) reached GAS limit (${maxTriggers} per user per script). Clean up unused or one-shot triggers first.`,
    );
    this.name = "TriggerLimitError";
    this.handlerName = handlerName;
    this.currentCount = currentCount;
    this.maxTriggers = maxTriggers;
  }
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

/**
 * トリガー登録・置換を実行する前に仕様の妥当性を検証する。
 * `replace: true` 時でも既存トリガーを削除する前に不正値を弾き、既存予約の消失を防ぎます。
 */
export function validateTriggerSpec(spec: TriggerSpec): void {
  if (spec.handlerName.trim() === "") {
    throw new RangeError("handlerName must not be empty.");
  }

  switch (spec.type) {
    case "everyMinutes": {
      if (!VALID_TRIGGER_MINUTES.has(spec.minutes)) {
        throw new RangeError(
          `minutes must be one of 1, 5, 10, 15, 30; received ${spec.minutes}.`,
        );
      }
      return;
    }
    case "everyHours": {
      if (!Number.isInteger(spec.hours) || spec.hours <= 0) {
        throw new RangeError(
          `hours must be a positive integer, received ${spec.hours}.`,
        );
      }
      return;
    }
    case "everyDays": {
      assertValidHour(spec.atHour);
      assertValidNearMinute(spec.nearMinute);
      return;
    }
    case "everyWeeks": {
      assertValidHour(spec.atHour);
      assertValidNearMinute(spec.nearMinute);
      return;
    }
    case "after": {
      if (!Number.isInteger(spec.durationMs) || spec.durationMs <= 0) {
        throw new RangeError(
          `durationMs must be a positive integer, received ${spec.durationMs}.`,
        );
      }
      return;
    }
    case "at": {
      if (!(spec.date instanceof Date) || Number.isNaN(spec.date.getTime())) {
        throw new RangeError("date must be a valid Date instance.");
      }
      return;
    }
    case "spreadsheetOnFormSubmit":
    case "spreadsheetOnEdit": {
      return;
    }
    case "formOnSubmit": {
      if (spec.formId === "") {
        throw new RangeError("formId must not be empty.");
      }
      return;
    }
  }
}

function createTriggerFromSpec(spec: TriggerSpec): void {
  const builder = ScriptApp.newTrigger(spec.handlerName);

  switch (spec.type) {
    case "everyMinutes": {
      builder.timeBased().everyMinutes(spec.minutes).create();
      return;
    }
    case "everyHours": {
      builder.timeBased().everyHours(spec.hours).create();
      return;
    }
    case "everyDays": {
      let clock = builder.timeBased().everyDays(1).atHour(spec.atHour);
      if (spec.nearMinute !== undefined) {
        clock = clock.nearMinute(spec.nearMinute);
      }
      clock.create();
      return;
    }
    case "everyWeeks": {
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
      builder.timeBased().after(spec.durationMs).create();
      return;
    }
    case "at": {
      builder.timeBased().at(spec.date).create();
      return;
    }
    case "spreadsheetOnFormSubmit": {
      if (spec.spreadsheetId != null && spec.spreadsheetId !== "") {
        builder.forSpreadsheet(spec.spreadsheetId).onFormSubmit().create();
      } else {
        const active = SpreadsheetApp.getActiveSpreadsheet();
        if (active == null) {
          throw new Error(
            "spreadsheetOnFormSubmit requires spreadsheetId in standalone Apps Script projects.",
          );
        }
        builder.forSpreadsheet(active).onFormSubmit().create();
      }
      return;
    }
    case "spreadsheetOnEdit": {
      if (spec.spreadsheetId != null && spec.spreadsheetId !== "") {
        builder.forSpreadsheet(spec.spreadsheetId).onEdit().create();
      } else {
        const active = SpreadsheetApp.getActiveSpreadsheet();
        if (active == null) {
          throw new Error(
            "spreadsheetOnEdit requires spreadsheetId in standalone Apps Script projects.",
          );
        }
        builder.forSpreadsheet(active).onEdit().create();
      }
      return;
    }
    case "formOnSubmit": {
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
 * 重複防止および GAS 同時トリガー上限（20個 / ユーザー / スクリプト）チェックつきで
 * 時間駆動 / イベント駆動トリガーを登録する。
 */
export function registerTrigger(
  spec: TriggerSpec,
  options?: RegisterTriggerOptions,
): TriggerRegistrationResult {
  // 既存トリガー削除より必ず先に仕様を検証する
  validateTriggerSpec(spec);

  const replace = options?.replace ?? false;
  const exists = hasTrigger(spec.handlerName);

  if (exists && !replace) {
    return {
      status: "skipped",
      handlerName: spec.handlerName,
      removedCount: 0,
    };
  }

  // replace: true の場合は先に削除して上限枠を空ける
  const removedCount = replace ? deleteTriggersByHandler(spec.handlerName) : 0;

  const activeCount = ScriptApp.getProjectTriggers().length;
  if (activeCount >= MAX_TRIGGERS_PER_USER_PER_SCRIPT) {
    throw new TriggerLimitError(spec.handlerName, activeCount);
  }
  if (activeCount + 1 >= TRIGGER_WARNING_THRESHOLD) {
    console.warn(
      `[automation] Active trigger count (${activeCount + 1}/${MAX_TRIGGERS_PER_USER_PER_SCRIPT}) is approaching the GAS per-user limit.`,
    );
  }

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
 *
 * `ScriptApp.getProjectTriggers()` は実行者アカウント所有のトリガーしか返さないため、
 * 既定（`autoClearFlag: false`）では共有フラグを自動解除せず、`clearTriggerResetFlag()` による明示解除を待ちます。
 * 単一トリガー・単一所有者の運用で自動解除したい場合は `{ autoClearFlag: true }` を指定してください。
 */
export function shouldSelfCleanTrigger(
  handlerName: string,
  options?: SelfCleanTriggerOptions,
): boolean {
  if (!appProperties.get("TRIGGER_RESET_FLAG")) {
    return false;
  }

  console.warn(
    `[automation] TRIGGER_RESET_FLAG detected. Removing triggers for "${handlerName}".`,
  );
  deleteTriggersByHandler(handlerName);

  if (options?.autoClearFlag === true) {
    disableTriggerResetFlag();
  }
  return true;
}
