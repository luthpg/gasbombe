import {
  makeSheetRoleMarker,
  PROPERTY_KEYS,
  SHEET_DEFAULT_NAMES,
  SHEET_ROLES,
} from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { createPropertyStore } from "~/server/lib/proxy-properties";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import type { SheetHealthItem, SheetRole } from "~/shared/types";

export type SheetIdMap = Partial<Record<SheetRole, number>>;

export function getSavedSheetIdMap(): SheetIdMap {
  const store = createPropertyStore("document");
  return store.getJson<SheetIdMap>(PROPERTY_KEYS.SHEET_ID_MAP, {});
}

export function saveSheetIdMap(map: SheetIdMap): void {
  const store = createPropertyStore("document");
  store.setJson(PROPERTY_KEYS.SHEET_ID_MAP, map);
}

/**
 * 事後変更に強い 3 段階シート解決:
 * 1. DocumentProperties の sheetId -> ss.getSheetById(sheetId)
 * 2. 全シートの A1 マーカー (__SHEET_ROLE__:<role>) スキャン（1件一致で自動修復、複数一致は AMBIGUOUS で安全停止）
 * 3. 見つからなければ SHEET_NOT_FOUND
 */
export function resolveSheet(
  role: SheetRole,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): GoogleAppsScript.Spreadsheet.Sheet {
  const idMap = getSavedSheetIdMap();
  const savedId = idMap[role];

  if (savedId != null) {
    const byId = ss.getSheetById(savedId);
    if (byId != null) {
      return byId;
    }
  }

  const marker = makeSheetRoleMarker(role);
  const matched = ss.getSheets().filter((sheet) => {
    const a1 = sheet.getRange(1, 1).getValue();
    return String(a1 ?? "").trim() === marker;
  });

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
    `ロール "${role}"（既定名: ${SHEET_DEFAULT_NAMES[role]}）のシートが見つかりません。メニューから「初期シートを構築 / 修復」または「シート紐付け設定」を実行してください。`,
    false,
    { role },
  );
}

export function diagnoseSheets(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): SheetHealthItem[] {
  const idMap = getSavedSheetIdMap();
  const allSheets = ss.getSheets();

  return SHEET_ROLES.map((role) => {
    const boundSheetId = idMap[role] ?? null;
    const marker = makeSheetRoleMarker(role);

    if (boundSheetId != null) {
      const sheet = ss.getSheetById(boundSheetId);
      if (sheet != null) {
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

    const matched = allSheets.filter(
      (s) => String(s.getRange(1, 1).getValue() ?? "").trim() === marker,
    );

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

/**
 * 事後変更（シート差し替え・年度切替・重複解消）のため、指定ロールのシート紐付けを更新する。
 */
export function rebindSheetRole(
  role: SheetRole,
  targetSheetId: number,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): { role: SheetRole; sheetId: number; sheetName: string } {
  const sheet = ss.getSheetById(targetSheetId);
  if (sheet == null) {
    throw new AppError(
      "SHEET_NOT_FOUND",
      `指定されたシート ID (${targetSheetId}) が見つかりません。`,
      false,
    );
  }

  sheet.getRange(1, 1).setValue(makeSheetRoleMarker(role));
  const idMap = getSavedSheetIdMap();
  saveSheetIdMap({ ...idMap, [role]: sheet.getSheetId() });

  return {
    role,
    sheetId: sheet.getSheetId(),
    sheetName: sheet.getName(),
  };
}

export function buildImportRangeFormula(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): string {
  const ssId = ss.getId();
  let viewName = SHEET_DEFAULT_NAMES.view_assets;
  try {
    viewName = resolveSheet("view_assets", ss).getName();
  } catch {
    // Fallback to default name before setup
  }
  const escaped = viewName.replace(/'/g, "''");
  return `=IMPORTRANGE("${ssId}", "'${escaped}'!B2:Z")`;
}
