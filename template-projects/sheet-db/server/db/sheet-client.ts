import { ROW_HEADER_ANCHOR } from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { ensureSheetCapacity } from "./quota-guard";

const FORMULA_PREFIX_REGEX = /^\s*[=+\-@\t\r]/;
const PLAIN_TEXT_FORMAT = "@";

export interface SheetTableLayout {
  headerRowIndex: number; // 0-based index in values[][]
  colKeyToIndex: Map<string, number>; // 0-based col index
  totalCols: number;
}

export interface SheetRowRecord<T> {
  sheetRowNumber: number; // 1-based sheet row number
  data: T;
}

export interface ResolveLayoutOptions {
  requiredColKeys?: readonly string[];
}

export interface ReadTableOptions extends ResolveLayoutOptions {
  /** 読み込み後にシート使用範囲の書式を文字列 ("@") に強制リセットする（既定: true、View_Assets は false） */
  enforcePlainText?: boolean;
}

/**
 * 1-based の列番号を A1 表記の列文字へ変換する（26列超の AA, AB... に対応）。
 */
export function columnToLetter(colNumber: number): string {
  let n = Math.floor(colNumber);
  if (n <= 0) {
    throw new AppError(
      "INVALID_LAYOUT",
      `不正な列番号です: ${colNumber}`,
      false,
    );
  }
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

/**
 * DB シート書き込み用にセル値を文字列へ正規化し、数式インジェクション文字へ `'` を前置する。
 * Google Sheets 実機では `'` はエスケープ文字として消費され、`"00123"` や `"=..."` がそのまま文字列保持される。
 */
export function sanitizeSheetCellValue(value: unknown): string {
  if (value == null) return "";
  const str = String(value);
  if (str === "") return "";
  if (FORMULA_PREFIX_REGEX.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * 指定範囲のセル表示書式を文字列（プレーンテキスト `"@"`）へ強制統一する。
 */
export function enforcePlainTextRangeFormat(
  range: GoogleAppsScript.Spreadsheet.Range,
): void {
  range.setNumberFormat(PLAIN_TEXT_FORMAT);
}

/**
 * シート全体（または指定行数・列数）のセル表示書式を文字列 `"@"` に統一する。
 */
export function enforcePlainTextSheetFormat(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  numRows: number = sheet.getMaxRows(),
  numCols: number = sheet.getMaxColumns(),
): void {
  const safeRows = Math.max(1, numRows);
  const safeCols = Math.max(1, numCols);
  sheet.getRange(1, 1, safeRows, safeCols).setNumberFormat(PLAIN_TEXT_FORMAT);
}

/**
 * 非表示の 1行目 (Col_*) と A列 (Row_header) からテーブル構造を動的解決する。
 * 列入れ替え・行挿入・日本語ヘッダー名変更に耐性を持つ。
 */
export function resolveTableLayout(
  values: readonly (readonly unknown[])[],
  options: ResolveLayoutOptions = {},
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
  const duplicateKeys: string[] = [];

  for (let c = 0; c < keyRow.length; c++) {
    const cell = String(keyRow[c] ?? "").trim();
    if (!cell.startsWith("Col_")) continue;
    if (colKeyToIndex.has(cell)) {
      duplicateKeys.push(cell);
    } else {
      colKeyToIndex.set(cell, c);
    }
  }

  if (duplicateKeys.length > 0) {
    throw new AppError(
      "INVALID_LAYOUT",
      `シートの 1 行目に重複した列キーがあります: ${duplicateKeys.join(", ")}`,
      false,
      { duplicateKeys },
    );
  }

  if (options.requiredColKeys != null) {
    const missing = options.requiredColKeys.filter(
      (k) => !colKeyToIndex.has(k),
    );
    if (missing.length > 0) {
      throw new AppError(
        "INVALID_LAYOUT",
        `シートに必須の列キーが不足しています: ${missing.join(", ")}。設定画面から「初期構築 / 修復」を確認してください。`,
        false,
        { missing },
      );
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

/**
 * 全行を読まずにヘッダー構造（1行目 Col_* + 先頭最大10行の A列 Row_header）のみを高速解決する。
 */
export function readTableLayoutOnly(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  options: ResolveLayoutOptions = {},
): SheetTableLayout {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow === 0 || lastCol === 0) {
    throw new AppError(
      "SHEET_NOT_FOUND",
      `シート "${sheet.getName()}" が空です。初期シート構築を実行してください。`,
      false,
    );
  }
  const probeRows = Math.min(lastRow, 10);
  const values = sheet.getRange(1, 1, probeRows, lastCol).getValues();
  return resolveTableLayout(values, options);
}

/**
 * テーブル全行を取得する。
 * DB シート（enforcePlainText: true）では、既存 Date 化セルのシリアル数値化を避けるため
 * getValues() 読み取り直後に使用範囲の書式を `"@"` へ強制リセットする。
 */
export function readTableValues(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  options: ReadTableOptions = {},
): {
  values: unknown[][];
  layout: SheetTableLayout;
} {
  const { enforcePlainText = true, requiredColKeys } = options;
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow === 0 || lastCol === 0) {
    if (requiredColKeys != null && requiredColKeys.length > 0) {
      throw new AppError(
        "INVALID_LAYOUT",
        `シート "${sheet.getName()}" が空のため必須列 (${requiredColKeys.join(", ")}) を解決できません。`,
        false,
      );
    }
    return {
      values: [],
      layout: { headerRowIndex: 1, colKeyToIndex: new Map(), totalCols: 1 },
    };
  }
  const range = sheet.getRange(1, 1, lastRow, lastCol);
  const values = range.getValues();
  if (enforcePlainText) {
    enforcePlainTextRangeFormat(range);
  }
  const layout = resolveTableLayout(values, { requiredColKeys });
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

function normalizeMatrixForWrite(
  rows: readonly (readonly unknown[])[],
  numCols: number,
): string[][] {
  return rows.map((row) => {
    const line: string[] = Array.from({ length: numCols }, (_, c) =>
      sanitizeSheetCellValue(row[c]),
    );
    return line;
  });
}

/**
 * DB シートへ安全に追記する（1行時も appendRow() は使わず書式 "@" 強制 + 無害化 setValues に統一）。
 */
export function appendRowsBatched(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  rows: readonly (readonly unknown[])[],
): number {
  if (rows.length === 0) return sheet.getLastRow();
  const numCols = Math.max(
    ...rows.map((r) => r.length),
    sheet.getLastColumn(),
    1,
  );
  const startRow = sheet.getLastRow() + 1;
  ensureSheetCapacity(sheet, startRow + rows.length - 1, numCols);

  const range = sheet.getRange(startRow, 1, rows.length, numCols);
  enforcePlainTextRangeFormat(range);
  range.setValues(normalizeMatrixForWrite(rows, numCols));
  return startRow;
}

/**
 * 複数行の更新を連続する行ブロックにまとめて setNumberFormat("@") + setValues で書き込む。
 */
export function updateRowsBatched(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  updates: readonly { sheetRowNumber: number; values: readonly unknown[] }[],
): void {
  if (updates.length === 0) return;
  const sorted = [...updates].sort(
    (a, b) => a.sheetRowNumber - b.sheetRowNumber,
  );

  let blockStart = sorted[0]?.sheetRowNumber ?? 1;
  let blockRows: (readonly unknown[])[] = [sorted[0]?.values ?? []];

  const flushBlock = () => {
    const numCols = Math.max(
      ...blockRows.map((r) => r.length),
      sheet.getLastColumn(),
      1,
    );
    ensureSheetCapacity(sheet, blockStart + blockRows.length - 1, numCols);
    const range = sheet.getRange(blockStart, 1, blockRows.length, numCols);
    enforcePlainTextRangeFormat(range);
    range.setValues(normalizeMatrixForWrite(blockRows, numCols));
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
