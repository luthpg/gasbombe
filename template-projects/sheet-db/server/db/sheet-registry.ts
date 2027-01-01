import {
  makeSheetRoleMarker,
  PROPERTY_KEYS,
  SHEET_DEFAULT_NAMES,
  SHEET_ROLE_MARKER_PREFIX,
  SHEET_ROLES,
} from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { createPropertyStore } from "~/server/lib/proxy-properties";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import {
  ASSET_COLUMNS,
  AUDIT_LOG_COLUMNS,
  ERROR_LOG_COLUMNS,
  MASTER_COLUMNS,
} from "~/shared/schema";
import type { SheetHealthItem, SheetRole } from "~/shared/types";
import {
  columnToLetter,
  enforcePlainTextRangeFormat,
  sanitizeSheetCellValue,
} from "./sheet-client";

export type SheetIdMap = Partial<Record<SheetRole, number>>;

const REQUIRED_ROLE_COLS: Record<SheetRole, readonly string[]> = {
  records: ["Col_id", "Col_version"],
  masters: ["Col_masterType", "Col_code"],
  view_assets: ["Col_id"],
  audit_logs: ["Col_logId", "Col_txId", "Col_action"],
  error_logs: ["Col_correlationId", "Col_errorCode"],
};

export function getRoleColumns(
  role: SheetRole,
): readonly { colKey: string; label: string; width?: number }[] {
  switch (role) {
    case "records":
      return ASSET_COLUMNS;
    case "masters":
      return MASTER_COLUMNS;
    case "audit_logs":
      return AUDIT_LOG_COLUMNS;
    case "error_logs":
      return ERROR_LOG_COLUMNS;
    case "view_assets":
      return [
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
  }
}

export function getRequiredColKeysForRole(role: SheetRole): readonly string[] {
  return REQUIRED_ROLE_COLS[role];
}

export function getSavedSheetIdMap(): SheetIdMap {
  const store = createPropertyStore("script");
  return store.getJson<SheetIdMap>(PROPERTY_KEYS.SHEET_ID_MAP, {});
}

export function saveSheetIdMap(map: SheetIdMap): void {
  const store = createPropertyStore("script");
  store.setJson(PROPERTY_KEYS.SHEET_ID_MAP, map);
}

export function clearSavedSheetIdMap(): void {
  const store = createPropertyStore("script");
  store.remove(PROPERTY_KEYS.SHEET_ID_MAP);
}

function readA1Marker(sheet: GoogleAppsScript.Spreadsheet.Sheet): string {
  return String(sheet.getRange(1, 1).getValue() ?? "").trim();
}

/**
 * 事後変更に強い 3 段階シート解決:
 * 1. ScriptProperties の sheetId -> ss.getSheetById(sheetId)（別ロールマーカーが付いていないことも確認）
 * 2. 全シートの A1 マーカー (__SHEET_ROLE__:<role>) スキャン（1件一致で自動修復、複数一致は AMBIGUOUS で安全停止）
 * 3. 見つからなければ SHEET_NOT_FOUND
 */
export function resolveSheet(
  role: SheetRole,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): GoogleAppsScript.Spreadsheet.Sheet {
  const idMap = getSavedSheetIdMap();
  const savedId = idMap[role];
  const expectedMarker = makeSheetRoleMarker(role);

  if (savedId != null) {
    const byId = ss.getSheetById(savedId);
    if (byId != null) {
      const a1 = readA1Marker(byId);
      const isDifferentRole =
        a1.startsWith(SHEET_ROLE_MARKER_PREFIX) && a1 !== expectedMarker;
      if (!isDifferentRole) {
        return byId;
      }
    }
  }

  const matched = ss
    .getSheets()
    // biome-ignore lint/plugin/@ciderjs/gasalarm/no-api-in-loop: IDマッピング欠損時の自己修復フォールバック（シート横断のA1読み取りはバッチ不可）
    .filter((sheet) => readA1Marker(sheet) === expectedMarker);

  if (matched.length === 1) {
    const healed = matched[0] as GoogleAppsScript.Spreadsheet.Sheet;
    saveSheetIdMap({ ...idMap, [role]: healed.getSheetId() });
    return healed;
  }

  if (matched.length > 1) {
    const names = matched.map((s) => s.getName()).join(", ");
    throw new AppError(
      "AMBIGUOUS_SHEET_MAPPING",
      `ロール "${role}" のマーカーを持つシートが複数見つかりました (${names})。設定画面から正本シートを指定してください。`,
      false,
      {
        role,
        candidates: matched.map((s) => ({
          sheetId: s.getSheetId(),
          name: s.getName(),
        })),
      },
    );
  }

  throw new AppError(
    "SHEET_NOT_FOUND",
    `ロール "${role}"（既定名: ${SHEET_DEFAULT_NAMES[role]}）のシートが見つかりません。設定画面から「初期シートを構築 / 修復」または「シート紐付け設定」を実行してください。`,
    false,
    { role },
  );
}

export function diagnoseSheets(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): SheetHealthItem[] {
  const idMap = getSavedSheetIdMap();
  const allSheets = ss.getSheets();
  const a1Cache = new Map<number, string>();
  const getCachedA1Marker = (
    sheet: GoogleAppsScript.Spreadsheet.Sheet,
  ): string => {
    const sheetId = sheet.getSheetId();
    const cached = a1Cache.get(sheetId);
    if (cached !== undefined) return cached;
    const a1 = readA1Marker(sheet);
    a1Cache.set(sheetId, a1);
    return a1;
  };

  return SHEET_ROLES.map((role) => {
    const boundSheetId = idMap[role] ?? null;
    const marker = makeSheetRoleMarker(role);

    if (boundSheetId != null) {
      const sheet = ss.getSheetById(boundSheetId);
      if (sheet != null) {
        const a1 = getCachedA1Marker(sheet);
        const isDifferentRole =
          a1.startsWith(SHEET_ROLE_MARKER_PREFIX) && a1 !== marker;
        if (!isDifferentRole) {
          const rows = sheet.getMaxRows();
          const cols = sheet.getMaxColumns();
          return {
            role,
            defaultName: SHEET_DEFAULT_NAMES[role],
            boundSheetId,
            resolvedSheetId: sheet.getSheetId(),
            resolvedSheetName: sheet.getName(),
            status: "OK",
            candidateSheetNames: [sheet.getName()],
            rowCount: rows,
            colCount: cols,
            cellCount: rows * cols,
          };
        }
      }
    }

    const matched = allSheets.filter((s) => getCachedA1Marker(s) === marker);

    if (matched.length === 1) {
      const sheet = matched[0] as GoogleAppsScript.Spreadsheet.Sheet;
      const rows = sheet.getMaxRows();
      const cols = sheet.getMaxColumns();
      return {
        role,
        defaultName: SHEET_DEFAULT_NAMES[role],
        boundSheetId,
        resolvedSheetId: sheet.getSheetId(),
        resolvedSheetName: sheet.getName(),
        status: "AUTO_HEALED",
        candidateSheetNames: [sheet.getName()],
        rowCount: rows,
        colCount: cols,
        cellCount: rows * cols,
      };
    }

    if (matched.length > 1) {
      return {
        role,
        defaultName: SHEET_DEFAULT_NAMES[role],
        boundSheetId,
        resolvedSheetId: null,
        resolvedSheetName: null,
        status: "AMBIGUOUS",
        candidateSheetNames: matched.map((s) => s.getName()),
        rowCount: 0,
        colCount: 0,
        cellCount: 0,
      };
    }

    return {
      role,
      defaultName: SHEET_DEFAULT_NAMES[role],
      boundSheetId,
      resolvedSheetId: null,
      resolvedSheetName: null,
      status: "MISSING",
      candidateSheetNames: [],
      rowCount: 0,
      colCount: 0,
      cellCount: 0,
    };
  });
}

function sheetHasAnyContent(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
): boolean {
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

/**
 * 事後変更（シート差し替え・年度切替・重複解消）のため、指定ロールのシート紐付けを更新する。
 * - 他ロールとのシート ID 重複を禁止
 * - 対象シートの別ロールマーカー衝突や必須 Col_* 欠落を検証
 * - 旧シートに同一ロールのマーカーが残っていればクリア
 */
export function rebindSheetRole(
  role: SheetRole,
  targetSheetId: number,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): { role: SheetRole; sheetId: number; sheetName: string } {
  const sheet = ss.getSheetById(targetSheetId);
  if (sheet == null) {
    throw new AppError(
      "SHEET_NOT_FOUND",
      `指定されたシート ID (${targetSheetId}) が見つかりません。`,
      false,
    );
  }

  const idMap = getSavedSheetIdMap();
  for (const otherRole of SHEET_ROLES) {
    if (otherRole !== role && idMap[otherRole] === targetSheetId) {
      throw new AppError(
        "VALIDATION_ERROR",
        `シート "${sheet.getName()}" は既に別ロール "${otherRole}" に割り当てられています。`,
        false,
      );
    }
  }

  const marker = makeSheetRoleMarker(role);
  const currentA1 = readA1Marker(sheet);
  if (currentA1.startsWith(SHEET_ROLE_MARKER_PREFIX) && currentA1 !== marker) {
    throw new AppError(
      "VALIDATION_ERROR",
      `シート "${sheet.getName()}" には既に別ロールのマーカー (${currentA1}) が設定されています。`,
      false,
    );
  }

  if (sheetHasAnyContent(sheet)) {
    const lastCol = Math.max(sheet.getLastColumn(), 1);
    const keyRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0] ?? [];
    const colKeys = new Set(
      keyRow
        .map((c) => String(c ?? "").trim())
        .filter((k) => k.startsWith("Col_")),
    );
    const required = getRequiredColKeysForRole(role);
    const missing = required.filter((k) => !colKeys.has(k));
    if (missing.length > 0) {
      throw new AppError(
        "INVALID_LAYOUT",
        `シート "${sheet.getName()}" にはロール "${role}" の必須列 (${missing.join(", ")}) がありません。`,
        false,
        { missing },
      );
    }
  }

  // 旧ロールマーカーを他シートから清掃し、AMBIGUOUS 化を防ぐ
  for (const otherSheet of ss.getSheets()) {
    if (otherSheet.getSheetId() === targetSheetId) continue;
    // biome-ignore lint/plugin/@ciderjs/gasalarm/no-api-in-loop: 手動再紐付け時の重複マーカー検査（シート横断のA1読み取りはバッチ不可）
    if (readA1Marker(otherSheet) === marker) {
      const clearCell = otherSheet.getRange(1, 1);
      enforcePlainTextRangeFormat(clearCell);
      // biome-ignore lint/plugin/@ciderjs/gasalarm/no-api-in-loop: 重複マーカーを持つ他シートの単発クリア（シート横断のバッチ書き込みは不可）
      clearCell.setValue("");
    }
  }

  const a1Range = sheet.getRange(1, 1);
  enforcePlainTextRangeFormat(a1Range);
  a1Range.setValue(sanitizeSheetCellValue(marker));
  saveSheetIdMap({ ...idMap, [role]: sheet.getSheetId() });

  return {
    role,
    sheetId: sheet.getSheetId(),
    sheetName: sheet.getName(),
  };
}

export function buildImportRangeFormula(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): string {
  const ssId = ss.getId();
  let viewName = SHEET_DEFAULT_NAMES.view_assets;
  try {
    viewName = resolveSheet("view_assets", ss).getName();
  } catch {
    // Fallback to default name before setup
  }
  const escaped = viewName.replace(/'/g, "''");
  const endColLetter = columnToLetter(getRoleColumns("view_assets").length + 1);
  return `=IMPORTRANGE("${ssId}", "'${escaped}'!B2:${endColLetter}")`;
}
