import { PROPERTY_KEYS } from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { createPropertyStore } from "~/server/lib/proxy-properties";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import {
  ASSET_STATUS_LABELS,
  type AssetRecord,
  type AssetStatus,
  type AssetViewRecord,
} from "~/shared/schema";
import { listMasters } from "./master-repository";
import {
  buildRowArrayFromColKeys,
  readTableValues,
  type SheetRowRecord,
  type SheetTableLayout,
} from "./sheet-client";
import { resolveSheet } from "./sheet-registry";

const FORMULA_ERROR_TOKENS = new Set([
  "#REF!",
  "#N/A",
  "#VALUE!",
  "#NAME?",
  "#DIV/0!",
  "#ERROR!",
  "#NUM!",
]);

function formatDateCell(val: unknown): string {
  if (val == null || val === "") return "";
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(val).trim();
}

function parseBooleanCell(val: unknown): boolean {
  return val === true || String(val).trim().toLowerCase() === "true";
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseAssetRow(
  row: readonly unknown[],
  layout: SheetTableLayout,
): AssetRecord | null {
  const get = (colKey: string) => {
    const idx = layout.colKeyToIndex.get(colKey);
    return idx != null ? row[idx] : "";
  };

  const id = String(get("Col_id") ?? "").trim();
  if (id === "" || id === "0" || FORMULA_ERROR_TOKENS.has(id)) return null;

  const statusRaw = String(get("Col_status") ?? "IN_STOCK").trim();
  const status: AssetStatus =
    statusRaw === "IN_STOCK" ||
    statusRaw === "IN_USE" ||
    statusRaw === "MAINTENANCE" ||
    statusRaw === "DISPOSED"
      ? statusRaw
      : "IN_STOCK";

  return {
    id,
    version: Math.max(1, Number(get("Col_version") ?? 1) || 1),
    assetName: String(get("Col_assetName") ?? "").trim(),
    category: String(get("Col_category") ?? "").trim(),
    subCategory: String(get("Col_subCategory") ?? "").trim(),
    serialNumber: String(get("Col_serialNumber") ?? "").trim(),
    status,
    assignee: String(get("Col_assignee") ?? "").trim(),
    location: String(get("Col_location") ?? "").trim(),
    purchasedAt: formatDateCell(get("Col_purchasedAt")),
    purchasePrice: Number(get("Col_purchasePrice") ?? 0) || 0,
    disposedAt: formatDateCell(get("Col_disposedAt")),
    note: String(get("Col_note") ?? ""),
    isDeleted: parseBooleanCell(get("Col_isDeleted")),
    createdAt: String(get("Col_createdAt") ?? "").trim(),
    createdBy: String(get("Col_createdBy") ?? "").trim(),
    updatedAt: String(get("Col_updatedAt") ?? "").trim(),
    updatedBy: String(get("Col_updatedBy") ?? "").trim(),
  };
}

export function assetRecordToColEntries(
  record: AssetRecord,
): Record<string, unknown> {
  return {
    Col_id: record.id,
    Col_version: String(record.version),
    Col_assetName: record.assetName,
    Col_category: record.category,
    Col_subCategory: record.subCategory,
    Col_serialNumber: record.serialNumber,
    Col_status: record.status,
    Col_assignee: record.assignee,
    Col_location: record.location,
    Col_purchasedAt: record.purchasedAt,
    Col_purchasePrice: String(record.purchasePrice),
    Col_disposedAt: record.disposedAt,
    Col_note: record.note,
    Col_isDeleted: String(record.isDeleted),
    Col_createdAt: record.createdAt,
    Col_createdBy: record.createdBy,
    Col_updatedAt: record.updatedAt,
    Col_updatedBy: record.updatedBy,
  };
}

export function serializeAssetRow(
  layout: SheetTableLayout,
  record: AssetRecord,
  baseRow?: readonly unknown[],
): unknown[] {
  return buildRowArrayFromColKeys(
    layout,
    assetRecordToColEntries(record),
    baseRow,
  );
}

/**
 * 正本 Records シートから全レコード＋行番号・生行スナップショットを取得する。
 * 重複した資産 ID が存在する場合は INVALID_LAYOUT で安全停止する。
 */
export function loadRecordsTable(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): {
  sheet: GoogleAppsScript.Spreadsheet.Sheet;
  layout: SheetTableLayout;
  rows: SheetRowRecord<AssetRecord>[];
  rawRowById: Map<string, { sheetRowNumber: number; raw: unknown[] }>;
} {
  const sheet = resolveSheet("records", ss);
  const { values, layout } = readTableValues(sheet, {
    enforcePlainText: true,
    requiredColKeys: ["Col_id", "Col_version"],
  });
  const rows: SheetRowRecord<AssetRecord>[] = [];
  const rawRowById = new Map<
    string,
    { sheetRowNumber: number; raw: unknown[] }
  >();
  const duplicateIds: string[] = [];

  for (let r = layout.headerRowIndex + 1; r < values.length; r++) {
    const rawRow = values[r];
    if (rawRow == null) continue;
    const parsed = parseAssetRow(rawRow, layout);
    if (parsed == null) continue;
    if (rawRowById.has(parsed.id)) {
      duplicateIds.push(parsed.id);
      continue;
    }
    const sheetRowNumber = r + 1;
    rows.push({ sheetRowNumber, data: parsed });
    rawRowById.set(parsed.id, { sheetRowNumber, raw: [...rawRow] });
  }

  if (duplicateIds.length > 0) {
    throw new AppError(
      "INVALID_LAYOUT",
      `Records シートに重複した資産番号が存在します: ${Array.from(new Set(duplicateIds)).join(", ")}。整合性のため書き込みを停止しました。`,
      false,
      { duplicateIds },
    );
  }

  return { sheet, layout, rows, rawRowById };
}

/**
 * 一覧表示・引用ピッカー用：結合済みの View_Assets シートから 1 通信で取得する。
 * View_Assets は数式評価シートのためセル書式 "@" 強制を行わない（enforcePlainText: false）。
 */
export function listAssetsForView(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
  includeDeleted = false,
): AssetViewRecord[] {
  try {
    const viewSheet = resolveSheet("view_assets", ss);
    const { values, layout } = readTableValues(viewSheet, {
      enforcePlainText: false,
    });
    const result: AssetViewRecord[] = [];

    for (let r = layout.headerRowIndex + 1; r < values.length; r++) {
      const row = values[r];
      if (row == null) continue;
      const base = parseAssetRow(row, layout);
      if (base == null) continue;
      if (!includeDeleted && base.isDeleted) continue;

      const getStr = (colKey: string, fallback: string) => {
        const idx = layout.colKeyToIndex.get(colKey);
        const val = idx != null ? String(row[idx] ?? "").trim() : "";
        if (val === "" || FORMULA_ERROR_TOKENS.has(val)) return fallback;
        return val;
      };

      result.push({
        ...base,
        categoryLabel: getStr("Col_categoryLabel", base.category),
        subCategoryLabel: getStr("Col_subCategoryLabel", base.subCategory),
        statusLabel: getStr(
          "Col_statusLabel",
          ASSET_STATUS_LABELS[base.status] ?? base.status,
        ),
        locationLabel: getStr("Col_locationLabel", base.location),
      });
    }
    if (result.length > 0) {
      return result;
    }
  } catch {
    // Fallback to Records + Masters
  }

  const { rows } = loadRecordsTable(ss);
  const masters = listMasters(ss);
  const labelMap = new Map<string, string>();
  for (const m of masters) {
    labelMap.set(`${m.masterType}:${m.code}`, m.label);
  }

  return rows
    .filter((r) => includeDeleted || !r.data.isDeleted)
    .map(({ data }) => ({
      ...data,
      categoryLabel: labelMap.get(`category:${data.category}`) ?? data.category,
      subCategoryLabel:
        labelMap.get(`sub_category:${data.subCategory}`) ?? data.subCategory,
      statusLabel:
        labelMap.get(`status:${data.status}`) ??
        ASSET_STATUS_LABELS[data.status] ??
        data.status,
      locationLabel: labelMap.get(`location:${data.location}`) ?? data.location,
    }));
}

/**
 * 新規資産番号を連番採番する（例: AST-2026-0001）。
 */
export function allocateNextIds(
  existingIds: readonly string[],
  count: number,
  now: Date = new Date(),
): string[] {
  const store = createPropertyStore("script");
  const prefix = store.getString(PROPERTY_KEYS.ID_PREFIX, "AST");
  const year = now.getFullYear();
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-${year}-(\\d+)$`);

  let maxSeq = 0;
  for (const id of existingIds) {
    const match = pattern.exec(id);
    if (match?.[1] != null) {
      const seq = Number(match[1]);
      if (seq > maxSeq) maxSeq = seq;
    }
  }

  const allocated: string[] = [];
  for (let i = 1; i <= count; i++) {
    const seqStr = String(maxSeq + i).padStart(4, "0");
    allocated.push(`${prefix}-${year}-${seqStr}`);
  }
  return allocated;
}
