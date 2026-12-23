import { clearMasterCache, listMasters } from "~/server/db/master-repository";
import {
  createEmptyQuotaStatus,
  getCellQuotaStatus,
} from "~/server/db/quota-guard";
import {
  listAssetsForView,
  loadRecordsTable,
} from "~/server/db/record-repository";
import {
  setupSheets,
  setupSheetsUnlocked,
  syncDataValidations,
} from "~/server/db/setup";
import {
  buildImportRangeFormula,
  clearSavedSheetIdMap,
  diagnoseSheets,
  getSavedSheetIdMap,
  rebindSheetRole,
  saveSheetIdMap,
} from "~/server/db/sheet-registry";
import {
  commitMutation as runCommitMutation,
  previewMutation as runPreviewMutation,
} from "~/server/db/transaction";
import {
  getActiveUserEmail,
  withErrorBoundary,
} from "~/server/lib/error-boundary";
import { runExclusive } from "~/server/lib/lock";
import {
  extractSpreadsheetId,
  getConfiguredSpreadsheetId,
  getTargetSpreadsheetOrNull,
  getTargetSpreadsheetOrThrow,
  saveConfiguredSpreadsheetId,
} from "~/server/lib/proxy-spreadsheet";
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

export function getInitialData(): ApiResult<InitialPayload> {
  return withErrorBoundary("getInitialData", null, () => {
    const spreadsheetId = getConfiguredSpreadsheetId();
    const ss = getTargetSpreadsheetOrNull();
    if (spreadsheetId == null || ss == null) {
      return {
        configured: false,
        spreadsheetId: null,
        userEmail: getActiveUserEmail(),
        masters: [],
        assets: [],
        quota: createEmptyQuotaStatus(),
      };
    }

    const masters = listMasters(ss);
    let assets: AssetViewRecord[] = [];
    try {
      assets = listAssetsForView(ss, false);
    } catch {
      assets = [];
    }
    const quota = getCellQuotaStatus(ss);
    return {
      configured: true,
      spreadsheetId,
      userEmail: getActiveUserEmail(),
      masters,
      assets,
      quota,
    };
  });
}

export function listAssets(
  includeDeleted = false,
): ApiResult<AssetViewRecord[]> {
  return withErrorBoundary("listAssets", { includeDeleted }, () => {
    return listAssetsForView(getTargetSpreadsheetOrThrow(), includeDeleted);
  });
}

export function previewMutation(
  operations: MutationOperation[],
): ApiResult<PreviewMutationResult> {
  return withErrorBoundary(
    "previewMutation",
    { count: Array.isArray(operations) ? operations.length : -1 },
    () => runPreviewMutation(operations, getTargetSpreadsheetOrThrow()),
  );
}

export function commitMutation(
  request: CommitMutationRequest,
): ApiResult<CommitMutationResult> {
  return withErrorBoundary(
    "commitMutation",
    {
      txId: request?.txId,
      count: Array.isArray(request?.operations)
        ? request.operations.length
        : -1,
    },
    () => runCommitMutation(request, getTargetSpreadsheetOrThrow()),
  );
}

export function getRecordHistory(recordId: string): ApiResult<AuditLogEntry[]> {
  return withErrorBoundary("getRecordHistory", { recordId }, () => {
    return fetchRecordHistory(recordId, getTargetSpreadsheetOrThrow());
  });
}

export function exportRecordsForCsv(
  includeDeleted = false,
): ApiResult<AssetViewRecord[]> {
  return withErrorBoundary("exportRecordsForCsv", { includeDeleted }, () => {
    return listAssetsForView(getTargetSpreadsheetOrThrow(), includeDeleted);
  });
}

