import {
  DEFAULT_MASTERS,
  makeSheetRoleMarker,
  ROW_HEADER_ANCHOR,
  SHEET_DEFAULT_NAMES,
} from "~/server/config/sheets";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import {
  ASSET_COLUMNS,
  AUDIT_LOG_COLUMNS,
  ERROR_LOG_COLUMNS,
  MASTER_COLUMNS,
} from "~/shared/schema";
import type { SheetRole } from "~/shared/types";
import { clearMasterCache } from "./master-repository";
import { ensureSheetCapacity, trimEmptyEdges } from "./quota-guard";
import {
  getSavedSheetIdMap,
  resolveSheet,
  saveSheetIdMap,
} from "./sheet-registry";

function getOrCreateSheetForRole(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
  role: SheetRole,
): GoogleAppsScript.Spreadsheet.Sheet {
  try {
    return resolveSheet(role, ss);
  } catch {
    const defaultName = SHEET_DEFAULT_NAMES[role];
    const existingByName = ss.getSheetByName(defaultName);
    const sheet = existingByName ?? ss.insertSheet(defaultName);
    const idMap = getSavedSheetIdMap();
    saveSheetIdMap({ ...idMap, [role]: sheet.getSheetId() });
    return sheet;
  }
}

function initializeHeaderLayout(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  role: SheetRole,
  columns: readonly { colKey: string; label: string; width?: number }[],
): void {
  const totalCols = columns.length + 1; // +1 for hidden Col A
  if (sheet.getMaxColumns() < totalCols) {
    sheet.insertColumnsAfter(
      sheet.getMaxColumns(),
      totalCols - sheet.getMaxColumns(),
    );
  }

  const keyRow = [makeSheetRoleMarker(role), ...columns.map((c) => c.colKey)];
  const labelRow = [ROW_HEADER_ANCHOR, ...columns.map((c) => c.label)];

  sheet.getRange(1, 1, 2, totalCols).setValues([keyRow, labelRow]);

  // 1行目（Col_*）と A列（Row_header）を非表示
  sheet.hideRows(1);
  sheet.hideColumns(1);
  sheet.setFrozenRows(2);

  // ヘッダー装飾
  const headerRange = sheet.getRange(2, 2, 1, columns.length);
  headerRange.setFontWeight("bold");
  headerRange.setBackground("#eef2ff");

  for (let i = 0; i < columns.length; i++) {
    const width = columns[i]?.width;
    if (width != null) {
      sheet.setColumnWidth(i + 2, width);
    }
  }
}

function applyWarningProtection(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  description: string,
): void {
  try {
    const existing = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    if (existing.length > 0) return;
    const protection = sheet.protect().setDescription(description);
    protection.setWarningOnly(true);
  } catch {
    // テストモックや権限制約時はスキップ
  }
}

