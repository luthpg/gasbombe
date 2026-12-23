import {
  LIMITS,
  makeSheetRoleMarker,
  SHEET_ROLES,
} from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import type { QuotaStatus, SheetRole } from "~/shared/types";

const TRIMMABLE_ROLES: ReadonlySet<SheetRole> = new Set<SheetRole>([
  "records",
  "masters",
  "audit_logs",
  "error_logs",
]);

export function createEmptyQuotaStatus(): QuotaStatus {
  return {
    totalCells: 0,
    maxCells: LIMITS.MAX_SPREADSHEET_CELLS,
    usageRatio: 0,
    level: "OK",
  };
}

/**
 * スプレッドシート全体のセル使用量を計算し、1,000万セル制限に対するステータスを返す。
 */
export function getCellQuotaStatus(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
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

function getManagedTrimmableSheets(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
): GoogleAppsScript.Spreadsheet.Sheet[] {
  const markers = new Set<string>();
  for (const role of SHEET_ROLES) {
    if (TRIMMABLE_ROLES.has(role)) {
      markers.add(makeSheetRoleMarker(role));
    }
  }
  return ss.getSheets().filter((sheet) => {
    try {
      const a1 = String(sheet.getRange(1, 1).getValue() ?? "").trim();
      return markers.has(a1);
    } catch {
      return false;
    }
  });
}

/**
 * 管理対象 DB シート（View_Assets およびユーザー追加シートを除外）の末尾空白行・空白列をトリムする。
 */
export function trimEmptyEdges(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
  keepRowBuffer = 20,
  targetSheets?: readonly GoogleAppsScript.Spreadsheet.Sheet[],
): number {
  const sheets = targetSheets ?? getManagedTrimmableSheets(ss);
  let reclaimed = 0;
  for (const sheet of sheets) {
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
 * 既存グリッドの余白内に収まる場合は純増 0 として見積もる。
 */
export function estimateAdditionalCellsForAppend(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  rowsToAppend: number,
  numCols: number,
): number {
  if (rowsToAppend <= 0) return 0;
  const requiredRows = sheet.getLastRow() + rowsToAppend;
  const deficitRows = Math.max(0, requiredRows - sheet.getMaxRows());
  const effectiveCols = Math.max(sheet.getMaxColumns(), numCols);
  if (deficitRows === 0) return 0;
  return (deficitRows + LIMITS.ROW_BUFFER) * effectiveCols;
}

/**
 * 書き込み前にファイル全体のセル数制限を検証する。
 * CRITICAL 到達時は管理対象シートの空白行列トリムを試み、BLOCKED なら安全停止する。
 */
export function assertWithinCellQuota(
  additionalCells: number,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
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
