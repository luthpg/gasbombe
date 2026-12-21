import { DEFAULT_MASTERS, LIMITS } from "~/server/config/sheets";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import type { MasterItem } from "~/shared/types";
import { readTableValues } from "./sheet-client";
import { resolveSheet } from "./sheet-registry";

const MASTER_CACHE_KEY = "sheet_db_masters_v1";

export function clearMasterCache(): void {
  try {
    CacheService.getDocumentCache()?.remove(MASTER_CACHE_KEY);
  } catch {
    // CacheService unavailable in some mock contexts
  }
}

export function listMasters(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
  bypassCache = false,
): MasterItem[] {
  if (!bypassCache) {
    try {
      const cached = CacheService.getDocumentCache()?.get(MASTER_CACHE_KEY);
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
  } catch {
    return [...DEFAULT_MASTERS];
  }

  const { values, layout } = readTableValues(sheet);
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
    CacheService.getDocumentCache()?.put(
      MASTER_CACHE_KEY,
      JSON.stringify(items),
      LIMITS.MASTER_CACHE_TTL_SEC,
    );
  } catch {
    // Ignore cache write error
  }

  return items;
}