function setupViewAssetsFormula(
  recordsSheet: GoogleAppsScript.Spreadsheet.Sheet,
  mastersSheet: GoogleAppsScript.Spreadsheet.Sheet,
  viewSheet: GoogleAppsScript.Spreadsheet.Sheet,
): void {
  const viewColumns = [
    ...ASSET_COLUMNS.map((c) => ({
      colKey: c.colKey,
      label: c.label,
      width: c.width,
    })),
    { colKey: "Col_categoryLabel", label: "大分類名", width: 130 },
    { colKey: "Col_subCategoryLabel", label: "小分類名", width: 150 },
    { colKey: "Col_statusLabel", label: "ステータス名", width: 120 },
    { colKey: "Col_locationLabel", label: "保管場所名", width: 150 },
  ];

  initializeHeaderLayout(viewSheet, "view_assets", viewColumns);

  const recName = recordsSheet.getName().replace(/'/g, "''");
  const mstName = mastersSheet.getName().replace(/'/g, "''");
  const lastAssetColLetter = String.fromCharCode(65 + ASSET_COLUMNS.length);

  // Records の全列をミラーしつつ、Masters から表示名を VLOOKUP 結合する数式
  const baseFormula = `=ARRAYFORMULA('${recName}'!B3:${lastAssetColLetter})`;
  viewSheet.getRange(3, 2).setFormula(baseFormula);

  const labelStartCol = ASSET_COLUMNS.length + 2;
  const lookupFormulas = [
    `=ARRAYFORMULA(IF(B3:B="","",IFERROR(VLOOKUP("category:"&E3:E,{'${mstName}'!B3:B&":"&'${mstName}'!C3:C,'${mstName}'!D3:D},2,FALSE),E3:E)))`,
    `=ARRAYFORMULA(IF(B3:B="","",IFERROR(VLOOKUP("sub_category:"&F3:F,{'${mstName}'!B3:B&":"&'${mstName}'!C3:C,'${mstName}'!D3:D},2,FALSE),F3:F)))`,
    `=ARRAYFORMULA(IF(B3:B="","",IFERROR(VLOOKUP("status:"&H3:H,{'${mstName}'!B3:B&":"&'${mstName}'!C3:C,'${mstName}'!D3:D},2,FALSE),H3:H)))`,
    `=ARRAYFORMULA(IF(B3:B="","",IFERROR(VLOOKUP("location:"&J3:J,{'${mstName}'!B3:B&":"&'${mstName}'!C3:C,'${mstName}'!D3:D},2,FALSE),J3:J)))`,
  ];

  for (let i = 0; i < lookupFormulas.length; i++) {
    viewSheet
      .getRange(3, labelStartCol + i)
      .setFormula(lookupFormulas[i] as string);
  }
}

/**
 * 初期シート（Records / Masters / View_Assets / AuditLogs / ErrorLogs）を構築・修復し、
 * シート保護とデータ入力規則を設定する。
 */
export function setupSheets(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): { initializedRoles: SheetRole[] } {
  const recordsSheet = getOrCreateSheetForRole(ss, "records");
  const mastersSheet = getOrCreateSheetForRole(ss, "masters");
  const viewSheet = getOrCreateSheetForRole(ss, "view_assets");
  const auditSheet = getOrCreateSheetForRole(ss, "audit_logs");
  const errorSheet = getOrCreateSheetForRole(ss, "error_logs");

  initializeHeaderLayout(recordsSheet, "records", ASSET_COLUMNS);
  initializeHeaderLayout(mastersSheet, "masters", MASTER_COLUMNS);
  initializeHeaderLayout(auditSheet, "audit_logs", AUDIT_LOG_COLUMNS);
  initializeHeaderLayout(errorSheet, "error_logs", ERROR_LOG_COLUMNS);

  // Masters が空なら初期サンプルマスタを投入
  if (mastersSheet.getLastRow() <= 2) {
    const rows = DEFAULT_MASTERS.map((m) => [
      "",
      m.masterType,
      m.code,
      m.label,
      m.parentCode,
      m.sortOrder,
      m.isActive,
    ]);
    ensureSheetCapacity(
      mastersSheet,
      2 + rows.length,
      MASTER_COLUMNS.length + 1,
    );
    mastersSheet
      .getRange(3, 1, rows.length, MASTER_COLUMNS.length + 1)
      .setValues(rows);
  }

  setupViewAssetsFormula(recordsSheet, mastersSheet, viewSheet);

  applyWarningProtection(
    recordsSheet,
    "sheet-db: 正本台帳（アプリ経由で更新してください）",
  );
  applyWarningProtection(viewSheet, "sheet-db: 参照専用ビューシート");
  applyWarningProtection(auditSheet, "sheet-db: 監査ログ（追記専用）");
  applyWarningProtection(errorSheet, "sheet-db: エラーログ（追記専用）");

  syncDataValidations(ss);
  trimEmptyEdges(ss, 30);
  clearMasterCache();

  return {
    initializedRoles: [
      "records",
      "masters",
      "view_assets",
      "audit_logs",
      "error_logs",
    ],
  };
}

/**
 * Masters シートの有効値から Records シートのデータ入力規則（プルダウン）を同期する。
 */
export function syncDataValidations(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): { syncedColumns: string[] } {
  const recordsSheet = resolveSheet("records", ss);
  const mastersSheet = resolveSheet("masters", ss);

  const lastMasterRow = mastersSheet.getLastRow();
  const masterRows =
    lastMasterRow > 2
      ? mastersSheet
          .getRange(3, 2, lastMasterRow - 2, MASTER_COLUMNS.length)
          .getValues()
      : [];

  const codesByType = new Map<string, string[]>();
  for (const row of masterRows) {
    const type = String(row[0] ?? "").trim();
    const code = String(row[1] ?? "").trim();
    const active = row[5] !== false && String(row[5]).toLowerCase() !== "false";
    if (!type || !code || !active) continue;
    const list = codesByType.get(type) ?? [];
    list.push(code);
    codesByType.set(type, list);
  }

  const colMap: Record<string, string> = {
    Col_category: "category",
    Col_subCategory: "sub_category",
    Col_status: "status",
    Col_location: "location",
  };

  const keyRow =
    recordsSheet
      .getRange(1, 1, 1, Math.max(recordsSheet.getLastColumn(), 1))
      .getValues()[0] ?? [];

  const syncedColumns: string[] = [];
  const targetRows = Math.max(recordsSheet.getMaxRows() - 2, 1);

  for (let c = 0; c < keyRow.length; c++) {
    const colKey = String(keyRow[c] ?? "").trim();
    const masterType = colMap[colKey];
    if (masterType == null) continue;
    const codes = codesByType.get(masterType) ?? [];
    if (codes.length === 0) continue;

    try {
      const rule = SpreadsheetApp.newDataValidation()
        .requireValueInList(codes, true)
        .setAllowInvalid(false)
        .build();
      recordsSheet.getRange(3, c + 1, targetRows, 1).setDataValidation(rule);
      syncedColumns.push(colKey);
    } catch {
      // モック環境等で未実装の場合はスキップ
    }
  }

  return { syncedColumns };
}
