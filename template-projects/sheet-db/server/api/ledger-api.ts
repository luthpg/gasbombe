import { listMasters } from "~/server/db/master-repository";
import { getCellQuotaStatus } from "~/server/db/quota-guard";
import {
  listAssetsForView,
  loadRecordsTable,
  parseAssetRow,
} from "~/server/db/record-repository";
import { setupSheets, syncDataValidations } from "~/server/db/setup";
import { readTableValues } from "~/server/db/sheet-client";
import {
  buildImportRangeFormula,
  diagnoseSheets,
  rebindSheetRole,
  resolveSheet,
} from "~/server/db/sheet-registry";
import {
  commitMutation as runCommitMutation,
  previewMutation as runPreviewMutation,
} from "~/server/db/transaction";
import {
  getActiveUserEmail,
  withErrorBoundary,
} from "~/server/lib/error-boundary";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import {
  archiveAuditLogs,
  getRecordHistory as fetchRecordHistory,
} from "~/server/log/audit-logger";
import type { AssetRecord, AssetViewRecord } from "~/shared/schema";
import type {
  ApiResult,
  AuditLogEntry,
  CommitMutationRequest,
  CommitMutationResult,
  InitialPayload,
  MutationOperation,
  PreviewMutationResult,
  SheetRole,
  SystemHealthResult,
} from "~/shared/types";

function getSelectedAssetInternal(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
): AssetRecord | null {
  try {
    const activeSheet = ss.getActiveSheet();
    const recordsSheet = resolveSheet("records", ss);
    if (activeSheet.getSheetId() !== recordsSheet.getSheetId()) {
      return null;
    }
    const activeRange = activeSheet.getActiveRange();
    if (activeRange == null) return null;
    const rowNum = activeRange.getRow();
    const { values, layout } = readTableValues(recordsSheet);
    if (rowNum <= layout.headerRowIndex + 1 || rowNum > values.length) {
      return null;
    }
    const targetRow = values[rowNum - 1];
    if (targetRow == null) return null;
    return parseAssetRow(targetRow, layout);
  } catch {
    return null;
  }
}

export function getInitialData(): ApiResult<InitialPayload> {
  return withErrorBoundary("getInitialData", null, () => {
    const ss = getActiveSpreadsheetOrThrow();
    const masters = listMasters(ss);
    let assets: AssetViewRecord[] = [];
    try {
      assets = listAssetsForView(ss, false);
    } catch {
      assets = [];
    }
    const activeAsset = getSelectedAssetInternal(ss);
    const quota = getCellQuotaStatus(ss);
    return {
      userEmail: getActiveUserEmail(),
      masters,
      assets,
      activeAsset,
      quota,
    };
  });
}

export function listAssets(
  includeDeleted = false,
): ApiResult<AssetViewRecord[]> {
  return withErrorBoundary("listAssets", { includeDeleted }, () => {
    return listAssetsForView(getActiveSpreadsheetOrThrow(), includeDeleted);
  });
}

export function getActiveRowAsset(): ApiResult<AssetRecord | null> {
  return withErrorBoundary("getActiveRowAsset", null, () => {
    return getSelectedAssetInternal(getActiveSpreadsheetOrThrow());
  });
}

export function previewMutation(
  operations: MutationOperation[],
): ApiResult<PreviewMutationResult> {
  return withErrorBoundary(
    "previewMutation",
    { count: operations.length },
    () => runPreviewMutation(operations, getActiveSpreadsheetOrThrow()),
  );
}

export function commitMutation(
  request: CommitMutationRequest,
): ApiResult<CommitMutationResult> {
  return withErrorBoundary(
    "commitMutation",
    { txId: request.txId, count: request.operations.length },
    () => runCommitMutation(request, getActiveSpreadsheetOrThrow()),
  );
}

export function getRecordHistory(recordId: string): ApiResult<AuditLogEntry[]> {
  return withErrorBoundary("getRecordHistory", { recordId }, () => {
    return fetchRecordHistory(recordId, getActiveSpreadsheetOrThrow());
  });
}

export function exportRecordsForCsv(
  includeDeleted = false,
): ApiResult<AssetViewRecord[]> {
  return withErrorBoundary("exportRecordsForCsv", { includeDeleted }, () => {
    return listAssetsForView(getActiveSpreadsheetOrThrow(), includeDeleted);
  });
}

export function getSystemHealth(): ApiResult<SystemHealthResult> {
  return withErrorBoundary("getSystemHealth", null, () => {
    const ss = getActiveSpreadsheetOrThrow();
    return {
      spreadsheetId: ss.getId(),
      spreadsheetName: ss.getName(),
      sheets: diagnoseSheets(ss),
      allSheetOptions: ss.getSheets().map((s) => ({
        sheetId: s.getSheetId(),
        name: s.getName(),
      })),
      quota: getCellQuotaStatus(ss),
      importRangeFormula: buildImportRangeFormula(ss),
    };
  });
}

export function rebindSheet(
  role: SheetRole,
  targetSheetId: number,
): ApiResult<{ role: SheetRole; sheetId: number; sheetName: string }> {
  return withErrorBoundary("rebindSheet", { role, targetSheetId }, () => {
    return rebindSheetRole(role, targetSheetId, getActiveSpreadsheetOrThrow());
  });
}

export function runSetupSheets(): ApiResult<{ initializedRoles: SheetRole[] }> {
  return withErrorBoundary("runSetupSheets", null, () => {
    return setupSheets(getActiveSpreadsheetOrThrow());
  });
}

export function runSyncValidations(): ApiResult<{ syncedColumns: string[] }> {
  return withErrorBoundary("runSyncValidations", null, () => {
    return syncDataValidations(getActiveSpreadsheetOrThrow());
  });
}

export function runArchiveAuditLogs(
  keepLatestRows = 2000,
): ApiResult<{ archivedCount: number; archiveUrl: string | null }> {
  return withErrorBoundary("runArchiveAuditLogs", { keepLatestRows }, () => {
    return archiveAuditLogs(keepLatestRows, getActiveSpreadsheetOrThrow());
  });
}

export function getRecordById(recordId: string): ApiResult<AssetRecord | null> {
  return withErrorBoundary("getRecordById", { recordId }, () => {
    const { rows } = loadRecordsTable(getActiveSpreadsheetOrThrow());
    return rows.find((r) => r.data.id === recordId)?.data ?? null;
  });
}
