import { ASSET_COLUMNS, type AssetRecord, pickAssetInput } from "./schema";
import type { AuditLogEntry, MutationOperation } from "./types";

export interface FieldDiff {
  field: keyof AssetRecord;
  label: string;
  before: unknown;
  after: unknown;
}

export interface RecordDiffResult {
  changedFields: (keyof AssetRecord)[];
  diffs: Record<string, { before: unknown; after: unknown }>;
  items: FieldDiff[];
}

const DOMAIN_COLUMNS = ASSET_COLUMNS.filter((col) => !col.system);

function normalizeValue(val: unknown): unknown {
  if (val == null) return "";
  if (typeof val === "string") return val.trim();
  return val;
}

/**
 * 変更前後のレコードからドメイン項目の差分を算出する純粋関数。
 */
export function computeRecordDiff(
  before: Partial<AssetRecord> | null,
  after: Partial<AssetRecord>,
): RecordDiffResult {
  const changedFields: (keyof AssetRecord)[] = [];
  const diffs: Record<string, { before: unknown; after: unknown }> = {};
  const items: FieldDiff[] = [];

  for (const col of DOMAIN_COLUMNS) {
    const key = col.key;
    const prevVal = before != null ? normalizeValue(before[key]) : "";
    const nextVal = normalizeValue(after[key]);

    if (before == null) {
      if (nextVal !== "" && nextVal !== 0) {
        changedFields.push(key);
        diffs[key] = { before: null, after: nextVal };
        items.push({
          field: key,
          label: col.label,
          before: null,
          after: nextVal,
        });
      }
      continue;
    }

    if (prevVal !== nextVal) {
      changedFields.push(key);
      diffs[key] = { before: prevVal, after: nextVal };
      items.push({
        field: key,
        label: col.label,
        before: prevVal,
        after: nextVal,
      });
    }
  }

  return { changedFields, diffs, items };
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
    input: pickAssetInput(b),
    note: `Revert to log ${entry.logId} (${entry.timestamp})`,
  };
}
