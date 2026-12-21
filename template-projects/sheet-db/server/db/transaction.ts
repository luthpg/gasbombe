import { LIMITS } from "~/server/config/sheets";
import {
  AppError,
  generateCorrelationId,
  getActiveUserEmail,
} from "~/server/lib/error-boundary";
import { useExclusive } from "~/server/lib/lock";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import {
  type AuditWriteInput,
  appendAuditLogs,
  hasCommittedTxId,
  markTxIdCommitted,
} from "~/server/log/audit-logger";
import { validateOperations } from "~/server/validation/server-validator";
import { computeRecordDiff } from "~/shared/diff";
import type { AssetRecord } from "~/shared/schema";
import type {
  CommitMutationRequest,
  CommitMutationResult,
  MutationOperation,
  PreviewItem,
  PreviewMutationResult,
} from "~/shared/types";
import { listMasters } from "./master-repository";
import { assertWithinCellQuota } from "./quota-guard";
import {
  allocateNextIds,
  loadRecordsTable,
  serializeAssetRow,
} from "./record-repository";
import { appendRowsBatched, updateRowsBatched } from "./sheet-client";

/**
 * Dry-Run（読み取り専用・Lock不要）：
 * 最新シート状態と照合し、バリデーション結果と Before/After Diff プレビューを返す。
 */
