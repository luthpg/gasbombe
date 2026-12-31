import {
  DEFAULT_MASTERS,
  makeSheetRoleMarker,
  ROW_HEADER_ANCHOR,
  SHEET_DEFAULT_NAMES,
  SHEET_ROLE_MARKER_PREFIX,
} from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { runExclusive } from "~/server/lib/lock";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import { ASSET_COLUMNS, MASTER_COLUMNS } from "~/shared/schema";
import type { SheetRole } from "~/shared/types";
import { clearMasterCache, listMasters } from "./master-repository";
import { ensureSheetCapacity, trimEmptyEdges } from "./quota-guard";
import {
  columnToLetter,
  enforcePlainTextRangeFormat,
  enforcePlainTextSheetFormat,
  sanitizeSheetCellValue,
} from "./sheet-client";
import {
  getRequiredColKeysForRole,
  getRoleColumns,
  getSavedSheetIdMap,
  resolveSheet,
  saveSheetIdMap,
} from "./sheet-registry";

function hasAnyCellContent(sheet: GoogleAppsScript.Spreadsheet.Sheet): boolean {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow === 0 || lastCol === 0) return false;
  const sample = sheet
    .getRange(1, 1, Math.min(lastRow, 3), Math.min(lastCol, 5))
    .getValues();
  return sample.some((row) =>
    row.some((cell) => String(cell ?? "").trim() !== ""),
  );
}

function getOrCreateSheetForRole(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
  role: SheetRole,
): GoogleAppsScript.Spreadsheet.Sheet {
  try {
    return resolveSheet(role, ss);
  } catch (err) {
    // AMBIGUOUS_SHEET_MAPPING や予期しないエラーは握り潰さず安全停止
    if (!(err instanceof AppError) || err.code !== "SHEET_NOT_FOUND") {
      throw err;
    }
    const defaultName = SHEET_DEFAULT_NAMES[role];
    const existingByName = ss.getSheetByName(defaultName);
    let sheet: GoogleAppsScript.Spreadsheet.Sheet;

    if (existingByName != null) {
      const a1 = String(existingByName.getRange(1, 1).getValue() ?? "").trim();
      const expectedMarker = makeSheetRoleMarker(role);
      const isDifferentRole =
        a1.startsWith(SHEET_ROLE_MARKER_PREFIX) && a1 !== expectedMarker;
      if (isDifferentRole) {
        throw new AppError(
          "VALIDATION_ERROR",
          `既定名シート "${defaultName}" は別ロール (${a1}) として使用されています。設定画面から対象シートを指定してください。`,
          false,
        );
      }
      if (a1 !== expectedMarker && hasAnyCellContent(existingByName)) {
        const lastCol = Math.max(existingByName.getLastColumn(), 1);
        const keyRow =
          existingByName.getRange(1, 1, 1, lastCol).getValues()[0] ?? [];
        const existingKeys = new Set(
          keyRow
            .map((c) => String(c ?? "").trim())
            .filter((k) => k.startsWith("Col_")),
        );
        const required = getRequiredColKeysForRole(role);
        const hasRequired = required.every((k) => existingKeys.has(k));
        if (!hasRequired) {
          throw new AppError(
            "INVALID_LAYOUT",
            `既存の同名シート "${defaultName}" に別データが含まれています（必須列 ${required.join(", ")} 不足）。データ保護のため自動上書きを中止しました。`,
            false,
          );
        }
      }
      sheet = existingByName;
    } else {
      sheet = ss.insertSheet(defaultName);
    }

    const idMap = getSavedSheetIdMap();
    saveSheetIdMap({ ...idMap, [role]: sheet.getSheetId() });
    return sheet;
  }
}

/**
 * 既存シートに Col_* が存在する場合は既存列順とラベルを維持し、不足 Col_* 列のみ末尾に追記する冪等修復。
 */
