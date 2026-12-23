import { LIMITS } from "~/server/config/sheets";
import {
  AppError,
  generateCorrelationId,
  getActiveUserEmail,
} from "~/server/lib/error-boundary";
import { runExclusive } from "~/server/lib/lock";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import {
  type AuditWriteInput,
  appendAuditLogs,
  clearTxIdCommittedCache,
  getCommittedTxStatus,
  markTxIdCommitted,
} from "~/server/log/audit-logger";
import { validateOperations } from "~/server/validation/server-validator";
import { computeRecordDiff } from "~/shared/diff";
import {
  type AssetRecord,
  commitMutationRequestSchema,
  mutationOperationSchema,
} from "~/shared/schema";
import type {
  CommitMutationRequest,
  CommitMutationResult,
  MutationOperation,
  PreviewItem,
  PreviewMutationResult,
} from "~/shared/types";
import { listMasters } from "./master-repository";
import {
  assertWithinCellQuota,
  estimateAdditionalCellsForAppend,
} from "./quota-guard";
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
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): PreviewMutationResult {
  if (!Array.isArray(operations)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "operations は配列で指定してください。",
      false,
    );
  }
  const validatedOps: MutationOperation[] = [];
  for (const op of operations) {
    const parsedOp = mutationOperationSchema.safeParse(op);
    if (!parsedOp.success) {
      throw new AppError(
        "VALIDATION_ERROR",
        parsedOp.error.issues[0]?.message ?? "不正な操作リクエストです。",
        false,
        parsedOp.error.issues,
      );
    }
    validatedOps.push(parsedOp.data);
  }

  const { rows } = loadRecordsTable(ss);
  const masters = listMasters(ss);

  const existingById = new Map<string, AssetRecord>();
  for (const row of rows) {
    existingById.set(row.data.id, row.data);
  }

  const { issues, parsedInputs } = validateOperations(validatedOps, {
    existingById,
    masters,
  });

  const createCount = validatedOps.filter((op) => op.kind === "create").length;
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

  for (let i = 0; i < validatedOps.length; i++) {
    const op = validatedOps[i];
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
    canCommit: errorCount === 0 && validatedOps.length > 0,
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
 * 1. リクエスト Zod 検証（未知の kind を確実に拒否）
 * 2. ScriptLock 排他制御（最小区間）
 * 3. txId 冪等性チェック（ROLLBACK が最新行ならリトライ許可）
 * 4. 最新シート再検証 + 純増セル上限ガード
 * 5. 4分マージン監視 + 事前スナップショット -> Records 一括書込 -> AuditLogs 一括追記
 * 6. 例外発生時は実追記差分行の削除＋事前スナップショット復元＋flush & ROLLBACK 記録
 */
export function commitMutation(
  request: CommitMutationRequest,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): CommitMutationResult {
  const startedAt = Date.now();
  const parsedRequest = commitMutationRequestSchema.safeParse(request);
  if (!parsedRequest.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsedRequest.error.issues[0]?.message ??
        "不正なコミットリクエストです。",
      false,
      parsedRequest.error.issues,
    );
  }
  const req = parsedRequest.data;

  if (req.operations.length === 0) {
    return {
      txId: req.txId,
      duplicateSkipped: false,
      committedCount: 0,
      remainingStartIndex: null,
      affectedIds: [],
    };
  }

  return runExclusive(() => {
    const chunkTxKey =
      req.chunkIndex != null ? `${req.txId}#${req.chunkIndex}` : req.txId;

    const committedStatus = getCommittedTxStatus(
      chunkTxKey,
      req.operations.length,
      ss,
    );
    if (committedStatus.committed) {
      return {
        txId: req.txId,
        duplicateSkipped: true,
        committedCount: committedStatus.committedCount,
        remainingStartIndex: committedStatus.remainingStartIndex,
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

    const { issues, parsedInputs } = validateOperations(req.operations, {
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

    const createOpsCount = req.operations.filter(
      (op) => op.kind === "create",
    ).length;
    const estimatedNewCells = estimateAdditionalCellsForAppend(
      recordsSheet,
      createOpsCount,
      layout.totalCols,
    );
    const quotaStatus = assertWithinCellQuota(estimatedNewCells, ss);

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

    for (let i = 0; i < req.operations.length; i++) {
      if (i > 0 && Date.now() - startedAt > LIMITS.MAX_EXECUTION_MS) {
        remainingStartIndex = i;
        break;
      }

      const op = req.operations[i];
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
          source: req.source,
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

      switch (op.kind) {
        case "update": {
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
          break;
        }
        case "delete": {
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
          break;
        }
        case "restore": {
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
          break;
        }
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
        source: req.source,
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

    // ループ内で部分中断しなかった場合のみ、書き込み I/O 開始前の経過時間チェックを行う
    if (
      remainingStartIndex == null &&
      Date.now() - startedAt > LIMITS.MAX_EXECUTION_MS
    ) {
      return {
        txId: req.txId,
        duplicateSkipped: false,
        committedCount: 0,
        remainingStartIndex: 0,
        affectedIds: [],
      };
    }

    const preAppendLastRow = recordsSheet.getLastRow();

    try {
      if (rowsToUpdate.length > 0) {
        updateRowsBatched(recordsSheet, rowsToUpdate);
      }
      if (rowsToAppend.length > 0) {
        appendRowsBatched(recordsSheet, rowsToAppend);
      }
      appendAuditLogs(auditEntries, ss);
      SpreadsheetApp.flush();
      markTxIdCommitted(
        ss.getId(),
        chunkTxKey,
        affectedIds.length,
        remainingStartIndex,
      );
    } catch (writeErr) {
      // 補償ロールバック：実追記差分行の削除＋更新分の事前スナップショット復元＋flush
      try {
        clearTxIdCommittedCache(ss.getId(), chunkTxKey);
        const currentLastRow = recordsSheet.getLastRow();
        if (currentLastRow > preAppendLastRow) {
          recordsSheet.deleteRows(
            preAppendLastRow + 1,
            currentLastRow - preAppendLastRow,
          );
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
              source: req.source,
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
        SpreadsheetApp.flush();
      } catch (rbErr) {
        console.error("[Rollback] failed:", rbErr);
      }
      throw writeErr;
    }

    return {
      txId: req.txId,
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
