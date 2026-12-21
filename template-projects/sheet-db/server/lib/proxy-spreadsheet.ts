import { AppError } from "./error-boundary";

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
          `スプレッドシート (${prop}) へのアクセスに失敗しました。閲覧・編集権限を確認してください。`,
          false,
          err,
        );
      }
    },
  });
}

export function getActiveSpreadsheetOrThrow(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss == null) {
    throw new AppError(
      "SHEET_NOT_FOUND",
      "アクティブなスプレッドシートを取得できません。コンテナバインドされたスプレッドシートから実行してください。",
      false,
    );
  }
  return ss;
}
