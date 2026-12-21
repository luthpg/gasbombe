import { ROW_HEADER_ANCHOR } from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { ensureSheetCapacity } from "./quota-guard";

export interface SheetTableLayout {
  headerRowIndex: number; // 0-based index in values[][]
  colKeyToIndex: Map<string, number>; // 0-based col index
  totalCols: number;
}

export interface SheetRowRecord<T> {
  sheetRowNumber: number; // 1-based sheet row number
  data: T;
}

/**
 * 非表示の 1行目 (Col_*) と A列 (Row_header) からテーブル構造を動的解決する。
 * 列入れ替え・行挿入・日本語ヘッダー名変更に耐性を持つ。
 */
export function resolveTableLayout(
  values: readonly (readonly unknown[])[],
): SheetTableLayout {
  if (values.length === 0) {
    throw new AppError(
      "SHEET_NOT_FOUND",
      "シートが空です。初期シート構築を実行してください。",
      false,
    );
  }

  const keyRow = values[0] ?? [];
  const colKeyToIndex = new Map<string, number>();
  for (let c = 0; c < keyRow.length; c++) {
    const cell = String(keyRow[c] ?? "").trim();
    if (cell.startsWith("Col_")) {
      colKeyToIndex.set(cell, c);
    }
  }

  let headerRowIndex = values.findIndex(
    (row) => String(row[0] ?? "").trim() === ROW_HEADER_ANCHOR,
  );
  if (headerRowIndex < 0) {
    headerRowIndex = 1;
  }

  return {
    headerRowIndex,
    colKeyToIndex,
    totalCols: Math.max(keyRow.length, 1),
  };
}

export function readTableValues(sheet: GoogleAppsScript.Spreadsheet.Sheet): {
  values: unknown[][];
  layout: SheetTableLayout;
} {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow === 0 || lastCol === 0) {
    return {
      values: [],
      layout: { headerRowIndex: 1, colKeyToIndex: new Map(), totalCols: 1 },
    };
  }
  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const layout = resolveTableLayout(values);
  return { values, layout };
}

export function buildRowArrayFromColKeys(
  layout: SheetTableLayout,
  entries: Record<string, unknown>,
  baseRow?: readonly unknown[],
): unknown[] {
  const row: unknown[] =
    baseRow != null
      ? [...baseRow]
      : Array.from({ length: layout.totalCols }, () => "");

  while (row.length < layout.totalCols) {
    row.push("");
  }

  for (const [colKey, value] of Object.entries(entries)) {
    const idx = layout.colKeyToIndex.get(colKey);
    if (idx != null) {
      row[idx] = value;
    }
  }
  return row;
}

/**
 * 1行追加時はフィルター耐性の高い appendRow、複数行時は容量確保の上 setValues で一括追記する。
 */
export function appendRowsBatched(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  rows: readonly unknown[][],
): number {
  if (rows.length === 0) return sheet.getLastRow();
  const numCols = rows[0]?.length ?? 1;
  const startRow = sheet.getLastRow() + 1;
  ensureSheetCapacity(sheet, startRow + rows.length - 1, numCols);

  if (rows.length === 1) {
    sheet.appendRow(rows[0] as unknown[]);
    return startRow;
  }

  sheet
    .getRange(startRow, 1, rows.length, numCols)
    .setValues(rows as unknown[][]);
  return startRow;
}

/**
 * 複数行の更新を連続する行ブロックにまとめて setValues の通信回数を最小化する。
 */
export function updateRowsBatched(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  updates: readonly { sheetRowNumber: number; values: unknown[] }[],
): void {
  if (updates.length === 0) return;
  const sorted = [...updates].sort(
    (a, b) => a.sheetRowNumber - b.sheetRowNumber,
  );

  let blockStart = sorted[0]?.sheetRowNumber ?? 1;
  let blockRows: unknown[][] = [sorted[0]?.values ?? []];

  const flushBlock = () => {
    const numCols = blockRows[0]?.length ?? 1;
    ensureSheetCapacity(sheet, blockStart + blockRows.length - 1, numCols);
    sheet
      .getRange(blockStart, 1, blockRows.length, numCols)
      .setValues(blockRows);
  };

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (item == null) continue;
    if (item.sheetRowNumber === blockStart + blockRows.length) {
      blockRows.push(item.values);
    } else {
      flushBlock();
      blockStart = item.sheetRowNumber;
      blockRows = [item.values];
    }
  }
  flushBlock();
}