export function getSystemHealth(): ApiResult<SystemHealthResult> {
  return withErrorBoundary("getSystemHealth", null, () => {
    const spreadsheetId = getConfiguredSpreadsheetId();
    const ss = getTargetSpreadsheetOrNull();
    if (spreadsheetId == null || ss == null) {
      return {
        configured: false,
        spreadsheetId: null,
        spreadsheetName: null,
        sheets: [],
        allSheetOptions: [],
        quota: createEmptyQuotaStatus(),
        importRangeFormula: "",
      };
    }

    return {
      configured: true,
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

/**
 * スタンドアロン GAS 用：既存スプレッドシート ID または URL を接続先として ScriptProperties に登録する。
 */
export function configureSpreadsheet(
  idOrUrl: string,
  initialize = false,
): ApiResult<{
  spreadsheetId: string;
  spreadsheetName: string;
  initializedRoles: SheetRole[];
}> {
  return withErrorBoundary("configureSpreadsheet", { initialize }, () =>
    runExclusive(() => {
      const spreadsheetId = extractSpreadsheetId(idOrUrl);
      const ss = SpreadsheetApp.openById(spreadsheetId);
      const prevId = getConfiguredSpreadsheetId();
      const prevSheetIdMap = getSavedSheetIdMap();
      const isSwitching = prevId != null && prevId !== spreadsheetId;

      if (isSwitching) {
        clearSavedSheetIdMap();
      }

      let initializedRoles: SheetRole[] = [];
      try {
        initializedRoles = initialize
          ? setupSheetsUnlocked(ss).initializedRoles
          : [];
      } catch (err) {
        if (Object.keys(prevSheetIdMap).length > 0) {
          saveSheetIdMap(prevSheetIdMap);
        } else {
          clearSavedSheetIdMap();
        }
        throw err;
      }

      saveConfiguredSpreadsheetId(spreadsheetId);
      if (isSwitching) {
        clearMasterCache(prevId);
      }
      clearMasterCache(spreadsheetId);

      return {
        spreadsheetId: ss.getId(),
        spreadsheetName: ss.getName(),
        initializedRoles,
      };
    }),
  );
}

/**
 * スタンドアロン GAS 用：新規スプレッドシートを作成し、初期 5 シートを構築して接続先として保存する。
 */
export function createAndBindSpreadsheet(title?: string): ApiResult<{
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  initializedRoles: SheetRole[];
}> {
  return withErrorBoundary("createAndBindSpreadsheet", { title }, () =>
    runExclusive(() => {
      const name = title?.trim() || "sheet-db 資産管理台帳";
      const ss = SpreadsheetApp.create(name);
      const prevId = getConfiguredSpreadsheetId();
      const prevSheetIdMap = getSavedSheetIdMap();
      const isSwitching = prevId != null && prevId !== ss.getId();

      if (isSwitching) {
        clearSavedSheetIdMap();
      }

      let initializedRoles: SheetRole[] = [];
      try {
        initializedRoles = setupSheetsUnlocked(ss).initializedRoles;
      } catch (err) {
        if (Object.keys(prevSheetIdMap).length > 0) {
          saveSheetIdMap(prevSheetIdMap);
        } else {
          clearSavedSheetIdMap();
        }
        throw err;
      }

      saveConfiguredSpreadsheetId(ss.getId());
      if (isSwitching) {
        clearMasterCache(prevId);
      }
      clearMasterCache(ss.getId());

      return {
        spreadsheetId: ss.getId(),
        spreadsheetName: ss.getName(),
        spreadsheetUrl: ss.getUrl(),
        initializedRoles,
      };
    }),
  );
}

export function rebindSheet(
  role: SheetRole,
  targetSheetId: number,
): ApiResult<{ role: SheetRole; sheetId: number; sheetName: string }> {
  return withErrorBoundary("rebindSheet", { role, targetSheetId }, () =>
    runExclusive(() => {
      const result = rebindSheetRole(
        role,
        targetSheetId,
        getTargetSpreadsheetOrThrow(),
      );
      if (role === "masters") {
        clearMasterCache();
      }
      return result;
    }),
  );
}

export function runSetupSheets(): ApiResult<{ initializedRoles: SheetRole[] }> {
  return withErrorBoundary("runSetupSheets", null, () => {
    return setupSheets(getTargetSpreadsheetOrThrow());
  });
}

export function runSyncValidations(): ApiResult<{ syncedColumns: string[] }> {
  return withErrorBoundary("runSyncValidations", null, () => {
    return syncDataValidations(getTargetSpreadsheetOrThrow());
  });
}

export function runArchiveAuditLogs(
  keepLatestRows = 2000,
): ApiResult<{ archivedCount: number; archiveUrl: string | null }> {
  return withErrorBoundary("runArchiveAuditLogs", { keepLatestRows }, () => {
    return archiveAuditLogs(keepLatestRows, getTargetSpreadsheetOrThrow());
  });
}

export function getRecordById(recordId: string): ApiResult<AssetRecord | null> {
  return withErrorBoundary("getRecordById", { recordId }, () => {
    const { rows } = loadRecordsTable(getTargetSpreadsheetOrThrow());
    return rows.find((r) => r.data.id === recordId)?.data ?? null;
  });
}