function initializeHeaderLayout(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  role: SheetRole,
  columns: readonly { colKey: string; label: string; width?: number }[],
  plainTextAllCells: boolean,
): Map<string, number> {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  const marker = makeSheetRoleMarker(role);

  const existingKeyToIndex = new Map<string, number>();
  let existingRow1: unknown[] = [];
  let existingRow2: unknown[] = [];

  if (lastRow >= 1 && lastCol >= 1) {
    existingRow1 = sheet.getRange(1, 1, 1, lastCol).getValues()[0] ?? [];
    for (let c = 0; c < existingRow1.length; c++) {
      const k = String(existingRow1[c] ?? "").trim();
      if (k.startsWith("Col_") && !existingKeyToIndex.has(k)) {
        existingKeyToIndex.set(k, c);
      }
    }
    if (lastRow >= 2) {
      existingRow2 = sheet.getRange(2, 1, 1, lastCol).getValues()[0] ?? [];
    }
  }

  let totalCols: number;
  let keyRow: string[];
  let labelRow: string[];

  if (existingKeyToIndex.size > 0) {
    // 既存列順・既存ラベルを完全に保持し、不足している Col_* だけ末尾に追記する
    keyRow = existingRow1.map((c) => sanitizeSheetCellValue(c));
    labelRow = Array.from({ length: keyRow.length }, (_, i) =>
      sanitizeSheetCellValue(existingRow2[i] ?? ""),
    );
    keyRow[0] = sanitizeSheetCellValue(marker);
    if (String(labelRow[0] ?? "").trim() === "") {
      labelRow[0] = ROW_HEADER_ANCHOR;
    }

    for (const col of columns) {
      if (!existingKeyToIndex.has(col.colKey)) {
        const newIdx = keyRow.length;
        keyRow.push(sanitizeSheetCellValue(col.colKey));
        labelRow.push(sanitizeSheetCellValue(col.label));
        existingKeyToIndex.set(col.colKey, newIdx);
      }
    }
    totalCols = keyRow.length;
  } else {
    totalCols = columns.length + 1;
    keyRow = [
      sanitizeSheetCellValue(marker),
      ...columns.map((c) => sanitizeSheetCellValue(c.colKey)),
    ];
    labelRow = [
      ROW_HEADER_ANCHOR,
      ...columns.map((c) => sanitizeSheetCellValue(c.label)),
    ];
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (col != null) {
        existingKeyToIndex.set(col.colKey, i + 1);
      }
    }
  }

  ensureSheetCapacity(sheet, 2, totalCols);

  if (plainTextAllCells) {
    enforcePlainTextSheetFormat(
      sheet,
      sheet.getMaxRows(),
      sheet.getMaxColumns(),
    );
  }

  const headerAllRange = sheet.getRange(1, 1, 2, totalCols);
  enforcePlainTextRangeFormat(headerAllRange);
  headerAllRange.setValues([keyRow, labelRow]);

  sheet.hideRows(1);
  sheet.hideColumns(1);
  sheet.setFrozenRows(2);

  const headerLabelRange = sheet.getRange(2, 2, 1, Math.max(totalCols - 1, 1));
  headerLabelRange.setFontWeight("bold");
  headerLabelRange.setBackground("#eef2ff");

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (col?.width == null) continue;
    const idx = existingKeyToIndex.get(col.colKey);
    if (idx != null) {
      sheet.setColumnWidth(idx + 1, col.width);
    }
  }

  return existingKeyToIndex;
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

/**
 * Records と Masters の実 Col_* 位置を動的解決し、列入れ替え・26列超に耐える View_Assets 数式を構築する。
 */
