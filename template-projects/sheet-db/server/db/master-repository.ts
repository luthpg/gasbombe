import { DEFAULT_MASTERS, LIMITS } from "~/server/config/sheets";
import { AppError } from "~/server/lib/error-boundary";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import type { MasterItem } from "~/shared/types";
import { readTableValues } from "./sheet-client";
import { resolveSheet } from "./sheet-registry";

const MASTER_CACHE_KEY_PREFIX = "sheet_db_masters_v2:";

function getMasterCacheKey(spreadsheetId: string): string {
  return `${MASTER_CACHE_KEY_PREFIX}${spreadsheetId}`;
}

export function clearMasterCache(spreadsheetId?: string): void {
  try {
    const cache = CacheService.getScriptCache();
    if (spreadsheetId != null) {
      cache?.remove(getMasterCacheKey(spreadsheetId));
      return;
    }
    const ssId = getTargetSpreadsheetOrThrow().getId();
    cache?.remove(getMasterCacheKey(ssId));
  } catch {
    // CacheService unavailable in some mock contexts
  }
}

export function listMasters(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
  bypassCache = false,
): MasterItem[] {
  const cacheKey = getMasterCacheKey(ss.getId());
  if (!bypassCache) {
    try {
      const cached = CacheService.getScriptCache()?.get(cacheKey);
      if (cached != null) {
        return JSON.parse(cached) as MasterItem[];
      }
    } catch {
      // Ignore cache read error
    }
  }

  let sheet: GoogleAppsScript.Spreadsheet.Sheet;
  try {
    sheet = resolveSheet("masters", ss);
  } catch (err) {
    if (err instanceof AppError && err.code === "SHEET_NOT_FOUND") {
      return [...DEFAULT_MASTERS];
    }
    throw err;
  }

  const { values, layout } = readTableValues(sheet, {
    enforcePlainText: true,
    requiredColKeys: ["Col_masterType", "Col_code"],
  });
  const items: MasterItem[] = [];

  for (let r = layout.headerRowIndex + 1; r < values.length; r++) {
    const row = values[r];
    if (row == null) continue;
    const get = (colKey: string) => {
      const idx = layout.colKeyToIndex.get(colKey);
      return idx != null ? row[idx] : "";
    };
    const masterType = String(get("Col_masterType") ?? "").trim();
    const code = String(get("Col_code") ?? "").trim();
    if (masterType === "" || code === "") continue;

    const rawActive = get("Col_isActive");
    const isActive =
      rawActive !== false && String(rawActive).trim().toLowerCase() !== "false";

    items.push({
      masterType,
      code,
      label: String(get("Col_label") ?? code).trim(),
      parentCode: String(get("Col_parentCode") ?? "").trim(),
      sortOrder: Number(get("Col_sortOrder") ?? 0) || 0,
      isActive,
    });
  }

  items.sort((a, b) => a.sortOrder - b.sortOrder);

  try {
    CacheService.getScriptCache()?.put(
      cacheKey,
      JSON.stringify(items),
      LIMITS.MASTER_CACHE_TTL_SEC,
    );
  } catch {
    // Ignore cache write error
  }

  return items;
}
