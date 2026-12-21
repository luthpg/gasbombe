import { LIMITS } from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import type { QuotaStatus } from "~/shared/types";

/**
 * スプレッドシート全体のセル使用量を計算し、1,000万セル制限に対するステータスを返す。
 */
export function getCellQuotaStatus(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): QuotaStatus {
  let totalCells = 0;
  for (const sheet of ss.getSheets()) {
    totalCells += sheet.getMaxRows() * sheet.getMaxColumns();
  }
  const usageRatio = totalCells / LIMITS.MAX_SPREADSHEET_CELLS;

  let level: QuotaStatus["level"] = "OK";
  if (usageRatio >= LIMITS.QUOTA_BLOCK_RATIO) {
    level = "BLOCKED";
  } else if (usageRatio >= LIMITS.QUOTA_CRITICAL_RATIO) {
    level = "CRITICAL";
  } else if (usageRatio >= LIMITS.QUOTA_WARN_RATIO) {
    level = "WARNING";
  }

  return {
    totalCells,
    maxCells: LIMITS.MAX_SPREADSHEET_CELLS,
    usageRatio,
    level,
  };
}

/**
 * 書き込み前にシートの行列数不足を確認し、不足分＋バッファ分の空行列を自動確保する。
 */
export function ensureSheetCapacity(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  requiredRows: number,
  requiredCols: number,
  rowBuffer: number = LIMITS.ROW_BUFFER,
): void {
  const maxRows = sheet.getMaxRows();
  if (requiredRows > maxRows) {
    const deficit = requiredRows - maxRows + rowBuffer;
    sheet.insertRowsAfter(maxRows, deficit);
  }

  const maxCols = sheet.getMaxColumns();
  if (requiredCols > maxCols) {
    const deficit = requiredCols - maxCols;
    sheet.insertColumnsAfter(maxCols, deficit);
  }
}

/**
 * 各シートの末尾に余っている空白行・空白列をトリムしてセル使用量を回収する。
 */
export function trimEmptyEdges(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
  keepRowBuffer = 20,
): number {
  let reclaimed = 0;
  for (const sheet of ss.getSheets()) {
    const lastRow = Math.max(sheet.getLastRow(), 2);
    const maxRows = sheet.getMaxRows();
    const keepRows = lastRow + keepRowBuffer;
    if (maxRows > keepRows) {
      const delRows = maxRows - keepRows;
      sheet.deleteRows(keepRows + 1, delRows);
      reclaimed += delRows * sheet.getMaxColumns();
    }

    const lastCol = Math.max(sheet.getLastColumn(), 2);
    const maxCols = sheet.getMaxColumns();
    if (maxCols > lastCol) {
      const delCols = maxCols - lastCol;
      sheet.deleteColumns(lastCol + 1, delCols);
      reclaimed += delCols * sheet.getMaxRows();
    }
  }
  return reclaimed;
}

/**
 * 書き込み前にファイル全体のセル数制限を検証する。
 * CRITICAL 到達時は空白行列の自動トリムを試み、それでも BLOCKED なら安全停止する。
 */
export function assertWithinCellQuota(
  additionalCells: number,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): QuotaStatus {
  let status = getCellQuotaStatus(ss);
  const projectedRatio =
    (status.totalCells + additionalCells) / LIMITS.MAX_SPREADSHEET_CELLS;

  if (projectedRatio >= LIMITS.QUOTA_CRITICAL_RATIO) {
    trimEmptyEdges(ss);
    status = getCellQuotaStatus(ss);
  }

  const finalRatio =
    (status.totalCells + additionalCells) / LIMITS.MAX_SPREADSHEET_CELLS;
  if (finalRatio >= LIMITS.QUOTA_BLOCK_RATIO) {
    throw new AppError(
      "QUOTA_EXCEEDED",
      `スプレッドシート全体のセル上限に近づいています (${Math.round(finalRatio * 100)}%)。監査ログのアーカイブを実行してください。`,
      false,
      status,
    );
  }

  return status;
}
