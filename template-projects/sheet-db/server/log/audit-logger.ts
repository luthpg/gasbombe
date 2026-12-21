import { LIMITS, PROPERTY_KEYS } from "~/server/config/sheets";
import {
  decodeAuditJsonChunks,
  encodeAuditJsonChunks,
} from "~/server/db/cell-chunk";
import {
  appendRowsBatched,
  buildRowArrayFromColKeys,
  readTableValues,
} from "~/server/db/sheet-client";
import { resolveSheet } from "~/server/db/sheet-registry";
import { createPropertyStore } from "~/server/lib/proxy-properties";
import { getActiveSpreadsheetOrThrow } from "~/server/lib/proxy-spreadsheet";
import { type AssetRecord, AUDIT_LOG_COLUMNS } from "~/shared/schema";
import type {
  AuditAction,
  AuditLogEntry,
  MutationOperation,
  MutationSource,
} from "~/shared/types";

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

/**
 * 変更前後スナップショット＋差分 JSON を AuditLogs シートへ一括追記する。
 * 45,000 文字を超える JSON は CellChunkCodec により複数行へ自動分割される。
 */
export function appendAuditLogs(
  entries: readonly AuditWriteInput[],
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): void {
  if (entries.length === 0) return;
  const sheet = resolveSheet("audit_logs", ss);
  const { layout } = readTableValues(sheet);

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
          Col_chunkIndex: chunk.chunkIndex,
          Col_totalChunks: chunk.totalChunks,
          Col_timestamp: entry.timestamp,
          Col_actor: entry.actor,
          Col_source: entry.source,
          Col_action: entry.action,
          Col_recordId: entry.recordId,
          Col_versionBefore: entry.versionBefore ?? "",
          Col_versionAfter: entry.versionAfter ?? "",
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

/**
 * 指定 txId が直近の AuditLogs に既に記録済みか確認する（冪等性チェック用）。
 */
export function hasCommittedTxId(
  txId: string,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): boolean {
  try {
    const cached = CacheService.getDocumentCache()?.get(`tx:${txId}`);
    if (cached === "1") return true;
  } catch {
    // Ignore cache error
  }

  const sheet = resolveSheet("audit_logs", ss);
  const { values, layout } = readTableValues(sheet);
  const txIdx = layout.colKeyToIndex.get("Col_txId");
  const actionIdx = layout.colKeyToIndex.get("Col_action");
  if (txIdx == null) return false;

  for (let r = values.length - 1; r > layout.headerRowIndex; r--) {
    const row = values[r];
    if (row == null) continue;
    if (String(row[txIdx] ?? "").trim() === txId) {
      const action = actionIdx != null ? String(row[actionIdx] ?? "") : "";
      if (action !== "ROLLBACK") {
        return true;
      }
    }
  }
  return false;
}

export function markTxIdCommitted(txId: string): void {
  try {
    CacheService.getDocumentCache()?.put(
      `tx:${txId}`,
      "1",
      LIMITS.TX_CACHE_TTL_SEC,
    );
  } catch {
    // Ignore cache error
  }
}

/**
 * 対象レコードの監査ログ履歴を新しい順で取得する（分割チャンクは自動結合）。
 */
export function getRecordHistory(
  recordId: string,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): AuditLogEntry[] {
  const sheet = resolveSheet("audit_logs", ss);
  const { values, layout } = readTableValues(sheet);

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

    const verBeforeRaw = get(row, "Col_versionBefore");
    const verAfterRaw = get(row, "Col_versionAfter");
    const fieldsRaw = String(get(row, "Col_changedFields") ?? "").trim();

    rawRows.push({
      logId: String(get(row, "Col_logId") ?? "").trim(),
      txId: String(get(row, "Col_txId") ?? "").trim(),
      chunkIndex: Number(get(row, "Col_chunkIndex") ?? 0) || 0,
      totalChunks: Number(get(row, "Col_totalChunks") ?? 1) || 1,
      timestamp: String(get(row, "Col_timestamp") ?? "").trim(),
      actor: String(get(row, "Col_actor") ?? "").trim(),
      source: (String(get(row, "Col_source") ?? "SIDEBAR").trim() ||
        "SIDEBAR") as MutationSource,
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

  const merged = decodeAuditJsonChunks(rawRows);

  return merged
    .map((m): AuditLogEntry => {
      let before: AssetRecord | null = null;
      let after: AssetRecord | null = null;
      let diff: Record<string, { before: unknown; after: unknown }> = {};
      try {
        if (m.beforeJson) before = JSON.parse(m.beforeJson) as AssetRecord;
      } catch {
        before = null;
      }
      try {
        if (m.afterJson) after = JSON.parse(m.afterJson) as AssetRecord;
      } catch {
        after = null;
      }
      try {
        if (m.diffJson) {
          diff = JSON.parse(m.diffJson) as Record<
            string,
            { before: unknown; after: unknown }
          >;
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
 * 過去ログの before スナップショットから 1クリック Revert 用の更新オペレーションを組み立てる。
 */
export function buildRevertOperation(
  entry: AuditLogEntry,
  currentVersion: number,
): MutationOperation | null {
  if (entry.before == null) return null;
  const b = entry.before;
  return {
    kind: "update",
    clientRowIndex: 0,
    recordId: b.id,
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
 */
export function archiveAuditLogs(
  keepLatestRows = 2000,
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet = getActiveSpreadsheetOrThrow(),
): { archivedCount: number; archiveUrl: string | null } {
  const sheet = resolveSheet("audit_logs", ss);
  const { values, layout } = readTableValues(sheet);
  const dataStartIndex = layout.headerRowIndex + 1;
  const totalDataRows = Math.max(0, values.length - dataStartIndex);

  if (totalDataRows <= keepLatestRows) {
    return { archivedCount: 0, archiveUrl: null };
  }

  const archiveCount = totalDataRows - keepLatestRows;
  const rowsToArchive = values.slice(
    dataStartIndex,
    dataStartIndex + archiveCount,
  );

  const stamp = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyyMMdd_HHmm");
  const archiveSs = SpreadsheetApp.create(
    `${ss.getName()}_AuditArchive_${stamp}`,
  );
  const archiveSheet = archiveSs.getSheets()[0];
  if (archiveSheet != null) {
    const headerRow = ["", ...AUDIT_LOG_COLUMNS.map((c) => c.label)];
    const output = [headerRow, ...rowsToArchive];
    archiveSheet
      .getRange(1, 1, output.length, output[0]?.length ?? headerRow.length)
      .setValues(output);
  }

  const folderId = createPropertyStore("document").getString(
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

  sheet.deleteRows(dataStartIndex + 1, archiveCount);
  return {
    archivedCount: archiveCount,
    archiveUrl: archiveSs.getUrl(),
  };
}
