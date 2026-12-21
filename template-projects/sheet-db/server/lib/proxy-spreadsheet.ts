import { PROPERTY_KEYS } from "~/server/config/sheets";
import { AppError } from "./error-boundary";
import { createPropertyStore } from "./proxy-properties";

const SPREADSHEET_ID_REGEX = /^[A-Za-z0-9_-]{10,}$/;
const SPREADSHEET_URL_REGEX = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/;

/**
 * スプレッドシートの ID または URL から正規化した Spreadsheet ID を抽出する。
 */
export function extractSpreadsheetId(idOrUrl: string): string {
  const trimmed = idOrUrl.trim();
  if (trimmed === "") {
    throw new AppError(
      "VALIDATION_ERROR",
      "スプレッドシートの ID または URL を入力してください。",
      false,
    );
  }
  const urlMatch = SPREADSHEET_URL_REGEX.exec(trimmed);
  const candidate = urlMatch?.[1] ?? trimmed;
  if (!SPREADSHEET_ID_REGEX.test(candidate)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "有効なスプレッドシート ID または URL ではありません。",
      false,
    );
  }
  return candidate;
}

/**
 * 同一実行内で `SpreadsheetApp.openById` の結果をメモ化する Proxy ストア。
 * 権限不足や ID 不正時は PERMISSION_DENIED として明示的に失敗させる。
 */
export function createSpreadsheetProxy(): Record<
  string,
  GoogleAppsScript.Spreadsheet.Spreadsheet
> {
  const cache: Record<string, GoogleAppsScript.Spreadsheet.Spreadsheet> = {};

  return new Proxy(cache, {
    get(target, prop) {
      if (typeof prop !== "string") {
        return undefined;
      }
      if (target[prop] != null) {
        return target[prop];
      }
      try {
        const opened = SpreadsheetApp.openById(prop);
        target[prop] = opened;
        return opened;
      } catch (err) {
        throw new AppError(
          "PERMISSION_DENIED",
          `スプレッドシート (${prop}) へのアクセスに失敗しました。閲覧・編集権限と ID を確認してください。`,
          false,
          err,
        );
      }
    },
  });
}

export function getConfiguredSpreadsheetId(): string | null {
  const id = createPropertyStore("script")
    .getString(PROPERTY_KEYS.SPREADSHEET_ID, "")
    .trim();
  return id === "" ? null : id;
}

export function saveConfiguredSpreadsheetId(spreadsheetId: string): void {
  const store = createPropertyStore("script");
  store.setString(PROPERTY_KEYS.SPREADSHEET_ID, spreadsheetId);
}

/**
 * ScriptProperties に設定された接続先スプレッドシートを `openById` で開く。
 * 未設定時は null を返す。
 */
export function getTargetSpreadsheetOrNull(): GoogleAppsScript.Spreadsheet.Spreadsheet | null {
  const spreadsheetId = getConfiguredSpreadsheetId();
  if (spreadsheetId == null) {
    return null;
  }
  const proxy = createSpreadsheetProxy();
  return proxy[spreadsheetId] ?? null;
}

/**
 * スタンドアロン GAS 前提：ScriptProperties（SHEET_DB_SPREADSHEET_ID）から対象スプレッドシートを開く。
 */
export function getTargetSpreadsheetOrThrow(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  const spreadsheetId = getConfiguredSpreadsheetId();
  if (spreadsheetId == null) {
    throw new AppError(
      "SPREADSHEET_NOT_CONFIGURED",
      "接続先スプレッドシートが未設定です。設定画面 (/settings) からスプレッドシート ID または URL を登録するか、新規作成してください。",
      false,
    );
  }
  const proxy = createSpreadsheetProxy();
  return proxy[spreadsheetId] as GoogleAppsScript.Spreadsheet.Spreadsheet;
}
