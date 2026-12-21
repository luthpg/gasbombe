import { PROPERTY_KEYS } from "~/server/config/sheets";
import { ERROR_LOG_COLUMNS } from "~/shared/schema";
import type { ApiResult, AppErrorCode } from "~/shared/types";
import { createPropertyStore } from "./proxy-properties";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(
    code: AppErrorCode,
    message: string,
    retryable = false,
    details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

const RETRYABLE_GAS_PATTERNS = [
  /DEADLINE_EXCEEDED/i,
  /Too many simultaneous invocations/i,
  /Service Spreadsheets failed/i,
  /server error occurred/i,
  /Error code INTERNAL/i,
  /Lock timeout/i,
];

export function classifyError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  const message = err instanceof Error ? err.message : String(err);
  const isRetryableGas = RETRYABLE_GAS_PATTERNS.some((pattern) =>
    pattern.test(message),
  );
  if (isRetryableGas) {
    return new AppError(
      "RETRYABLE_GAS_ERROR",
      `Google Apps Script の一時的なエラーが発生しました。時間を置いて再試行してください。(${message})`,
      true,
      err,
    );
  }
  return new AppError("INTERNAL_ERROR", message, false, err);
}

export function generateCorrelationId(): string {
  try {
    return Utilities.getUuid();
  } catch {
    return `corr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getActiveUserEmail(): string {
  try {
    return Session.getActiveUser().getEmail() || "unknown@local";
  } catch {
    return "unknown@local";
  }
}

function summarizeParams(params: unknown): string {
  if (params == null) return "";
  try {
    const raw = JSON.stringify(params);
    return raw.length > 1000 ? `${raw.slice(0, 1000)}...(truncated)` : raw;
  } catch {
    return "[unserializable]";
  }
}

function appendErrorToSheet(record: {
  correlationId: string;
  timestamp: string;
  actor: string;
  operation: string;
  errorCode: AppErrorCode;
  retryable: boolean;
  message: string;
  paramsSummary: string;
  stack: string;
}): void {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss == null) return;
    const docStore = createPropertyStore("document");
    const idMap = docStore.getJson<Record<string, number>>(
      PROPERTY_KEYS.SHEET_ID_MAP,
      {},
    );
    const errorSheetId = idMap.error_logs;
    const sheet =
      (errorSheetId != null ? ss.getSheetById(errorSheetId) : null) ??
      ss.getSheetByName("ErrorLogs");
    if (sheet == null) return;

    const rowValues = ERROR_LOG_COLUMNS.map((col) => {
      switch (col.key) {
        case "correlationId":
          return record.correlationId;
        case "timestamp":
          return record.timestamp;
        case "actor":
          return record.actor;
        case "operation":
          return record.operation;
        case "errorCode":
          return record.errorCode;
        case "retryable":
          return record.retryable;
        case "message":
          return record.message;
        case "paramsSummary":
          return record.paramsSummary;
        case "stack":
          return record.stack.slice(0, 4000);
        default:
          return "";
      }
    });
    sheet.appendRow(["", ...rowValues]);
  } catch (logErr) {
    console.error("[ErrorLogs] failed to persist error log:", logErr);
  }
}

function notifyWebhookIfConfigured(payload: {
  correlationId: string;
  operation: string;
  errorCode: AppErrorCode;
  message: string;
  actor: string;
}): void {
  try {
    const scriptStore = createPropertyStore("script");
    const webhookUrl = scriptStore.getString(PROPERTY_KEYS.ERROR_WEBHOOK_URL);
    if (webhookUrl === "") return;
    UrlFetchApp.fetch(webhookUrl, {
      method: "post",
      contentType: "application/json",
      muteHttpExceptions: true,
      payload: JSON.stringify({
        text: `[sheet-db Error] ${payload.operation} (${payload.errorCode})\nID: ${payload.correlationId}\nActor: ${payload.actor}\nMessage: ${payload.message}`,
      }),
    });
  } catch (notifyErr) {
    console.error("[ErrorWebhook] failed to send notification:", notifyErr);
  }
}

/**
 * 全公開 API を統一的にラップするエラーバウンダリ。
 * 実行ユーザー分離時のログ不可視を補うため、ErrorLogs シート記録と任意の Webhook 通知を行う。
 */
export function withErrorBoundary<T>(
  operation: string,
  params: unknown,
  fn: (correlationId: string) => T,
): ApiResult<T> {
  const correlationId = generateCorrelationId();
  try {
    const data = fn(correlationId);
    return { ok: true, data, correlationId };
  } catch (err) {
    const appError = classifyError(err);
    const actor = getActiveUserEmail();
    const timestamp = new Date().toISOString();
    const stack = err instanceof Error ? (err.stack ?? "") : "";

    console.error(
      JSON.stringify({
        level: "ERROR",
        correlationId,
        operation,
        errorCode: appError.code,
        retryable: appError.retryable,
        actor,
        message: appError.message,
      }),
    );

    appendErrorToSheet({
      correlationId,
      timestamp,
      actor,
      operation,
      errorCode: appError.code,
      retryable: appError.retryable,
      message: appError.message,
      paramsSummary: summarizeParams(params),
      stack,
    });

    if (appError.code !== "VALIDATION_ERROR") {
      notifyWebhookIfConfigured({
        correlationId,
        operation,
        errorCode: appError.code,
        message: appError.message,
        actor,
      });
    }

    return {
      ok: false,
      error: {
        code: appError.code,
        message: appError.message,
        correlationId,
        retryable: appError.retryable,
        details:
          appError.details instanceof Error ? undefined : appError.details,
      },
    };
  }
}