export function previewMutation(
  operations: readonly MutationOperation[],
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): PreviewMutationResult {
  const { rows } = loadRecordsTable(ss);
  const masters = listMasters(ss);

  const existingById = new Map<string, AssetRecord>();
  for (const row of rows) {
    existingById.set(row.data.id, row.data);
  }

  const { issues, parsedInputs } = validateOperations(operations, {
    existingById,
    masters,
  });

  const createCount = operations.filter((op) => op.kind === "create").length;
  const provisionalIds = allocateNextIds(
    Array.from(existingById.keys()),
    createCount,
  );
  let createCursor = 0;

  const nowIso = new Date().toISOString();
  const actor = getActiveUserEmail();
  const items: PreviewItem[] = [];

  let updateCount = 0;
  let deleteCount = 0;
  let restoreCount = 0;

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    if (op == null) continue;

    if (op.kind === "create") {
      const input = parsedInputs.get(i) ?? op.input;
      const recordId =
        provisionalIds[createCursor++] ?? `AST-NEW-${createCursor}`;
      const after: AssetRecord = {
        ...input,
        id: recordId,
        version: 1,
        isDeleted: false,
        createdAt: nowIso,
        createdBy: actor,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      const diff = computeRecordDiff(null, after);
      items.push({
        clientRowIndex: op.clientRowIndex,
        kind: "create",
        recordId,
        isProvisionalId: true,
        versionBefore: null,
        versionAfter: 1,
        before: null,
        after,
        diffs: diff.items,
      });
      continue;
    }

    const existing = existingById.get(op.recordId);
    if (existing == null) continue;

    if (op.kind === "update") {
      updateCount++;
      const input = parsedInputs.get(i) ?? op.input;
      const after: AssetRecord = {
        ...existing,
        ...input,
        version: existing.version + 1,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      const diff = computeRecordDiff(existing, after);
      items.push({
        clientRowIndex: op.clientRowIndex,
        kind: "update",
        recordId: existing.id,
        isProvisionalId: false,
        versionBefore: existing.version,
        versionAfter: after.version,
        before: existing,
        after,
        diffs: diff.items,
      });
    } else if (op.kind === "delete") {
      deleteCount++;
      const after: AssetRecord = {
        ...existing,
        isDeleted: true,
        version: existing.version + 1,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      items.push({
        clientRowIndex: op.clientRowIndex,
        kind: "delete",
        recordId: existing.id,
        isProvisionalId: false,
        versionBefore: existing.version,
        versionAfter: after.version,
        before: existing,
        after,
        diffs: [
          {
            field: "isDeleted",
            label: "論理削除",
            before: false,
            after: true,
          },
        ],
      });
    } else if (op.kind === "restore") {
      restoreCount++;
      const after: AssetRecord = {
        ...existing,
        isDeleted: false,
        version: existing.version + 1,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      items.push({
        clientRowIndex: op.clientRowIndex,
        kind: "restore",
        recordId: existing.id,
        isProvisionalId: false,
        versionBefore: existing.version,
        versionAfter: after.version,
        before: existing,
        after,
        diffs: [
          {
            field: "isDeleted",
            label: "論理削除",
            before: true,
            after: false,
          },
        ],
      });
    }
  }

  const errorCount = issues.filter((is) => is.severity === "error").length;
  const warningCount = issues.filter((is) => is.severity === "warning").length;

  return {
    canCommit: errorCount === 0 && operations.length > 0,
    items,
    issues,
    summary: {
      createCount,
      updateCount,
      deleteCount,
      restoreCount,
      errorCount,
      warningCount,
    },
  };
}

/**
 * 擬似トランザクション的書き込み:
 * 1. LockService 排他制御（最小区間）
 * 2. txId 冪等性チェック（通信断リトライ時の二重登録防止）
 * 3. 最新シート再検証 + セル上限ガード
 * 4. 事前スナップショット取得 -> Records 一括書込 -> AuditLogs 一括追記
 * 5. 例外発生時はスナップショットから補償ロールバック & ROLLBACK ログ記録
 */
export function commitMutation(
  request: CommitMutationRequest,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): CommitMutationResult {
  const startedAt = Date.now();

  if (request.operations.length === 0) {
    return {
      txId: request.txId,
      duplicateSkipped: false,
      committedCount: 0,
      remainingStartIndex: null,
      affectedIds: [],
    };
  }

  return useExclusive(() => {
    const chunkTxKey =
      request.chunkIndex != null
        ? `${request.txId}#${request.chunkIndex}`
        : request.txId;

    if (hasCommittedTxId(chunkTxKey, ss)) {
      return {
        txId: request.txId,
        duplicateSkipped: true,
        committedCount: 0,
        remainingStartIndex: null,
        affectedIds: [],
      };
    }

    const {
      sheet: recordsSheet,
      layout,
      rows,
      rawRowById,
    } = loadRecordsTable(ss);
    const masters = listMasters(ss);
    const existingById = new Map<string, AssetRecord>();
    for (const row of rows) {
      existingById.set(row.data.id, row.data);
    }

    const { issues, parsedInputs } = validateOperations(request.operations, {
      existingById,
      masters,
    });

    const errors = issues.filter((i) => i.severity === "error");
    if (errors.length > 0) {
      const hasConflict = errors.some(
        (e) => e.code === "OPTIMISTIC_LOCK_CONFLICT",
      );
      throw new AppError(
        hasConflict ? "CONFLICT_ERROR" : "VALIDATION_ERROR",
        errors[0]?.message ?? "入力検証エラーが発生しました",
        false,
        errors,
      );
    }

    const estimatedNewCells =
      request.operations.length * (layout.totalCols + 18);
    const quotaStatus = assertWithinCellQuota(estimatedNewCells, ss);

    // 4分マージン監視しながら対象オペレーションを組み立て
    const createOpsCount = request.operations.filter(
      (op) => op.kind === "create",
    ).length;
    const allocatedIds = allocateNextIds(
      Array.from(existingById.keys()),
      createOpsCount,
    );
    let createCursor = 0;

    const nowIso = new Date().toISOString();
    const actor = getActiveUserEmail();

    const rowsToAppend: unknown[][] = [];
    const rowsToUpdate: { sheetRowNumber: number; values: unknown[] }[] = [];
    const rollbackSnapshots: { sheetRowNumber: number; values: unknown[] }[] =
      [];
    const auditEntries: AuditWriteInput[] = [];
    const affectedIds: string[] = [];

    let remainingStartIndex: number | null = null;

    for (let i = 0; i < request.operations.length; i++) {
      if (i > 0 && Date.now() - startedAt > LIMITS.MAX_EXECUTION_MS) {
        remainingStartIndex = i;
        break;
      }

      const op = request.operations[i];
      if (op == null) continue;

      if (op.kind === "create") {
        const input = parsedInputs.get(i) ?? op.input;
        const recordId = allocatedIds[createCursor++] as string;
        const after: AssetRecord = {
          ...input,
          id: recordId,
          version: 1,
          isDeleted: false,
          createdAt: nowIso,
          createdBy: actor,
          updatedAt: nowIso,
          updatedBy: actor,
        };
        rowsToAppend.push(serializeAssetRow(layout, after));
        affectedIds.push(recordId);

        const diff = computeRecordDiff(null, after);
        auditEntries.push({
          logId: generateCorrelationId(),
          txId: chunkTxKey,
          timestamp: nowIso,
          actor,
          source: request.source,
          action: "CREATE",
          recordId,
          versionBefore: null,
          versionAfter: 1,
          changedFields: diff.changedFields.map(String),
          before: null,
          after,
          diff: diff.diffs,
          note: op.note ?? "",
        });
        continue;
      }

      const existing = existingById.get(op.recordId);
      const rawEntry = rawRowById.get(op.recordId);
      if (existing == null || rawEntry == null) continue;

      rollbackSnapshots.push({
        sheetRowNumber: rawEntry.sheetRowNumber,
        values: [...rawEntry.raw],
      });

      let after: AssetRecord;
      let action: "UPDATE" | "DELETE" | "RESTORE";
      let diffFields: string[];
      let diffObj: Record<string, { before: unknown; after: unknown }>;

      if (op.kind === "update") {
        const input = parsedInputs.get(i) ?? op.input;
        after = {
          ...existing,
          ...input,
          version: existing.version + 1,
          updatedAt: nowIso,
          updatedBy: actor,
        };
        action = "UPDATE";
        const diff = computeRecordDiff(existing, after);
        diffFields = diff.changedFields.map(String);
        diffObj = diff.diffs;
      } else if (op.kind === "delete") {
        after = {
          ...existing,
          isDeleted: true,
          version: existing.version + 1,
          updatedAt: nowIso,
          updatedBy: actor,
        };
        action = "DELETE";
        diffFields = ["isDeleted"];
        diffObj = { isDeleted: { before: false, after: true } };
      } else {
        after = {
          ...existing,
          isDeleted: false,
          version: existing.version + 1,
          updatedAt: nowIso,
          updatedBy: actor,
        };
        action = "RESTORE";
        diffFields = ["isDeleted"];
        diffObj = { isDeleted: { before: true, after: false } };
      }

      rowsToUpdate.push({
        sheetRowNumber: rawEntry.sheetRowNumber,
        values: serializeAssetRow(layout, after, rawEntry.raw),
      });
      affectedIds.push(existing.id);

      auditEntries.push({
        logId: generateCorrelationId(),
        txId: chunkTxKey,
        timestamp: nowIso,
        actor,
        source: request.source,
        action,
        recordId: existing.id,
        versionBefore: existing.version,
        versionAfter: after.version,
        changedFields: diffFields,
        before: existing,
        after,
        diff: diffObj,
        note: op.note ?? "",
      });
    }

    const preAppendLastRow = recordsSheet.getLastRow();
    let appendedRowCount = 0;

    try {
      if (rowsToUpdate.length > 0) {
        updateRowsBatched(recordsSheet, rowsToUpdate);
      }
      if (rowsToAppend.length > 0) {
        appendRowsBatched(recordsSheet, rowsToAppend);
        appendedRowCount = rowsToAppend.length;
      }
      appendAuditLogs(auditEntries, ss);
      SpreadsheetApp.flush();
      markTxIdCommitted(chunkTxKey);
    } catch (writeErr) {
      // 補償ロールバック：追記分を削除し、更新分を事前スナップショットへ復元
      try {
        if (appendedRowCount > 0) {
          recordsSheet.deleteRows(preAppendLastRow + 1, appendedRowCount);
        }
        if (rollbackSnapshots.length > 0) {
          updateRowsBatched(recordsSheet, rollbackSnapshots);
        }
        appendAuditLogs(
          [
            {
              logId: generateCorrelationId(),
              txId: chunkTxKey,
              timestamp: new Date().toISOString(),
              actor,
              source: request.source,
              action: "ROLLBACK",
              recordId: affectedIds.join(","),
              versionBefore: null,
              versionAfter: null,
              changedFields: [],
              before: null,
              after: null,
              diff: {},
              note: `補償ロールバック実行: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`,
            },
          ],
          ss,
        );
      } catch (rbErr) {
        console.error("[Rollback] failed:", rbErr);
      }
      throw writeErr;
    }

    return {
      txId: request.txId,
      duplicateSkipped: false,
      committedCount: affectedIds.length,
      remainingStartIndex,
      affectedIds,
      quotaWarning:
        quotaStatus.level === "WARNING" || quotaStatus.level === "CRITICAL"
          ? `スプレッドシートのセル使用率が ${Math.round(quotaStatus.usageRatio * 100)}% です。監査ログのアーカイブを検討してください。`
          : undefined,
    };
  });
}