function setupViewAssetsFormula(
  recordsSheet: GoogleAppsScript.Spreadsheet.Sheet,
  mastersSheet: GoogleAppsScript.Spreadsheet.Sheet,
  viewSheet: GoogleAppsScript.Spreadsheet.Sheet,
  recordsKeyToIndex: Map<string, number>,
  mastersKeyToIndex: Map<string, number>,
): void {
  const viewColumns = getRoleColumns("view_assets");
  const viewKeyToIndex = initializeHeaderLayout(
    viewSheet,
    "view_assets",
    viewColumns,
    false, // View_Assets は数式評価シートのためデータ領域の書式 "@" 強制を行わない
  );

  const recName = recordsSheet.getName().replace(/'/g, "''");
  const mstName = mastersSheet.getName().replace(/'/g, "''");
  const recIdIdx = recordsKeyToIndex.get("Col_id");
  const recIdLetter = recIdIdx != null ? columnToLetter(recIdIdx + 1) : null;

  const row3FormulaByColIdx = new Map<number, string>();

  // 1. Records の各 Col_* を View_Assets 側の対応列へ動的にミラーする（列入れ替え・26列超対応）
  // 空行・任意空欄が ARRAYFORMULA で数値 0 に評価されないよう空セルガードを付与する
  for (const col of ASSET_COLUMNS) {
    const recIdx = recordsKeyToIndex.get(col.colKey);
    const viewIdx = viewKeyToIndex.get(col.colKey);
    if (recIdx == null || viewIdx == null) continue;
    const recColLetter = columnToLetter(recIdx + 1);
    const formula =
      recIdLetter != null
        ? recColLetter === recIdLetter
          ? `=ARRAYFORMULA(IF('${recName}'!${recIdLetter}3:${recIdLetter}="","",'${recName}'!${recColLetter}3:${recColLetter}))`
          : `=ARRAYFORMULA(IF(('${recName}'!${recIdLetter}3:${recIdLetter}="")+('${recName}'!${recColLetter}3:${recColLetter}=""),"",'${recName}'!${recColLetter}3:${recColLetter}))`
        : `=ARRAYFORMULA('${recName}'!${recColLetter}3:${recColLetter})`;
    row3FormulaByColIdx.set(viewIdx, formula);
  }

  // 2. Masters の Col_masterType / Col_code / Col_label を動的解決して VLOOKUP 結合式を構築
  const viewIdIdx = viewKeyToIndex.get("Col_id");
  const mstTypeIdx = mastersKeyToIndex.get("Col_masterType");
  const mstCodeIdx = mastersKeyToIndex.get("Col_code");
  const mstLabelIdx = mastersKeyToIndex.get("Col_label");
  if (
    viewIdIdx != null &&
    mstTypeIdx != null &&
    mstCodeIdx != null &&
    mstLabelIdx != null
  ) {
    const idLetter = columnToLetter(viewIdIdx + 1);
    const mstTypeLetter = columnToLetter(mstTypeIdx + 1);
    const mstCodeLetter = columnToLetter(mstCodeIdx + 1);
    const mstLabelLetter = columnToLetter(mstLabelIdx + 1);

    const lookupSpecs: {
      sourceColKey: string;
      labelColKey: string;
      masterType: string;
    }[] = [
      {
        sourceColKey: "Col_category",
        labelColKey: "Col_categoryLabel",
        masterType: "category",
      },
      {
        sourceColKey: "Col_subCategory",
        labelColKey: "Col_subCategoryLabel",
        masterType: "sub_category",
      },
      {
        sourceColKey: "Col_status",
        labelColKey: "Col_statusLabel",
        masterType: "status",
      },
      {
        sourceColKey: "Col_location",
        labelColKey: "Col_locationLabel",
        masterType: "location",
      },
    ];

    for (const spec of lookupSpecs) {
      const srcViewIdx = viewKeyToIndex.get(spec.sourceColKey);
      const lblViewIdx = viewKeyToIndex.get(spec.labelColKey);
      if (srcViewIdx == null || lblViewIdx == null) continue;
      const srcLetter = columnToLetter(srcViewIdx + 1);
      const formula = `=ARRAYFORMULA(IF(${idLetter}3:${idLetter}="","",IFERROR(VLOOKUP("${spec.masterType}:"&${srcLetter}3:${srcLetter},{'${mstName}'!${mstTypeLetter}3:${mstTypeLetter}&":"&'${mstName}'!${mstCodeLetter}3:${mstCodeLetter},'${mstName}'!${mstLabelLetter}3:${mstLabelLetter}},2,FALSE),${srcLetter}3:${srcLetter})))`;
      row3FormulaByColIdx.set(lblViewIdx, formula);
    }
  }

  if (row3FormulaByColIdx.size > 0) {
    const sortedIndices = [...row3FormulaByColIdx.keys()].sort((a, b) => a - b);
    const runs: Array<{ startColIdx: number; formulas: string[] }> = [];
    for (const colIdx of sortedIndices) {
      const formula = row3FormulaByColIdx.get(colIdx);
      if (formula == null) continue;
      const lastRun = runs[runs.length - 1];
      if (
        lastRun != null &&
        lastRun.startColIdx + lastRun.formulas.length === colIdx
      ) {
        lastRun.formulas.push(formula);
      } else {
        runs.push({ startColIdx: colIdx, formulas: [formula] });
      }
    }
    for (const run of runs) {
      viewSheet
        .getRange(3, run.startColIdx + 1, 1, run.formulas.length)
        .setFormulas([run.formulas]);
    }
  }
}

/**
 * ロック取得済みコンテキスト内で呼び出す初期シート構築・冪等修復処理。
 */
export function setupSheetsUnlocked(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
): { initializedRoles: SheetRole[] } {
  const recordsSheet = getOrCreateSheetForRole(ss, "records");
  const mastersSheet = getOrCreateSheetForRole(ss, "masters");
  const viewSheet = getOrCreateSheetForRole(ss, "view_assets");
  const auditSheet = getOrCreateSheetForRole(ss, "audit_logs");
  const errorSheet = getOrCreateSheetForRole(ss, "error_logs");

  const recordsKeyToIndex = initializeHeaderLayout(
    recordsSheet,
    "records",
    getRoleColumns("records"),
    true,
  );
  const mastersKeyToIndex = initializeHeaderLayout(
    mastersSheet,
    "masters",
    getRoleColumns("masters"),
    true,
  );
  initializeHeaderLayout(
    auditSheet,
    "audit_logs",
    getRoleColumns("audit_logs"),
    true,
  );
  initializeHeaderLayout(
    errorSheet,
    "error_logs",
    getRoleColumns("error_logs"),
    true,
  );

  // Masters が空なら初期サンプルマスタを既存列構成に合わせて投入（全セル文字列書式 "@"）
  if (mastersSheet.getLastRow() <= 2) {
    const colCount = Math.max(
      mastersSheet.getLastColumn(),
      MASTER_COLUMNS.length + 1,
    );
    const rows: string[][] = DEFAULT_MASTERS.map((m) => {
      const row: string[] = Array.from({ length: colCount }, () => "");
      const setCol = (key: string, val: unknown) => {
        const idx = mastersKeyToIndex.get(key);
        if (idx != null && idx < colCount) {
          row[idx] = sanitizeSheetCellValue(val);
        }
      };
      setCol("Col_masterType", m.masterType);
      setCol("Col_code", m.code);
      setCol("Col_label", m.label);
      setCol("Col_parentCode", m.parentCode);
      setCol("Col_sortOrder", String(m.sortOrder));
      setCol("Col_isActive", String(m.isActive));
      return row;
    });
    ensureSheetCapacity(mastersSheet, 2 + rows.length, colCount);
    const dataRange = mastersSheet.getRange(3, 1, rows.length, colCount);
    enforcePlainTextRangeFormat(dataRange);
    dataRange.setValues(rows);
  }

  setupViewAssetsFormula(
    recordsSheet,
    mastersSheet,
    viewSheet,
    recordsKeyToIndex,
    mastersKeyToIndex,
  );

  applyWarningProtection(
    recordsSheet,
    "sheet-db: 正本台帳（Web アプリ経由で更新してください）",
  );
  applyWarningProtection(viewSheet, "sheet-db: 参照専用ビューシート");
  applyWarningProtection(auditSheet, "sheet-db: 監査ログ（追記専用）");
  applyWarningProtection(errorSheet, "sheet-db: エラーログ（追記専用）");

  syncDataValidationsUnlocked(ss);
  trimEmptyEdges(ss, 30, [recordsSheet, mastersSheet, auditSheet, errorSheet]);
  clearMasterCache(ss.getId());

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
 * 初期シート（Records / Masters / View_Assets / AuditLogs / ErrorLogs）を構築・修復し、
 * 全 DB セル書式 "@" 統一・シート保護・データ入力規則を設定する。
 */
export function setupSheets(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): { initializedRoles: SheetRole[] } {
  return runExclusive(() => setupSheetsUnlocked(ss));
}

/**
 * Masters シートの有効値から Records シートのデータ入力規則（プルダウン）を同期する（内部・無ロック）。
 */
export function syncDataValidationsUnlocked(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
): { syncedColumns: string[] } {
  const recordsSheet = resolveSheet("records", ss);
  const masters = listMasters(ss, true);

  const codesByType = new Map<string, string[]>();
  for (const m of masters) {
    if (!m.isActive) continue;
    const list = codesByType.get(m.masterType) ?? [];
    list.push(m.code);
    codesByType.set(m.masterType, list);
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
      // biome-ignore lint/plugin/@ciderjs/gasalarm/no-api-in-loop: 非連続4列のマスター入力規則のみ更新（全列一括更新は他列のユーザー入力規則を上書きする恐れがあるため）
      recordsSheet.getRange(3, c + 1, targetRows, 1).setDataValidation(rule);
      syncedColumns.push(colKey);
    } catch {
      // モック環境等で未実装の場合はスキップ
    }
  }

  return { syncedColumns };
}

/**
 * Masters シートの有効値から Records シートのデータ入力規則（プルダウン）を同期する。
 */
export function syncDataValidations(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): { syncedColumns: string[] } {
  return runExclusive(() => syncDataValidationsUnlocked(ss));
}
