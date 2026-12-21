import { LIMITS, PROPERTY_KEYS } from "~/server/config/sheets";
import {
  decodeAuditJsonChunksWithDiagnostics,
  encodeAuditJsonChunks,
} from "~/server/db/cell-chunk";
import { ensureSheetCapacity } from "~/server/db/quota-guard";
import {
  appendRowsBatched,
  buildRowArrayFromColKeys,
  enforcePlainTextRangeFormat,
  enforcePlainTextSheetFormat,
  readTableLayoutOnly,
  readTableValues,
  sanitizeSheetCellValue,
} from "~/server/db/sheet-client";
import { resolveSheet } from "~/server/db/sheet-registry";
import { AppError } from "~/server/lib/error-boundary";
import { useExclusive } from "~/server/lib/lock";
import { createPropertyStore } from "~/server/lib/proxy-properties";
import { getTargetSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import type { AssetRecord } from "~/shared/schema";
import type {
  AuditAction,
  AuditLogEntry,
  MutationOperation,
  MutationSource,
} from "~/shared/types";

const MAX_TX_SCAN_ROWS = 2000;

export interface AuditWriteInput {
  logId: string;
  txId: string;
  timestamp: string;
  actor: string;
  source: MutationSource;
  action: AuditAction;
  recordId: string;
  versionBefore: number | null;
  versionAfter: number | null;
  changedFields: string[];
  before: AssetRecord | null;
  after: AssetRecord | null;
  diff: Record<string, { before: unknown; after: unknown }>;
  note: string;
}

function getTxCacheKey(spreadsheetId: string, txId: string): string {
  return `sheet_db_tx:${spreadsheetId}:${txId}`;
}

/**
 * 変更前後スナップショット＋差分 JSON を AuditLogs シートへ一括追記する。
 * ヘッダー構造のみ読取（軽量化）、書式 "@" 強制＋無害化を適用。
 */
export function appendAuditLogs(
  entries: readonly AuditWriteInput[],
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): void {
  if (entries.length === 0) return;
  const sheet = resolveSheet("audit_logs", ss);
  const layout = readTableLayoutOnly(sheet, {
    requiredColKeys: ["Col_logId", "Col_txId", "Col_action"],
  });

  const rowsToAppend: unknown[][] = [];

  for (const entry of entries) {
    const beforeJson = entry.before != null ? JSON.stringify(entry.before) : "";
    const afterJson = entry.after != null ? JSON.stringify(entry.after) : "";
    const diffJson = JSON.stringify(entry.diff);

    const chunks = encodeAuditJsonChunks(beforeJson, afterJson, diffJson);
    for (const chunk of chunks) {
      rowsToAppend.push(
        buildRowArrayFromColKeys(layout, {
          Col_logId: entry.logId,
          Col_txId: entry.txId,
          Col_chunkIndex: String(chunk.chunkIndex),
          Col_totalChunks: String(chunk.totalChunks),
          Col_timestamp: entry.timestamp,
          Col_actor: entry.actor,
          Col_source: entry.source,
          Col_action: entry.action,
          Col_recordId: entry.recordId,
          Col_versionBefore:
            entry.versionBefore == null ? "" : String(entry.versionBefore),
          Col_versionAfter:
            entry.versionAfter == null ? "" : String(entry.versionAfter),
          Col_changedFields: entry.changedFields.join(","),
          Col_beforeJson: chunk.beforeJson,
          Col_afterJson: chunk.afterJson,
          Col_diffJson: chunk.diffJson,
          Col_note: entry.note,
        }),
      );
    }
  }

  appendRowsBatched(sheet, rowsToAppend);
}

export interface CommittedTxStatus {
  committed: boolean;
  committedCount: number;
  remainingStartIndex: number | null;
}

/**
 * 指定 txId の直近コミット状態（完了／部分コミット／未コミット）を取得する（冪等性チェック用）。
 * - ScriptCache に保存された部分コミット位置（remainingStartIndex）を優先参照する。
 * - キャッシュミス時は AuditLogs 末尾から逆順走査し、該当 txId の最新行が ROLLBACK なら未コミットを返す。
 * - 部分コミット後にレスポンス消失でリトライされた場合も、確定済みユニーク logId 件数と
 *   expectedOperationsCount の差から remainingStartIndex を復元して未処理分の継続を可能にする。
 */
export function getCommittedTxStatus(
  txId: string,
  expectedOperationsCount?: number,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): CommittedTxStatus {
  const cacheKey = getTxCacheKey(ss.getId(), txId);
  try {
    const cached = CacheService.getScriptCache()?.get(cacheKey);
    if (cached != null) {
      if (cached === "1") {
        return {
          committed: true,
          committedCount: expectedOperationsCount ?? 0,
          remainingStartIndex: null,
        };
      }
      const parsed = JSON.parse(cached) as {
        committedCount?: unknown;
        remainingStartIndex?: unknown;
      };
      const committedCount =
        typeof parsed.committedCount === "number" ? parsed.committedCount : 0;
      const remainingStartIndex =
        typeof parsed.remainingStartIndex === "number"
          ? parsed.remainingStartIndex
          : null;
      return {
        committed: true,
        committedCount,
        remainingStartIndex,
      };
    }
  } catch {
    // Ignore cache error
  }

  const sheet = resolveSheet("audit_logs", ss);
  const layout = readTableLayoutOnly(sheet, {
    requiredColKeys: ["Col_logId", "Col_txId", "Col_action"],
  });
  const logIdIdx = layout.colKeyToIndex.get("Col_logId");
  const txIdx = layout.colKeyToIndex.get("Col_txId");
  const actionIdx = layout.colKeyToIndex.get("Col_action");
  if (logIdIdx == null || txIdx == null || actionIdx == null) {
    return { committed: false, committedCount: 0, remainingStartIndex: null };
  }

  const lastRow = sheet.getLastRow();
  const dataStartRow = layout.headerRowIndex + 2; // 1-based first data row
  if (lastRow < dataStartRow) {
    return { committed: false, committedCount: 0, remainingStartIndex: null };
  }

  const scanStartRow = Math.max(dataStartRow, lastRow - MAX_TX_SCAN_ROWS + 1);
  const numRows = lastRow - scanStartRow + 1;
  const numCols = Math.max(
    sheet.getLastColumn(),
    logIdIdx + 1,
    txIdx + 1,
    actionIdx + 1,
  );
  const rows = sheet.getRange(scanStartRow, 1, numRows, numCols).getValues();

  const committedLogIds = new Set<string>();
  let matchedAny = false;

  for (let r = rows.length - 1; r >= 0; r--) {
    const row = rows[r];
    if (row == null) continue;
    if (String(row[txIdx] ?? "").trim() !== txId) continue;

    const action = String(row[actionIdx] ?? "").trim();
    if (action === "ROLLBACK") {
      // 最新行が ROLLBACK なら補償済み＝リトライ許可。
      // 過去の ROLLBACK より新しい確定行を既に収集済みならそこで走査を止める。
      if (!matchedAny) {
        return {
          committed: false,
          committedCount: 0,
          remainingStartIndex: null,
        };
      }
      break;
    }

    matchedAny = true;
    const logId = String(row[logIdIdx] ?? "").trim();
    if (logId !== "") {
      committedLogIds.add(logId);
    }
  }

  if (!matchedAny) {
    return { committed: false, committedCount: 0, remainingStartIndex: null };
  }

  const committedCount = committedLogIds.size;
  const remainingStartIndex =
    expectedOperationsCount != null &&
    committedCount > 0 &&
    committedCount < expectedOperationsCount
      ? committedCount
      : null;

  return {
    committed: true,
    committedCount,
    remainingStartIndex,
  };
}

/**
 * 指定 txId が直近の AuditLogs 上で「コミット済み」か確認する（冪等性チェック用）。
 * - 末尾から逆順走査し、該当 txId の **最新行** が ROLLBACK なら未コミット（false）を返す。
 * - 軽量化のため最大 MAX_TX_SCAN_ROWS 行のみ読み取る。
 */
export function hasCommittedTxId(
  txId: string,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): boolean {
  return getCommittedTxStatus(txId, undefined, ss).committed;
}

export function markTxIdCommitted(
  spreadsheetId: string,
  txId: string,
  committedCount = 0,
  remainingStartIndex: number | null = null,
): void {
  try {
    CacheService.getScriptCache()?.put(
      getTxCacheKey(spreadsheetId, txId),
      JSON.stringify({ committedCount, remainingStartIndex }),
      LIMITS.TX_CACHE_TTL_SEC,
    );
  } catch {
    // Ignore cache error
  }
}

export function clearTxIdCommittedCache(
  spreadsheetId: string,
  txId: string,
): void {
  try {
    CacheService.getScriptCache()?.remove(getTxCacheKey(spreadsheetId, txId));
  } catch {
    // Ignore cache error
  }
}

/**
 * 対象レコードの監査ログ履歴を新しい順で取得する（分割チャンクは自動結合）。
 */
export function getRecordHistory(
  recordId: string,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): AuditLogEntry[] {
  const sheet = resolveSheet("audit_logs", ss);
  const { values, layout } = readTableValues(sheet, {
    enforcePlainText: true,
    requiredColKeys: ["Col_logId", "Col_recordId"],
  });

  const rawRows: {
    logId: string;
    txId: string;
    chunkIndex: number;
    totalChunks: number;
    timestamp: string;
    actor: string;
    source: MutationSource;
    action: AuditAction;
    recordId: string;
    versionBefore: number | null;
    versionAfter: number | null;
    changedFields: string[];
    beforeJson: string;
    afterJson: string;
    diffJson: string;
    note: string;
  }[] = [];

  const get = (row: readonly unknown[], colKey: string) => {
    const idx = layout.colKeyToIndex.get(colKey);
    return idx != null ? row[idx] : "";
  };

  for (let r = layout.headerRowIndex + 1; r < values.length; r++) {
    const row = values[r];
    if (row == null) continue;
    const rid = String(get(row, "Col_recordId") ?? "").trim();
    if (rid !== recordId) continue;

    const verBeforeRaw = String(get(row, "Col_versionBefore") ?? "").trim();
    const verAfterRaw = String(get(row, "Col_versionAfter") ?? "").trim();
    const fieldsRaw = String(get(row, "Col_changedFields") ?? "").trim();

    rawRows.push({
      logId: String(get(row, "Col_logId") ?? "").trim(),
      txId: String(get(row, "Col_txId") ?? "").trim(),
      chunkIndex: Number(get(row, "Col_chunkIndex") ?? 0) || 0,
      totalChunks: Number(get(row, "Col_totalChunks") ?? 1) || 1,
      timestamp: String(get(row, "Col_timestamp") ?? "").trim(),
      actor: String(get(row, "Col_actor") ?? "").trim(),
      source: (String(get(row, "Col_source") ?? "WEBAPP_SINGLE").trim() ||
        "WEBAPP_SINGLE") as MutationSource,
      action: (String(get(row, "Col_action") ?? "UPDATE").trim() ||
        "UPDATE") as AuditAction,
      recordId: rid,
      versionBefore: verBeforeRaw === "" ? null : Number(verBeforeRaw),
      versionAfter: verAfterRaw === "" ? null : Number(verAfterRaw),
      changedFields: fieldsRaw ? fieldsRaw.split(",").filter(Boolean) : [],
      beforeJson: String(get(row, "Col_beforeJson") ?? ""),
      afterJson: String(get(row, "Col_afterJson") ?? ""),
      diffJson: String(get(row, "Col_diffJson") ?? "{}"),
      note: String(get(row, "Col_note") ?? ""),
    });
  }

  const { rows: merged } = decodeAuditJsonChunksWithDiagnostics(rawRows);

  return merged
    .map((m): AuditLogEntry => {
      let before: AssetRecord | null = null;
      let after: AssetRecord | null = null;
      let diff: Record<string, { before: unknown; after: unknown }> = {};
      try {
        if (m.beforeJson) {
          const parsed: unknown = JSON.parse(m.beforeJson);
          if (parsed != null && typeof parsed === "object" && "id" in parsed) {
            before = parsed as AssetRecord;
          }
        }
      } catch {
        before = null;
      }
      try {
        if (m.afterJson) {
          const parsed: unknown = JSON.parse(m.afterJson);
          if (parsed != null && typeof parsed === "object" && "id" in parsed) {
            after = parsed as AssetRecord;
          }
        }
      } catch {
        after = null;
      }
      try {
        if (m.diffJson) {
          const parsed: unknown = JSON.parse(m.diffJson);
          if (parsed != null && typeof parsed === "object") {
            diff = parsed as Record<
              string,
              { before: unknown; after: unknown }
            >;
          }
        }
      } catch {
        diff = {};
      }
      return {
        logId: m.logId,
        txId: m.txId,
        timestamp: m.timestamp,
        actor: m.actor,
        source: m.source,
        action: m.action,
        recordId: m.recordId,
        versionBefore: m.versionBefore,
        versionAfter: m.versionAfter,
        changedFields: m.changedFields,
        before,
        after,
        diff,
        note: m.note,
      };
    })
    .reverse();
}

/**
 * 過去ログの before スナップショットから 1クリック Revert 用のオペレーションを組み立てる。
 * DELETE ログ（論理削除済みからの復元）の場合は `restore` を返す。
 */
export function buildRevertOperation(
  entry: AuditLogEntry,
  currentVersion: number,
  currentIsDeleted = false,
): MutationOperation | null {
  if (entry.before == null) return null;
  const b = entry.before;
  if (entry.action === "DELETE" || (!b.isDeleted && currentIsDeleted)) {
    return {
      kind: "restore",
      clientRowIndex: 0,
      recordId: entry.recordId,
      expectedVersion: currentVersion,
      note: `Revert delete from log ${entry.logId} (${entry.timestamp})`,
    };
  }
  return {
    kind: "update",
    clientRowIndex: 0,
    recordId: entry.recordId,
    expectedVersion: currentVersion,
    input: {
      assetName: b.assetName,
      category: b.category,
      subCategory: b.subCategory,
      serialNumber: b.serialNumber,
      status: b.status,
      assignee: b.assignee,
      location: b.location,
      purchasedAt: b.purchasedAt,
      purchasePrice: b.purchasePrice,
      disposedAt: b.disposedAt,
      note: b.note,
    },
    note: `Revert to log ${entry.logId} (${entry.timestamp})`,
  };
}

/**
 * 閾値を超えた古い監査ログを別スプレッドシートへ退避・ローテーションする。
 * - ScriptLock による排他制御
 * - keepLatestRows の正の整数検証
 * - 元シートの 1〜2 行目ヘッダーをそのまま複製（列追加・入替済みでもズレない）
 * - logId 単位のチャンク境界を守って分割（途中切断による JSON 破損を防止）
 * - アーカイブ先シートの容量確保と全セル書式 "@" 強制＋無害化
 */
export function archiveAuditLogsUnlocked(
  keepLatestRows: number,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
): { archivedCount: number; archiveUrl: string | null } {
  if (!Number.isInteger(keepLatestRows) || keepLatestRows < 100) {
    throw new AppError(
      "VALIDATION_ERROR",
      "保持する最新ログ件数 (keepLatestRows) は 100 以上の整数で指定してください。",
      false,
    );
  }

  const sheet = resolveSheet("audit_logs", ss);
  const { values, layout } = readTableValues(sheet, {
    enforcePlainText: true,
    requiredColKeys: ["Col_logId"],
  });
  const dataStartIndex = layout.headerRowIndex + 1;
  const totalDataRows = Math.max(0, values.length - dataStartIndex);

  if (totalDataRows <= keepLatestRows) {
    return { archivedCount: 0, archiveUrl: null };
  }

  // logId チャンク境界を割らないようカット位置を前へ調整する
  const logIdIdx = layout.colKeyToIndex.get("Col_logId");
  let cutCount = totalDataRows - keepLatestRows;
  if (logIdIdx != null && cutCount > 0 && cutCount < totalDataRows) {
    const firstKeptLogId = String(
      values[dataStartIndex + cutCount]?.[logIdIdx] ?? "",
    ).trim();
    while (cutCount > 0) {
      const prevLogId = String(
        values[dataStartIndex + cutCount - 1]?.[logIdIdx] ?? "",
      ).trim();
      if (firstKeptLogId !== "" && prevLogId === firstKeptLogId) {
        cutCount -= 1;
      } else {
        break;
      }
    }
  }

  if (cutCount <= 0) {
    return { archivedCount: 0, archiveUrl: null };
  }

  const headerRows = values.slice(0, dataStartIndex);
  const rowsToArchive = values.slice(dataStartIndex, dataStartIndex + cutCount);
  const numCols = Math.max(
    ...headerRows.map((r) => r.length),
    ...rowsToArchive.map((r) => r.length),
    1,
  );
  const output: string[][] = [...headerRows, ...rowsToArchive].map((row) =>
    Array.from({ length: numCols }, (_, c) => sanitizeSheetCellValue(row[c])),
  );

  const stamp = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyyMMdd_HHmm");
  const archiveSs = SpreadsheetApp.create(
    `${ss.getName()}_AuditArchive_${stamp}`,
  );
  const archiveSheet = archiveSs.getSheets()[0];
  if (archiveSheet == null) {
    throw new AppError(
      "INTERNAL_ERROR",
      "アーカイブ先シートの作成に失敗しました。",
      true,
    );
  }

  ensureSheetCapacity(archiveSheet, output.length, numCols, 10);
  enforcePlainTextSheetFormat(
    archiveSheet,
    archiveSheet.getMaxRows(),
    archiveSheet.getMaxColumns(),
  );
  const writeRange = archiveSheet.getRange(1, 1, output.length, numCols);
  enforcePlainTextRangeFormat(writeRange);
  writeRange.setValues(output);
  SpreadsheetApp.flush();

  const folderId = createPropertyStore("script").getString(
    PROPERTY_KEYS.ARCHIVE_FOLDER_ID,
  );
  if (folderId !== "") {
    try {
      const file = DriveApp.getFileById(archiveSs.getId());
      const folder = DriveApp.getFolderById(folderId);
      file.moveTo(folder);
    } catch {
      // フォルダ移動権限がない場合はマイドライブ直下に残す
    }
  }

  sheet.deleteRows(dataStartIndex + 1, cutCount);
  SpreadsheetApp.flush();
  return {
    archivedCount: cutCount,
    archiveUrl: archiveSs.getUrl(),
  };
}

export function archiveAuditLogs(
  keepLatestRows = 2000,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getTargetSpreadsheetOrThrow(),
): { archivedCount: number; archiveUrl: string | null } {
  return useExclusive(() => archiveAuditLogsUnlocked(keepLatestRows, ss));
}
